export const ACP_PROTOCOL_VERSION = 1;

export interface JsonRpcRequest {
  jsonrpc: '2.0';
  id: number | string;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcNotification {
  jsonrpc: '2.0';
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcErrorObject {
  code: number;
  message: string;
  data?: unknown;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: number | string;
  result?: unknown;
  error?: JsonRpcErrorObject;
}

export type JsonRpcMessage = JsonRpcRequest | JsonRpcNotification | JsonRpcResponse;

export interface AcpEnvVariable {
  name: string;
  value: string;
}

export interface AcpMcpServerStdio {
  name: string;
  command: string;
  args: string[];
  env: AcpEnvVariable[];
}

export interface AcpHttpHeader {
  name: string;
  value: string;
}

export interface AcpMcpServerHttp {
  type: 'http';
  name: string;
  url: string;
  headers?: AcpHttpHeader[];
}

export type AcpMcpServer = AcpMcpServerStdio | AcpMcpServerHttp;

export interface AcpInitializeParams {
  protocolVersion: number;
  clientCapabilities: {
    fs?: {
      readTextFile?: boolean;
      writeTextFile?: boolean;
    };
    terminal?: boolean;
  };
  clientInfo?: {
    name: string;
    title?: string;
    version: string;
  };
}

export interface AcpInitializeResult {
  protocolVersion: number;
  agentCapabilities?: {
    loadSession?: boolean;
    [key: string]: unknown;
  };
  agentInfo?: {
    name?: string;
    title?: string;
    version?: string;
  };
  authMethods?: Array<{
    id: string;
    name?: string;
    description?: string;
  }>;
}

export interface AcpNewSessionParams {
  cwd: string;
  mcpServers: AcpMcpServer[];
}

export interface AcpLoadSessionParams {
  sessionId: string;
  cwd: string;
  mcpServers: AcpMcpServer[];
}

export interface AcpNewSessionResult {
  sessionId: string;
}

export interface AcpTextContentBlock {
  type: 'text';
  text: string;
}

export interface AcpPromptParams {
  sessionId: string;
  prompt: AcpTextContentBlock[];
}

export interface AcpPromptResult {
  stopReason?: string;
  [key: string]: unknown;
}

export interface AcpPermissionOption {
  optionId: string;
  name?: string;
  kind?: 'allow_once' | 'allow_always' | 'reject_once' | 'reject_always' | string;
}

export interface AcpRequestPermissionParams {
  sessionId: string;
  toolCall: {
    toolCallId?: string;
    title?: string;
    kind?: string;
    rawInput?: unknown;
  };
  options: AcpPermissionOption[];
}

export interface AcpRequestPermissionResult {
  outcome:
    | {
        outcome: 'selected';
        optionId: string;
      }
    | {
        outcome: 'cancelled';
      };
}

export interface AcpSessionUpdateParams {
  sessionId: string;
  update: {
    sessionUpdate: string;
    content?: {
      type?: string;
      text?: string;
    };
    toolCallId?: string;
    title?: string;
    kind?: string;
    status?: string;
    rawInput?: unknown;
    rawOutput?: unknown;
    entries?: Array<{ content?: string; status?: string; priority?: string }>;
    [key: string]: unknown;
  };
}

export function isJsonRpcResponse(msg: JsonRpcMessage): msg is JsonRpcResponse {
  return 'id' in msg && !('method' in msg);
}

export function isJsonRpcRequest(msg: JsonRpcMessage): msg is JsonRpcRequest {
  return 'id' in msg && 'method' in msg;
}

export function isJsonRpcNotification(msg: JsonRpcMessage): msg is JsonRpcNotification {
  return !('id' in msg) && 'method' in msg;
}
