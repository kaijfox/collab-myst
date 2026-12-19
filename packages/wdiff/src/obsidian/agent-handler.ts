/**
 * Request handling for the local agent API, with no HTTP and no Obsidian imports: given a way to find the
 * editor that holds a note, answer read/edit requests. The HTTP wrapper (agent-server.ts) and the tests both
 * drive this.
 */
import type { EditorView } from "@codemirror/view";
import { editEditor, readEditor, respondEditor } from "../cm/agent";
import { AgentReply, EditRequest, normalizeNotePath, ReadRequest, RespondRequest, ROUTES } from "@shared/agent-protocol";

export interface NoteBuffers {
  /** the editor holding this vault-relative note, or null when it is not open in one */
  find(path: string): EditorView | null;
}

const isStr = (x: unknown): x is string => typeof x === "string";

export function handleRead(buffers: NoteBuffers, req: Partial<ReadRequest>): AgentReply {
  if (!isStr(req.path)) return { status: "error", error: "`path` is required" };
  const view = buffers.find(normalizeNotePath(req.path));
  if (!view) return { status: "not-open" };
  return { status: "ok", ...readEditor(view, req.view === "markup" ? "markup" : "current") };
}

export function handleEdit(buffers: NoteBuffers, req: Partial<EditRequest>): AgentReply {
  if (!isStr(req.path)) return { status: "error", error: "`path` is required" };
  const edits = req.edits;
  if (!Array.isArray(edits) || !edits.every((e) => e && isStr(e.old) && isStr(e.new))) {
    return { status: "error", error: "`edits` must be a list of {old, new} strings" };
  }
  const view = buffers.find(normalizeNotePath(req.path));
  if (!view) return { status: "not-open" };
  const r = editEditor(view, edits);
  return r.ok ? { status: "applied", edits: r.edits } : { status: "error", error: r.error, index: r.index };
}

export function handleRespond(buffers: NoteBuffers, req: Partial<RespondRequest>): AgentReply {
  if (!isStr(req.path)) return { status: "error", error: "`path` is required" };
  if (!isStr(req.id) || !isStr(req.text)) return { status: "error", error: "`id` and `text` must be strings" };
  if (req.replace !== undefined && typeof req.replace !== "number") return { status: "error", error: "`replace` must be a number" };
  const view = buffers.find(normalizeNotePath(req.path));
  if (!view) return { status: "not-open" };
  const r = respondEditor(view, { id: req.id, text: req.text, replace: req.replace });
  return r.ok ? { status: "responded", action: r.action } : { status: "error", error: r.error };
}

export function handleAgent(buffers: NoteBuffers, route: typeof ROUTES.read | typeof ROUTES.edit | typeof ROUTES.respond, body: object): AgentReply {
  const handle = route === ROUTES.read ? handleRead : route === ROUTES.edit ? handleEdit : handleRespond;
  return handle(buffers, body);
}
