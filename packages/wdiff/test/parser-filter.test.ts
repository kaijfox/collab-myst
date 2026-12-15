/**
 * Tests the stream-filter against the REAL @codemirror/language StreamLanguage and a MOCK
 * markdown-ish CM5-style mode. ASSUMPTION (labelled): Obsidian's HyperMD mode is a CM5 mode driven
 * by StreamLanguage exactly like this mock (verified by reading the 1.15.0 bundle, not by running it).
 */
import { describe, it, expect } from "vitest";
import { StreamLanguage } from "@codemirror/language";
import { runParser } from "./harness";
import { installFilter } from "@shared/stream-filter";
import { wdiffLineFilter } from "../src/cm/parser-filter";

/** mini HyperMD-ish mode: headings at line start, **strong**, ``` fences, per-line state */
function mockMode() {
  return {
    name: "mock",
    startState: () => ({ strong: false, fence: false, lines: 0 }),
    copyState: (s: any) => ({ ...s }),
    blankLine(s: any) { s.lines++; return null; },
    token(stream: any, s: any): string | null {
      if (stream.sol()) {
        s.lines++;
        if (stream.match(/^```/)) { s.fence = !s.fence; stream.skipToEnd(); return "formatting formatting-code-block"; }
        if (!s.fence && stream.match(/^#{1,6} /)) return "formatting formatting-header header line-HyperMD-header-1";
      }
      if (s.fence) { stream.skipToEnd(); return "comment"; }
      if (stream.match("**")) { s.strong = !s.strong; return "formatting formatting-strong strong"; }
      stream.eatWhile((c: string) => c !== "*");
      if (stream.pos === stream.start) stream.next();
      return s.strong ? "strong" : null;
    },
  };
}

function parse(doc: string, hook = true) {
  const parser: any = (StreamLanguage.define(mockMode() as any) as any).streamParser;
  if (hook) installFilter(parser, wdiffLineFilter, "test");
  const { toks } = runParser(parser, doc);
  // tokens with a style; hidden ones are labelled "wdiff-hidden"
  const nodes: [string, string][] = toks.filter((t) => t[1]).map((t) => [t[1]!.replace(/ /g, "_"), t[0]]);
  return { nodes, toks, parser };
}
const names = (doc: string, hook = true) => parse(doc, hook).nodes;

describe("stream-filter with wdiff (mock inner mode)", () => {
  it("no markup: transparent", () => {
    expect(names("a **b** c")).toEqual(names("a **b** c", false));
  });

  it("a deletion straddling bold delimiters: the deleted ** cannot open bold", () => {
    const doc = "foo {--**--}bar baz";
    const unhooked = names(doc, false).filter(([n]) => n === "strong").length;
    const hooked = names(doc).filter(([n]) => n === "strong" || n === "formatting_formatting-strong_strong").length;
    expect(unhooked).toBeGreaterThan(0);   // without the filter the hidden ** opens bold
    expect(hooked).toBe(0);                // with it, "bar baz" stays plain
  });

  it("only the *surviving* delimiter pairs: bold opener deleted, closer kept => literal", () => {
    const n = names("{--**--}foo**");
    // inner sees "foo**": one stray ** opens strong at the end, nothing before it is bold
    expect(n.filter(([nm]) => nm === "strong").length).toBe(0);
  });

  it("added heading marker at line start renders as a heading (delimiter hidden from the mode)", () => {
    const doc = "{++# Title++}";
    const n = names(doc);
    const fmt = n.find(([nm]) => nm.includes("formatting-header"));
    expect(fmt).toBeTruthy();
    expect(fmt![1]).toBe("# "); // the formatting token keeps its exact text; the leading hidden run is its own token
    expect(names(doc, false).find(([nm]) => nm.includes("formatting-header"))).toBeFalsy();
  });

  it("added code fence opener with closer: block detected through the markup", () => {
    const n = names("{++```\ncode\n```++}\nafter");
    expect(n.some(([nm]) => nm.includes("formatting-code-block"))).toBe(true);
  });

  it("added opening fence with no closing add: the fence still opens (new-document semantics)", () => {
    const n = names("{++```++}\nline\nline2");
    // inner sees ``` then two lines inside a fence => comment tokens
    expect(n.filter(([nm]) => nm === "comment").length).toBeGreaterThan(0);
  });

  it("multi-line deletion: lines fully inside a deletion are never shown to the inner mode", () => {
    const seen: string[] = [];
    const parser: any = (StreamLanguage.define(mockMode() as any) as any).streamParser;
    const origTok = parser.token;
    parser.token = (st: any, s: any) => { if (st.pos === 0) seen.push(st.string); return origTok(st, s); };
    installFilter(parser, wdiffLineFilter, "t");
    runParser(parser, "a\n{--b\nc\nd--}e\nf");
    // "b" opens on line 2 and the break is deleted: line 2 contributes nothing, 3 is fully hidden,
    // line 4 shows its visible tail "e"
    expect(seen).toEqual(["a", "e", "f"]);
  });

  it("fully-hidden-but-not-skipped line is seen as a blank line (accept => empty line)", () => {
    const parser: any = (StreamLanguage.define(mockMode() as any) as any).streamParser;
    let blanks = 0;
    const ob = parser.blankLine; parser.blankLine = (s: any, i: number) => { blanks++; return ob(s, i); };
    installFilter(parser, wdiffLineFilter, "t");
    runParser(parser, "a\n{--removed--}\nb");
    expect(blanks).toBe(1);
  });

  it("document that begins with a deletion and a fully-deleted document do not throw", () => {
    expect(() => names("{--gone--}rest")).not.toThrow();
    expect(() => names("{--everything\nis\ngone--}")).not.toThrow();
  });

  it("unclosed opener is literal for the inner mode too", () => {
    expect(names("{++ **x** no closer")).toEqual(names("{++ **x** no closer", false));
  });

  it("tokens land on SOURCE positions and tile the whole line (no gaps, no overlaps)", () => {
    const doc = "ab{--XYZ--}cd **e** {++f++}";
    const { toks } = parse(doc);
    expect(toks.map((t) => t[0]).join("")).toBe(doc);
    // hidden runs next to visible text never form a node of their own (they would split host spans)
    expect(toks.some((t) => t[1]?.includes("wdiff-hidden"))).toBe(false);
    expect(toks.find((t) => t[0].includes("{--XYZ--}"))).toBeTruthy();
  });

  it("a token that spans a hidden gap stays ONE token covering it", () => {
    const { toks } = parse("foo{--XX--}bar");
    expect(toks.map((t) => t[0])).toEqual(["foo{--XX--}bar"]);
  });

  it("hidden delimiters inside an inline-code span do not split the span's node", () => {
    for (const doc of ["`{++x++}`.", "`{--y--}`.", "a `b{--c--}d` e"]) {
      const { toks } = parse(doc);
      const styled = toks.filter((t) => t[1]);
      expect(toks.map((t) => t[0]).join("")).toBe(doc);
      expect(styled.some((t) => t[1] === "wdiff-hidden")).toBe(false);
    }
  });

  it("inner state carries across lines through copyState", () => {
    const { toks } = parse("**a\nb**\n{--x--}c");
    const strongs = toks.filter((t) => t[1] === "strong").map((t) => t[0]);
    expect(strongs).toEqual(["a", "b"]);
  });

  it("dispose restores the original parser behaviour", () => {
    const parser: any = (StreamLanguage.define(mockMode() as any) as any).streamParser;
    const h = installFilter(parser, wdiffLineFilter, "t");
    const state = parser.startState(2);        // a state created while active (as cached in parse trees)
    h.dispose();
    const { toks } = runParser(parser, "foo {--**--}bar");
    expect(toks.some((t) => t[1] === "strong")).toBe(true);
    expect(() => parser.copyState(state)).not.toThrow(); // old states stay usable after dispose
  });

  it("two filters compose (wdiff + another) without knowing about each other", () => {
    const parser: any = (StreamLanguage.define(mockMode() as any) as any).streamParser;
    // second filter hides the word "SECRET"
    const second = {
      init: () => null, copy: () => null,
      line(text: string) {
        const hidden = []; const re = /SECRET/g; let m;
        while ((m = re.exec(text))) hidden.push({ from: m.index, to: m.index + 6, style: "second-hidden" });
        return { hidden, skip: false };
      },
    };
    installFilter(parser, wdiffLineFilter, "wdiff");
    installFilter(parser, second as any, "second");
    const { toks } = runParser(parser, "a **b{--x--}SECRET** c");
    expect(toks.map((t) => t[0]).join("")).toBe("a **b{--x--}SECRET** c");
    expect(toks.filter((t) => t[1]?.includes("strong")).some((t) => t[0].includes("b"))).toBe(true);
  });
});

describe("comments in the parser filter", () => {
  it("a `**` inside a note cannot open bold; reference text stays visible to the mode", () => {
    const doc = "a {> 1. **x <} b {> 2: **y <} c **";
    const strongs = names(doc).filter(([n]) => n.includes("strong")).length;
    // the note's ** is hidden; the ref's ** is a real opener that the final ** closes
    expect(strongs).toBeGreaterThan(0);
    expect(names("a {> 1. **x <} b **c**").filter(([n]) => n === "strong").length).toBe(names("a b **c**", false).filter(([n]) => n === "strong").length);
  });
  it("multi-line note: inner lines are skipped, state carries", () => {
    const { toks } = parse("{> 1. one\n# two\nthree <}\n# real");
    const headers = toks.filter((t) => t[1] && t[1].includes("header"));
    expect(headers.length).toBe(1);
  });
  it("copyState deep-copies the reference stack", () => {
    const f = wdiffLineFilter, s = f.init();
    f.line("{> 1: a", s, () => "x <}");
    const c = f.copy(s);
    f.line("b <}", s, () => undefined);
    expect(c.carry.refs).toEqual(["1"]);
    expect(s.carry.refs).toEqual([]);
  });
});
