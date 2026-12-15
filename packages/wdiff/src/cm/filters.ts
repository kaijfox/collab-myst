/**
 * Transaction filter: thin adapter over core/suggest.ts and core/guard.ts.
 *  - suggest ON : ordinary edits become wdiff markup (one transaction => one undo step)
 *  - suggest OFF: edits can't corrupt hidden markup (guard)
 *  - edits inside a *revealed* group are literal in both modes (that's how you edit markup itself)
 */
import { Annotation, EditorSelection, EditorState, Transaction, TransactionSpec } from "@codemirror/state";
import { configFacet } from "./config";
import { hiddenRanges, wdiffField } from "./field";
import { suggestEdit } from "../core/suggest";
import { guardEdit } from "../core/guard";
import type { Change } from "../core/model";
import { responseBodies } from "../core/comments";

/** Annotation: apply this transaction verbatim (accept/reject commands) */
export const wdiffBypass = Annotation.define<boolean>();

function isUserEdit(tr: Transaction): boolean {
  return tr.isUserEvent("input") || tr.isUserEvent("delete") || tr.isUserEvent("move.drop");
}

export const wdiffFilter = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || tr.annotation(wdiffBypass) || !isUserEdit(tr)) return tr;
  if (tr.isUserEvent("input.type.compose")) return tr; // never rewrite mid-IME-composition (DOM would diverge)
  const st = tr.startState;
  const cfg = st.facet(configFacet);
  const info = st.field(wdiffField, false);
  if (!info) return tr;
  if (info.edits.length === 0 && info.comments.length === 0 && !cfg.suggest) return tr; // nothing hidden, nothing to guard

  const changes: Change[] = [];
  tr.changes.iterChanges((fromA, toA, _fb, _tb, ins) => changes.push({ from: fromA, to: toA, insert: ins.toString() }));
  const revealed: { from: number; to: number }[] = [...info.revealed.map((i) => info.edits[i]), ...info.revealedComments];
  const resp = responseBodies(info.comments); // a response is plain text: edits inside it are literal in both modes
  const literal = (c: Change) => resp.some(([a, b]) => c.from >= a && c.to <= b) || revealed.some((eg) =>
    c.from >= eg.from && c.to <= eg.to && !(c.from === c.to && (c.from === eg.from || c.from === eg.to)));
  if (changes.every(literal)) return tr;
  if (changes.some(literal)) return tr; // mixed multi-cursor edit: don't guess

  const userEvent = (tr.annotation(Transaction.userEvent) as string | undefined) ?? "input";
  const text = st.doc.toString();
  const keep = (extra: Partial<TransactionSpec>): TransactionSpec => ({
    effects: tr.effects, scrollIntoView: tr.scrollIntoView,
    annotations: [Transaction.userEvent.of(userEvent), Transaction.addToHistory.of(tr.annotation(Transaction.addToHistory) !== false), Transaction.remote.of(!!tr.annotation(Transaction.remote))],
    filter: false, ...extra,
  });

  if (cfg.suggest) {
    // keep the caret where the original edit put it (e.g. between auto-paired brackets)
    let caretOffset: number | undefined;
    const ns = tr.selection?.main; // only an explicit selection says where the caret should land
    if (ns && changes.length === 1 && ns.empty) {
      const rel = ns.head - tr.changes.mapPos(changes[0].from, -1);
      if (rel >= 0 && rel <= changes[0].insert.length) caretOffset = rel;
    }
    const r = suggestEdit(text, changes, userEvent, caretOffset);
    if (!r.ok) {
      console.warn("[wdiff] suggest mode refused an edit:", r.reason);
      cfg.onSuggestRefused?.(r.reason);
      return [];
    }
    if (!r.change) return []; // nothing to record
    return keep({ changes: r.change, selection: EditorSelection.cursor(r.caret) });
  }

  // suggest OFF: guard against hidden-markup corruption
  const hidden = hiddenRanges(st);
  // struck-through deletions are visible but inert: protect their text too
  if (cfg.showDeletions === "strikethrough") {
    for (const g of info.groups) if (g.kind === "del" && !revealed.some((e) => g.from >= e.from && g.to <= e.to)) hidden.push([g.contentFrom, g.contentTo]);
    hidden.sort((a, b) => a[0] - b[0]);
  }
  if (hidden.length === 0) return tr;
  const adjusted = changes.map((c) => guardEdit(text, hidden, c, userEvent));
  if (adjusted.some((a) => a === null)) return [];
  if (adjusted.every((a, i) => a!.from === changes[i].from && a!.to === changes[i].to)) return tr;
  const first = adjusted[0]!;
  return keep({
    changes: adjusted as Change[],
    selection: EditorSelection.cursor(first.from + first.insert.length),
  });
});
