/**
 * Network API for agents on other computers. Unlike the loopback API it does the whole job (editor or file),
 * since the caller has no access to this computer's files.
 */
import fs from "node:fs/promises";
import { isAbsoluteNotePath } from "@shared/agent-protocol";
import { resolveNote, ToolError } from "@shared/note-path";
import { NoteOp, OpResult, runOp } from "@shared/note-ops";
import { NoteService } from "@shared/notes";
import { OpReply, REMOTE_ROUTES, SyncReply } from "@shared/remote-protocol";
import { nodeRequire, NodeRequire } from "@shared/node";
import { JsonServer, startJsonServer } from "../json-server";
import type { Ledger } from "./ledger";

export interface RemoteDeps { vaultRoot: string; notes: NoteService; ledger: Ledger }

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const isOp = (op: any): op is NoteOp => !!op && typeof op.path === "string" && (
  op.kind === "read"
  || (op.kind === "edit" && Array.isArray(op.edits) && op.edits.every((e: any) => typeof e?.old === "string" && typeof e?.new === "string"))
  || (op.kind === "respond" && typeof op.req?.id === "string" && typeof op.req?.text === "string")
  || (op.kind === "create" && typeof op.content === "string"));

export function remoteHandlers({ vaultRoot, notes, ledger }: RemoteDeps) {
  const running = new Map<string, Promise<OpReply>>();
  const readBack = async (p: string) => { try { return (await notes.read(p, "markup")).text; } catch { return null; } };

  async function perform(id: string, op: NoteOp, from: string): Promise<OpReply> {
    const changes = op.kind !== "read";
    if (changes && ledger.applied(id)) return { ok: true, result: { via: "file" }, markup: await readBack(op.path) };
    let result: OpResult;
    try { result = await runOp(notes, op); }
    catch (e) {
      if (changes) ledger.log(`${from} ${op.kind} ${op.path}: refused: ${message(e)}`);
      return { ok: false, error: message(e) };
    }
    if (changes) { ledger.record(id); ledger.log(`${from} ${op.kind} ${op.path}: ${result.via}`); }
    return { ok: true, result, markup: await readBack(op.path) };
  }

  /** A resend that arrives while the first copy is still running shares its outcome. */
  function op(id: string, what: NoteOp, from: string): Promise<OpReply> {
    let p = running.get(id);
    if (!p) running.set(id, (p = perform(id, what, from).finally(() => running.delete(id))));
    return p;
  }

  /** The current version of a vault note; null if there is none at this path. */
  async function version(p: string): Promise<string | null> {
    try {
      const note = resolveNote(vaultRoot, p);
      if (note.rel === null) return null;
      const st = await fs.stat(note.abs);
      return `${st.mtimeMs}:${st.size}`;
    } catch (e) {
      if (e instanceof ToolError || (e as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw e;
    }
  }

  /** Bring the client's copies up to date. Copies of files outside the vault are left as they are. */
  async function sync(have: Record<string, string>): Promise<SyncReply> {
    const changed: Record<string, { markup: string; version: string }> = {}, removed: string[] = [];
    for (const [p, held] of Object.entries(have)) {
      if (isAbsoluteNotePath(p)) continue;
      const now = await version(p);
      if (now === null) removed.push(p);
      else if (now !== held) {
        const markup = await readBack(p);
        if (markup !== null) changed[p] = { markup, version: now };
      }
    }
    return { ok: true, vaultRoot: vaultRoot.replace(/\\/g, "/"), changed, removed };
  }

  return { op, sync };
}

export async function startRemoteServer(
  deps: RemoteDeps & { host: string; port: number; key: string; require?: NodeRequire },
): Promise<JsonServer> {
  const req = deps.require ?? nodeRequire();
  if (!req) throw new Error("network access needs the desktop app");
  const handlers = remoteHandlers(deps);
  return startJsonServer(req, {
    host: deps.host, port: deps.port, token: deps.key,
    handle: async ({ method, path: route, from, body }) => {
      if (method === "POST" && route === REMOTE_ROUTES.op) {
        if (typeof body.id !== "string" || !isOp(body.op)) return { code: 400, body: { ok: false, error: "malformed operation" } };
        return { code: 200, body: await handlers.op(body.id, body.op, from) };
      }
      if (method === "POST" && route === REMOTE_ROUTES.sync) return { code: 200, body: await handlers.sync(body.have ?? {}) };
      return { code: 404, body: { ok: false, error: "not found" } };
    },
  });
}
