/**
 * The three note operations, routed:
 *   1. ask the plugin (it alone can see unsaved editor buffers)
 *        reply            -> done (applied through the editor as a transaction)
 *        not-open         -> use the file
 *        absent           -> Obsidian/plugin isn't running: use the file
 *        unresponsive     -> Obsidian may hold a dirty buffer: refuse, never write
 *   2. the file: the same pure core, written atomically (direct.ts)
 */
import { AgentComment, AgentEdit, AgentRespond, ROUTES } from "@shared/agent-protocol";
import { createFileNote, DirectOptions, editFileNote, readFileNote, respondFileNote } from "./direct";
import { PluginClient } from "./plugin-client";
import { sep } from "node:path";
import { NoteRef, resolveNote, ToolError } from "./vault";

export interface NotesDeps { vaultRoot: string; plugin: PluginClient; direct?: DirectOptions }
export type Via = "obsidian" | "file";

export class Notes {
  constructor(private d: NotesDeps) {}

  /**
   * Which plugin instances to ask, in order, with the path each understands: our vault's (vault-relative) when the
   * note is inside it; otherwise — a note outside the vault, or reached through a symlink — every other running
   * Obsidian window, by absolute path, since the note may be open there.
   */
  private targets(note: NoteRef): { vault: string; path: string }[] {
    const t: { vault: string; path: string }[] = [];
    if (note.rel !== null) t.push({ vault: this.d.vaultRoot, path: note.rel });
    if (!note.abs.startsWith(this.d.vaultRoot + sep)) {
      const abs = note.abs.replace(/\\/g, "/");
      for (const v of [this.d.vaultRoot, ...this.d.plugin.otherVaults()]) t.push({ vault: v, path: abs });
    }
    return t;
  }

  async read(path: string, view: "current" | "markup" = "current"): Promise<{ text: string; comments: AgentComment[]; via: Via }> {
    const note = resolveNote(this.d.vaultRoot, path);
    for (const t of this.targets(note)) {
      const r = await this.d.plugin.call(ROUTES.read, { path: t.path, view }, t.vault);
      if (r.kind === "unresponsive") throw unresponsive(r.detail, "read");
      if (r.kind === "reply") {
        if (r.reply.status === "ok") return { text: r.reply.text, comments: r.reply.comments ?? [], via: "obsidian" };
        if (r.reply.status === "error") throw new ToolError(r.reply.error);
      }
    }
    return { ...readFileNote(note.abs, view), via: "file" };
  }

  async edit(path: string, edits: AgentEdit[]): Promise<{ edits: number; via: Via }> {
    const note = resolveNote(this.d.vaultRoot, path);
    for (const t of this.targets(note)) {
      const r = await this.d.plugin.call(ROUTES.edit, { path: t.path, edits }, t.vault);
      if (r.kind === "unresponsive") throw unresponsive(r.detail, "edit");
      if (r.kind === "reply") {
        if (r.reply.status === "applied") return { edits: r.reply.edits, via: "obsidian" };
        if (r.reply.status === "error") throw new ToolError(`Edit ${(r.reply.index ?? 0) + 1} failed: ${r.reply.error}`);
      }
    }
    return { edits: await editFileNote(note.abs, edits, this.d.direct), via: "file" };
  }

  async respond(path: string, req: AgentRespond): Promise<{ action: "added" | "replaced" | "removed"; via: Via }> {
    const note = resolveNote(this.d.vaultRoot, path);
    for (const t of this.targets(note)) {
      const r = await this.d.plugin.call(ROUTES.respond, { path: t.path, ...req }, t.vault);
      if (r.kind === "unresponsive") throw unresponsive(r.detail, "edit");
      if (r.kind === "reply") {
        if (r.reply.status === "responded") return { action: r.reply.action, via: "obsidian" };
        if (r.reply.status === "error") throw new ToolError(r.reply.error);
      }
    }
    return { action: await respondFileNote(note.abs, req, this.d.direct), via: "file" };
  }

  /** New notes can't be open in an editor, so this never involves the plugin. */
  create(path: string, content: string) {
    createFileNote(resolveNote(this.d.vaultRoot, path).abs, content);
  }
}

/**
 * Obsidian answered the connection but not the request. We never fall back to the file here (the note may hold
 * unsaved edits). For an edit we also can't know whether a slow plugin applied it after we gave up.
 */
const unresponsive = (detail: string, op: "read" | "edit") =>
  new ToolError(`Obsidian is running but its wdiff plugin did not answer (${detail}). ` + (op === "edit"
    ? "The edit may or may not have been applied, and the file was not touched. Read the note again before retrying."
    : "The note may have unsaved edits, so the file was not read. Retry in a moment."));
