/**
 * Comment helpers (pure). Comment markup is untouchable by *suggested* edits: reference headers/closers and
 * whole notes are "protected". An edit that would cut through them is split around them, so the text pieces get
 * suggestion marks and the markup passes through unchanged (never an unbalanced `{> 1:` or stray `<}`).
 */
import type { CommentSpan } from "./lexer";
import type { Change } from "./model";

export type Range2 = [number, number];

/** Sorted, merged ranges of comment markup: ref header, ref closer, whole notes. A response is protected from *suggestions* like a note; the agent's `respond` and the user's own typing inside it write literal text instead. */
export function protectedRanges(comments: CommentSpan[]): Range2[] {
  const r: Range2[] = [];
  for (const c of comments) {
    if (c.role !== "ref") r.push([c.from, c.to]);
    else { r.push([c.from, c.headerTo]); r.push([c.bodyTo, c.to]); }
  }
  r.sort((a, b) => a[0] - b[0]);
  const out: Range2[] = [];
  for (const x of r) { const l = out[out.length - 1]; if (l && x[0] <= l[1]) l[1] = Math.max(l[1], x[1]); else out.push([x[0], x[1]]); }
  return out;
}

/** A position strictly inside protected markup moves to the nearer edge. */
export function snapOutOfProtected(at: number, prot: Range2[]): number {
  const p = prot.find(([a, b]) => a < at && at < b);
  return p ? (at - p[0] <= p[1] - at ? p[0] : p[1]) : at;
}

/** Split a change so it never overlaps protected ranges. An insertion strictly inside one moves to its nearer edge. */
export function splitAroundProtected(ch: Change, prot: Range2[]): Change[] {
  const snap = (at: number) => snapOutOfProtected(at, prot);
  if (ch.from === ch.to) { const at = snap(ch.from); return [{ from: at, to: at, insert: ch.insert }]; }
  const pieces: Range2[] = [];
  let cur = ch.from;
  for (const [a, b] of prot) {
    if (b <= ch.from || a >= ch.to) continue;
    if (a > cur) pieces.push([cur, a]);
    cur = Math.max(cur, b);
  }
  if (cur < ch.to) pieces.push([cur, ch.to]);
  if (pieces.length === 0) {
    if (!ch.insert) return [];
    const at = snap(ch.from);
    return [{ from: at, to: at, insert: ch.insert }];
  }
  return pieces.map(([from, to], i) => ({ from, to, insert: i === 0 ? ch.insert : "" }));
}

/** Next free numeric id ("1" when there is none). */
export function nextCommentId(comments: CommentSpan[]): string {
  let max = 0;
  for (const c of comments) if (/^\d+$/.test(c.id)) max = Math.max(max, Number(c.id));
  return String(max + 1);
}

/**
 * Can a reference be wrapped around [from, to)? Every comment must be fully inside, fully outside, or (a reference
 * only) contain the selection within its body; anything else would interleave delimiters.
 */
export function canWrapReference(comments: CommentSpan[], from: number, to: number): boolean {
  return comments.every((c) => {
    if (c.to <= from || c.from >= to) return true;                       // outside
    if (c.from >= from && c.to <= to) return true;                       // inside
    return c.role === "ref" && from >= c.headerTo && to <= c.bodyTo;     // selection within its body
  });
}

/** Changes that remove the comments touching [from, to] (empty selection: the innermost comment around it). References are unwrapped (text kept); notes are deleted. */
export function removeCommentChanges(comments: CommentSpan[], from: number, to: number): Change[] {
  let hit = comments.filter((c) => c.from <= to && c.to >= from);
  if (from === to) {
    const inner = hit.filter((c) => c.from <= from && from <= c.to).sort((a, b) => (b.from - a.from) || (a.to - b.to))[0];
    hit = inner ? [inner] : [];
  }
  const out: Change[] = [];
  for (const c of hit) {
    if (c.role !== "ref") out.push({ from: c.from, to: c.to, insert: "" });
    else { out.push({ from: c.from, to: c.headerTo, insert: "" }); out.push({ from: c.bodyTo, to: c.to, insert: "" }); }
  }
  // nested notes inside a removed note's span would overlap: keep the outermost
  out.sort((a, b) => a.from - b.from || b.to - a.to);
  return out.filter((c, i) => !out.slice(0, i).some((p) => p.from <= c.from && c.to <= p.to));
}

/** The innermost reference containing `pos` (edges included). */
export function referenceAt(comments: CommentSpan[], pos: number): CommentSpan | undefined {
  return comments.filter((c) => c.role === "ref" && c.from <= pos && pos <= c.to).sort((a, b) => (a.to - a.from) - (b.to - b.from))[0];
}

/** The first note (document order) carrying `id`. */
export function firstNoteWithId(comments: CommentSpan[], id: string): CommentSpan | undefined {
  return comments.find((c) => c.role === "note" && c.id === id);
}

/**
 * Where a new note for text at `pos` goes: the start of the line right after the nearest blank line above `pos`'s line
 * (so the blank line stays and the note sits directly above the block), or the document start. null when that spot lies
 * inside another comment (a multi-line note is opaque; inserting there would split it).
 */
export function noteLineStart(text: string, comments: CommentSpan[], pos: number): number | null {
  let ls = text.lastIndexOf("\n", pos - 1) + 1;
  let at = 0;
  while (ls > 0) {
    const prevEnd = ls - 1;
    const prevStart = prevEnd === 0 ? 0 : text.lastIndexOf("\n", prevEnd - 1) + 1;
    if (/^\s*$/.test(text.slice(prevStart, prevEnd))) { at = ls; break; }
    ls = prevStart;
  }
  return comments.some((c) => c.from < at && at < c.to) ? null : at;
}

/** Notes without an id that overlap [from, to] (the selection, or a caret). */
export function unlabeledNotes(comments: CommentSpan[], from: number, to: number): CommentSpan[] {
  return comments.filter((c) => c.role === "note" && !c.id && c.from <= to && c.to >= from);
}

/** Changes giving each such note the same new id (inserted right after the opener). Returns the insertion points too. */
export function addLabelChanges(comments: CommentSpan[], from: number, to: number): { id: string; changes: Change[] } | null {
  const targets = unlabeledNotes(comments, from, to);
  if (!targets.length) return null;
  const id = nextCommentId(comments);
  return { id, changes: targets.map((c) => ({ from: c.headerTo, to: c.headerTo, insert: `${id}. ` })) };
}

/** Changes stripping `id.` (and the spaces after it) from labelled notes overlapping [from, to]. References can't lose their label. */
export function removeLabelChanges(text: string, comments: CommentSpan[], from: number, to: number): Change[] {
  const out: Change[] = [];
  for (const c of comments) {
    if (c.role !== "note" || !c.id || c.from > to || c.to < from) continue;
    const after = c.headerTo + c.id.length + 1;
    let end = after;
    while (end < c.bodyTo && (text[end] === " " || text[end] === "\t")) end++;
    out.push({ from: c.headerTo, to: end, insert: "" });
  }
  return out;
}

/** Does any comment, reference or response carry this id? (`respond` only answers existing threads.) */
export function threadExists(comments: CommentSpan[], id: string): boolean {
  return id !== "" && comments.some((c) => c.id === id);
}

/** The last element (document order, by end) of thread `id`, or undefined. */
export function lastInThread(comments: CommentSpan[], id: string): CommentSpan | undefined {
  return comments.filter((c) => c.id === id).sort((a, b) => a.to - b.to || a.from - b.from).pop();
}

/** Ranges strictly inside responses' bodies (user edits there are plain text, never suggestions). */
export function responseBodies(comments: CommentSpan[]): Range2[] {
  return comments.filter((c) => c.role === "resp").map((c): Range2 => [c.headerTo, c.bodyTo]);
}
