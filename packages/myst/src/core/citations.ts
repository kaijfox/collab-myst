/**
 * Citation syntax (MyST / pandoc) + formatting. Pure; knows nothing about where bibliographic data comes from.
 *   narrative      @key            @key [p. 3]
 *   parenthetical  [@a; @b]  [see @a, p. 2; -@b]  (-@ = year only)
 *   roles          {cite}`a; b`  {cite:p}`{see}a{fig 1}`  {cite:t}`a`
 */
export interface CiteItem { key: string; prefix: string; suffix: string; yearOnly: boolean }
export interface Citation { from: number; to: number; narrative: boolean; items: CiteItem[] }

export interface CitationEntry {
  id: string;
  authors: { family?: string; given?: string; literal?: string }[];
  year?: string; title?: string; doi?: string;
}
export type CitationLookup = (key: string) => CitationEntry | undefined;

const KEY = "[\\p{L}\\p{N}_](?:[\\p{L}\\p{N}_:.#$%&+?<>~/-]*[\\p{L}\\p{N}_])?";
const ITEM = new RegExp(`^([^@]*?)(-?)@(${KEY})(.*)$`, "us");
const NARRATIVE = new RegExp(`(?<![\\p{L}\\p{N}_/.:@+-])@(${KEY})(?:[ \\t]\\[([^\\[\\]\\n]*)\\])?`, "gu");
const BRACKET = /\[([^\[\]\n]*@[^\[\]\n]*)\](?![(\[{:])/g;

/** Blank out regions where `@` is not a citation: code spans, URLs/links, inline math, wiki-links. */
function mask(line: string): string {
  const blank = (m: string) => " ".repeat(m.length);
  return line
    .replace(/`[^`\n]*`/g, blank)
    .replace(/!?\[[^\]\n]*\]\([^)\n]*\)/g, blank)   // whole links: a citation inside link text is not a citation
    .replace(/<[^>\n]*>/g, blank)
    .replace(/https?:\/\/\S+/g, blank)
    .replace(/\[\[[^\]\n]*\]\]/g, blank)
    .replace(/\$[^$\n]+\$/g, blank)
    .replace(/\{[\w:.+-]+\}`[^`\n]*`/g, blank);
}

function parseItems(body: string): CiteItem[] | null {
  const items: CiteItem[] = [];
  for (const part of body.split(";")) {
    const m = ITEM.exec(part);
    if (!m) { if (part.trim() === "" ) continue; return null; }
    // pandoc: text after the key (", p. 3") is the locator/suffix
    items.push({ key: m[3], prefix: m[1].trim(), suffix: m[4].replace(/^[\s,]+/, "").trim(), yearOnly: m[2] === "-" });
  }
  return items.length ? items : null;
}

/** Citations in ONE line of Markdown (offset = start of the line in the document). Roles are handled by `citeRole`. */
export function findCitations(line: string, offset: number): Citation[] {
  if (!line.includes("@")) return [];
  const m = mask(line);
  const out: Citation[] = [];
  const taken: [number, number][] = [];
  BRACKET.lastIndex = 0;
  for (let b: RegExpExecArray | null; (b = BRACKET.exec(m)); ) {
    const items = parseItems(line.slice(b.index + 1, b.index + b[0].length - 1));
    if (items) { out.push({ from: offset + b.index, to: offset + b.index + b[0].length, narrative: false, items }); taken.push([b.index, b.index + b[0].length]); }
  }
  NARRATIVE.lastIndex = 0;
  for (let n: RegExpExecArray | null; (n = NARRATIVE.exec(m)); ) {
    if (taken.some(([a, z]) => n!.index >= a && n!.index < z)) continue;
    // suffix text lives in the ORIGINAL line (the mask only blanks non-citation regions)
    out.push({ from: offset + n.index, to: offset + n.index + n[0].length, narrative: true, items: [{ key: n[1], prefix: "", suffix: n[2]?.trim() ?? "", yearOnly: false }] });
  }
  return out.sort((a, b) => a.from - b.from);
}

/** `{cite}`, `{cite:t}`, `{cite:p}`: content `a; b` or `{see}a{fig 1}`. */
export function citeRole(name: string, content: string, from: number, to: number): Citation | null {
  const m = /^cite(?::(\w+))?$/.exec(name);
  if (!m) return null;
  const items: CiteItem[] = [];
  for (const part of content.split(";")) {
    const p = /^\s*(?:\{([^}]*)\})?\s*(\S+?)\s*(?:\{([^}]*)\})?\s*$/.exec(part);
    if (p) items.push({ key: p[2], prefix: p[1] ?? "", suffix: p[3] ?? "", yearOnly: false });
  }
  if (!items.length) return null;
  return { from, to, narrative: !(m[1] ?? "").startsWith("p"), items };
}

/* ------------------------------- formatting ------------------------------- */

function names(e: CitationEntry, narrative: boolean): string {
  const n = e.authors.map((a) => a.family ?? a.literal ?? "").filter(Boolean);
  if (n.length === 0) return "";
  if (n.length === 1) return n[0];
  if (n.length === 2) return `${n[0]}${narrative ? " and " : " & "}${n[1]}`;
  return `${n[0]} et al.`;
}

function one(it: CiteItem, narrative: boolean, lookup?: CitationLookup): string {
  const e = lookup?.(it.key);
  if (!e) return [it.prefix, it.key, it.suffix && (narrative ? `(${it.suffix})` : it.suffix)].filter(Boolean).join(narrative ? " " : ", ").replace(", (", " (");
  const who = names(e, narrative) || e.id, yr = e.year ?? "n.d.";
  if (it.yearOnly) return `${it.prefix ? it.prefix + " " : ""}${yr}${it.suffix ? ", " + it.suffix : ""}`;
  if (narrative) return `${who} (${[yr, it.suffix].filter(Boolean).join(", ")})`;
  return `${it.prefix ? it.prefix + " " : ""}${[who, yr, it.suffix].filter(Boolean).join(", ")}`;
}

/** Text shown for a citation. With no lookup (or unknown key) the citekey is shown. */
export function formatCitation(c: Citation, lookup?: CitationLookup): string {
  const parts = c.items.map((it) => one(it, c.narrative, lookup));
  return c.narrative ? parts.join("; ") : `(${parts.join("; ")})`;
}
export const citationKeys = (c: Citation) => c.items.map((i) => i.key);
