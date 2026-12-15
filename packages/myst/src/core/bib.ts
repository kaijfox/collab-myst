/** Minimal BibTeX and CSL-JSON readers → CitationEntry. Pure. These are the two interchange formats every reference manager exports. */
import type { CitationEntry } from "./citations";

function readBraced(s: string, i: number): [string, number] {
  // s[i] === "{"
  let depth = 0, j = i;
  for (; j < s.length; j++) { if (s[j] === "{") depth++; else if (s[j] === "}" && --depth === 0) break; }
  return [s.slice(i + 1, j), j + 1];
}
const clean = (v: string) => v.replace(/\\&/g, "&").replace(/[{}]/g, "").replace(/\s+/g, " ").trim();

export function parseNames(raw: string): CitationEntry["authors"] {
  return raw.split(/\s+and\s+/).map((n) => n.trim()).filter(Boolean).map((n) => {
    if (/^\{.*\}$/.test(n)) return { literal: clean(n) };            // {World Health Organization}
    if (n.includes(",")) { const [f, g] = n.split(/,(.*)/s); return { family: clean(f), given: clean(g ?? "") }; }
    const parts = clean(n).split(" "); return { family: parts.pop()!, given: parts.join(" ") };
  });
}

export function parseBibtex(src: string): CitationEntry[] {
  const out: CitationEntry[] = [];
  const re = /@(\w+)\s*\{/g;
  for (let m: RegExpExecArray | null; (m = re.exec(src)); ) {
    const type = m[1].toLowerCase();
    if (type === "comment" || type === "string" || type === "preamble") continue;
    const [body, end] = readBraced(src, m.index + m[0].length - 1);
    re.lastIndex = end;
    const comma = body.indexOf(",");
    if (comma < 0) continue;
    const id = body.slice(0, comma).trim();
    const f: Record<string, string> = {};
    const fre = /([\w-]+)\s*=\s*/g;
    fre.lastIndex = comma + 1;
    for (let fm: RegExpExecArray | null; (fm = fre.exec(body)); ) {
      let i = fre.lastIndex, v: string;
      if (body[i] === "{") { [v] = readBraced(body, i); i += v.length + 2; }
      else if (body[i] === '"') { const e = body.indexOf('"', i + 1); v = body.slice(i + 1, e < 0 ? undefined : e); i = e < 0 ? body.length : e + 1; }
      else { const e = body.slice(i).search(/[,\n}]/); v = body.slice(i, e < 0 ? undefined : i + e); i += v.length; }
      f[fm[1].toLowerCase()] = v; fre.lastIndex = i;
    }
    const year = (f.year ?? f.date ?? "").match(/\d{4}/)?.[0];
    out.push({ id, authors: f.author ? parseNames(f.author) : f.editor ? parseNames(f.editor) : [], year, title: f.title && clean(f.title), doi: f.doi && clean(f.doi) });
  }
  return out;
}

export function parseCslJson(src: string): CitationEntry[] {
  let data: any;
  try { data = JSON.parse(src); } catch { return []; }
  const items: any[] = Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : [];
  return items.filter((i) => i && (i.id ?? i["citation-key"])).map((i) => ({
    id: String(i["citation-key"] ?? i.id),
    authors: (i.author ?? []).map((a: any) => ({ family: a.family, given: a.given, literal: a.literal })),
    year: String(i.issued?.["date-parts"]?.[0]?.[0] ?? i.issued?.literal?.match?.(/\d{4}/)?.[0] ?? "") || undefined,
    title: i.title, doi: i.DOI,
  }));
}
