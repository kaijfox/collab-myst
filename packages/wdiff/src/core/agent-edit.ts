/**
 * Agent edits as a pure function: anchored search/replace against the *current* (visible) text,
 * recorded as wdiff markup by the same suggest-mode pipeline the editor uses (core/suggest.ts).
 *
 * Dependency-free on purpose: the Obsidian plugin applies the returned `changes` as one editor
 * transaction; the MCP server applies `markup` to the file. Both get the same result by construction.
 *
 *   read:  readProjection(markup)            -> the clean text an agent should reason about
 *   edit:  agentEdit(markup, [{old, new}])   -> new markup + sequential changes, or a precise error
 *
 * Anchors behave like Claude Code's own Edit tool: `old` must occur exactly once in the current text
 * (deleted text is invisible, so it can't be matched), otherwise the call fails and the agent re-reads.
 */
import { CommentSpan, Group, lexAll } from "./lexer";
import { lastInThread, protectedRanges, Range2, threadExists } from "./comments";
import { Change, flattenMarkers } from "./model";
import { isHighSurrogate, isLowSurrogate } from "./unicode";
import { suggestEdit } from "./suggest";

export interface AgentEdit { old: string; new: string }

export type AgentEditResult =
  | { ok: true; markup: string; /** each relative to the document after the previous one */ changes: Change[] }
  | { ok: false; error: string; /** index of the failing edit */ index: number };

/**
 * What an agent sees: the text with every change applied and ALL markup hidden — including comments, which come
 * back separately (read-only). The agent therefore never sees comment syntax and can't think it may edit it.
 */
export interface AgentComment {
  id?: string;
  /** comment texts (notes); omitted when empty */
  comments?: string[];
  /** responses already written in this thread (`{> id! … <}`); the agent may add to, rewrite or remove them with `respond` */
  responses?: string[];
  /** the text(s) the comments refer to; omitted when empty */
  references?: string[];
  /** for comments without a reference: the surrounding text, the comment marked ‹…› */
  near?: string;
}
export interface AgentRead { text: string; comments: AgentComment[] }

/** Markup ranges invisible to an agent: add/del delimiters, deleted text, comment markup, responses. Sorted, merged. */
function hiddenRanges(groups: Group[], comments: CommentSpan[]): Range2[] {
  const r: Range2[] = [];
  for (const g of groups) {
    r.push([g.from, g.contentFrom]);
    if (g.kind === "del") r.push([g.contentFrom, g.contentTo]);
    r.push([g.contentTo, g.to]);
  }
  r.push(...protectedRanges(comments));
  r.sort((a, b) => a[0] - b[0]);
  const out: Range2[] = [];
  for (const x of r) { const l = out[out.length - 1]; if (l && x[0] <= l[1]) l[1] = Math.max(l[1], x[1]); else out.push([x[0], x[1]]); }
  return out;
}

/** Visible text of markup[a, b). */
function visibleSlice(markup: string, hidden: Range2[], a = 0, b = markup.length): string {
  let out = "", pos = a;
  for (const [h0, h1] of hidden) {
    if (h1 <= pos) continue;
    if (h0 >= b) break;
    if (h0 > pos) out += markup.slice(pos, h0);
    pos = Math.max(pos, h1);
  }
  return pos < b ? out + markup.slice(pos, b) : out;
}

/** Markup offset of visible offset `c`: 'left' = right after the c-th visible char, 'right' = right before the next one. */
function visibleToMarkup(hidden: Range2[], c: number, bias: "left" | "right", len: number): number {
  let visible = 0, pos = 0, left = -1;
  for (const [a, b] of hidden) {
    const run = a - pos;
    if (visible + run >= c) { left = pos + (c - visible); break; }
    visible += run;
    pos = b;
  }
  if (left < 0) left = pos + (c - visible);
  if (bias === "left") return Math.min(left, len);
  let right = left;
  for (const [a, b] of hidden) if (a === right) right = b;
  return Math.min(right, len);
}

export function agentRead(markup: string): AgentRead {
  const { groups, comments } = lexAll(markup);
  const hidden = hiddenRanges(groups, comments);
  const text = visibleSlice(markup, hidden);
  type Entry = Required<Pick<AgentComment, "comments" | "references" | "responses">> & Pick<AgentComment, "id" | "near">;
  const byId = new Map<string, Entry>();
  const out: Entry[] = [];
  const dels = groups.filter((g) => g.kind === "del");
  for (const c of comments) {
    if (dels.some((g) => c.from >= g.contentFrom && c.to <= g.contentTo)) continue; // inside a deletion: gone
    let e = c.id ? byId.get(c.id) : undefined;
    if (!e) { e = { ...(c.id ? { id: c.id } : {}), comments: [], responses: [], references: [] }; out.push(e); if (c.id) byId.set(c.id, e); }
    if (c.role === "ref") e.references.push(visibleSlice(markup, hidden, c.headerTo, c.bodyTo));
    else {
      const body = commentBody(markup, c);
      (c.role === "resp" ? e.responses : e.comments).push(body);
      if (!e.near && e.references.length === 0) {
        const before = visibleSlice(markup, hidden, 0, c.from).slice(-60).replace(/\s+/g, " ");
        const after = visibleSlice(markup, hidden, c.to, markup.length).slice(0, 60).replace(/\s+/g, " ");
        e.near = `${before}‹${body}›${after}`.trim();
      }
    }
  }
  // a note that gained a reference later in the document needs no `near`
  const clean = out.map((e): AgentComment => ({
    ...(e.id ? { id: e.id } : {}),
    ...(e.comments.length ? { comments: e.comments } : {}),
    ...(e.responses.length ? { responses: e.responses } : {}),
    ...(e.references.length ? { references: e.references } : e.near ? { near: e.near } : {}),
  }));
  return { text, comments: clean };
}

export const readProjection = (markup: string): string => agentRead(markup).text;

/** A note's or response's text, without its `id.` / `id!` label. */
function commentBody(markup: string, c: CommentSpan): string {
  const body = markup.slice(c.headerTo, c.bodyTo).trim();
  const label = c.id ? c.id + (c.role === "resp" ? "!" : ".") : "";
  return label && body.startsWith(label) ? body.slice(label.length).trim() : body;
}

/** The text of the nth (1-based) response of thread `id`, as `agentRead` reports it. */
export function responseText(markup: string, id: string, n: number): string | undefined {
  return agentRead(markup).comments.find((c) => c.id === id)?.responses?.[n - 1];
}

/** Occurrences of `needle` in `hay` (non-overlapping, counting stops at `cap`). */
function occurrences(hay: string, needle: string, cap = 3): number[] {
  const out: number[] = [];
  for (let i = hay.indexOf(needle); i >= 0 && out.length < cap; i = hay.indexOf(needle, i + needle.length)) out.push(i);
  return out;
}

/**
 * Shrink a replacement to the part that actually differs, so the suggestion marks `{--slow--}{++quick++}`
 * rather than the whole anchor. Trimming snaps to word boundaries (never inside a word; punctuation and spaces are
 * boundaries, so `fox.`→`wolf.` changes only the word and the full stop stays put).
 */
const wordChar = (t: string, i: number) => i >= 0 && i < t.length && (isHighSurrogate(t, i) || isLowSurrogate(t, i) || /[\p{L}\p{N}_]/u.test(t[i]));
/** Is the split point `i` between two word characters (i.e. inside a word)? Punctuation and spaces are boundaries. */
const insideWord = (t: string, i: number) => wordChar(t, i - 1) && wordChar(t, i);

export function minimalReplacement(old: string, neu: string, at: number): { from: number; to: number; insert: string } {
  const max = Math.min(old.length, neu.length);
  let p = 0;
  while (p < max && old[p] === neu[p]) p++;
  let s = 0;
  while (s < max - p && old[old.length - 1 - s] === neu[neu.length - 1 - s]) s++;
  // a pure insertion or deletion needs no snapping: the common parts already cover one side entirely
  if (p + s < old.length && p + s < neu.length) {
    while (p > 0 && (insideWord(old, p) || insideWord(neu, p))) p--; // back to a word boundary in the common prefix
    while (s > 0 && (insideWord(old, old.length - s) || insideWord(neu, neu.length - s))) s--; // and in the common suffix
  }
  return { from: at + p, to: at + old.length - s, insert: neu.slice(p, neu.length - s) };
}

const TOKEN = /[\p{L}\p{N}_]+|\s+|[^\p{L}\p{N}_\s]/gu;
const tokens = (s: string) => { const out: { t: string; at: number }[] = []; for (const m of s.matchAll(TOKEN)) out.push({ t: m[0], at: m.index! }); return out; };

/**
 * minimalReplacement, then a token-level diff of what is left in the middle, so that anchors survive a rewrite:
 * only matches that matter are kept — punctuation/markup tokens (`,` `**` `](` …) and words inside `anchors`
 * (visible ranges of referenced text). Other words are not matched (a rewrite stays one block, no confetti).
 * Result: ordered, non-overlapping replacements in visible coordinates; applying them gives exactly `neu`.
 */
export function replacements(old: string, neu: string, at: number, anchors: Range2[] = []): { from: number; to: number; insert: string }[] {
  const r = minimalReplacement(old, neu, at);
  const oldMid = old.slice(r.from - at, r.to - at), newMid = r.insert;
  if (!oldMid || !newMid) return [r];
  const ot = tokens(oldMid), nt = tokens(newMid);
  if (ot.length * nt.length > 40_000) return [r];
  const base = r.from;
  const inAnchor = (pos: number) => anchors.some(([a, b]) => a <= pos && pos < b);
  const keep = (i: number) => !/^\s/.test(ot[i].t) && (!/^[\p{L}\p{N}_]/u.test(ot[i].t) || inAnchor(base + ot[i].at));
  // LCS over eligible equal tokens
  const n = ot.length, m = nt.length;
  const L: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
    L[i][j] = ot[i].t === nt[j].t && keep(i) ? 1 + L[i + 1][j + 1] : Math.max(L[i + 1][j], L[i][j + 1]);
  if (L[0][0] === 0) return [r];
  const matches: [number, number][] = [];
  for (let i = 0, j = 0; i < n && j < m;) {
    if (ot[i].t === nt[j].t && keep(i) && L[i][j] === 1 + L[i + 1][j + 1]) { matches.push([i, j]); i++; j++; }
    else if (L[i + 1][j] >= L[i][j + 1]) i++;
    else j++;
  }
  const out: { from: number; to: number; insert: string }[] = [];
  let oi = 0, nj = 0; // char offsets of the end of the previous match in oldMid/newMid
  const gap = (oEnd: number, nEnd: number) => {
    let oa = oi, na = nj, ob = oEnd, nb = nEnd;
    // whitespace both sides share at the edges of a gap is not part of the change
    while (oa < ob && na < nb && /\s/.test(oldMid[oa]) && oldMid[oa] === newMid[na]) { oa++; na++; }
    while (oa < ob && na < nb && /\s/.test(oldMid[ob - 1]) && oldMid[ob - 1] === newMid[nb - 1]) { ob--; nb--; }
    if (ob > oa || nb > na) out.push({ from: base + oa, to: base + ob, insert: newMid.slice(na, nb) });
  };
  for (const [i, j] of matches) {
    gap(ot[i].at, nt[j].at);
    oi = ot[i].at + ot[i].t.length; nj = nt[j].at + nt[j].t.length;
  }
  gap(oldMid.length, newMid.length);
  return out;
}

/**
 * Apply edits in order, each against the result of the previous (so later anchors may refer to text
 * an earlier edit produced). All-or-nothing: any failure leaves the document untouched.
 */
export function agentEdit(markup: string, edits: AgentEdit[]): AgentEditResult {
  if (edits.length === 0) return { ok: false, error: "no edits given", index: 0 };
  let cur = markup;
  const changes: Change[] = [];
  for (let index = 0; index < edits.length; index++) {
    const { old, new: neu } = edits[index];
    const fail = (error: string): AgentEditResult => ({ ok: false, error, index });
    if (old === "") return fail("`old` must not be empty (it anchors the edit)");
    if (old === neu) return fail("`old` and `new` are identical");
    if (/\{>|<\}/.test(neu)) return fail("comments cannot be added or changed (`new` contains comment syntax)");
    if (flattenMarkers(neu) !== neu) return fail("`new` contains {++ ++} / {-- --} markup, which cannot be written as literal text (it would be silently stripped). Rephrase without those delimiters.");
    const { groups, comments } = lexAll(cur);
    const hidden = hiddenRanges(groups, comments);
    const visible = visibleSlice(cur, hidden);
    const hits = occurrences(visible, old);
    if (hits.length === 0) return fail("`old` was not found in the current text (it may have changed or be deleted text) — re-read the note");
    if (hits.length > 1) return fail("`old` occurs more than once — include more surrounding text to make it unique");

    // referenced text, in visible coordinates: words inside it are matched across the rewrite so the anchor survives
    const dels = groups.filter((g) => g.kind === "del");
    const anchors: Range2[] = comments
      .filter((c) => c.role === "ref" && !dels.some((g) => c.from >= g.contentFrom && c.to <= g.contentTo))
      .map((c) => [visibleSlice(cur, hidden, 0, c.headerTo).length, visibleSlice(cur, hidden, 0, c.bodyTo).length]);
    // current-text range -> markup range: from just before the first visible char, to just after the last
    const mchanges = replacements(old, neu, hits[0], anchors).map((r) => {
      const from = visibleToMarkup(hidden, r.from, "right", cur.length);
      const to = r.to > r.from ? visibleToMarkup(hidden, r.to, "left", cur.length) : from;
      return { from, to: Math.max(from, to), insert: r.insert };
    });
    const res = suggestEdit(cur, mchanges, "agent");
    if (!res.ok) return fail(`could not record the edit as a suggestion: ${res.reason}`);
    if (res.change) { changes.push(res.change); cur = res.markup; }
  }
  return { ok: true, markup: cur, changes };
}

export interface AgentRespond {
  /** the thread to answer: some reference, note or response in the note must carry this id */
  id: string;
  /** the response text; with `replace`, empty removes that response */
  text: string;
  /** 1-based: rewrite (or, with empty text, remove) the nth response of this thread instead of adding one */
  replace?: number;
  /** with `replace`: refuse unless that response still reads this (guards a delayed replace) */
  was?: string;
}
export type AgentRespondResult =
  | { ok: true; markup: string; change: Change; action: "added" | "replaced" | "removed" }
  | { ok: false; error: string };

/**
 * Write a response (`{> id! text <}`) into thread `id` — literally, never as a suggestion. The agent never sees comment
 * syntax: this builds it. A response is added after the thread's last note or response (question, then answer), or
 * after its last reference when it has no notes; a note standing alone on its line gets the response on the next line,
 * anything else gets it inline. Answering a thread that does not exist is an error, never a silent insert.
 */
export function agentRespond(markup: string, req: AgentRespond): AgentRespondResult {
  const fail = (error: string): AgentRespondResult => ({ ok: false, error });
  const id = req.id?.trim() ?? "";
  if (!/^[A-Za-z0-9_-]+$/.test(id)) return fail("`id` must be a comment label (letters, digits, `_`, `-`)");
  const text = (req.text ?? "").replace(/\s*\n\s*/g, " ").trim();
  if (/\{>|<\}/.test(text)) return fail("`text` must not contain comment syntax (`{>` or `<}`)");
  if (flattenMarkers(text) !== text) return fail("`text` contains {++ ++} / {-- --} markup; rephrase without those delimiters");
  const { groups, comments: all } = lexAll(markup);
  const dels = groups.filter((g) => g.kind === "del");
  const comments = all.filter((c) => !dels.some((g) => c.from >= g.contentFrom && c.to <= g.contentTo)); // inside a deletion: gone
  if (!threadExists(comments, id)) return fail(`there is no comment "${id}" in this note — responses answer existing comments (read the note to see their ids)`);
  const responses = comments.filter((c) => c.role === "resp" && c.id === id);
  const mine = (c: { from: number; to: number }) => markup.slice(markup.lastIndexOf("\n", c.from - 1) + 1, c.from).trim() === ""
    && markup.slice(c.to, markup.indexOf("\n", c.to) < 0 ? markup.length : markup.indexOf("\n", c.to)).trim() === "";
  const element = `{> ${id}! ${text} <}`;

  if (req.replace !== undefined) {
    const n = req.replace;
    if (!Number.isInteger(n) || n < 1 || n > responses.length) return fail(`thread "${id}" has ${responses.length} response${responses.length === 1 ? "" : "s"}; \`replace\` must be 1–${responses.length || 0}`);
    const c = responses[n - 1];
    if (req.was !== undefined && commentBody(markup, c) !== req.was) return fail(`response ${n} of thread "${id}" has changed since it was read`);
    if (text) { const change = { from: c.from, to: c.to, insert: element }; return { ok: true, markup: apply(markup, change), change, action: "replaced" }; }
    // remove: a response alone on its line takes the line with it, otherwise the space before it
    let from = c.from, to = c.to;
    if (mine(c)) { from = markup.lastIndexOf("\n", c.from - 1) + 1; to = markup.indexOf("\n", c.to) < 0 ? markup.length : markup.indexOf("\n", c.to) + 1; }
    else if (markup[from - 1] === " ") from--;
    const change = { from, to, insert: "" };
    return { ok: true, markup: apply(markup, change), change, action: "removed" };
  }
  if (!text) return fail("`text` is empty");
  const notes = comments.filter((c) => c.id === id && c.role !== "ref");
  const anchor = lastInThread(notes.length ? notes : comments, id)!;
  const change = mine(anchor) && anchor.role !== "ref"
    ? { from: anchor.to, to: anchor.to, insert: "\n" + element }
    : { from: anchor.to, to: anchor.to, insert: " " + element };
  return { ok: true, markup: apply(markup, change), change, action: "added" };
}

const apply = (s: string, c: Change) => s.slice(0, c.from) + c.insert + s.slice(c.to);
