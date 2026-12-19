/** A note operation as data, so it can be sent, held on disk and replayed. */
import { agentEdit, AgentEdit, agentRespond, AgentRespond } from "@wdiff-core/agent-edit";
import { ToolError } from "./note-path";
import type { NoteService, Outcome } from "./notes";

export type NoteOp =
  | { kind: "read"; path: string }
  | { kind: "edit"; path: string; edits: AgentEdit[] }
  | { kind: "respond"; path: string; req: AgentRespond }
  | { kind: "create"; path: string; content: string };

export type OpResult = Outcome & { action?: "added" | "replaced" | "removed" };

/** Carry out an operation on a live service. A read has no result of its own: the caller reads the markup. */
export async function runOp(service: NoteService, op: NoteOp): Promise<OpResult> {
  switch (op.kind) {
    case "read": return { via: (await service.read(op.path, "markup")).via };
    case "edit": return { via: (await service.edit(op.path, op.edits)).via };
    case "respond": { const { via, action } = await service.respond(op.path, op.req); return { via, action }; }
    case "create": return service.create(op.path, op.content);
  }
}

/** What the operation would make of `markup` (null: no such note). Same core as the live service. */
export function applyOp(markup: string | null, op: NoteOp): string {
  if (op.kind === "create") {
    if (markup !== null) throw new ToolError(`Note already exists: ${op.path} — use edit_note to change it.`);
    return op.content;
  }
  if (markup === null) throw new ToolError(`No copy of ${op.path} on this computer: only notes edited from here are kept.`);
  if (op.kind === "read") return markup;
  if (op.kind === "edit") {
    const r = agentEdit(markup, op.edits);
    if (!r.ok) throw new ToolError(`Edit ${r.index + 1} failed: ${r.error}`);
    return r.markup;
  }
  const r = agentRespond(markup, op.req);
  if (!r.ok) throw new ToolError(r.error);
  return r.markup;
}
