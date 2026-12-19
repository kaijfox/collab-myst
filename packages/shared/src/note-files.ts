/**
 * Editing a note file directly (Obsidian closed, or the note isn't open in an editor).
 * The same pure core as the plugin, so results are identical; what this file adds is making the disk write safe:
 *   - a per-file lock serialises concurrent agents/subagents
 *   - read -> compute -> re-check content hash -> temp file + fsync + atomic rename (a concurrent writer that
 *     ignores our lock — Obsidian, a sync client — makes the hash differ, and we retry instead of clobbering)
 * CRLF files are edited as LF and written back as CRLF.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { agentEdit, AgentEdit, agentRead, agentRespond, AgentRespond } from "@wdiff-core/agent-edit";
import type { AgentComment } from "./agent-protocol";
import { ENDPOINT_DIR_NAME } from "./agent-protocol";
import { ToolError } from "./note-path";

const sha = (s: Buffer | string) => crypto.createHash("sha256").update(s).digest("hex");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface DirectOptions {
  lockDir?: string;
  /** test hook: runs after the edit is computed, before the pre-commit hash check */
  beforeCommit?: () => void;
  maxAttempts?: number;
  lockTimeoutMs?: number;
  staleLockMs?: number;
}

function lockPathFor(abs: string, dir?: string): string {
  return path.join(dir ?? path.join(os.tmpdir(), ENDPOINT_DIR_NAME, "locks"), sha(abs).slice(0, 32) + ".lock");
}

/** The process that took the lock is gone (killed mid-operation), so nobody will release it. */
function abandoned(lock: string): boolean {
  const pid = Number(fs.readFileSync(lock, "utf8"));
  if (!pid) return false; // still being written
  try { process.kill(pid, 0); return false; } catch (e: any) { return e.code === "ESRCH"; }
}

export async function withFileLock<T>(abs: string, fn: () => Promise<T> | T, o: DirectOptions = {}): Promise<T> {
  const lock = lockPathFor(abs, o.lockDir);
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  const deadline = Date.now() + (o.lockTimeoutMs ?? 10_000);
  for (let delay = 10; ; delay = Math.min(delay * 2, 200)) {
    try {
      const fd = fs.openSync(lock, "wx");
      fs.writeSync(fd, String(process.pid)); fs.closeSync(fd);
      break;
    } catch (e: any) {
      if (e.code !== "EEXIST") throw e;
      try {
        if (abandoned(lock) || Date.now() - fs.statSync(lock).mtimeMs > (o.staleLockMs ?? 30_000)) { fs.unlinkSync(lock); continue; }
      } catch { continue; }
      if (Date.now() > deadline) throw new ToolError("Another agent is editing this note right now (lock timeout). Try again.");
      await sleep(delay);
    }
  }
  try { return await fn(); } finally { try { fs.unlinkSync(lock); } catch { /* gone */ } }
}

const toLF = (s: string) => s.replace(/\r\n/g, "\n");

/** Read a note from disk as the agent should see it (LF). */
export function readFileNote(abs: string, view: "current" | "markup"): { text: string; comments: AgentComment[] } {
  let raw: string;
  try { raw = fs.readFileSync(abs, "utf8"); } catch (e: any) { throw missing(e, abs); }
  const text = toLF(raw);
  return view === "markup" ? { text, comments: [] } : agentRead(text);
}

function missing(e: any, abs: string): Error {
  return e.code === "ENOENT" ? new ToolError(`Note not found: ${path.basename(abs)}`) : e;
}

function atomicWrite(abs: string, data: string, mode?: number) {
  const tmp = path.join(path.dirname(abs), `.${path.basename(abs)}.wdiff-${process.pid}-${crypto.randomBytes(4).toString("hex")}.tmp`);
  const fd = fs.openSync(tmp, "wx", mode ?? 0o644);
  try { fs.writeSync(fd, data); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  try { fs.renameSync(tmp, abs); } catch (e) { try { fs.unlinkSync(tmp); } catch { /* */ } throw e; }
}

/** Apply anchored edits to the file, recording them as suggestions. Returns the number of edits applied. */
export async function editFileNote(abs: string, edits: AgentEdit[], o: DirectOptions = {}): Promise<number> {
  return withFileLock(abs, () => {
    const attempts = o.maxAttempts ?? 4;
    for (let attempt = 1; ; attempt++) {
      let raw: string, mode: number;
      try { raw = fs.readFileSync(abs, "utf8"); mode = fs.statSync(abs).mode & 0o777; } catch (e: any) { throw missing(e, abs); }
      const crlf = raw.includes("\r\n");
      const r = agentEdit(toLF(raw), edits);
      if (!r.ok) throw new ToolError(`Edit ${r.index + 1} failed: ${r.error}`);
      o.beforeCommit?.();
      // the last check before the swap: anything that wrote since our read invalidates the computed result
      let now: string;
      try { now = fs.readFileSync(abs, "utf8"); } catch (e: any) { throw missing(e, abs); }
      if (sha(now) === sha(raw)) {
        atomicWrite(abs, crlf ? r.markup.replace(/\n/g, "\r\n") : r.markup, mode);
        return edits.length;
      }
      if (attempt >= attempts) throw new ToolError("The note keeps changing underneath the edit (is it open and being typed in?). Nothing was written; re-read and retry.");
    }
  }, o);
}

/** Write a response into the file (literal, never a suggestion). Same locking and write discipline as an edit. */
export async function respondFileNote(abs: string, req: AgentRespond, o: DirectOptions = {}): Promise<"added" | "replaced" | "removed"> {
  return withFileLock(abs, () => {
    const attempts = o.maxAttempts ?? 4;
    for (let attempt = 1; ; attempt++) {
      let raw: string, mode: number;
      try { raw = fs.readFileSync(abs, "utf8"); mode = fs.statSync(abs).mode & 0o777; } catch (e: any) { throw missing(e, abs); }
      const crlf = raw.includes("\r\n");
      const r = agentRespond(toLF(raw), req);
      if (!r.ok) throw new ToolError(r.error);
      o.beforeCommit?.();
      let now: string;
      try { now = fs.readFileSync(abs, "utf8"); } catch (e: any) { throw missing(e, abs); }
      if (sha(now) === sha(raw)) {
        atomicWrite(abs, crlf ? r.markup.replace(/\n/g, "\r\n") : r.markup, mode);
        return r.action;
      }
      if (attempt >= attempts) throw new ToolError("The note keeps changing underneath the response (is it open and being typed in?). Nothing was written; re-read and retry.");
    }
  }, o);
}

/** Create a new note (never overwrites). Written whole to a temp file and linked into place. */
export function createFileNote(abs: string, content: string) {
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  const tmp = path.join(path.dirname(abs), `.${path.basename(abs)}.wdiff-${process.pid}-${crypto.randomBytes(4).toString("hex")}.tmp`);
  fs.writeFileSync(tmp, content, { flag: "wx" });
  try { fs.linkSync(tmp, abs); }
  catch (e: any) { throw e.code === "EEXIST" ? new ToolError(`Note already exists: ${path.basename(abs)} — use edit_note to change it.`) : e; }
  finally { try { fs.unlinkSync(tmp); } catch { /* */ } }
}
