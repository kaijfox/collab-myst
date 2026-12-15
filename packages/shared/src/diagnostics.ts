/** Pieces of the plugins' diagnostic dumps / issue reports that were identical in both plugins. Pure CM6; no Obsidian. */
import { syntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import type { Decoration, DecorationSet } from "@codemirror/view";

export interface NodeInfo { name: string; from: number; to: number; text: string }

/** Syntax nodes overlapping [from, to] (the Document root excluded), capped. */
export function syntaxNodesIn(st: EditorState, from: number, to: number, limit = 80, textLen = 60): NodeInfo[] {
  const out: NodeInfo[] = [];
  syntaxTree(st).iterate({
    from, to,
    enter: (n) => { if (n.name !== "Document" && out.length < limit) out.push({ name: n.name, from: n.from, to: n.to, text: st.sliceDoc(n.from, Math.min(n.to, n.from + textLen)) }); },
  });
  return out;
}

/** The node at `pos` and its ancestors, innermost first. */
export function nodeChainAt(st: EditorState, pos: number): NodeInfo[] {
  const out: NodeInfo[] = [];
  for (let n: any = syntaxTree(st).resolveInner(pos, 1); n; n = n.parent) out.push({ name: n.name, from: n.from, to: n.to, text: st.sliceDoc(n.from, Math.min(n.to, n.from + 60)) });
  return out;
}

/** What a decoration is, for humans: its class, a widget's text, or HIDDEN for a plain replace. */
export function describeDeco(d: Decoration, from: number, to: number): string {
  const spec: any = d.spec;
  return spec.class ?? (spec.widget ? `WIDGET:${spec.widget.text ?? ""}` : to > from ? "HIDDEN" : "line/other");
}

/** Decorations touching [from, to], described, capped. */
export function decorationsIn(set: DecorationSet, from: number, to: number, limit = 80): { from: number; to: number; kind: string }[] {
  const out: { from: number; to: number; kind: string }[] = [];
  for (const it = set.iter(); it.value; it.next()) {
    if (it.to >= from && it.from <= to && out.length < limit) out.push({ from: it.from, to: it.to, kind: describeDeco(it.value, it.from, it.to) });
  }
  return out;
}
