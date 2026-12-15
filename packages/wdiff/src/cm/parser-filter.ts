/** wdiff's LineFilter for stream-filter: hides deleted spans and all delimiters from the inner Markdown mode. */
import { Carry, closesWithin, copyCarry, noCarry, scanLine } from "../core/lexer";
import type { HiddenRun, LineFilter } from "@shared/stream-filter";

export const HIDDEN_STYLE = "wdiff-hidden";

interface WState { carry: Carry }

export const wdiffLineFilter: LineFilter<WState> = {
  init: () => ({ carry: noCarry() }),
  copy: (s) => ({ carry: copyCarry(s.carry) }),
  line(text, s, look) {
    const scan = scanLine(text, s.carry, (closer: string) => closesWithin(look, closer));
    s.carry = scan.carry;
    const hidden: HiddenRun[] = [];
    let anyVisible = false;
    for (const p of scan.pieces) {
      // comment delimiters and note bodies are invisible to Markdown; reference text stays
      const isHidden = p.delim !== undefined || p.cdelim !== undefined || p.note === true || p.mode === "del";
      if (!isHidden) { anyVisible = true; continue; }
      const last = hidden[hidden.length - 1];
      if (last && last.to === p.from) last.to = p.to;
      else hidden.push({ from: p.from, to: p.to, style: HIDDEN_STYLE });
    }
    return { hidden, skip: !anyVisible && (scan.carry.kind === "del" || scan.carry.note !== null) };
  },
};
