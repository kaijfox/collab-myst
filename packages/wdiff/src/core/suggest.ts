/**
 * Suggest mode as a pure function: (markup, edit in markup coordinates) -> new markup.
 *
 * Pipeline (framework-free; the CM adapter only feeds changes in and applies the result):
 *   1. map markup offsets to offsets in the *current* (visible) text
 *   2. apply the edit algebra (model.applyEdit) on items
 *   3. serialize, then VERIFY the invariants; on any violation return ok:false so the
 *      adapter can refuse the edit instead of corrupting markup.
 */
import { lexAll } from "./lexer";
import { protectedRanges, splitAroundProtected } from "./comments";
import { isHighSurrogate, isLowSurrogate } from "./unicode";
import { parse, serialize, applyEdit, markupToCurrent, currentToMarkup, projectBase, projectCurrent, flattenMarkers, Change } from "./model";

export type SuggestResult =
  | { ok: true; markup: string; change: Change | null; caret: number }
  | { ok: false; reason: string };

export function suggestEdit(markup: string, changes: Change[], userEvent = "input", caretOffset?: number): SuggestResult {
  const { groups, comments } = lexAll(markup);
  // comment markup is never edited by a suggestion: split edits around it (see core/comments.ts)
  const prot = protectedRanges(comments);
  if (prot.length) changes = changes.flatMap((c) => splitAroundProtected(c, prot));
  const curText = projectCurrent(markup, groups);
  const curLen = curText.length;
  type CC = { cf: number; ct: number; ins: string };
  const ccs: CC[] = [];
  for (const ch of changes) {
    let cf = markupToCurrent(groups, ch.from), ct = markupToCurrent(groups, ch.to);
    const ins = flattenMarkers(ch.insert);
    if (cf === ct && ins === "") {
      if (ch.from === ch.to) continue; // true no-op
      // deletion that only touched hidden text (e.g. Backspace right after a hidden deletion):
      // redirect to the neighbouring visible character instead of destroying hidden markup.
      if (userEvent.includes("backward")) { if (cf === 0) continue; cf -= isLowSurrogate(curText, cf - 1) && cf >= 2 ? 2 : 1; }
      else if (userEvent.includes("forward")) { if (ct >= curLen) continue; ct += isHighSurrogate(curText, ct) ? 2 : 1; }
      else continue;
    }
    ccs.push({ cf, ct, ins });
  }
  if (ccs.length === 0) return { ok: true, markup, change: null, caret: -1 };
  ccs.sort((a, b) => b.cf - a.cf);

  let items = parse(markup, groups);
  let expected = projectCurrent(markup, groups);
  for (const c of ccs) {
    items = applyEdit(items, c.cf, c.ct, c.ins);
    expected = expected.slice(0, c.cf) + c.ins + expected.slice(c.ct);
  }
  const next = serialize(items);
  const g2 = lexAll(next).groups;
  if (projectBase(next, g2) !== projectBase(markup, groups)) return { ok: false, reason: "base text would change" };
  if (projectCurrent(next, g2) !== expected) return { ok: false, reason: "result would not round-trip (literal delimiter in typed text?)" };

  const low = ccs[ccs.length - 1];
  const bias = low.ins !== "" || userEvent.includes("backward") ? "left" : "right";
  const within = caretOffset !== undefined && ccs.length === 1 ? caretOffset : low.ins.length;
  const caret = currentToMarkup(next, g2, low.cf + within, bias);
  return { ok: true, markup: next, change: diffRange(markup, next), caret };
}

/** Smallest single replacement turning `a` into `b` (common prefix/suffix). */
export function diffRange(a: string, b: string): Change | null {
  if (a === b) return null;
  let s = 0;
  const max = Math.min(a.length, b.length);
  while (s < max && a.charCodeAt(s) === b.charCodeAt(s)) s++;
  let e = 0;
  while (e < max - s && a.charCodeAt(a.length - 1 - e) === b.charCodeAt(b.length - 1 - e)) e++;
  return { from: s, to: a.length - e, insert: b.slice(s, b.length - e) };
}
