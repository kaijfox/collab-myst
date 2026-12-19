/**
 * The note operations for a vault on another computer. One rule covers online, offline, reconnecting and
 * restarted sessions: under a lock shared by all sessions, deliver what is held (in order), then send the new
 * operation — or, if the notes computer can't be reached, check it against the local copy and hold it.
 */
import crypto from "node:crypto";
import path from "node:path";
import { agentRead, AgentEdit, AgentRespond, responseText } from "@wdiff-core/agent-edit";
import { normalizeNotePath } from "@shared/agent-protocol";
import { withFileLock } from "@shared/note-files";
import { applyOp, NoteOp, OpResult } from "@shared/note-ops";
import { ToolError } from "@shared/note-path";
import { EditOutcome, NoteService, Outcome, ReadOutcome, RespondOutcome } from "@shared/notes";
import { OpRequest, REMOTE_ROUTES, SyncReply, SyncRequest } from "@shared/remote-protocol";
import type { RemoteClient } from "./client";
import type { Failed, Store } from "./store";

type Link = "ok" | "unreachable" | "refused";
type Ok<T> = T extends { ok: true } ? T : never;
type Attempt =
  | { online: true; result: OpResult; markup: string | null }
  | { online: false };

const REFUSED = "The notes computer rejected the access key. Ask the user to set up the connection again (Obsidian: wdiff settings, Copy setup command).";

export class RemoteNotes implements NoteService {
  constructor(private client: RemoteClient, private store: Store) {}

  async read(input: string, view: "current" | "markup" = "current"): Promise<ReadOutcome> {
    return this.session(async () => {
      const p = this.normalize(input);
      const sent = await this.attempt({ kind: "read", path: p }, crypto.randomUUID());
      let markup: string, notices: string[] = [], via: Outcome["via"] = "held";
      if (sent.online) {
        if (sent.markup === null) throw new ToolError(`Could not read ${p}.`);
        markup = sent.markup; via = sent.result.via;
      } else {
        const local = this.local(p);
        markup = applyOp(local.markup, { kind: "read", path: p });
        const waiting = local.applied;
        notices = [`The notes computer is unreachable. This is the copy from ${this.store.get(p)?.at ?? "a held creation"}, possibly out of date${waiting ? `, with ${waiting} held change(s) applied` : ""}.`];
      }
      const seen = view === "markup" ? { text: markup, comments: [] } : agentRead(markup);
      return { ...seen, via, notices };
    });
  }

  async edit(input: string, edits: AgentEdit[]): Promise<EditOutcome> {
    return this.session(async () => ({ via: (await this.mutate({ kind: "edit", path: this.normalize(input), edits })).via, edits: edits.length }));
  }

  async respond(input: string, req: AgentRespond): Promise<RespondOutcome> {
    return this.session(async () => {
      const p = this.normalize(input);
      // a replace is positional: remember which text it was aimed at, in case it is delivered later
      const known = req.replace !== undefined ? this.local(p).markup : null;
      const was = known === null ? undefined : responseText(known, req.id.trim(), req.replace!);
      const r = await this.mutate({ kind: "respond", path: p, req: { ...req, ...(was !== undefined ? { was } : {}) } });
      return { via: r.via, action: r.action ?? (req.replace === undefined ? "added" : req.text.trim() ? "replaced" : "removed") };
    });
  }

  async create(input: string, content: string): Promise<Outcome> {
    return this.session(async () => ({ via: (await this.mutate({ kind: "create", path: this.normalize(input), content })).via }));
  }

  /**
   * Deliver held operations and refresh the local copies. The download runs outside the lock, so a
   * slow or silent network never stalls tool calls.
   */
  async sync(): Promise<void> {
    const have = await this.locked(async () => ((await this.drain()) === "ok" ? this.store.versions() : null));
    if (!have) return;
    const request: SyncRequest = { have };
    const r = await this.client.call<Ok<SyncReply>>(REMOTE_ROUTES.sync, request, 60_000);
    if (r.kind !== "reply") return;
    const reply = r.reply;
    if (!reply.ok) throw new Error(reply.error);
    await this.locked(async () => {
      const now = this.store.versions();
      this.store.vaultRoot = reply.vaultRoot;
      // a copy that a tool call replaced during the download is newer than what was downloaded
      for (const [p, note] of Object.entries(reply.changed)) if (now[p] === have[p]) this.store.put(p, note.markup, note.version);
      for (const p of reply.removed) if (now[p] === have[p]) this.store.remove(p);
    });
  }

  private locked<T>(fn: () => Promise<T>): Promise<T> {
    return withFileLock(this.store.dir, fn, { lockDir: path.join(this.store.dir, "lock"), staleLockMs: 90_000, lockTimeoutMs: 90_000 });
  }

  /** A tool call: locked, with any not-yet-reported failures attached to its result or error. */
  private session<T extends Outcome>(fn: () => Promise<T>): Promise<T> {
    return this.locked(async () => {
      try {
        const out = await fn();
        return { ...out, notices: [...(out.notices ?? []), ...this.failureNotices()] };
      } catch (e) {
        const notices = this.failureNotices();
        if (!notices.length) throw e;
        throw new ToolError([(e as Error).message, ...notices].join("\n\n"));
      }
    });
  }

  private failureNotices(): string[] {
    return this.store.takeFailures().map((f: Failed) =>
      `A change held while the notes computer was unreachable could NOT be applied and was dropped from the queue. ` +
      `Re-read the note and redo it if still wanted.\n${f.error}\n${JSON.stringify(f.op)}`);
  }

  /** Send held operations oldest first; stops at the first one that gets no usable answer. */
  private async drain(): Promise<Link> {
    for (const { file, item } of this.store.held()) {
      const r = await this.send({ id: item.id, op: item.op });
      if (r.kind !== "reply") return r.kind;
      if (r.reply.ok) { this.remember(item.op, r.reply.markup); this.store.delivered(file); }
      else this.store.failed(file, item, r.reply.error);
    }
    return "ok";
  }

  private send(request: OpRequest) {
    return this.client.call<{ result: OpResult; markup: string | null }>(REMOTE_ROUTES.op, request);
  }

  /** Only notes changed from this computer are kept here; reading one refreshes it but never adds one. */
  private remember(op: NoteOp, markup: string | null) {
    if (markup !== null && (op.kind !== "read" || this.store.get(op.path))) this.store.put(op.path, markup);
  }

  /** Deliver the backlog, then this operation. Offline is a normal answer; a refusal or a server error throws. */
  private async attempt(op: NoteOp, id: string): Promise<Attempt> {
    let link = await this.drain();
    if (link === "ok") {
      const r = await this.send({ id, op });
      if (r.kind === "reply") {
        if (!r.reply.ok) throw new ToolError(r.reply.error);
        this.remember(op, r.reply.markup);
        return { online: true, result: r.reply.result, markup: r.reply.markup };
      }
      link = r.kind;
    }
    if (link === "refused") throw new ToolError(REFUSED);
    return { online: false };
  }

  private async mutate(op: NoteOp): Promise<OpResult> {
    const id = crypto.randomUUID();
    const sent = await this.attempt(op, id);
    if (sent.online) return sent.result;
    applyOp(this.local(op.path).markup, op); // fail now, not at delivery
    this.store.hold(id, op);
    return { via: "held" };
  }

  /**
   * The note as it will be once everything held has been delivered (markup null: no copy here). A held change
   * that no longer fits the copy is left out; delivery will report it.
   */
  private local(p: string): { markup: string | null; applied: number } {
    let markup = this.store.get(p)?.markup ?? null, applied = 0;
    for (const { item } of this.store.held()) {
      if (item.op.path !== p) continue;
      try { markup = applyOp(markup, item.op); applied++; }
      catch (e) { if (!(e instanceof ToolError)) throw e; }
    }
    return { markup, applied };
  }

  /** One spelling per note, so copies and held operations are found again. The server does the real checks. */
  private normalize(input: string): string {
    let p = path.posix.normalize(normalizeNotePath(input));
    const root = this.store.vaultRoot;
    if (root && p.startsWith(root + "/")) p = p.slice(root.length + 1);
    if (p === ".." || p.startsWith("../")) throw new ToolError(`Path escapes the vault: "${input}"`);
    if (!p.toLowerCase().endsWith(".md")) throw new ToolError(`Not a Markdown note path: "${input}"`);
    return p;
  }
}
