/**
 * wdiff lexer: `{++added++}` and `{--deleted--}`, plus comments `{> … <}` (see COMMENT_OPEN).
 *
 * Pure, context-free (no Markdown awareness): delimiters inside code spans are markup.
 * That makes suggest mode, the stream-parser filter and the decorations agree by
 * construction. The per-line scanner is the single implementation; `lex()` folds it.
 *
 * Rules
 *  - An opener `{++` / `{--` pairs with the FIRST following closer of the same kind
 *    (`++}` / `--}`). Anything between is content, including look-alike delimiters.
 *  - An opener with no closer within MAX_GROUP_LINES lines is literal text.
 *  - A stray closer is literal text.
 */
export type Kind = "add" | "del";
export const OPEN: Record<Kind, string> = { add: "{++", del: "{--" };
export const CLOSE: Record<Kind, string> = { add: "++}", del: "--}" };
export const MAX_GROUP_LINES = 200;

/** A run of one line. `delim` pieces are opener/closer syntax; `text` pieces are content/plain. */
export interface Piece {
  from: number;
  to: number;
  /** plain: outside any group. add/del: inside that group (delimiters included, flagged). */
  mode: "plain" | Kind;
  delim?: "open" | "close";
  /** comment delimiter (`{> id:` / `{>` and `<}`); independent of add/del */
  cdelim?: "open" | "close";
  crole?: "ref" | "note" | "resp";
  /** note body (opaque: no add/del markup inside is interpreted) */
  note?: boolean;
  /** id of the comment this piece belongs to (delimiters and note bodies; "" = no id) */
  cid?: string;
  /** ids of the references this text lies inside (outermost first); refs overlay add/del */
  refs?: string[];
}

/** Scanner state at a line boundary. */
export interface Carry { kind: Kind | null; refs: string[]; note: string | null; /** the open note is a response (`{> id! …`) */ resp: boolean }
export const noCarry = (): Carry => ({ kind: null, refs: [], note: null, resp: false });
export const copyCarry = (c: Carry): Carry => ({ kind: c.kind, refs: c.refs.slice(), note: c.note, resp: c.resp });

export interface LineScan {
  pieces: Piece[];
  /** state still open at end of line (the line break is inside it) */
  carry: Carry;
}

/**
 * Comments: `{> text <}` is a note; `{> id. text <}` a note with an id; `{> id: text <}` a REFERENCE:
 * `text` is ordinary prose that the comment(s) with the same id talk about. An id is `[A-Za-z0-9_-]+`
 * directly followed by `:` or `.`; anything else after `{>` is just a note body. Same id may appear any
 * number of times, in either role. `{> id! text <}` is a RESPONSE (an agent's answer to the thread `id`): lexed like a
 * note (opaque body, id kept in the body) but its own role, because suggestions may edit inside it (see core/comments.ts).
 *  - a note body is opaque (`{++` etc. inside are content); it ends at the first `<}`
 *  - a reference body is transparent: additions/deletions and notes inside work as everywhere else.
 *    References are an overlay, so they may overlap add/del groups.
 *  - `{>` without a `<}` within MAX_GROUP_LINES lines is literal; a stray `<}` is literal
 *  - comment text is ordinary text for the add/del model (it is in both projections)
 */
export const COMMENT_OPEN = "{>";
export const COMMENT_CLOSE = "<}";
const HEADER = /^\{>[ \t]*(?:([A-Za-z0-9_-]+)([:.!])[ \t]*)?/;
const NOTE_OPEN = /^\{>[ \t]*/;

/**
 * Scan one line. `carry` = state at line start (already known to close).
 * `closesLater(closer)` is asked when an opener's closer is not on this line; it must
 * report whether `closer` exists within the next MAX_GROUP_LINES lines.
 */
export function scanLine(
  line: string,
  carry: Carry,
  closesLater: (closer: string) => boolean,
): LineScan {
  const pieces: Piece[] = [];
  let pos = 0;
  let open: Kind | null = carry.kind;
  const refs = carry.refs.slice();
  let note = carry.note;
  let resp = carry.resp;
  const push = (from: number, to: number, extra: Partial<Piece> = {}) => {
    if (to <= from) return;
    const p: Piece = { from, to, mode: open ?? "plain" };
    if (refs.length && !extra.cdelim) p.refs = refs.slice();
    pieces.push(Object.assign(p, extra));
  };
  const trimmed = (end: number) => { while (end > pos && (line[end - 1] === " " || line[end - 1] === "\t")) end--; return end; };
  while (pos < line.length) {
    if (note !== null) {
      const c = line.indexOf(COMMENT_CLOSE, pos);
      if (c < 0) { push(pos, line.length, { note: true, cid: note }); pos = line.length; break; }
      const e = trimmed(c);
      push(pos, e, { note: true, cid: note });
      push(e, c + 2, { cdelim: "close", crole: resp ? "resp" : "note", cid: note });
      pos = c + 2;
      note = null;
      resp = false;
      continue;
    }
    // earliest of: the open group's closer / add-del openers, a comment opener, a reference closer
    let at = -1, what = "";
    const consider = (i: number, w: string) => { if (i >= 0 && (at < 0 || i < at)) { at = i; what = w; } };
    if (open) consider(line.indexOf(CLOSE[open], pos), "close");
    else { consider(line.indexOf("{++", pos), "add"); consider(line.indexOf("{--", pos), "del"); }
    consider(line.indexOf(COMMENT_OPEN, pos), "cmt");
    if (refs.length) consider(line.indexOf(COMMENT_CLOSE, pos), "refclose");
    if (at < 0) { push(pos, line.length); pos = line.length; break; }

    if (what === "close") {
      push(pos, at);
      push(at, at + 3, { delim: "close" });
      pos = at + 3;
      open = null;
    } else if (what === "add" || what === "del") {
      const kind = what as Kind;
      const hasCloserHere = line.indexOf(CLOSE[kind], at + 3) >= 0;
      if (!hasCloserHere && !closesLater(CLOSE[kind])) {
        // literal opener: treat the three chars as plain and keep scanning after them
        push(pos, at + 3);
        pos = at + 3;
        continue;
      }
      push(pos, at);
      push(at, at + 3, { mode: kind, delim: "open" });
      pos = at + 3;
      open = kind;
    } else if (what === "cmt") {
      const m = HEADER.exec(line.slice(at))!;
      const hl = m[0].length;
      if (line.indexOf(COMMENT_CLOSE, at + hl) < 0 && !closesLater(COMMENT_CLOSE)) {
        push(pos, at + 2); // literal `{>`
        pos = at + 2;
        continue;
      }
      push(pos, at);
      if (m[1] !== undefined && m[2] === ":") {
        push(at, at + hl, { cdelim: "open", crole: "ref", cid: m[1] });
        refs.push(m[1]);
        pos = at + hl;
      } else {
        // a note keeps its id in the body (it is shown), so only `{>` + spaces is delimiter
        const cid = m[1] !== undefined ? m[1] : "";
        const nl = NOTE_OPEN.exec(line.slice(at))![0].length;
        push(at, at + nl, { cdelim: "open", crole: m[2] === "!" ? "resp" : "note", cid });
        note = cid;
        resp = m[2] === "!";
        pos = at + nl;
      }
    } else { // refclose
      const e = trimmed(at);
      push(pos, e);
      push(e, at + 2, { cdelim: "close", crole: "ref", cid: refs[refs.length - 1] });
      refs.pop();
      pos = at + 2;
    }
  }
  return { pieces: mergePlain(pieces), carry: { kind: open, refs, note, resp } };
}

function mergePlain(ps: Piece[]): Piece[] {
  const out: Piece[] = [];
  for (const p of ps) {
    const last = out[out.length - 1];
    if (last && !p.delim && !last.delim && !p.cdelim && !last.cdelim && last.mode === p.mode && last.to === p.from
      && !last.note === !p.note && last.cid === p.cid && (last.refs?.join("\0") ?? "") === (p.refs?.join("\0") ?? "")) last.to = p.to;
    else out.push({ ...p });
  }
  return out;
}

export interface Group {
  kind: Kind;
  /** start of opener */ from: number;
  /** end of closer */ to: number;
  contentFrom: number;
  contentTo: number;
}

/**
 * Does `closer` appear within the next MAX_GROUP_LINES lines? `look(n)` is line i+n (undefined past the end).
 * The one definition both the document lexer and the stream-parser filter use, so they cannot disagree.
 */
export function closesWithin(look: (n: number) => string | undefined, closer: string): boolean {
  for (let n = 1; n <= MAX_GROUP_LINES; n++) {
    const l = look(n);
    if (l === undefined) return false;
    if (l.includes(closer)) return true;
  }
  return false;
}

/** A comment: `ref` ({> id: text <}), `note` ({> [id.] text <}) or `resp` ({> id! text <}). Offsets in the document. */
export interface CommentSpan {
  role: "ref" | "note" | "resp";
  /** "" = no id */
  id: string;
  /** start of opener .. end of closer */
  from: number; to: number;
  /** end of the hidden opener (for a note or response: `{>` + spaces only; the id stays in the body) */
  headerTo: number;
  /** start of the (hidden) closer incl. the space before it */
  bodyTo: number;
}

export interface Lexed { groups: Group[]; comments: CommentSpan[] }

export function lexAll(text: string): Lexed {
  if (!/\{[+-]{2}|\{>/.test(text)) return { groups: [], comments: [] };
  const lines = text.split("\n");
  const groups: Group[] = [];
  const comments: CommentSpan[] = [];
  const stack: CommentSpan[] = [];
  let offset = 0;
  let carry = noCarry();
  let cur: Group | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const scan = scanLine(line, carry, (closer) => closesWithin((n) => lines[i + n], closer));
    for (const p of scan.pieces) {
      if (p.delim === "open") {
        cur = { kind: p.mode as Kind, from: offset + p.from, to: -1, contentFrom: offset + p.to, contentTo: -1 };
      } else if (p.delim === "close" && cur) {
        cur.contentTo = offset + p.from;
        cur.to = offset + p.to;
        groups.push(cur);
        cur = null;
      } else if (p.cdelim === "open") {
        stack.push({ role: p.crole!, id: p.cid ?? "", from: offset + p.from, headerTo: offset + p.to, bodyTo: -1, to: -1 });
      } else if (p.cdelim === "close") {
        const c = stack.pop();
        if (c) { c.bodyTo = offset + p.from; c.to = offset + p.to; comments.push(c); }
      }
    }
    carry = scan.carry;
    offset += line.length + 1;
  }
  comments.sort((a, b) => a.from - b.from);
  return { groups, comments };
}

export function lex(text: string): Group[] {
  return lexAll(text).groups;
}

/** Adjacent groups (no text between) form one edit group: the unit for reveal/accept/reject. */
export interface EditGroup { from: number; to: number; groups: Group[] }
export function editGroups(groups: Group[]): EditGroup[] {
  const out: EditGroup[] = [];
  for (const g of groups) {
    const last = out[out.length - 1];
    if (last && last.to === g.from) { last.groups.push(g); last.to = g.to; }
    else out.push({ from: g.from, to: g.to, groups: [g] });
  }
  return out;
}
