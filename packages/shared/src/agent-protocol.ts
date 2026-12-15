/**
 * Wire contract between the wdiff plugin's local agent API (inside Obsidian) and the wdiff MCP server.
 * Types and pure helpers only — no Node or Obsidian imports — so both sides (and their tests) share one definition.
 *
 * Discovery: the plugin writes an endpoint file at `<tmpdir>/wdiff-markup/<endpointFileName(vault)>` when it
 * starts listening and removes it on unload. The MCP reads it on every call (no caching), so a plugin restart
 * on a new port is picked up immediately. The file is the only place the bearer token lives.
 */
import type { AgentComment, AgentEdit, AgentRespond } from "@wdiff-core/agent-edit";

export type { AgentComment, AgentEdit, AgentRespond };

export const PLUGIN_ID = "wdiff-markup";
export const ENDPOINT_DIR_NAME = "wdiff-markup";
export const API_VERSION = 1;

export interface EndpointInfo {
  /** protocol version, bumped on breaking changes */
  api: number;
  port: number;
  token: string;
  pid: number;
  /** absolute path of the vault this plugin instance serves */
  vault: string;
}

/** File name (not path) for a vault's endpoint file. Collisions are harmless: `vault` in the file is checked. */
export function endpointFileName(vaultRoot: string): string {
  return vaultRoot.replace(/[^A-Za-z0-9]+/g, "_").slice(-120) + ".json";
}

export type ReadRequest = { path: string; view?: "current" | "markup" };
export type EditRequest = { path: string; edits: AgentEdit[] };
export type RespondRequest = { path: string } & AgentRespond;

export type AgentReply =
  /** read: `text` is the open buffer (unsaved changes included) */
  | { status: "ok"; text: string; comments?: AgentComment[] }
  /** edit: applied as one editor transaction */
  | { status: "applied"; edits: number }
  /** respond: written literally as one editor transaction */
  | { status: "responded"; action: "added" | "replaced" | "removed" }
  /** the note is not open in an editor; the caller should use the file */
  | { status: "not-open" }
  /** the request was understood but cannot succeed (anchor not found, …) */
  | { status: "error"; error: string; index?: number };

export const ROUTES = { ping: "/v1/ping", read: "/v1/read", edit: "/v1/edit", respond: "/v1/respond" } as const;

/** True for an absolute POSIX or Windows path. */
export const isAbsoluteNotePath = (p: string) => /^([A-Za-z]:[\\/]|\/)/.test(p);

/** Normalise a vault-relative note path the way both sides compare them. */
export function normalizeNotePath(p: string): string {
  if (isAbsoluteNotePath(p)) return p.replace(/\\/g, "/");
  return p.replace(/\\/g, "/").replace(/^(\.\/)+/, "").replace(/^\/+/, "");
}
