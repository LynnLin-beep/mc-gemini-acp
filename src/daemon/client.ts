import type { ActionResult, BotSnapshot, ToolDefinitionMeta } from '../types.js';

export interface BotDaemonClientOptions {
  baseUrl: string;
  token: string;
  timeoutMs?: number;
}

export class BotDaemonClient {
  private readonly baseUrl: string;
  private readonly token: string;
  private readonly timeoutMs: number;

  constructor(options: BotDaemonClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.token = options.token;
    this.timeoutMs = options.timeoutMs ?? 130_000;
  }

  private async requestJson<T>(method: string, route: string, body?: unknown): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const res = await fetch(`${this.baseUrl}${route}`, {
        method,
        headers: {
          Authorization: `Bearer ${this.token}`,
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });

      const text = await res.text();
      let parsed: unknown;
      try {
        parsed = text ? JSON.parse(text) : {};
      } catch {
        throw new Error(`Daemon returned non-JSON (${res.status}): ${text.slice(0, 200)}`);
      }

      if (!res.ok) {
        const msg =
          parsed && typeof parsed === 'object' && 'message' in parsed
            ? String((parsed as { message: unknown }).message)
            : `HTTP ${res.status}`;
        throw new Error(`Daemon request failed (${res.status}): ${msg}`);
      }
      return parsed as T;
    } finally {
      clearTimeout(timer);
    }
  }

  async health(): Promise<{ ok: boolean; connected: boolean; username: string }> {
    return this.requestJson('GET', '/health');
  }

  async getState(): Promise<BotSnapshot> {
    const res = await this.requestJson<{ ok: boolean; state: BotSnapshot }>('GET', '/state');
    return res.state;
  }

  async listTools(): Promise<ToolDefinitionMeta[]> {
    const res = await this.requestJson<{ ok: boolean; tools: ToolDefinitionMeta[] }>('GET', '/tools');
    return res.tools;
  }

  async callTool(name: string, args: Record<string, unknown> = {}): Promise<ActionResult> {
    return this.requestJson<ActionResult>(
      'POST',
      `/tools/${encodeURIComponent(name)}`,
      args
    );
  }
}
