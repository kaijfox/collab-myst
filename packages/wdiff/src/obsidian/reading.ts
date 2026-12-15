/**
 * Rendered-HTML pass for places the editor decorations don't reach: Reading view, and the widgets Live Preview
 * renders with the reading renderer (tables, callouts, embeds). It strips the markup from the rendered text:
 * delimiters and deletions vanish (or are struck through), additions get the same tint as in the editor.
 *
 * Works on the concatenated text of the element's text nodes, so a group may span inline elements
 * (`{++a **b** c++}`). Groups that span separate blocks (a multi-paragraph deletion) are not seen, because
 * Obsidian post-processes one block at a time.
 */
import { lexAll } from "../core/lexer";

type Op = { from: number; to: number; act: "remove" | "add" | "del" | "ref" | "note" | "resp" };

/** Overlapping ops → consecutive segments with the combined effect (remove wins). */
function segments(ops: Op[]): { from: number; to: number; remove: boolean; acts: Set<string> }[] {
  const cuts = [...new Set(ops.flatMap((o) => [o.from, o.to]))].sort((x, y) => x - y);
  const out = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const [a, b] = [cuts[i], cuts[i + 1]];
    const cover = ops.filter((o) => o.from <= a && b <= o.to);
    if (!cover.length) continue;
    out.push({ from: a, to: b, remove: cover.some((o) => o.act === "remove"), acts: new Set(cover.map((o) => o.act)) });
  }
  return out;
}

export function renderWdiff(root: HTMLElement, opts: { showDeletions: "hidden" | "strikethrough" }): number {
  const doc = root.ownerDocument;
  const nodes: { node: Text; start: number }[] = [];
  const walker = doc.createTreeWalker(root, 4 /* SHOW_TEXT */);
  let text = "";
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    nodes.push({ node: n as Text, start: text.length });
    text += (n as Text).data;
  }
  const { groups, comments } = lexAll(text);
  if (!groups.length && !comments.length) return 0;

  const ops: Op[] = [];
  for (const g of groups) {
    ops.push({ from: g.from, to: g.contentFrom, act: "remove" });
    ops.push({ from: g.contentFrom, to: g.contentTo, act: g.kind === "add" ? "add" : opts.showDeletions === "hidden" ? "remove" : "del" });
    ops.push({ from: g.contentTo, to: g.to, act: "remove" });
  }
  for (const c of comments) {
    ops.push({ from: c.from, to: c.headerTo, act: "remove" });
    ops.push({ from: c.headerTo, to: c.bodyTo, act: c.role });
    ops.push({ from: c.bodyTo, to: c.to, act: "remove" });
  }
  const segs = segments(ops);

  const touched: Node[] = [];
  for (const { node, start } of nodes) {
    const end = start + node.data.length;
    const mine = segs.filter((o) => o.to > start && o.from < end);
    if (!mine.length) continue;
    const frag = doc.createDocumentFragment();
    let pos = start;
    const plain = (to: number) => { if (to > pos) frag.append(node.data.slice(pos - start, to - start)); pos = Math.max(pos, to); };
    for (const o of mine) {
      const a = Math.max(o.from, start), b = Math.min(o.to, end);
      plain(a);
      if (o.remove) { pos = b; continue; }
      const cls = [o.acts.has("add") && "wdiff-add", o.acts.has("del") && "wdiff-del wdiff-del-inert", o.acts.has("ref") && "wdiff-ref", (o.acts.has("note") || o.acts.has("resp")) && "wdiff-note", o.acts.has("resp") && "wdiff-resp"].filter(Boolean).join(" ");
      const el = doc.createElement(o.acts.has("del") ? "del" : "span");
      el.className = cls;
      el.textContent = node.data.slice(a - start, b - start);
      frag.append(el); pos = b;
    }
    plain(end);
    const parent = node.parentNode!;
    node.replaceWith(frag);
    touched.push(parent);
  }
  // drop elements the removals emptied (e.g. a <strong> that only held a deletion)
  for (let el of touched as HTMLElement[]) {
    while (el && el !== root && el.childNodes.length === 0 && !/^(BR|HR|IMG|INPUT)$/.test(el.tagName)) {
      const up = el.parentElement!; el.remove(); el = up;
    }
  }
  return groups.length + comments.length;
}
