/**
 * The note operations, routed:
 *   1. ask the plugin (it alone can see unsaved editor buffers)
 *        reply            -> done (applied through the editor as a transaction)
 *        not-open         -> use the file
 *        absent           -> Obsidian/plugin isn't running: use the file
 *        unresponsive     -> Obsidian may hold a dirty buffer: refuse, never write
 *   2. the file: the same pure core, written atomically (note-files.ts)
 *
 * Used by the MCP for a vault on its own computer, and by the plugin's network server for remote agents.
 */
import { sep } from "node:path";
import { AgentComment, AgentEdit, AgentRespond, ROUTES } from "./agent-protocol";
import { createFileNote, DirectOptions, editFileNote, readFileNote, respondFileNote } from "./note-files";
import { NoteRef, resolveNote, ToolError } from "./note-path";
import type { PluginCall } from "./plugin-client";

/** How to reach the editors: over loopback (PluginClient) or directly inside the plugin. */
export interface EditorHost {
  call(route: typeof ROUTES.read | typeof ROUTES.edit | typeof ROUTES.respond, body: unknown, vault?: string): Promise<PluginCall>;
  /** vault roots of other running plugin instances */
  otherVaults(): string[];
}

/** Where an operation was carried out; "held" = the notes computer was unreachable and it is queued. */
export type Via = "obsidian" | "file" | "held";
/** `notices` are messages for the agent beyond the result itself. */
export interface Outcome { via: Via; notices?: string[] }
export type ReadOutcome = Outcome & { text: string; comments: AgentComment[] };
export type EditOutcome = Outcome & { edits: number };
export type RespondOutcome = Outcome & { action: "added" | "replaced" | "removed" };

export interface NoteService {
  read(path: string, view?: "current" | "markup"): Promise<ReadOutcome>;
  edit(path: string, edits: AgentEdit[]): Promise<EditOutcome>;
  respond(path: string, req: AgentRespond): Promise<RespondOutcome>;
  create(path: string, content: string): Promise<Outcome>;
}

export interface NotesDeps {
  vaultRoot: string;
  plugin: EditorHost;
  direct?: DirectOptions;
  /** false: files outside the vault are reachable only while open in Obsidian (default true) */
  outsideFiles?: boolean;
}

export class Notes implements NoteService {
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

  async read(path: string, view: "current" | "markup" = "current"): Promise<ReadOutcome> {
    const note = resolveNote(this.d.vaultRoot, path);
    for (const t of this.targets(note)) {
      const r = await this.d.plugin.call(ROUTES.read, { path: t.path, view }, t.vault);
      if (r.kind === "unresponsive") throw unresponsive(r.detail, "read");
      if (r.kind === "reply") {
        if (r.reply.status === "ok") return { text: r.reply.text, comments: r.reply.comments ?? [], via: "obsidian" };
        if (r.reply.status === "error") throw new ToolError(r.reply.error);
      }
    }
    return { ...readFileNote(this.file(note), view), via: "file" };
  }

  async edit(path: string, edits: AgentEdit[]): Promise<EditOutcome> {
    const note = resolveNote(this.d.vaultRoot, path);
    for (const t of this.targets(note)) {
      const r = await this.d.plugin.call(ROUTES.edit, { path: t.path, edits }, t.vault);
      if (r.kind === "unresponsive") throw unresponsive(r.detail, "edit");
      if (r.kind === "reply") {
        if (r.reply.status === "applied") return { edits: r.reply.edits, via: "obsidian" };
        if (r.reply.status === "error") throw new ToolError(`Edit ${(r.reply.index ?? 0) + 1} failed: ${r.reply.error}`);
      }
    }
    return { edits: await editFileNote(this.file(note), edits, this.d.direct), via: "file" };
  }

  async respond(path: string, req: AgentRespond): Promise<RespondOutcome> {
    const note = resolveNote(this.d.vaultRoot, path);
    for (const t of this.targets(note)) {
      const r = await this.d.plugin.call(ROUTES.respond, { path: t.path, ...req }, t.vault);
      if (r.kind === "unresponsive") throw unresponsive(r.detail, "edit");
      if (r.kind === "reply") {
        if (r.reply.status === "responded") return { action: r.reply.action, via: "obsidian" };
        if (r.reply.status === "error") throw new ToolError(r.reply.error);
      }
    }
    return { action: await respondFileNote(this.file(note), req, this.d.direct), via: "file" };
  }

  /** New notes can't be open in an editor, so this never involves the plugin. */
  async create(path: string, content: string): Promise<Outcome> {
    createFileNote(this.file(resolveNote(this.d.vaultRoot, path)), content);
    return { via: "file" };
  }

  /** The path to use for direct file access, if this router is allowed it. */
  private file(note: NoteRef): string {
    if (note.rel === null && this.d.outsideFiles === false) {
      throw new ToolError("That note is outside the vault and not open in Obsidian, so it can't be accessed remotely.");
    }
    return note.abs;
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
