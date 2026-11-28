// Cloudflare Workers 运行时 API 的最小本地类型声明。
//
// 刻意不用 `@cloudflare/workers-types`：契约规定 devDependencies 只有
// wrangler 与 typescript；这里只声明后端实际用到的几个接口，
// 其余全局类型（Request/Response/WebSocket/fetch/crypto 等）由 tsc 的 DOM 库提供。
// 若日后引入 @cloudflare/workers-types，本文件可直接删除。
export {};

declare global {
  /** `env.ASSETS` / DO stub 的 fetch 形态 */
  interface Fetcher {
    fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
  }

  /** Workers 扩展：101 升级响应里带回客户端 socket。 */
  interface ResponseInit {
    webSocket?: WebSocket;
  }

  interface DurableObjectId {
    toString(): string;
    equals(other: DurableObjectId): boolean;
  }

  interface DurableObjectStub {
    fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
  }

  interface DurableObjectNamespace {
    idFromName(name: string): DurableObjectId;
    idFromString(id: string): DurableObjectId;
    get(id: DurableObjectId): DurableObjectStub;
    newUniqueId(): DurableObjectId;
  }

  interface DurableObjectStorage {
    get<T = unknown>(key: string): Promise<T | undefined>;
    put<T>(key: string, value: T): Promise<void>;
    delete(key: string): Promise<boolean>;
    setAlarm(scheduledTime: number | Date): Promise<void>;
    getAlarm(): Promise<number | null>;
    deleteAlarm(): Promise<void>;
  }

  interface DurableObjectState {
    readonly storage: DurableObjectStorage;
    waitUntil(promise: Promise<unknown>): void;
    /** 接受 WS 连接（休眠 API）。tags 用于 DO 被唤醒后找回连接归属。 */
    acceptWebSocket(ws: WebSocket, tags?: string[]): void;
    /** 取回已接受的连接，可按 tag 过滤。 */
    getWebSockets(tag?: string): WebSocket[];
    blockConcurrencyWhile<T>(callback: () => Promise<T>): Promise<T>;
  }

  /** WebSocketPair：`new WebSocketPair()` 得 [client, server]。 */
  class WebSocketPair {
    readonly 0: WebSocket;
    readonly 1: WebSocket;
    constructor();
  }

  interface ExecutionContext {
    waitUntil(promise: Promise<unknown>): void;
    passThroughOnException(): void;
  }
}
