/**
 * Target index + numbering (pure). Answers: what can `{ref}`, `{numref}`, `{eq}` and `[](#label)` point to, what do they
 * display, and what number does a figure / table / listing / equation get. Numbers count per document, in order.
 */
import type { MystScan } from "./scan";

export type TargetKind = "heading" | "figure" | "table" | "code" | "math" | "block";
export interface TargetEntry { label: string; kind: TargetKind; title: string; number?: number; pos: number }
export interface DocIndex {
  targets: Map<string, TargetEntry>;
  /** number by document offset of the construct: directive opener line start, `$$ (label)` label start, amsmath block start */
  numberAt: Map<number, number>;
}

const FIG = new Set(["figure", "figure-md", "image"]);
const TAB = new Set(["table", "list-table", "csv-table"]);
const CODE = new Set(["code-block", "code", "sourcecode"]);
/** amsmath environments get a number unless starred. MyST (myst-parser sphinx renderer: `numbered != "*"`) applies this to the
 * matrix environments too, so a top-level `\begin{pmatrix}` block is numbered — mirrored here. */
const NUMBERED_ENV = /^(equation|multline|gather|align|alignat|flalign|eqnarray|matrix|pmatrix|bmatrix|Bmatrix|vmatrix|Vmatrix)$/;

export type Counter = "figure" | "table" | "code" | "math";
/** Which numbering sequence a directive belongs to (Sphinx numbers figures, tables, listings and equations separately). */
export const counterOf = (name: string): Counter | undefined =>
  FIG.has(name) ? "figure" : TAB.has(name) ? "table" : CODE.has(name) ? "code" : name === "math" ? "math" : undefined;

export const slug = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").trim().replace(/\s+/g, "-");

export function buildIndex(sc: MystScan, text: string): DocIndex {
  const lines = text.split("\n");
  const starts: number[] = []; { let o = 0; for (const l of lines) { starts.push(o); o += l.length + 1; } }
  const lineOf = (pos: number) => { let lo = 0, hi = starts.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= pos) lo = mid; else hi = mid - 1; } return lo; };
  const headingAt = new Map(sc.headings.map((h) => [h.line, h]));
  const nextBlock = (line: number) => { for (let i = line + 1; i < lines.length; i++) if (lines[i].trim()) return i; return -1; };

  type Raw = TargetEntry & { counter?: Counter };
  const raw: Raw[] = [];
  const add = (r: Raw) => raw.push(r);

  // explicit targets `(label)=` and `{#id}` bind to the next block
  const bind = (label: string, line: number, pos: number) => {
    const n = nextBlock(line);
    const h = n >= 0 ? headingAt.get(n) : undefined;
    add({ label, kind: h ? "heading" : "block", title: h ? h.text : n >= 0 ? lines[n].trim().slice(0, 60) : label, pos });
  };
  for (const t of sc.targets) bind(t.label, t.line, starts[t.line]);
  for (const a of sc.attrLines) if (a.attrs.id) bind(a.attrs.id, a.line, a.from);

  for (const d of sc.directives) {
    const label = d.opts.name || (d.name === "math" ? d.opts.label : "");
    const pos = starts[d.openLine];
    const counter = counterOf(d.name);
    // Sphinx `math` directive: numbered only when it has a :label:
    if (counter === "math") { if (d.opts.label) add({ label: d.opts.label, kind: "math", title: "", pos, counter }); continue; }
    if (!label) continue;
    // caption: figure = first body paragraph line; table = argument; code-block = :caption:
    let title = d.args;
    if (counter === "figure") {
      for (let i = d.openLine + 1; i <= d.lastLine && i < lines.length; i++) {
        if (d.optionLines.includes(i) || !lines[i].trim() || i === d.closeLine) continue;
        title = lines[i].trim(); break;
      }
    } else if (counter === "code") title = d.opts.caption && d.opts.caption !== "|" ? d.opts.caption : "";
    add({ label, kind: (counter as TargetKind) ?? "block", title: title || label, pos, counter });
  }
  for (const m of sc.mathLabels) add({ label: m.label, kind: "math", title: "", pos: m.from, counter: "math" });

  const numberAt = new Map<number, number>();
  for (const a of sc.amsBlocks) if (NUMBERED_ENV.test(a.env)) add({ label: `\0ams@${a.from}`, kind: "math", title: "", pos: a.from, counter: "math" });

  raw.sort((a, b) => a.pos - b.pos);
  const n = { figure: 0, table: 0, code: 0, math: 0 };
  const targets = new Map<string, TargetEntry>();
  for (const r of raw) {
    if (r.counter) r.number = ++n[r.counter];
    if (r.counter) numberAt.set(r.pos, r.number!);
    if (!r.label.startsWith("\0") && !targets.has(r.label)) targets.set(r.label, r);
  }
  // implicit heading anchors (GitHub slugs, deduplicated) — never override an explicit target
  const seen = new Map<string, number>();
  for (const h of sc.headings) {
    let s = slug(h.text); const c = seen.get(s) ?? 0; seen.set(s, c + 1); if (c) s = `${s}-${c}`;
    if (s && !targets.has(s)) targets.set(s, { label: s, kind: "heading", title: h.text, pos: h.from });
  }
  return { targets, numberAt };
}

export const NAME: Record<string, string> = { figure: "Fig.", table: "Table", code: "Listing" };

/** What a reference to `e` displays. `role`: ref | numref | eq. `text`: explicit text from `text <label>` (may contain %s). */
export function refDisplay(role: string, e: TargetEntry | undefined, label: string, text?: string): string {
  if (!e) return text ?? label;
  const num = e.number;
  if (role === "eq" || role === "math:numref") return text ? text.replace("%s", String(num ?? "")) : num ? `(${num})` : label;
  if (role === "numref") {
    if (text) return text.replace(/%s/g, String(num ?? "")).replace(/\{number\}/g, String(num ?? ""));
    if (num && e.kind === "math") return `(${num})`;   // same as {eq}: one consistent form
    return num ? `${NAME[e.kind] ?? "Item"} ${num}` : e.title || label;
  }
  return text ?? (e.title || label);
}
