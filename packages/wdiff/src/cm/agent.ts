/**
 * Agent requests against a live editor: the CM adapter for core/agent-edit.ts.
 * Edits land as ONE transaction (one undo step) that bypasses the suggest filter — the core has already
 * produced the suggestion markup — and it is serialised with user input by CodeMirror itself, so an agent
 * edit can never interleave with a keystroke.
 */
import { ChangeSet, Transaction } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { agentEdit, AgentEdit, agentRead, AgentComment, agentRespond, AgentRespond } from "../core/agent-edit";
import { wdiffBypass } from "./filters";

export type EditorOutcome = { ok: true; edits: number } | { ok: false; error: string; index: number };

export const agentUserEvent = "wdiff.agent";

export function readEditor(view: EditorView, kind: "current" | "markup" = "current"): { text: string; comments: AgentComment[] } {
  const markup = view.state.doc.toString();
  return kind === "markup" ? { text: markup, comments: [] } : agentRead(markup);
}

export function editEditor(view: EditorView, edits: AgentEdit[]): EditorOutcome {
  const markup = view.state.doc.toString();
  const r = agentEdit(markup, edits);
  if (!r.ok) return r;
  // the core reports sequential changes (each against the previous result); compose them into one
  let cs = ChangeSet.empty(markup.length);
  for (const c of r.changes) cs = cs.compose(ChangeSet.of(c, cs.newLength));
  view.dispatch({ changes: cs, annotations: [wdiffBypass.of(true), Transaction.userEvent.of(agentUserEvent)] });
  return { ok: true, edits: edits.length };
}

export type RespondOutcome = { ok: true; action: "added" | "replaced" | "removed" } | { ok: false; error: string };

/** A response is written literally (no suggestion markup) as one transaction, like any agent edit. */
export function respondEditor(view: EditorView, req: AgentRespond): RespondOutcome {
  const r = agentRespond(view.state.doc.toString(), req);
  if (!r.ok) return r;
  view.dispatch({ changes: r.change, annotations: [wdiffBypass.of(true), Transaction.userEvent.of(agentUserEvent)] });
  return { ok: true, action: r.action };
}
