/**
 * Decoration layer. One StateField derives everything from (doc, selection, config):
 *   groups  = lexAll(doc)                          -- cached on doc change
 *   deco    = hidden spans + tint marks (selection-dependent reveal)
 *   hidden  = the replace-decorated ranges, also exposed as atomic ranges
 * A StateField (not a ViewPlugin) because replacing across line breaks is only allowed there.
 */
import { EditorState, Range, StateField } from "@codemirror/state";
import { Decoration, DecorationSet, EditorView, layer, RectangleMarker } from "@codemirror/view";
import { CommentSpan, editGroups, EditGroup, Group, lexAll } from "../core/lexer";
import { configFacet, refresh, WdiffConfig } from "./config";

export interface WdiffState {
  groups: Group[];
  edits: EditGroup[];
  comments: CommentSpan[];
  deco: DecorationSet;
  hidden: DecorationSet;
  /** indexes into `edits` that are currently revealed */
  revealed: number[];
  /** comments currently revealed (cursor on them) */
  revealedComments: CommentSpan[];
  /** body ranges of visible notes, painted as one block each by `noteBlockLayer` */
  noteBlocks: { from: number; to: number; active: boolean; resp?: boolean }[];
}

const hideDeco = Decoration.replace({});
const mk = (cls: string) => Decoration.mark({ class: cls });
const M = {
  delim: mk("wdiff-delim"), add: mk("wdiff-add"), del: mk("wdiff-del"), delInert: mk("wdiff-del wdiff-del-inert"),
  note: mk("wdiff-note"), noteOn: mk("wdiff-note wdiff-active"),
  resp: mk("wdiff-note wdiff-resp"), respOn: mk("wdiff-note wdiff-resp wdiff-active"),
};
const refMark = (id: string, on: boolean) => Decoration.mark({ class: on ? "wdiff-ref wdiff-active" : "wdiff-ref", attributes: { "data-wdiff-cid": id, title: id ? `Comment ${id}` : "" } });

/** Reveal rule (see docs/decisions.md D7): selection touches an edit group, except typing inside an addition. */
export function shouldReveal(eg: EditGroup, sel: readonly { from: number; to: number; empty: boolean }[], cfg: WdiffConfig): boolean {
  if (cfg.showAllMarkup) return true;
  return sel.some((r) => {
    if (r.empty) {
      if (r.from < eg.from || r.from > eg.to) return false;
      // collapsed cursor inside the *content* of an addition = typing flow: stay hidden
      return !eg.groups.some((g) => g.kind === "add" && r.from >= g.contentFrom && r.from <= g.contentTo);
    }
    return r.from <= eg.to && r.to >= eg.from; // any non-empty selection that touches
  });
}

/**
 * Comments reveal like edit groups (selection touches them); a reference reveals only when the selection touches its
 * delimiters, so that editing the middle of the referenced text stays an ordinary (suggestible) edit.
 */
export function commentRevealed(c: CommentSpan, sel: readonly { from: number; to: number }[], cfg: WdiffConfig): boolean {
  if (cfg.showAllMarkup) return true;
  const touches = (a: number, b: number) => sel.some((r) => r.from <= b && r.to >= a);
  return c.role !== "ref" ? touches(c.from, c.to) : touches(c.from, c.headerTo) || touches(c.bodyTo, c.to);
}

function compute(state: EditorState, groups: Group[], edits: EditGroup[], comments: CommentSpan[]): Pick<WdiffState, "deco" | "hidden" | "revealed" | "revealedComments" | "noteBlocks"> {
  const cfg = state.facet(configFacet);
  const sel = state.selection.ranges;
  const deco: Range<Decoration>[] = [];
  const hidden: Range<Decoration>[] = [];
  const revealed: number[] = [];
  const hide = (from: number, to: number) => { if (to > from) { const r = hideDeco.range(from, to); deco.push(r); hidden.push(r); } };
  edits.forEach((eg, i) => {
    const open = shouldReveal(eg, sel, cfg);
    if (open) revealed.push(i);
    for (const g of eg.groups) {
      const content = g.kind === "add" ? M.add : open || cfg.showDeletions === "hidden" ? M.del : M.delInert;
      if (open) {
        deco.push(M.delim.range(g.from, g.contentFrom));
        for (const [a, b] of tintRanges(state, g)) deco.push(content.range(a, b));
        deco.push(M.delim.range(g.contentTo, g.to));
      } else if (g.kind === "del" && cfg.showDeletions === "hidden") {
        hide(g.from, g.to);
      } else {
        hide(g.from, g.contentFrom);
        for (const [a, b] of tintRanges(state, g)) deco.push(content.range(a, b));
        hide(g.contentTo, g.to);
      }
    }
  });
  // comments (skipped when inside a hidden deletion: that range is replaced as a whole)
  const hiddenDel: [number, number][] = [];
  edits.forEach((eg, i) => { if (!revealed.includes(i)) for (const g of eg.groups) if (g.kind === "del" && cfg.showDeletions === "hidden") hiddenDel.push([g.from, g.to]); });
  const revealedComments: CommentSpan[] = [];
  const noteBlocks: WdiffState["noteBlocks"] = [];
  // ids of the comments the caret/selection is in: every comment and reference with such an id is highlighted
  const active = new Set<string>();
  for (const c of comments) if (c.id && sel.some((r) => r.from <= c.to && r.to >= c.from)) active.add(c.id);
  for (const c of comments) {
    if (hiddenDel.some(([a, b]) => c.from >= a && c.to <= b)) continue;
    const open = commentRevealed(c, sel, cfg);
    if (open) revealedComments.push(c);
    if (open) { deco.push(M.delim.range(c.from, c.headerTo)); deco.push(M.delim.range(c.bodyTo, c.to)); }
    else { hide(c.from, c.headerTo); hide(c.bodyTo, c.to); }
    const on = active.has(c.id);
    const body = c.role === "ref" ? refMark(c.id, on) : c.role === "resp" ? (on ? M.respOn : M.resp) : on ? M.noteOn : M.note;
    for (const [a, b] of lineRanges(state, c.headerTo, c.bodyTo)) deco.push(body.range(a, b));
    if (c.role !== "ref" && c.bodyTo > c.headerTo) noteBlocks.push({ from: c.headerTo, to: c.bodyTo, active: on, resp: c.role === "resp" });
  }
  return { deco: Decoration.set(deco, true), hidden: Decoration.set(hidden, true), revealed, revealedComments, noteBlocks };
}

/** Content ranges to tint: per line, without the indentation at a line start (a tinted tab before a nested bullet looks wrong). */
function tintRanges(state: EditorState, g: Group): [number, number][] { return lineRanges(state, g.contentFrom, g.contentTo); }
function lineRanges(state: EditorState, from: number, to: number): [number, number][] {
  const out: [number, number][] = [];
  if (to <= from) return out;
  const doc = state.doc;
  for (let n = doc.lineAt(from).number, last = doc.lineAt(to).number; n <= last; n++) {
    const line = doc.line(n);
    let a = Math.max(from, line.from);
    const b = Math.min(to, line.to);
    if (a === line.from) while (a < b && /[ \t]/.test(doc.sliceString(a, a + 1))) a++;
    if (b > a) out.push([a, b]);
  }
  return out;
}

export const wdiffField = StateField.define<WdiffState>({
  create(state) {
    const { groups, comments } = lexAll(state.doc.toString());
    const edits = editGroups(groups);
    return { groups, edits, comments, ...compute(state, groups, edits, comments) };
  },
  update(v, tr) {
    let { groups, edits, comments } = v;
    if (tr.docChanged) { ({ groups, comments } = lexAll(tr.newDoc.toString())); edits = editGroups(groups); }
    else if (!tr.selection && !tr.effects.some((e) => e.is(refresh))) return v;
    return { groups, edits, comments, ...compute(tr.state, groups, edits, comments) };
  },
  provide: (f) => [
    EditorView.decorations.from(f, (v) => v.deco),
    EditorView.atomicRanges.of((view) => view.state.field(f).hidden),
  ],
});

/**
 * Note backgrounds are drawn by a layer, not by the marks: inline backgrounds leave gaps between wrapped lines and
 * across newlines, so a multi-line note would read as separate pieces. Each note becomes one rectangle: the bounding box of
 * its text across all visual lines. Two notes stay apart because every rectangle is inset by a transparent border (see styles.css).
 */
function noteRects(view: EditorView, from: number, to: number, cls: string): RectangleMarker[] {
  from = Math.max(from, view.viewport.from); to = Math.min(to, view.viewport.to);
  // the visible text, not the spaces around it inside the delimiters (they would show as a left/right offset)
  const doc = view.state.doc;
  while (from < to && /\s/.test(doc.sliceString(from, from + 1))) from++;
  while (to > from && /\s/.test(doc.sliceString(to - 1, to))) to--;
  if (to <= from) return [];
  const range = document.createRange();
  try {
    const a = view.domAtPos(from), b = view.domAtPos(to);
    range.setStart(a.node, a.offset); range.setEnd(b.node, b.offset);
  } catch { return []; }
  const lh = view.defaultLineHeight;
  const raw = Array.from(range.getClientRects()).filter((r) => r.width > 0.5 && r.height > 0).sort((p, q) => p.top - q.top || p.left - q.left);
  // one box per visual line: rects whose vertical centres are within half a line belong together
  const lines: { l: number; r: number; mid: number }[] = [];
  for (const r of raw) {
    const mid = (r.top + r.bottom) / 2;
    const last = lines[lines.length - 1];
    if (last && Math.abs(mid - last.mid) < lh / 2) { last.l = Math.min(last.l, r.left); last.r = Math.max(last.r, r.right); }
    else lines.push({ l: r.left, r: r.right, mid });
  }
  const sb = view.scrollDOM.getBoundingClientRect(), sx = view.scaleX || 1, sy = view.scaleY || 1;
  const baseL = sb.left - view.scrollDOM.scrollLeft * sx, baseT = sb.top - view.scrollDOM.scrollTop * sy;
  // one rectangle for the whole note: from the leftmost text to the right edge of the text column, so every note is
  // a bar of the same width (no jagged right edge); a little shorter than the line box so neighbouring notes have air
  const lineEl = (view.domAtPos(from).node as Node).parentElement?.closest(".cm-line") as HTMLElement | null;
  let right = Math.max(...lines.map((x) => x.r));
  if (lineEl) right = Math.max(right, lineEl.getBoundingClientRect().right - parseFloat(getComputedStyle(lineEl).paddingRight || "0"));
  const l = Math.min(...lines.map((x) => x.l)) - 7, r = right + 4, half = lh * 0.46;
  const t = lines[0].mid - half, bt = lines[lines.length - 1].mid + half;
  return [new RectangleMarker(cls, (l - baseL) / sx, (t - baseT) / sy, (r - l) / sx, (bt - t) / sy)];
}
export const noteBlockLayer = layer({
  above: false,
  class: "wdiff-note-layer",
  update: (u) => u.docChanged || u.viewportChanged || u.geometryChanged || u.selectionSet
    || u.startState.field(wdiffField).noteBlocks !== u.state.field(wdiffField).noteBlocks,
  markers: (view) => view.state.field(wdiffField).noteBlocks.flatMap((n) =>
    noteRects(view, n.from, n.to, `wdiff-note-block${n.resp ? " wdiff-resp" : ""}${n.active ? " wdiff-active" : ""}`)),
});

/** Current hidden ranges (as plain pairs) for filters. */
export function hiddenRanges(state: EditorState): [number, number][] {
  const out: [number, number][] = [];
  const it = state.field(wdiffField).hidden.iter();
  while (it.value) { out.push([it.from, it.to]); it.next(); }
  return mergeAdjacent(out);
}
function mergeAdjacent(r: [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  for (const x of r) { const l = out[out.length - 1]; if (l && l[1] >= x[0]) l[1] = Math.max(l[1], x[1]); else out.push([x[0], x[1]]); }
  return out;
}
