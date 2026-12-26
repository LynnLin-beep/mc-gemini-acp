import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import http, { type IncomingMessage } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';

const WS_MAGIC_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_FRAME_BYTES = 4 * 1024 * 1024;

function safeTokenEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function encodeServerFrame(opcode: number, payload: Buffer): Buffer {
  const len = payload.length;
  let header: Buffer;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

export class WsPeer extends EventEmitter {
  private buffer = Buffer.alloc(0);
  private fragmentedChunks: Buffer[] = [];
  private fragmentedBytes = 0;
  private inTextMessage = false;
  private closed = false;

  constructor(
    public readonly id: string,
    private readonly socket: Socket
  ) {
    super();
    socket.on('data', (chunk: Buffer) => this.onData(chunk));
    socket.on('close', () => this.markClosed());
    socket.on('error', (err) => {
      // A socket error is a normal disconnect path. Emitting 'error' without a
      // listener would throw from EventEmitter and take down the whole daemon.
      if (this.listenerCount('error') > 0) this.emit('error', err);
      this.markClosed();
    });
  }

  isOpen(): boolean {
    return !this.closed && !this.socket.destroyed && this.socket.writable;
  }

  sendText(text: string): void {
    if (!this.isOpen()) return;
    try {
      this.socket.write(encodeServerFrame(0x1, Buffer.from(text, 'utf8')));
    } catch {
      this.markClosed();
    }
  }

  sendJson(obj: unknown): void {
    this.sendText(JSON.stringify(obj));
  }

  ping(): void {
    if (!this.isOpen()) return;
    try {
      this.socket.write(encodeServerFrame(0x9, Buffer.alloc(0)));
    } catch {
      this.markClosed();
    }
  }

  close(code = 1000, reason = ''): void {
    if (this.closed) return;
    if (this.socket.writable) {
      const reasonBuf = Buffer.from(reason, 'utf8');
      const payload = Buffer.alloc(2 + reasonBuf.length);
      payload.writeUInt16BE(code, 0);
      reasonBuf.copy(payload, 2);
      try {
        this.socket.write(encodeServerFrame(0x8, payload));
      } catch {
        // ignore
      }
    }
    this.socket.end();
    this.markClosed();
  }

  private markClosed(): void {
    if (this.closed) return;
    this.closed = true;
    this.emit('close');
  }

  private onData(chunk: Buffer): void {
    this.buffer = Buffer.concat([this.buffer, chunk]);

    while (this.buffer.length >= 2) {
      const firstByte = this.buffer[0];
      const secondByte = this.buffer[1];
      const fin = (firstByte & 0x80) !== 0;
      const opcode = firstByte & 0x0f;
      const masked = (secondByte & 0x80) !== 0;
      let payloadLen = secondByte & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (this.buffer.length < offset + 2) return;
        payloadLen = this.buffer.readUInt16BE(offset);
        offset += 2;
      } else if (payloadLen === 127) {
        if (this.buffer.length < offset + 8) return;
        const bigLen = this.buffer.readBigUInt64BE(offset);
        if (bigLen > BigInt(MAX_FRAME_BYTES)) {
          this.close(1009, 'Message too large');
          return;
        }
        payloadLen = Number(bigLen);
        offset += 8;
      }

      if (payloadLen > MAX_FRAME_BYTES) {
        this.close(1009, 'Message too large');
        return;
      }

      const maskLen = masked ? 4 : 0;
      if (this.buffer.length < offset + maskLen + payloadLen) {
        return; // wait for more bytes
      }

      const maskKey = masked ? this.buffer.subarray(offset, offset + 4) : null;
      offset += maskLen;
      const rawPayload = Buffer.from(this.buffer.subarray(offset, offset + payloadLen));
      this.buffer = this.buffer.subarray(offset + payloadLen);

      if (maskKey) {
        for (let i = 0; i < rawPayload.length; i++) {
          rawPayload[i] ^= maskKey[i & 3];
        }
      }

      if (opcode === 0x8) {
        this.close(1000);
        return;
      }
      if (opcode === 0x9) {
        if (this.isOpen()) {
          try {
            this.socket.write(encodeServerFrame(0xA, rawPayload));
          } catch {
            this.markClosed();
            return;
          }
        }
        continue;
      }
      if (opcode === 0xA) {
        this.emit('pong');
        continue;
      }

      if (opcode === 0x1) {
        if (this.inTextMessage) {
          this.close(1002, 'Unexpected text frame while fragmented message in progress');
          return;
        }
        if (fin) {
          this.emit('message', rawPayload.toString('utf8'));
        } else {
          this.inTextMessage = true;
          this.fragmentedChunks = [rawPayload];
          this.fragmentedBytes = rawPayload.length;
        }
        continue;
      }

      if (opcode === 0x0) {
        if (!this.inTextMessage) {
          this.close(1002, 'Unexpected continuation frame');
          return;
        }
        this.fragmentedBytes += rawPayload.length;
        if (this.fragmentedBytes > MAX_FRAME_BYTES) {
          this.fragmentedChunks = [];
          this.fragmentedBytes = 0;
          this.inTextMessage = false;
          this.close(1009, 'Fragmented message too large');
          return;
        }
        this.fragmentedChunks.push(rawPayload);
        if (fin) {
          const full = Buffer.concat(this.fragmentedChunks).toString('utf8');
          this.fragmentedChunks = [];
          this.fragmentedBytes = 0;
          this.inTextMessage = false;
          this.emit('message', full);
        }
      }
    }
  }
}

export interface SimpleWsServerOptions {
  host: string;
  port: number;
  token: string;
  healthProvider?: () => Record<string, unknown>;
}

/**
 * Zero-dependency RFC 6455 WebSocket server over Node HTTP with Bearer token auth.
 * Compatible with JDK 17/21 java.net.http.WebSocket (Fabric / NeoForge / Forge mods)
 * and standard Node/browser WebSocket clients.
 */
export class SimpleWsServer extends EventEmitter {
  private httpServer: http.Server | null = null;
  private peers = new Set<WsPeer>();
  private pingTimer: NodeJS.Timeout | null = null;
  private boundPort: number;

  constructor(private readonly options: SimpleWsServerOptions) {
    super();
    this.boundPort = options.port;
  }

  get wsUrl(): string {
    return `ws://${this.options.host}:${this.boundPort}/ws`;
  }

  get port(): number {
    return this.boundPort;
  }

  async start(): Promise<{ wsUrl: string; port: number }> {
    this.httpServer = http.createServer((req, res) => {
      let url: URL;
      try {
        url = new URL(req.url ?? '/', 'http://127.0.0.1');
      } catch {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Bad Request');
        return;
      }
      if (req.method === 'GET' && url.pathname === '/health') {
        const body = JSON.stringify({
          ok: true,
          peers: this.peers.size,
          ...(this.options.healthProvider?.() ?? {}),
        });
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Length': Buffer.byteLength(body),
        });
        res.end(body);
        return;
      }
      res.writeHead(426, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Upgrade Required: connect via WebSocket at /ws');
    });

    this.httpServer.on('upgrade', (req, socket, head) => {
      this.handleUpgrade(req, socket as Socket, head);
    });

    await new Promise<void>((resolve, reject) => {
      this.httpServer!.once('error', reject);
      this.httpServer!.listen(this.options.port, this.options.host, () => {
        const addr = this.httpServer!.address() as AddressInfo | null;
        if (addr) this.boundPort = addr.port;
        resolve();
      });
    });

    this.pingTimer = setInterval(() => {
      for (const peer of this.peers) {
        peer.ping();
      }
    }, 25_000);

    return { wsUrl: this.wsUrl, port: this.boundPort };
  }

  async stop(): Promise<void> {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    for (const peer of this.peers) {
      peer.close(1001, 'Server shutting down');
    }
    this.peers.clear();
    if (this.httpServer) {
      await new Promise<void>((resolve) => {
        this.httpServer!.close(() => resolve());
      });
      this.httpServer = null;
    }
  }

  private isAuthorized(req: IncomingMessage, url: URL): boolean {
    const authHeader = req.headers.authorization;
    const bearer = authHeader?.match(/^Bearer\s+(.+)$/i);
    if (bearer) {
      return safeTokenEquals(bearer[1].trim(), this.options.token);
    }
    const queryToken = url.searchParams.get('token');
    if (queryToken) {
      return safeTokenEquals(queryToken, this.options.token);
    }
    return false;
  }

  private handleUpgrade(req: IncomingMessage, socket: Socket, head: Buffer): void {
    let url: URL;
    try {
      url = new URL(req.url ?? '/', 'http://127.0.0.1');
    } catch {
      socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    if (!this.isAuthorized(req, url)) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const key = req.headers['sec-websocket-key'];
    if (typeof key !== 'string' || !key) {
      socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const accept = crypto
      .createHash('sha1')
      .update(`${key}${WS_MAGIC_GUID}`)
      .digest('base64');

    socket.write(
      [
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${accept}`,
        '\r\n',
      ].join('\r\n')
    );

    const peer = new WsPeer(crypto.randomUUID().slice(0, 8), socket);
    this.peers.add(peer);
    peer.on('close', () => {
      this.peers.delete(peer);
    });
    this.emit('connection', peer);

    if (head.length > 0) {
      socket.unshift(head);
    }
  }
}
