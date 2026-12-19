/** Wire contract of the network API: the plugin's remote server and the MCP's remote mode. Types only. */
import type { NoteOp, OpResult } from "./note-ops";

export const REMOTE_ROUTES = { op: "/v1/remote/op", sync: "/v1/remote/sync" } as const;
export const DEFAULT_REMOTE_PORT = 27457;

export type Reply<T> = ({ ok: true } & T) | { ok: false; error: string };

/** `id` is unique per operation: the server applies a given id once however often it is sent. */
export interface OpRequest { id: string; op: NoteOp }
/** `markup` is the note afterwards, or null when it couldn't be read back. */
export type OpReply = Reply<{ result: OpResult; markup: string | null }>;

/** the client's copies: path -> the version held ("" if unknown). Only these are looked at. */
export interface SyncRequest { have: Record<string, string> }
export type SyncReply = Reply<{
  /** forward slashes */
  vaultRoot: string;
  changed: Record<string, { markup: string; version: string }>;
  removed: string[];
}>;
