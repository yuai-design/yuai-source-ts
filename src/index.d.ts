export { YuaiVm } from "../pkg/yuai.js";

export interface Route {
  path: string;
  params?: Record<string, string>;
}

export interface SourceBinding {
  queries?: Record<string, (args: Record<string, unknown>) => unknown | Promise<unknown>>;
  streams?: Record<string, (args: Record<string, unknown>) => unknown | Promise<unknown>>;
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

export interface YuaiHost {
  css: string;
  manifest: Record<string, unknown>;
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
}

export function compile_source(source: string): Uint8Array;
export function bundle_css(bundleBytes: Uint8Array): string;
export function bundle_manifest(bundleBytes: Uint8Array): string;
export function sign_snapshot(snapshotBytes: Uint8Array, secret: Uint8Array): Uint8Array;
export function verify_snapshot(signedBytes: Uint8Array, secret: Uint8Array): Uint8Array;
export function createHost(
  bundleBytes: Uint8Array,
  sources?: Record<string, SourceBinding>,
): YuaiHost;
