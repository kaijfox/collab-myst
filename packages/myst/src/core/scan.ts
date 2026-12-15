/**
 * MyST scanner (pure). Only what live preview needs — no compilation, no AST.
 *
 * Line stepper: `step(line, state)` classifies each line and updates a fence stack. The doc scan
 * and the stream-parser filter both fold this one function, so they can't disagree.
 *
 * Supported (first subset, chosen by how commonly they appear in MyST documents):
 *   directives  ```{name} args  /  :::{name} args  /  ~~~{name}   (nesting by fence length)
 *   options     `:key: value` lines directly after the opener
 *   roles       {name}`content`
 *   targets     (label)=       on its own line
 *   math labels `$$ ... $$ (label)`
 * Also: `---` YAML option blocks, `%` comments, attribute syntax, citations, `[](#label)` links, amsmath blocks.
 * Not supported (documented in docs/myst-coverage.md): `{role}` with no content, `+++` block breaks, substitutions, footnotes.
 */
import { parseAttrs, Attrs } from "./attrs";
import { findCitations, citeRole, Citation } from "./citations";

export interface Frame {
  char: string; len: number;
  /** null for an ordinary code fence */
  name: string | null;
  /** body is Markdown (admonition-like) => the Markdown mode should see it; else raw (code, math, ...) */
  mdBody: boolean;
  optOK: boolean;
  /** an option (`:key:`) line has been seen: `:   continuation` lines are now options too */
  optStarted?: boolean;
  /** inside an old-style `---` YAML option block */
  yaml?: boolean;
}
export interface StepState { stack: Frame[] }
export type LineRole = "plain" | "body" | "raw" | "open" | "close" | "option";
export interface LineInfo {
  role: LineRole;
  /** frame depth AFTER the line (for open) or the frame this line belongs to */
  frame: Frame | null;
  /** for open lines */
  name?: string; args?: string;
  /** open lines: length of `` ```{name} `` plus following spaces (what precedes args / inline content) */
  prefixLen?: number;
  /** open lines: the text after `{name}` is the directive's CONTENT (no-argument admonitions), not an argument */
  inline?: boolean;
}

/** Directives whose body is Markdown. Others (code-block, math, figure content, ...) keep raw bodies. */
export const MD_BODY = new Set([
  "note", "warning", "tip", "important", "caution", "danger", "attention", "hint", "error", "seealso",
  "admonition", "dropdown", "card", "sidebar", "topic", "margin", "epigraph", "pull-quote", "aside",
  "prf:theorem", "prf:proof", "prf:lemma", "prf:definition", "prf:example", "prf:remark", "prf:proposition", "prf:corollary", "prf:axiom", "prf:algorithm", "prf:criterion", "prf:property", "prf:observation", "prf:conjecture", "prf:assumption",
  "proof", "theorem", "lemma", "definition", "example", "remark", "proposition", "corollary", "exercise", "solution",
  "tab-item", "tab-set", "grid", "grid-item-card", "div", "figure", "list-table",
  "table", "figure-md", "glossary", "versionadded", "versionchanged", "deprecated", "container",
]);
/** Admonitions that take NO argument: text after `{name}` on the opener line is content ("short-hand"). */
export const NOARG = new Set(["note", "warning", "tip", "important", "caution", "danger", "attention", "hint", "error", "seealso"]);

export const initialState = (): StepState => ({ stack: [] });
export const copyState = (s: StepState): StepState => ({ stack: s.stack.map((f) => ({ ...f })) });

const FENCE = /^( {0,3})(`{3,}|:{3,}|~{3,})(.*)$/;
const DIRECTIVE_INFO = /^\{([^}\s]+)\}[ \t]*(.*)$/;
const OPTION = /^[ \t]*:[A-Za-z][\w-]*:(?:\s|$)/;
const OPTION_CONT = /^[ \t]*:[ \t]/;           // `:     more of a multi-line value`
const BARE_CONTAINER = /^[\w-]+(?:[ \t].*)?$/;  // colon_fence: `:::class-name` (no braces)

export function step(line: string, st: StepState): LineInfo {
  const top = st.stack[st.stack.length - 1] ?? null;
  const m = FENCE.exec(line);
  const rawTop = top && (top.name === null || !top.mdBody);
  if (m) {
    const ch = m[2][0], len = m[2].length, rest = m[3];
    if (top && ch === top.char && len >= top.len && rest.trim() === "") {
      st.stack.pop();
      return { role: "close", frame: top };
    }
    if (!rawTop) {
      const rt = rest.trim();
      const d = DIRECTIVE_INFO.exec(rt);
      if (d) {
        const f: Frame = { char: ch, len, name: d[1], mdBody: MD_BODY.has(d[1]), optOK: true };
        st.stack.push(f);
        const after = rt.slice(d[1].length + 2);
        const prefixLen = m[1].length + m[2].length + (rest.length - rest.trimStart().length) + d[1].length + 2 + (after.length - after.trimStart().length);
        return { role: "open", frame: f, name: d[1], args: d[2], prefixLen, inline: NOARG.has(d[1]) && d[2] !== "" };
      }
      if (ch === ":" && BARE_CONTAINER.test(rt)) {
        const f: Frame = { char: ch, len, name: "container", mdBody: true, optOK: false };
        st.stack.push(f);
        return { role: "open", frame: f, name: "container", args: rt, prefixLen: line.length, inline: false };
      }
      if (ch !== ":") {
        // ordinary code fence: opaque until closed
        const f: Frame = { char: ch, len, name: null, mdBody: false, optOK: false };
        st.stack.push(f);
        return { role: "raw", frame: f };
      }
    }
  }
  if (top && top.name !== null) {
    if (top.yaml) { if (line.trim() === "---") { top.yaml = false; top.optOK = false; } return { role: "option", frame: top }; }
    if (top.optOK && !top.optStarted && line.trim() === "---") { top.yaml = true; top.optStarted = true; return { role: "option", frame: top }; }
    if (top.optOK && (OPTION.test(line) || (top.optStarted && OPTION_CONT.test(line)))) { top.optStarted = true; return { role: "option", frame: top }; }
  }
  if (rawTop) { top.optOK = false; return { role: "raw", frame: top }; }
  if (top) { top.optOK = false; return { role: "body", frame: top }; }
  return { role: "plain", frame: null };
}

/* ------------------------------ document scan ------------------------------ */

export interface Directive {
  name: string; args: string; mdBody: boolean; char: string; depth: number;
  openLine: number; closeLine: number | null; lastLine: number;
  optionLines: number[];
  /** parsed single-line options (`:key: value`), e.g. name, label, caption, class, width, height, scale, align */
  opts: Record<string, string>;
  /** open line: offset in the line where args / inline content start */
  prefixLen: number;
  /** text after `{name}` is content, not an argument */
  inline: boolean;
}
export interface Role { name: string; from: number; contentFrom: number; contentTo: number; to: number;
  /** `text <target>` roles: start of ` <target>` (hidden in live preview) */ targetFrom?: number }
export interface Heading { line: number; level: number; text: string; from: number }
export interface AttrLine { line: number; from: number; to: number; attrs: Attrs }
/** `[text]{..}`, `![alt](src){..}`, `` `code`{..} `` : [from,to) is the whole construct, attrsFrom the `{` */
export interface AttrSpan { kind: "span" | "image" | "code"; from: number; to: number; attrsFrom: number; textFrom: number; textTo: number; attrs: Attrs }
/** `[text](#label)` */
export interface XLink { from: number; to: number; textFrom: number; textTo: number; label: string }
export interface Comment { from: number; to: number }
/** a labelled `$$ … $$ (label)` display-math block: [from,to) spans the opening `$$` to the end of the label */
export interface MathBlock { from: number; to: number }
export interface AmsBlock { from: number; to: number; env: string }
export interface Target { label: string; line: number }
export interface MathLabel { label: string; from: number; to: number }
export interface MystScan {
  directives: Directive[]; roles: Role[]; targets: Target[]; mathLabels: MathLabel[];
  comments: Comment[]; amsBlocks: AmsBlock[]; mathBlocks: MathBlock[];
  headings: Heading[]; attrLines: AttrLine[]; attrSpans: AttrSpan[]; links: XLink[]; citations: Citation[];
}

const TARGET_ROLES = new Set(["ref", "doc", "numref", "eq", "download", "math:numref", "term"]);
const AMS_ENV = "equation|multline|gather|align|alignat|flalign|matrix|pmatrix|bmatrix|Bmatrix|vmatrix|Vmatrix|eqnarray";
const AMS_BEGIN = new RegExp(`^\\s*\\\\begin\\{(${AMS_ENV})(\\*?)\\}`);
const OPT_KV = /^[ \t]*:([A-Za-z][\w-]*):[ \t]*(.*)$/;
const ROLE = /\{([A-Za-z][\w:.+-]*)\}`([^`\n]+)`/g;
const TARGET = /^\(([^()\s][^()]*)\)=\s*$/;
/** `[text]{..}`, `![alt](src){..}`, `` `code`{..} `` */
const ATT = /(!?)\[([^\]\n]*)\](\([^)\n]*\))?\{([^{}\n]*)\}|`([^`\n]+)`\{([^{}\n]*)\}/g;
/** `[text](#label)` */
const LNK = /(?<!!)\[([^\]\n]*)\]\(#([^)\s]+)\)/g;
const MATH_LABEL = /\$\$[ \t]*\(([\w.:-]+)\)[ \t]*$/;

/** decodeURIComponent throws on a stray `%`; a malformed link must not take the editor down. */
const safeDecode = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };

export function scan(text: string): MystScan {
  const out: MystScan = { directives: [], roles: [], targets: [], mathLabels: [], comments: [], amsBlocks: [], mathBlocks: [], headings: [], attrLines: [], attrSpans: [], links: [], citations: [] };
  if (!/[`:~]{3}|@|^#|^\{|\]\{|\)\{|`\{|\]\(#|\{[A-Za-z]|\)=|\$\$|^%|\\begin\{/m.test(text)) return out;
  const lines = text.split("\n");
  const st = initialState();
  const open = new Map<Frame, Directive>();
  let offset = 0;
  let ams: { env: string; from: number } | null = null;
  let dollar = false, dollarStart = 0;
  lines.forEach((line, i) => {
    const info = step(line, st);
    if (info.role === "open") {
      const d: Directive = { name: info.name!, args: info.args!, mdBody: info.frame!.mdBody, char: info.frame!.char, depth: st.stack.length - 1, openLine: i, closeLine: null, lastLine: i, optionLines: [], opts: {}, prefixLen: info.prefixLen ?? 0, inline: !!info.inline };
      open.set(info.frame!, d); out.directives.push(d);
    } else if (info.frame && open.has(info.frame)) {
      const d = open.get(info.frame)!;
      d.lastLine = i;
      if (info.role === "close") d.closeLine = i;
      if (info.role === "option") {
        d.optionLines.push(i);
        const kv = OPT_KV.exec(line);
        if (kv) d.opts[kv[1]] = kv[2].trim();
      }
    }
    if (info.role === "plain" || info.role === "body") {
      if (ams) {
        if (line.includes(`\\end{${ams.env}}`)) { out.amsBlocks.push({ from: ams.from, to: offset + line.length, env: ams.env }); ams = null; }
        offset += line.length + 1;
        return;
      }
      const dollars = (line.match(/\$\$/g) ?? []).length;
      if (dollars % 2 === 1) {
        if (!dollar) { dollar = true; dollarStart = offset; }
        else { dollar = false; if (MATH_LABEL.test(line)) out.mathBlocks.push({ from: dollarStart, to: offset + line.trimEnd().length }); }
      } else if (dollars >= 2 && !dollar && MATH_LABEL.test(line)) out.mathBlocks.push({ from: offset + line.indexOf("$$"), to: offset + line.trimEnd().length });
      if (!dollar && dollars === 0) {
        const am = AMS_BEGIN.exec(line);
        if (am) {
          const env = am[1] + am[2];
          if (line.includes(`\\end{${env}}`)) out.amsBlocks.push({ from: offset, to: offset + line.length, env });
          else ams = { env, from: offset };
          offset += line.length + 1;
          return;
        }
      }
      if (/^%(?!%)/.test(line)) { out.comments.push({ from: offset, to: offset + line.length }); offset += line.length + 1; return; }
      const h = /^(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/.exec(line);
      if (h) out.headings.push({ line: i, level: h[1].length, text: h[2], from: offset });
      const al = /^\{([^{}`]*)\}[ \t]*$/.exec(line);
      if (al) { const a = parseAttrs(al[1]); if (a) out.attrLines.push({ line: i, from: offset, to: offset + line.length, attrs: a }); }
      ATT.lastIndex = 0;
      for (let a: RegExpExecArray | null; (a = ATT.exec(line)); ) {
        const attrs = parseAttrs(a[6] ?? a[4]); if (!attrs) continue;
        const end = a.index + a[0].length, attrsFrom = end - (a[6] ?? a[4]).length - 2;
        if (a[5] !== undefined) out.attrSpans.push({ kind: "code", from: offset + a.index, to: offset + end, attrsFrom: offset + attrsFrom, textFrom: offset + a.index + 1, textTo: offset + a.index + 1 + a[5].length, attrs });
        else if (a[1] === "!" && a[3]) out.attrSpans.push({ kind: "image", from: offset + a.index, to: offset + end, attrsFrom: offset + attrsFrom, textFrom: offset + a.index + 2, textTo: offset + a.index + 2 + a[2].length, attrs });
        else if (!a[3]) out.attrSpans.push({ kind: "span", from: offset + a.index, to: offset + end, attrsFrom: offset + attrsFrom, textFrom: offset + a.index + 1, textTo: offset + a.index + 1 + a[2].length, attrs });
      }
      LNK.lastIndex = 0;
      for (let l: RegExpExecArray | null; (l = LNK.exec(line)); )
        out.links.push({ from: offset + l.index, to: offset + l.index + l[0].length, textFrom: offset + l.index + 1, textTo: offset + l.index + 1 + l[1].length, label: safeDecode(l[2]) });
      out.citations.push(...findCitations(line, offset));
      let m: RegExpExecArray | null;
      ROLE.lastIndex = 0;
      while ((m = ROLE.exec(line))) {
        const from = offset + m.index;
        const contentFrom = from + m[1].length + 3, contentTo = from + m[0].length - 1;
        const role: Role = { name: m[1], from, contentFrom, contentTo, to: from + m[0].length };
        if (TARGET_ROLES.has(m[1])) { const t = /^(.*\S)(\s+<[^<>]+>)$/.exec(m[2]); if (t) role.targetFrom = contentFrom + t[1].length; }
        out.roles.push(role);
        const cr = citeRole(m[1], m[2], from, role.to); if (cr) out.citations.push(cr);
      }
      const t = TARGET.exec(line);
      if (t) out.targets.push({ label: t[1], line: i });
      const ml = MATH_LABEL.exec(line);
      if (ml) out.mathLabels.push({ label: ml[1], from: offset + ml.index + ml[0].indexOf("("), to: offset + line.trimEnd().length });
    }
    offset += line.length + 1;
  });
  // directives left open run to the end of the document
  for (const d of open.values()) if (d.closeLine === null) d.lastLine = lines.length - 1;
  return out;
}
