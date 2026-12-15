/**
 * stream-filter: make a CM6 StreamLanguage parse a *filtered view* of each line while its
 * tokens still land on SOURCE positions.
 *
 * Why: Obsidian's editor language is `StreamLanguage.define(CodeMirror.getMode({}, {name:"hypermd"}))`
 * (verified in the 1.15.0 bundle). It is a line-based CM5 mode, so the "wrap the Lezer Parser"
 * idea from the design conversation becomes "wrap the stream parser". A LineFilter says which
 * source ranges are hidden (e.g. `{--deleted--}` and delimiters); the inner mode only ever sees
 * the visible characters, and Obsidian's own Live Preview then renders them natively.
 *
 * UNDOCUMENTED-BEHAVIOUR SURFACE (everything fragile lives in this file):
 *  - `language.streamParser` exists on StreamLanguage instances (internal field)
 *  - the parser reads `streamParser.token/blankLine/startState/copyState` per call (so patching works)
 *  - StringStream's constructor signature differs between @codemirror/language versions, so the inner
 *    stream is made by cloning the outer stream (prototype + own fields) instead of calling it.
 */
import { fallback } from "./log";

export interface StreamParserLike {
  name?: string;
  startState(indentUnit: number): any;
  copyState?(s: any): any;
  token(stream: any, state: any): string | null;
  blankLine?(state: any, indentUnit: number): string | void | null;
  indent?(state: any, textAfter: string, ctx: any): number | null;
  [k: string]: any;
}

export interface HiddenRun { from: number; to: number; style: string }
export interface LinePlan {
  /** sorted, non-overlapping, within the line */
  hidden: HiddenRun[];
  /** the line break is hidden and nothing on the line is visible: the inner mode must not see this line at all */
  skip: boolean;
}
export interface LineFilter<S> {
  init(): S;
  copy(s: S): S;
  /** Called once per source line, in order (blank lines too, with ""). May mutate `s`. */
  line(text: string, s: S, look: (n: number) => string | undefined): LinePlan;
}

interface Seg { from: number; to: number; style?: string; fStart: number }
interface Plan { segs: Seg[]; pos: number; inner: any | null; started: boolean; lastStyle: string | null; firstStyle: string }

class WState {
  plan: Plan | null = null;
  constructor(public f: any, public inner: any) {}
}

const MARK = Symbol.for("obsidian-wdiff-myst.stream-filter");

export interface Installed { dispose(): void; readonly active: boolean }

/** Patch `parser` in place. Returns a handle that deactivates it (the wrappers stay, as pass-throughs). */
export function installFilter(parser: StreamParserLike, filter: LineFilter<any>, label = "filter"): Installed {
  const orig = {
    startState: parser.startState, copyState: parser.copyState, token: parser.token,
    blankLine: parser.blankLine, indent: parser.indent,
  };
  let active = true;
  const labels: string[] = ((parser as any)[MARK] ??= []);
  labels.push(label);

  const unwrap = (s: any) => (s instanceof WState && owns(s) ? s.inner : s);
  // a state belongs to us iff it was created by us
  const mine = new WeakSet<object>();
  const owns = (s: any) => mine.has(s);
  const mk = (f: any, inner: any) => { const w = new WState(f, inner); mine.add(w); return w; };

  const wStart = function (iu: number) {
    const inner = orig.startState.call(parser, iu);
    return active ? mk(filter.init(), inner) : inner;
  };
  const wCopy = function (s: any) {
    if (s instanceof WState && owns(s)) {
      const innerCopy = orig.copyState ? orig.copyState.call(parser, s.inner) : shallow(s.inner);
      return mk(filter.copy(s.f), innerCopy);
    }
    return orig.copyState ? orig.copyState.call(parser, s) : shallow(s);
  };
  const wBlank = function (s: any, iu: number) {
    if (!(s instanceof WState && owns(s))) return orig.blankLine ? orig.blankLine.call(parser, s, iu) : null;
    if (!active) return orig.blankLine ? orig.blankLine.call(parser, s.inner, iu) : null;
    const plan = filter.line("", s.f, () => undefined);
    if (plan.skip) return null;
    return orig.blankLine ? orig.blankLine.call(parser, s.inner, iu) : null;
  };
  const wIndent = orig.indent && function (s: any, t: string, c: any) {
    return orig.indent!.call(parser, unwrap(s), t, c);
  };
  const wToken = function (stream: any, s: any) {
    if (!(s instanceof WState && owns(s))) return orig.token.call(parser, stream, s);
    if (!active) return orig.token.call(parser, stream, s.inner);
    if (stream.pos === 0) s.plan = makePlan(stream, s, filter, orig, parser);
    else if (!s.plan) return orig.token.call(parser, stream, s.inner); // mid-line without a plan: don't guess
    return step(stream, s, s.plan!, orig, parser);
  };
  parser.startState = wStart; parser.copyState = wCopy; parser.blankLine = wBlank;
  if (wIndent) parser.indent = wIndent;
  parser.token = wToken;

  return {
    get active() { return active; },
    dispose() {
      // Never restore the originals: parse trees may still hold our states, and out-of-order disposal of
      // stacked filters would otherwise leave a half-removed chain. Deactivating makes every wrapper a
      // pass-through that unwraps its own states.
      if (!active) return;
      active = false;
      const l = (parser as any)[MARK] as string[]; const i = l.indexOf(label); if (i >= 0) l.splice(i, 1);
    },
  };
}

export function installedLabels(parser: StreamParserLike): string[] { return ((parser as any)[MARK] as string[]) ?? []; }

function shallow(o: any) {
  if (typeof o !== "object" || o === null) return o;
  const t: any = {};
  for (const k in o) t[k] = Array.isArray(o[k]) ? o[k].slice() : o[k];
  return t;
}

function makePlan(stream: any, s: WState, filter: LineFilter<any>, orig: any, parser: any): Plan {
  const text: string = stream.string;
  if (typeof stream.lookAhead !== "function") fallback("stream has no lookAhead(): groups/blocks that need lookahead (multi-line {++ ++}/{-- --} openers) are treated as literal by the parser filter");
  const look = (n: number) => (stream.lookAhead ? stream.lookAhead(n) : undefined);
  const lp = filter.line(text, s.f, look);
  const segs: Seg[] = [];
  let pos = 0, f = 0;
  const vis = (to: number) => { if (to > pos) { segs.push({ from: pos, to, fStart: f }); f += to - pos; } };
  for (const h of lp.hidden.filter((x) => x.to > x.from)) {
    vis(h.from);
    segs.push({ from: h.from, to: h.to, style: h.style, fStart: f });
    pos = h.to;
  }
  vis(text.length);
  const plan: Plan = { segs, pos: 0, inner: null, started: false, lastStyle: null, firstStyle: "" };
  const visibleText = segs.filter((x) => !x.style).map((x) => text.slice(x.from, x.to)).join("");
  if (lp.skip) {
    plan.segs = [{ from: 0, to: text.length, fStart: 0, style: lp.hidden[0]?.style ?? "hidden" }];
    return plan;
  }
  if (visibleText === "") {
    // line has hidden content only: the inner mode sees a blank line (once)
    const r = orig.blankLine ? orig.blankLine.call(parser, s.inner, stream.indentUnit) : null;
    if (typeof r === "string") plan.firstStyle = r;
    return plan;
  }
  plan.inner = cloneStream(stream, visibleText);
  return plan;
}

function cloneStream(outer: any, text: string) {
  const c = Object.assign(Object.create(Object.getPrototypeOf(outer)), outer);
  c.string = text; c.pos = 0; c.start = 0; c.lineStart = 0; c.lastColumnPos = 0; c.lastColumnValue = 0;
  return c;
}

/**
 * Emit the next token in SOURCE coordinates. Hidden runs never get a style of their own when the inner
 * mode has produced a token next to them: they adopt that token's style, so the host's syntax tree stays
 * ONE contiguous node (e.g. an inline-code span with a hidden `{++` inside it). A separate "hidden" node in
 * the middle would split the span, and Obsidian's Live Preview (which reveals/hides formatting per node and
 * decides "cursor is in this span" from node ranges) would then treat the fragments as unrelated.
 *  - hidden run inside an inner token  -> covered by that token
 *  - hidden run after a token          -> continues the previous token's style
 *  - hidden run at the start of a line -> its own token (a line start cannot be inside a host span, and the
 *    first token's text must stay exactly "- " / "# " for Live Preview)
 *  - line with nothing visible         -> style of the hidden run itself (nothing to attach to)
 */
function step(stream: any, s: WState, plan: Plan, orig: any, parser: any): string | null {
  const seg = plan.segs.find((x) => x.from <= plan.pos && plan.pos < x.to)!;
  let out: { from: number; to: number; style: string | null };
  if (seg.style && (!plan.inner || plan.started)) {
    out = { from: plan.pos, to: seg.to, style: plan.inner ? plan.lastStyle : seg.style };
  } else if (seg.style) {
    // hidden run at the very start of the line: its own token. Merging it into the first token would change that
    // token's text (e.g. "{++- " instead of "- "), and Live Preview recognises list bullets / heading marks by it.
    out = { from: plan.pos, to: seg.to, style: seg.style };
  } else {
    const inner = plan.inner!;
    inner.start = inner.pos;
    let r: string | null = null, tries = 0;
    do { r = orig.token.call(parser, inner, s.inner); } while (inner.pos <= inner.start && ++tries < 10);
    if (inner.pos <= inner.start) throw new Error("stream-filter: inner mode failed to advance");
    out = { from: plan.pos, to: sourceEnd(plan, inner.pos), style: r };
    plan.started = true; plan.lastStyle = r;
  }
  if (plan.firstStyle && out.style !== null) { out = { ...out, style: out.style + " " + plan.firstStyle }; plan.firstStyle = ""; }
  else if (plan.firstStyle) { out = { ...out, style: plan.firstStyle }; plan.firstStyle = ""; }
  plan.pos = out.to;
  stream.pos = out.to;
  if (plan.pos >= stream.string.length) { s.plan = null; }
  return out.style;
}

/** Source offset just past the visible character at filtered offset b-1. */
function sourceEnd(plan: Plan, b: number): number {
  for (const sg of plan.segs) {
    if (sg.style) continue;
    if (b > sg.fStart && b <= sg.fStart + (sg.to - sg.from)) return sg.from + (b - sg.fStart);
  }
  throw new Error("stream-filter: token end outside visible text");
}
