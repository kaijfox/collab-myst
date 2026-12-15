/**
 * Suggest-mode-OFF protection: edits must never corrupt hidden markup by accident.
 * Pure: takes the currently hidden ranges (from the view state) and returns an adjusted change.
 *  - a deletion that touches only hidden text (Backspace right after a hidden deletion) is
 *    redirected to the neighbouring visible character
 *  - boundaries that fall strictly inside a hidden range snap to its edge
 */
import type { Change } from "./model";
import { isHighSurrogate, isLowSurrogate } from "./unicode";

export type Range2 = [number, number];

export function guardEdit(text: string, hidden: Range2[], ch: Change, userEvent: string): Change | null {
  const inside = (x: number) => hidden.find(([a, b]) => a < x && x < b);
  const containing = hidden.find(([a, b]) => a <= ch.from && ch.to <= b);
  if (ch.insert === "" && ch.from < ch.to && containing) {
    const backward = userEvent.includes("backward"), forward = userEvent.includes("forward");
    if (backward) {
      let p = ch.from;
      for (;;) { const h = hidden.find(([a, b]) => a < p && p <= b); if (!h) break; p = h[0]; }
      if (p <= 0) return null;
      const lo = isLowSurrogate(text, p - 1) && p >= 2 ? p - 2 : p - 1;
      return { from: lo, to: p, insert: "" };
    }
    if (forward) {
      let p = ch.to;
      for (;;) { const h = hidden.find(([a, b]) => a <= p && p < b); if (!h) break; p = h[1]; }
      if (p >= text.length) return null;
      return { from: p, to: p + (isHighSurrogate(text, p) ? 2 : 1), insert: "" };
    }
    return null; // e.g. cut of purely hidden text: refuse
  }
  let { from, to } = ch;
  if (from === to) {
    const h = inside(from);
    if (h) from = to = from - h[0] < h[1] - from ? h[0] : h[1];
  } else {
    const a = inside(from), b = inside(to);
    if (a) from = a[0];
    if (b) to = b[1];
  }
  return from === ch.from && to === ch.to ? ch : { from, to, insert: ch.insert };
}
