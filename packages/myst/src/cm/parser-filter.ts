/** Hide MyST fence/option lines of Markdown-bodied directives from the Markdown mode so the body renders as Markdown. */
import type { LineFilter } from "@shared/stream-filter";
import { copyState, initialState, step, StepState } from "../core/scan";

export const mystLineFilter: LineFilter<StepState> = {
  init: initialState,
  copy: copyState,
  line(text, s) {
    const info = step(text, s);
    const hideLine = !!info.frame && info.frame.name !== null && info.frame.mdBody &&
      (info.role === "open" || info.role === "close" || info.role === "option");
    if (!hideLine || text.length === 0) return { hidden: [], skip: false };
    // `` ```{note} some content ``: only the fence prefix is hidden, the content is Markdown
    if (info.role === "open" && info.inline && info.prefixLen! < text.length)
      return { hidden: [{ from: 0, to: info.prefixLen!, style: "myst-hidden" }], skip: false };
    return { hidden: [{ from: 0, to: text.length, style: "myst-hidden" }], skip: true };
  },
};
