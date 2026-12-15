import { StringStream } from "@codemirror/language";
import type { StreamParserLike } from "@shared/stream-filter";

export type Tok = [text: string, style: string | null, line: number];

/**
 * Drives a stream parser exactly like Obsidian 1.15's parseLine (read from the bundle):
 * blankLine() for empty lines; otherwise token() until eol, merging nothing.
 */
export function runParser(parser: StreamParserLike, doc: string): { toks: Tok[]; lineStyles: (string | null)[] } {
  const lines = doc.split("\n");
  let state = parser.startState(2);
  const toks: Tok[] = [];
  const lineStyles: (string | null)[] = [];
  lines.forEach((text, i) => {
    const look = (n: number) => lines[i + n] ?? "";
    if (text === "") {
      const r = parser.blankLine?.(state, 2);
      lineStyles.push(typeof r === "string" ? r : null);
      return;
    }
    const st: any = new StringStream(text, 4, 2, undefined as any);
    st.lookAhead = look; // Obsidian 1.15's StringStream carries lookAhead as an own property (read from its bundle)
    while (!st.eol()) {
      st.start = st.pos;
      let r: any = null, tries = 0;
      do { r = parser.token(st, state); } while (st.pos <= st.start && ++tries < 10);
      if (st.pos <= st.start) throw new Error("did not advance");
      toks.push([text.slice(st.start, st.pos), r, i]);
    }
    state = parser.copyState ? parser.copyState(state) : state; // like finishChunk
  });
  return { toks, lineStyles };
}
