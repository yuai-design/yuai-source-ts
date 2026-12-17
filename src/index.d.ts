export { YuaiVm } from "../pkg/yuai.js";

export interface Route {
  path: string;
  params?: Record<string, string>;
}

export interface StreamContext<T = unknown> {
  push(value: T): void;
  append(value: T): void;
  patch(value: Partial<T>): void;
  delta(value: unknown): void;
  signal: AbortSignal;
}

export type StreamCleanup = () => void;

export interface SourceBinding {
  queries?: Record<string, (args: Record<string, unknown>) => unknown | Promise<unknown>>;
  streams?: Record<
    string,
    (args: Record<string, unknown>, ctx?: StreamContext) => StreamCleanup | AsyncIterable<unknown> | unknown | Promise<unknown>
  >;
  commands?: Record<string, (args: Record<string, unknown>) => unknown | Promise<unknown>>;
}

export interface RouteOp {
  op: "navigate";
  path: string;
  replace: boolean;
}

export interface UserEvent {
  type: "user_event";
  node_id: number;
  event: string;
  payload?: unknown;
}

export interface Patch {
  op:
    | "replace_root"
    | "set_text"
    | "set_attr"
    | "remove_attr"
    | "set_prop"
    | "remove_prop"
    | "set_style_prop"
    | "remove_style_prop"
    | "replace_node"
    | "append_child"
    | "insert_child"
    | "move_child"
    | "remove_node";
  [key: string]: unknown;
}

export type HandoffMode = "hydrate" | "server" | "auto";

export interface HandoffEnvelope {
  version: 1;
  bundle_url: string;
  bundle_hash?: string;
  snapshot: string;
  bridge_url: string;
  mode: HandoffMode;
}

export interface HandoffOptions {
  mode?: HandoffMode;
  route?: Route;
  bundleHash?: string;
  snapshot?: Uint8Array;
}

export type BridgeRequest =
  | { op: "subscribe"; demand_id: string; source: string; query: string; args?: Record<string, unknown> }
  | { op: "refresh"; demand_id: string; source: string; query: string; args?: Record<string, unknown>; seq?: number }
  | { op: "unsubscribe"; demand_id: string }
  | { op: "command"; command_id: number; source: string; command: string; args?: Record<string, unknown> };

export interface BridgeBatchRequest {
  requests: BridgeRequest[];
}

export type BridgeResponse =
  | { type: "data_result"; demand_id: string; ok: boolean; value: unknown; seq?: number }
  | { type: "stream_delta"; demand_id: string; op?: string; value: unknown }
  | { type: "command_result"; command_id: number; ok: boolean; value: unknown }
  | { type: "invalidate"; demands: string[] };

export interface BridgeBatchResponse {
  responses: BridgeResponse[];
}

export interface YuaiSession {
  readonly activeStreamCount: number;
  renderHtml(): string;
  dispatch(event: Record<string, unknown>): Promise<{
    patches: Patch[];
    commands: Array<{ command_id: number; source: string; command: string; args: Record<string, unknown> }>;
    routes: RouteOp[];
  }>;
  close(): void;
}

export interface YuaiHost {
  css: string;
  manifest: Record<string, unknown>;
  createSession(
    route?: Route,
    options?: { onBatch?: (batch: Record<string, unknown>) => void },
  ): Promise<YuaiSession>;
  resolveStep(
    vm: unknown,
    initialBatch: Record<string, unknown>,
    maxRounds?: number,
  ): Promise<{
    patches: Patch[];
    commands: Array<{ command_id: number; source: string; command: string; args: Record<string, unknown> }>;
    routes: RouteOp[];
  }>;
  ssr(
    route?: Route,
    options?: { includeSnapshot?: boolean },
  ): Promise<{ html: string; snapshot: Uint8Array; css: string }>;
  handleEvent(
    snapshotBytes: Uint8Array,
    event: UserEvent,
  ): Promise<{
    patches: Patch[];
    commands: Array<{ command_id: number; source: string; command: string; args: Record<string, unknown> }>;
    routes: RouteOp[];
    snapshot: Uint8Array;
    html: string;
  }>;
  handoff(
    secret: string | Uint8Array,
    bundleUrl: string,
    bridgeUrl: string,
    modeOrOptions?: HandoffMode | HandoffOptions,
  ): Promise<HandoffEnvelope>;
  handleBridgeBatch(
    requestsOrEnvelope: BridgeRequest[] | BridgeBatchRequest | string,
  ): Promise<BridgeBatchResponse>;
}

export interface StreamHub {
  subscribe(listener: (msg: BridgeResponse) => void): () => void;
  pushStreamDelta(demandId: string, op: string, value: unknown): number;
  pushDataResult(demandId: string, ok: boolean, value: unknown): number;
  invalidate(demands: string[]): number;
}

export function compile_source(source: string, portsJson?: string): Uint8Array;
export function bundle_css(bundleBytes: Uint8Array): string;
export function bundle_manifest(bundleBytes: Uint8Array): string;
export function sign_snapshot(snapshotBytes: Uint8Array, secret: Uint8Array): Uint8Array;
export function verify_snapshot(signedBytes: Uint8Array, secret: Uint8Array): Uint8Array;
export function validateSources(
  manifest: Record<string, unknown>,
  sources?: Record<string, SourceBinding>,
): { ok: boolean; missing: string[] };
export function generateTypeScriptSources(spec: Record<string, unknown>): string;
export function createHost(
  bundleBytes: Uint8Array,
  sources?: Record<string, SourceBinding>,
  options?: { strict?: boolean },
): YuaiHost;
export function pushStreamDelta(
  demandId: string,
  op: string,
  value: unknown,
): Extract<BridgeResponse, { type: "stream_delta" }>;
export function formatSseFrame(msg: BridgeResponse): string;
export function createStreamHub(): StreamHub;
