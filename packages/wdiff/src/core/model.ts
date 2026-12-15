/**
 * Document model for wdiff markup.
 *
 * A document is a list of Items. `keep` text exists in both the base (original) and the
 * current (edited) version. A `group` is a change: `del` exists only in the base, `add` only
 * in the current. Canonical order inside a group is del-then-add, which is always valid
 * because dels/adds between two keeps can be reordered without changing either projection.
 *
 *   base    = concat(keep.text, group.del)
 *   current = concat(keep.text, group.add)
 */
import { CommentSpan, Group, Kind, lex, lexAll, OPEN, CLOSE } from "./lexer";
import { protectedRanges, snapOutOfProtected } from "./comments";
import { isHighSurrogate, isLowSurrogate } from "./unicode";

export type Item =
  | { t: "keep"; text: string }
  | { t: "group"; del: string; add: string; /** original markup, kept while untouched */ raw?: string };

export interface Change { from: number; to: number; insert: string }

/** Parse markup into items. Adjacent groups merge into one item (raw preserved). */
export function parse(markup: string, groups: Group[] = lex(markup)): Item[] {
  const items: Item[] = [];
  let pos = 0;
  let curGroup: Extract<Item, { t: "group" }> | null = null;
  let curEnd = -1, curStart = -1;
  const flush = () => {
    if (curGroup) { curGroup.raw = markup.slice(curStart, curEnd); items.push(curGroup); curGroup = null; }
  };
  for (const g of groups) {
    if (curGroup && g.from === curEnd) {
      // adjacent: extend
    } else {
      flush();
      if (g.from > pos) items.push({ t: "keep", text: markup.slice(pos, g.from) });
      curGroup = { t: "group", del: "", add: "" };
      curStart = g.from;
    }
    const content = markup.slice(g.contentFrom, g.contentTo);
    if (g.kind === "del") curGroup!.del += content; else curGroup!.add += content;
    curEnd = g.to;
    pos = g.to;
  }
  flush();
  if (pos < markup.length) items.push({ t: "keep", text: markup.slice(pos) });
  return items;
}

export function serializeGroup(del: string, add: string): string {
  return (del ? OPEN.del + del + CLOSE.del : "") + (add ? OPEN.add + add + CLOSE.add : "");
}

export function serialize(items: Item[]): string {
  let out = "";
  for (const it of items) out += it.t === "keep" ? it.text : it.raw ?? serializeGroup(it.del, it.add);
  return out;
}

export const baseOf = (items: Item[]) => items.map((i) => (i.t === "keep" ? i.text : i.del)).join("");
export const currentOf = (items: Item[]) => items.map((i) => (i.t === "keep" ? i.text : i.add)).join("");

/** Projections straight from markup text. */
export function projectBase(markup: string, groups: Group[] = lex(markup)): string {
  return project(markup, groups, "del");
}
export function projectCurrent(markup: string, groups: Group[] = lex(markup)): string {
  return project(markup, groups, "add");
}
function project(markup: string, groups: Group[], keepKind: Kind): string {
  let out = "", pos = 0;
  for (const g of groups) {
    out += markup.slice(pos, g.from);
    if (g.kind === keepKind) out += markup.slice(g.contentFrom, g.contentTo);
    pos = g.to;
  }
  return out + markup.slice(pos);
}

/* ---------- coordinate mapping between markup text and the current (visible) text ---------- */

/** Number of visible characters before markup offset `pos`. Hidden = delimiters and del content. */
export function markupToCurrent(groups: Group[], pos: number): number {
  let hidden = 0;
  for (const g of groups) {
    if (g.from >= pos) break;
    const hide = (a: number, b: number) => { hidden += Math.max(0, Math.min(b, pos) - a); };
    hide(g.from, g.contentFrom);
    if (g.kind === "del") hide(g.contentFrom, g.contentTo);
    hide(g.contentTo, g.to);
  }
  return pos - hidden;
}

/**
 * Markup offset for a current offset. Several markup offsets can map to one current offset
 * (hidden text lies between them): 'left' = right after the c-th visible char, 'right' = right
 * before the next visible char.
 */
export function currentToMarkup(markup: string, groups: Group[], c: number, bias: "left" | "right"): number {
  // walk markup, counting visible chars
  let visible = 0, pos = 0;
  const hiddenRanges: [number, number][] = [];
  for (const g of groups) {
    hiddenRanges.push([g.from, g.contentFrom]);
    if (g.kind === "del") hiddenRanges.push([g.contentFrom, g.contentTo]);
    hiddenRanges.push([g.contentTo, g.to]);
  }
  let left = -1;
  for (const [a, b] of hiddenRanges) {
    const run = a - pos; // visible chars in [pos, a)
    if (visible + run >= c) { left = pos + (c - visible); break; }
    visible += run;
    pos = b;
  }
  if (left < 0) left = pos + (c - visible);
  if (bias === "left") return Math.min(left, markup.length);
  let right = left;
  for (const [a, b] of hiddenRanges) if (a === right) right = b;
  return Math.min(right, markup.length);
}

/* ---------- the edit algebra ---------- */

const group = (del: string, add: string): Item => ({ t: "group", del, add });

/** Replace current[cf, ct) with `ins`, recording the change. Pure. */
export function applyEdit(items: Item[], cf: number, ct: number, ins: string): Item[] {
  // phase 1: deletion
  let out: Item[] = [];
  let pos = 0;
  for (const it of items) {
    if (it.t === "keep") {
      const s = pos, e = pos + it.text.length;
      pos = e;
      const a = Math.max(cf, s), b = Math.min(ct, e);
      if (a >= b) { out.push(it); continue; }
      if (a > s) out.push({ t: "keep", text: it.text.slice(0, a - s) });
      out.push(group(it.text.slice(a - s, b - s), ""));
      if (b < e) out.push({ t: "keep", text: it.text.slice(b - s) });
    } else {
      const s = pos, e = pos + it.add.length;
      pos = e;
      const a = Math.max(cf, s), b = Math.min(ct, e);
      if (a >= b) { out.push(it); continue; }
      out.push(group(it.del, it.add.slice(0, a - s) + it.add.slice(b - s)));
    }
  }
  out = normalize(out);
  // phase 2: insertion at cf
  if (ins) out = insertAt(out, cf, ins);
  return normalize(out);
}

function insertAt(items: Item[], c: number, ins: string): Item[] {
  let pos = 0;
  // an existing group touching c absorbs the insertion into its add
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const len = it.t === "keep" ? it.text.length : it.add.length;
    const s = pos, e = pos + len;
    pos = e;
    if (it.t === "group" && s <= c && c <= e) {
      const k = c - s;
      const next = group(it.del, it.add.slice(0, k) + ins + it.add.slice(k));
      return [...items.slice(0, i), next, ...items.slice(i + 1)];
    }
  }
  pos = 0;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it.t !== "keep") { pos += it.add.length; continue; } // (no group touches c: first loop)
    const s = pos, e = pos + it.text.length;
    pos = e;
    if (s < c && c < e) {
      return [
        ...items.slice(0, i),
        { t: "keep", text: it.text.slice(0, c - s) },
        group("", ins),
        { t: "keep", text: it.text.slice(c - s) },
        ...items.slice(i + 1),
      ];
    }
    if (c === e) return [...items.slice(0, i + 1), group("", ins), ...items.slice(i + 1)];
    if (c === s && i === 0) return [group("", ins), ...items];
  }
  return [...items, group("", ins)]; // empty doc
}

/** Merge adjacent groups/keeps, drop empty groups, cancel group(del == add). */
export function normalize(items: Item[]): Item[] {
  const out: Item[] = [];
  const push = (it: Item) => {
    const last = out[out.length - 1];
    if (it.t === "keep") {
      if (!it.text) return;
      if (last && last.t === "keep") out[out.length - 1] = { t: "keep", text: last.text + it.text };
      else out.push(it);
      return;
    }
    if (it.raw && !(last && last.t === "group")) { out.push(it); return; } // untouched markup stays verbatim
    if (it.del === "" && it.add === "") return;
    if (it.del !== "" && it.del === it.add) { push({ t: "keep", text: it.del }); return; }
    if (last && last.t === "group") {
      const merged = group(last.del + it.del, last.add + it.add);
      out.pop();
      // merging may itself create a cancelling group
      if (merged.t === "group" && merged.del !== "" && merged.del === merged.add) push({ t: "keep", text: merged.del });
      else out.push(merged);
      return;
    }
    out.push(it);
  };
  for (const it of items) push(it);
  // cancelling may have made two keeps/groups adjacent: one more sweep
  return out.length === items.length ? out : normalize(out);
}

/* ---------- accept / reject ---------- */

/**
 * Changes (in markup coordinates) that accept or reject the groups touching [from, to].
 * A non-empty range that covers only PART of a group's content resolves just that part: the rest stays a pending
 * group of the same kind (`{++ two words++}` with ` two ` selected → `two {++words++}` on accept). The range never
 * splits a character pair or a comment (its edges snap out of comment markup).
 * Accepting keeps the current text unchanged; rejecting keeps the base text unchanged.
 */
export function resolveChanges(markup: string, groups: Group[], mode: "accept" | "reject", from = 0, to = markup.length, comments?: CommentSpan[]): Change[] {
  const changes: Change[] = [];
  let prot: [number, number][] | undefined;
  for (const g of groups) {
    if (g.to < from || g.from > to) continue;
    const keepContent = (mode === "accept") === (g.kind === "add");
    let a = Math.max(from, g.contentFrom), b = Math.min(to, g.contentTo);
    if (from < to && a < b && !(a === g.contentFrom && b === g.contentTo)) {
      prot ??= protectedRanges(comments ?? lexAll(markup).comments);
      a = snapOutOfProtected(a, prot); b = snapOutOfProtected(b, prot);
      if (a > g.contentFrom && isLowSurrogate(markup, a)) a--;
      if (b < g.contentTo && isHighSurrogate(markup, b - 1)) b++;
      if (a >= b) continue; // the range only covered comment markup
      if (!(a === g.contentFrom && b === g.contentTo)) {
        const wrap = (s: string) => (s ? OPEN[g.kind] + s + CLOSE[g.kind] : "");
        const mid = keepContent ? markup.slice(a, b) : "";
        changes.push({ from: g.from, to: g.to, insert: wrap(markup.slice(g.contentFrom, a)) + mid + wrap(markup.slice(b, g.contentTo)) });
        continue;
      }
    }
    changes.push({ from: g.from, to: g.to, insert: keepContent ? markup.slice(g.contentFrom, g.contentTo) : "" });
  }
  return changes;
}

/** Strip complete markers from pasted text (accept form). Used for text inserted in suggest mode. */
export function flattenMarkers(text: string): string {
  return text.replace(/\{\+\+([\s\S]*?)\+\+\}/g, "$1").replace(/\{--[\s\S]*?--\}/g, "");
}
