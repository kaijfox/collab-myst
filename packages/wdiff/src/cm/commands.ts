import { EditorView } from "@codemirror/view";
import { EditorSelection, Transaction } from "@codemirror/state";
import { wdiffField } from "./field";
import { wdiffBypass } from "./filters";
import { resolveChanges } from "../core/model";
import { addLabelChanges, canWrapReference, firstNoteWithId, nextCommentId, noteLineStart, referenceAt, removeCommentChanges, removeLabelChanges } from "../core/comments";
import { configFacet, refresh } from "./config";

/** Accept/reject the edit group at the cursor (or every group inside the selection / the whole doc). */
export function resolveAt(view: EditorView, mode: "accept" | "reject", scope: "cursor" | "all"): number {
  const st = view.state;
  const info = st.field(wdiffField);
  const text = st.doc.toString();
  let from = 0, to = text.length;
  if (scope === "cursor") {
    const sel = st.selection.main;
    if (!sel.empty) { from = sel.from; to = sel.to; }
    else {
      const eg = info.edits.find((e) => sel.from >= e.from && sel.from <= e.to);
      if (!eg) return 0;
      from = eg.from; to = eg.to;
    }
  }
  const changes = resolveChanges(text, info.groups, mode, from, to, info.comments);
  if (!changes.length) return 0;
  view.dispatch({
    changes,
    annotations: [wdiffBypass.of(true), Transaction.userEvent.of(`wdiff.${mode}`)],
  });
  return changes.length;
}

export function setSuggest(view: EditorView, on: boolean) {
  view.state.facet(configFacet).suggest = on;
  view.dispatch({ effects: refresh.of(null) });
}

/**
 * Add a comment. Selection → a reference `{> N: selected <}` with N (next free number) selected so it can be
 * retyped; no selection → a labelled free-standing note `{> N. | <}` (N = next free number) with the caret after the label. Literal (never a suggestion).
 * Returns "refused" when the selection would interleave with other comments' delimiters.
 */
export function addComment(view: EditorView): "reference" | "note" | "refused" {
  const st = view.state;
  const { comments } = st.field(wdiffField);
  const sel = st.selection.main;
  const annotations = [wdiffBypass.of(true), Transaction.userEvent.of("wdiff.comment")];
  if (sel.empty) {
    if (comments.some((c) => c.role !== "ref" && c.from < sel.from && sel.from < c.to)) return "refused"; // a note body is opaque
    const head = `{> ${nextCommentId(comments)}. `;
    view.dispatch({ changes: { from: sel.from, insert: `${head} <}` }, selection: EditorSelection.cursor(sel.from + head.length), annotations, scrollIntoView: true });
    return "note";
  }
  if (!canWrapReference(comments, sel.from, sel.to)) return "refused";
  const id = nextCommentId(comments);
  view.dispatch({
    changes: [{ from: sel.from, insert: `{> ${id}: ` }, { from: sel.to, insert: " <}" }],
    selection: EditorSelection.range(sel.from + 3, sel.from + 3 + id.length),
    annotations, scrollIntoView: true,
  });
  return "reference";
}

/** Remove the comment(s) at the cursor / in the selection: references are unwrapped (text stays), notes deleted. */
export function removeComment(view: EditorView): number {
  const st = view.state;
  const sel = st.selection.main;
  const changes = removeCommentChanges(st.field(wdiffField).comments, sel.from, sel.to);
  if (!changes.length) return 0;
  view.dispatch({ changes, annotations: [wdiffBypass.of(true), Transaction.userEvent.of("wdiff.uncomment")] });
  return changes.length;
}

const commentEvent = (name: string) => [wdiffBypass.of(true), Transaction.userEvent.of(`wdiff.${name}`)];

/**
 * From inside a referenced text: jump to the first note with the same id, or create one on its own line above the block
 * (right after the nearest blank line above the selection start, which stays) and put the caret in it.
 */
export function gotoOrCreateNote(view: EditorView): "went" | "created" | "no-reference" | "refused" {
  const st = view.state;
  const { comments } = st.field(wdiffField);
  const pos = st.selection.main.from;
  const ref = referenceAt(comments, pos);
  if (!ref) return "no-reference";
  const note = firstNoteWithId(comments, ref.id);
  if (note) {
    // end of the comment text; for a label-only note, one space further so typing reads "2. text"
    const empty = view.state.sliceDoc(note.headerTo, note.bodyTo).trim() === `${note.id}.`;
    view.dispatch({ selection: EditorSelection.cursor(note.bodyTo + (empty ? 1 : 0)), scrollIntoView: true, userEvent: "select" });
    return "went";
  }
  const at = noteLineStart(st.doc.toString(), comments, pos);
  if (at === null) return "refused";
  const head = `{> ${ref.id}. `;
  view.dispatch({
    changes: { from: at, insert: `${head} <}\n` },
    selection: EditorSelection.cursor(at + head.length),
    annotations: commentEvent("comment"), scrollIntoView: true,
  });
  return "created";
}

/** Give every unlabelled note touching the selection the same new number, selected (one typed label renames all). */
export function addLabel(view: EditorView): number {
  const sel = view.state.selection.main;
  const r = addLabelChanges(view.state.field(wdiffField).comments, sel.from, sel.to);
  if (!r) return 0;
  let shift = 0;
  const ranges = r.changes.map((c) => { const a = c.from + shift; shift += c.insert.length; return EditorSelection.range(a, a + r.id.length); });
  view.dispatch({ changes: r.changes, selection: EditorSelection.create(ranges), annotations: commentEvent("label") });
  return r.changes.length;
}

/** Strip the label from labelled notes touching the selection (a reference can't be unlabelled). */
export function removeLabel(view: EditorView): number {
  const sel = view.state.selection.main;
  const changes = removeLabelChanges(view.state.doc.toString(), view.state.field(wdiffField).comments, sel.from, sel.to);
  if (!changes.length) return 0;
  view.dispatch({ changes, annotations: commentEvent("unlabel") });
  return changes.length;
}
