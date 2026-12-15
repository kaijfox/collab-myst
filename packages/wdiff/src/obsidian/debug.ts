import { EditorView } from "@codemirror/view";
import { language } from "@codemirror/language";
import { hiddenRanges, wdiffField, configFacet } from "../cm";
import { projectBase, projectCurrent } from "../core/model";
import { fallbacks } from "@shared/log";
import { decorationsIn, nodeChainAt, syntaxNodesIn } from "@shared/diagnostics";

/** One-shot dump of what the plugin sees at the cursor. Paste the JSON back into the chat. */
export function dumpState(view: EditorView, version: string, hook: object) {
  const st = view.state;
  const pos = st.selection.main.head;
  const line = st.doc.lineAt(pos);
  const field = st.field(wdiffField);

  const chain = nodeChainAt(st, pos);
  const lineNodes = syntaxNodesIn(st, line.from, line.to, Infinity, Infinity);
  const decos = decorationsIn(field.deco, line.from - 1, line.to + 1, Infinity);
  const text = st.doc.toString();
  return {
    plugin: `wdiff ${version}`,
    cursor: { pos, line: line.number, lineText: line.text, selection: st.selection.ranges.map((r) => [r.from, r.to]) },
    config: { ...st.facet(configFacet), onSuggestRefused: undefined },
    parser: { ...hook, languageName: (st.facet(language) as any)?.name ?? null },
    syntaxNodeChainAtCursor: chain,
    syntaxNodesOnLine: lineNodes,
    groups: field.groups.map((g) => ({ kind: g.kind, from: g.from, to: g.to, content: text.slice(g.contentFrom, g.contentTo).slice(0, 40) })),
    editGroups: field.edits.map((e, i) => ({ i, from: e.from, to: e.to, revealed: field.revealed.includes(i) })),
    decorationsNearCursorLine: decos,
    hiddenRanges: hiddenRanges(st).slice(0, 50),
    projections: { baseLength: projectBase(text).length, currentLength: projectCurrent(text).length, docLength: text.length },
    fallbacksTriggered: fallbacks,
  };
}
