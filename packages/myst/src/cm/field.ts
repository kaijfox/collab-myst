/**
 * MyST decoration layer: a pure scan (core/scan.ts) turned into line classes, hidden syntax and
 * small widgets. Revealed per line/construct when the selection touches it (like Obsidian's own
 * Live Preview). Everything derives from (doc, selection, config).
 */
import { EditorState, Range, StateField } from "@codemirror/state";
import { Decoration, DecorationSet, EditorView, WidgetType } from "@codemirror/view";
import { scan, MystScan, Directive } from "../core/scan";
import { buildIndex, counterOf, DocIndex, NAME, refDisplay, TargetEntry } from "../core/index";
import { formatCitation, citationKeys } from "../core/citations";
import { configFacet, MystConfig, PdfFit, refresh } from "./config";

class Chip extends WidgetType {
  /** `anchor`: a label shown after the text, behind a chain icon (drawn by CSS) */
  constructor(readonly text: string, readonly cls: string, readonly ref?: string, readonly anchor?: string) { super(); }
  eq(o: Chip) { return o.text === this.text && o.cls === this.cls && o.ref === this.ref && o.anchor === this.anchor; }
  toDOM() {
    const s = document.createElement("span"); s.className = this.cls; s.textContent = this.text; if (this.ref) s.dataset.mystRef = this.ref;
    if (this.anchor) { const a = document.createElement("span"); a.className = "myst-anchor"; a.textContent = this.anchor; s.append(a); }
    return s;
  }
  ignoreEvent() { return false; }
}

class MathWidget extends WidgetType {
  constructor(readonly src: string, readonly display: boolean, readonly render: (src: string, display: boolean) => HTMLElement, readonly tag?: string) { super(); }
  eq(o: MathWidget) { return o.src === this.src && o.display === this.display && o.tag === this.tag; }
  toDOM() {
    const s = document.createElement(this.display ? "div" : "span"); s.className = this.display ? "myst-math-block" : "myst-role-math-render";
    // display math: blank lines separate equations (MyST `math` directive); `&` / `\\` outside an environment get wrapped like Sphinx does
    const parts = this.display ? this.src.split(/\n[ \t]*\n/).map((x) => x.trim()).filter(Boolean) : [this.src];
    for (const part of parts.length ? parts : [this.src]) {
      const needsWrap = this.display && !/\\begin\{/.test(part) && /&|\\\\/.test(part);
      s.append(this.render(needsWrap ? `\\begin{aligned}${part}\\end{aligned}` : part, this.display));
    }
    if (this.tag) { const t = document.createElement("span"); t.className = "myst-eq-tag"; t.textContent = this.tag; s.append(t); }
    return s;
  }
  ignoreEvent() { return false; }
}

/** Caption in the figure style: bold "Table 1:" then the text, centred, muted. */
class CaptionWidget extends WidgetType {
  constructor(readonly label: string, readonly text: string) { super(); }
  eq(o: CaptionWidget) { return o.label === this.label && o.text === this.text; }
  toDOM() {
    const d = document.createElement("div"); d.className = "myst-caption";
    if (this.label) { const l = document.createElement("span"); l.className = "myst-fig-label"; l.textContent = this.label + " "; d.append(l); }
    d.append(this.text); return d;
  }
}

/** `fig.pdf` or `fig.pdf#page=3` */
export const parsePdfRef = (arg: string): { path: string; page: number } | null => {
  const m = /^(.*\.pdf)(?:#page=(\d+))?$/i.exec(arg);
  return m ? { path: m[1], page: m[2] ? Math.max(1, parseInt(m[2], 10)) : 1 } : null;
};

/** `vault.getResourcePath` appends a changing `?timestamp`; compare figures without it or every rebuild recreates the <img> (flash + stale heights). */
const stable = (src: string) => src.replace(/\?[^?]*$/, "");

class ImgWidget extends WidgetType {
  /** `src` identifies the figure for eq(); `pdf` (when set) draws it instead of an <img> */
  constructor(readonly src: string, readonly width: string, readonly height: string, readonly scale: number, readonly align: string, readonly version: number,
    readonly pdf?: (fit: PdfFit) => Promise<HTMLCanvasElement | null>) { super(); }
  eq(o: ImgWidget) { return stable(o.src) === stable(this.src) && o.width === this.width && o.height === this.height && o.scale === this.scale && o.align === this.align && o.version === this.version; }
  toDOM(view?: EditorView) {
    const d = document.createElement("div"); d.className = `myst-figure myst-figure-${this.align || "center"}`;
    if (this.pdf) { this.pdfInto(d, this.pdf, view); return d; }
    const i = document.createElement("img"); i.src = this.src; i.style.maxWidth = "100%";
    if (this.width) i.style.width = this.width;
    if (this.height) i.style.height = this.height;
    // the image's height is only known once it loads: tell CodeMirror, or its height map stays stale for everything below
    i.addEventListener("load", () => {
      if (this.scale && !this.width) i.style.width = `${(i.naturalWidth * this.scale) / 100}px`;
      view?.requestMeasure();
    });
    i.addEventListener("error", () => view?.requestMeasure());
    d.append(i); return d;
  }
  get estimatedHeight() { return this.pdf ? 300 : 240; }
  /**
   * A PDF is drawn at the size it is SHOWN (device pixels): rendering it larger and letting CSS shrink the canvas gives
   * jagged, aliased lines. The available width is only known once attached, and changes when the pane is resized, so
   * measure after layout and re-render when it moves by more than 20%.
   */
  private pdfInto(d: HTMLElement, pdf: (fit: PdfFit) => Promise<HTMLCanvasElement | null>, view?: EditorView) {
    d.classList.add("myst-figure-pdf");
    let box = 0, gen = 0;
    const draw = (b: number) => {
      box = b; const mine = ++gen;
      void pdf({ box: b, width: this.width, scale: this.scale }).then((cv) => {
        if (!cv || mine !== gen) return;
        cv.style.maxWidth = "100%";
        if (this.height) cv.style.height = this.height;
        d.replaceChildren(cv); view?.requestMeasure();
      }, () => { /* unreadable PDF: leave the block empty */ });
    };
    requestAnimationFrame(() => {
      draw(d.clientWidth || 700);
      if (typeof ResizeObserver === "undefined") return;
      const ro = new ResizeObserver(() => { const w = d.clientWidth; if (w && Math.abs(w - box) / box > 0.2) draw(w); });
      ro.observe(d);
      (d as any)._mystRo = ro;
    });
  }
  destroy(dom: HTMLElement) { (dom as any)._mystRo?.disconnect(); }
}

const ADM = new Set(["note", "warning", "tip", "important", "caution", "danger", "attention", "hint", "error", "seealso", "admonition", "versionadded", "versionchanged", "deprecated"]);
const CORE_ADM = new Set(["note", "warning", "tip", "important", "caution", "danger", "attention", "hint", "error", "seealso"]);
const label = (name: string, args: string) => {
  if (name === "container") return "";
  if (name === "admonition") return args || "Admonition";
  if (name === "versionadded") return `Added in version ${args}`.trim();
  if (name === "versionchanged") return `Changed in version ${args}`.trim();
  if (name === "deprecated") return `Deprecated since version ${args}`.trim();
  const nice = name.replace(/^prf:/, "").replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase());
  return args ? `${nice}: ${args}` : nice;
};
const lineDeco = (cls: string) => Decoration.line({ class: cls });
const mark = (cls: string) => Decoration.mark({ class: cls });
const hide = Decoration.replace({});

export interface MystState { scan: MystScan; index: DocIndex; deco: DecorationSet }

/** Everything a decoration pass needs; each pass appends to `out`. */
interface Ctx {
  cfg: MystConfig;
  doc: EditorState["doc"];
  ix: DocIndex;
  out: Range<Decoration>[];
  /** does any selection range touch [from, to]? (⇒ show source) */
  touches(from: number, to: number): boolean;
  /** document line for a 0-based line index (clamped) */
  line(i: number): { from: number; to: number; length: number; text: string };
}

function build(state: EditorState, sc: MystScan, ix: DocIndex): DecorationSet {
  const doc = state.doc;
  const sel = state.selection.ranges;
  const c: Ctx = {
    cfg: state.facet(configFacet), doc, ix, out: [],
    touches: (from, to) => sel.some((r) => r.from <= to && r.to >= from),
    line: (i) => doc.line(Math.min(i + 1, doc.lines)),
  };
  if (c.cfg.directives) for (const d of sc.directives) directive(c, d);
  if (c.cfg.roles) roles(c, sc);
  if (c.cfg.targets) targets(c, sc);
  if (c.cfg.xrefs) links(c, sc);
  if (c.cfg.citations) citations(c, sc);
  if (c.cfg.attrs) attributes(c, sc);
  if (c.cfg.comments) for (const k of sc.comments) c.out.push(mark("myst-comment").range(k.from, k.to));
  math(c, sc);
  return Decoration.set(c.out, true);
}

/* ------------------------------ directives ------------------------------ */

/** Fence/option/closer line indexes of a directive. */
const fenceLines = (d: Directive) => [d.openLine, ...d.optionLines, ...(d.closeLine !== null ? [d.closeLine] : [])];

/** Fence and option lines: shown as dimmed source while the cursor is inside the directive, otherwise collapsed away. */
function fenceSource(c: Ctx, d: Directive, inside: boolean) {
  for (const i of fenceLines(d)) {
    const l = c.line(i);
    if (!l.length) continue;
    if (inside) c.out.push(mark("myst-src").range(l.from, l.to));
    else c.out.push(hide.range(l.from, l.to), lineDeco("myst-opt-hidden").range(l.from));
  }
}

/** "Fig. 2 — caption" plus the name/label: the title of a directive box. */
function directiveTitle(c: Ctx, d: Directive, extra?: string): { text: string; anchor?: string } {
  const num = c.ix.numberAt.get(c.line(d.openLine).from);
  const counter = counterOf(d.name);
  const anchor = d.opts.name || d.opts.label;
  const base = num && counter && counter !== "math" ? `${NAME[counter]} ${num}${d.name === "table" && d.args ? ": " + d.args : ""}`
    : num && d.name === "math" ? `Equation (${num})`
    : d.name === "figure" || d.name === "image" ? "Figure"
    : d.inline ? label(d.name, "") : label(d.name, d.args);
  return { text: [base, extra].filter(Boolean).join(" — "), anchor };
}

function directive(c: Ctx, d: Directive) {
  if (d.name === "table") return tableDirective(c, d);
  if (d.name === "math" && c.cfg.mathLabels && c.cfg.renderMath && mathDirective(c, d)) return;
  if (d.name === "figure" || d.name === "image") return figureDirective(c, d);
  boxDirective(c, d);
}

/** Obsidian draws the table itself (with its own controls): no box, only a caption above and hidden fence/option lines. */
function tableDirective(c: Ctx, d: Directive) {
  const o = c.line(d.openLine);
  const inside = c.touches(o.from, c.line(d.lastLine).to);
  if (!inside) {
    const num = c.ix.numberAt.get(o.from);
    if (num || d.args) c.out.push(Decoration.widget({ widget: new CaptionWidget(num ? `${NAME.table} ${num}:` : "", d.args), side: -1, block: true }).range(o.from));
  }
  fenceSource(c, d, inside);
}

/** The `math` directive reads like a `$$` block: typeset, number at the right when labelled; cursor inside = source. Returns whether it drew. */
function mathDirective(c: Ctx, d: Directive): boolean {
  const o = c.line(d.openLine), endLine = c.line(d.closeLine ?? d.lastLine);
  if (c.touches(o.from, endLine.to)) return false;
  const last = d.closeLine ?? d.lastLine + 1;
  const body: string[] = d.args ? [d.args] : [];
  for (let i = d.openLine + 1; i < last; i++) if (!d.optionLines.includes(i)) body.push(c.line(i).text);
  const src = body.join("\n").trim();
  if (!src) return false;
  const n = c.ix.numberAt.get(o.from);
  c.out.push(Decoration.replace({ widget: new MathWidget(src, true, c.cfg.renderMath!, n ? `(${n})` : d.opts.label ? `(${d.opts.label})` : undefined), block: true }).range(o.from, endLine.to));
  return true;
}

/** An empty block: stands in for hidden lines, so they leave the DOM altogether instead of being squeezed to zero height by CSS. */
class GoneWidget extends WidgetType {
  eq() { return true; }
  get estimatedHeight() { return 0; }
  toDOM() { const d = document.createElement("div"); d.className = "myst-gone"; return d; }
  ignoreEvent() { return true; }
}
const gone = new GoneWidget();

/**
 * Like rendered MyST: image, then "Fig. N: caption" below it; no box. The opener and option lines (path, :name:, :width:)
 * are replaced by the image block (or an empty one) and the closer by an empty block, so no hidden `.cm-line`s remain.
 * With the cursor inside, the image sits above the dimmed source instead.
 */
function figureDirective(c: Ctx, d: Directive) {
  const o = c.line(d.openLine);
  const inside = c.touches(o.from, c.line(d.lastLine).to);
  let img: ImgWidget | null = null;
  if (c.cfg.figures && (c.cfg.resolveImage || c.cfg.renderPdf) && d.args) {
    const arg = d.args.split(/\s+/)[0];
    const scale = parseFloat(d.opts.scale ?? "");
    const pdfRef = c.cfg.renderPdf ? parsePdfRef(arg) : null;
    const render = c.cfg.renderPdf;
    const src = pdfRef ? arg : c.cfg.resolveImage?.(arg);
    if (src) img = new ImgWidget(src, d.opts.width ?? "", d.opts.height ?? "", isNaN(scale) ? 0 : scale, d.opts.align ?? "", c.cfg.fileVersion?.(pdfRef ? pdfRef.path : arg) ?? 0, pdfRef && render ? (fit: PdfFit) => render(pdfRef.path, pdfRef.page, fit) : undefined);
  }
  if (inside) {
    if (img) c.out.push(Decoration.widget({ widget: img, side: -1, block: true }).range(o.from));
    fenceSource(c, d, true);
    return;
  }
  const headEnd = c.line(d.optionLines.length ? Math.max(...d.optionLines) : d.openLine).to;
  c.out.push(Decoration.replace({ widget: img ?? gone, block: true }).range(o.from, headEnd));
  if (d.closeLine !== null) {
    const cl = c.line(d.closeLine);
    if (cl.length) c.out.push(Decoration.replace({ widget: gone, block: true }).range(cl.from, cl.to));
  }
  // caption = first paragraph of the body; the rest is the legend
  const last = d.closeLine ?? d.lastLine + 1;
  let first = -1;
  for (let i = d.openLine + 1; i < last; i++) {
    if (d.optionLines.includes(i)) continue;
    const blank = !c.line(i).text.trim();
    if (first < 0) { if (blank) continue; first = i; }
    else if (blank) break;
    c.out.push(lineDeco("myst-figcap").range(c.line(i).from));
  }
  if (first >= 0) {
    const num = c.ix.numberAt.get(o.from);
    c.out.push(Decoration.widget({ widget: new Chip(`${num ? `${NAME.figure} ${num}` : "Figure"}: `, "myst-fig-label"), side: -1 }).range(c.line(first).from));
  }
}

/** Admonition-like boxes (Markdown bodies) and raw-body directives (code-block, …): line classes, title, hidden syntax. */
function boxDirective(c: Ctx, d: Directive) {
  const safe = d.name.replace(/[^\w-]/g, "_");
  // `:class: tip` on an `admonition` styles it as that core type (MyST admonitions page)
  const viaClass = d.name === "admonition" ? d.opts.class?.split(/\s+/).find((k) => CORE_ADM.has(k)) : undefined;
  const kind = viaClass ? `myst-adm-${viaClass}` : ADM.has(d.name) ? `myst-adm-${d.name}` : d.name === "container" ? "myst-adm-container" : "myst-adm-generic";
  for (let i = d.openLine; i <= d.lastLine; i++) {
    let cls = `myst-dir myst-dir-${safe} ${kind} ${d.mdBody ? "myst-dir-md" : "myst-dir-raw"}`;
    if (i === d.openLine) cls += " myst-dir-first";
    if (i === d.lastLine) cls += " myst-dir-last";
    c.out.push(lineDeco(cls).range(c.line(i).from));
  }
  const o = c.line(d.openLine);
  if (d.mdBody) {
    // the opener is not a code fence for Obsidian (the parser filter hides it)
    if (o.length > 0) {
      const { text, anchor } = directiveTitle(c, d);
      if (c.touches(o.from, o.to)) c.out.push(mark("myst-src").range(o.from, o.to));
      else if (!text && !anchor) c.out.push(hide.range(o.from, o.to), lineDeco("myst-opt-hidden").range(o.from));
      else if (d.inline) {
        // `` ```{note} content ``: title above, only the fence prefix hidden, the content stays on the line
        c.out.push(Decoration.widget({ widget: new Chip(text, "myst-dir-title myst-title-block", undefined, anchor), side: -1, block: true }).range(o.from));
        c.out.push(hide.range(o.from, o.from + d.prefixLen));
      } else c.out.push(Decoration.replace({ widget: new Chip(text, "myst-dir-title", undefined, anchor) }).range(o.from, o.to));
    }
  } else {
    // raw body = a real code fence for Obsidian, which collapses/reveals the fence line itself. A widget INSIDE that
    // line would vanish with it, so the title is a block widget above the line, independent of Obsidian's handling.
    const caption = d.optionLines.map((i) => /^\s*:caption:\s*(.*)$/.exec(c.line(i).text)?.[1]?.trim()).find(Boolean);
    const title = directiveTitle(c, d, caption && caption !== "|" && caption !== ">" ? caption : undefined);
    c.out.push(Decoration.widget({ widget: new Chip(title.text, "myst-dir-title myst-title-block", undefined, title.anchor), side: -1, block: true }).range(o.from));
    // option lines are code content to Obsidian: hide them unless the cursor is anywhere in this directive
    const inside = c.touches(o.from, c.line(d.lastLine).to);
    for (const i of d.optionLines) {
      const l = c.line(i);
      if (inside || !l.length) c.out.push(mark("myst-dir-option").range(l.from, l.to));
      else c.out.push(hide.range(l.from, l.to), lineDeco("myst-opt-hidden").range(l.from));
    }
  }
  if (d.closeLine !== null) {
    const cl = c.line(d.closeLine);
    c.out.push(lineDeco("myst-dir-close").range(cl.from));
    if (cl.length > 0) c.out.push(c.touches(cl.from, cl.to) ? mark("myst-src").range(cl.from, cl.to) : hide.range(cl.from, cl.to));
  }
  if (d.mdBody) for (const i of d.optionLines) { const l = c.line(i); if (l.length) c.out.push(mark("myst-dir-option").range(l.from, l.to)); }
}

/* ------------------------------ inline constructs ------------------------------ */

const xrefChip = (text: string, found: boolean, label: string) => new Chip(text, `myst-xref ${found ? "" : "myst-xref-missing"}`, label);

function roles(c: Ctx, sc: MystScan) {
  const { cfg, doc, out } = c;
  for (const r of sc.roles) {
    if (cfg.citations && /^cite(:|$)/.test(r.name)) continue;  // drawn by the citation pass
    if (c.touches(r.from, r.to)) { out.push(mark("myst-src").range(r.from, r.contentFrom), mark("myst-src").range(r.contentTo, r.to)); continue; }
    if (cfg.xrefs && /^(ref|numref|eq|math:numref)$/.test(r.name)) {
      const content = doc.sliceString(r.contentFrom, r.contentTo);
      const t = /^(.*\S)\s+<([^<>]+)>$/.exec(content) ?? /^()<([^<>]+)>$/.exec(content);
      const lab = (t ? t[2] : content).trim(), explicit = t && t[1] ? t[1] : undefined;
      const e = lookupTarget(c.ix, cfg, lab);
      out.push(Decoration.replace({ widget: xrefChip(refDisplay(r.name, e, lab, explicit), !!e, lab) }).range(r.from, r.to));
      continue;
    }
    if (r.name === "math" && cfg.renderMath) { out.push(Decoration.replace({ widget: new MathWidget(doc.sliceString(r.contentFrom, r.contentTo), false, cfg.renderMath) }).range(r.from, r.to)); continue; }
    const shownTo = r.targetFrom ?? r.contentTo;  // `{ref}`text <target>`` shows only "text"
    out.push(hide.range(r.from, r.contentFrom), mark(`myst-role myst-role-${r.name.replace(/[^\w:-]/g, "_").replace(/:/g, "-")}`).range(r.contentFrom, shownTo), hide.range(shownTo, r.to));
  }
}

/** `(label)=` lines. */
function targets(c: Ctx, sc: MystScan) {
  for (const t of sc.targets) {
    const l = c.line(t.line);
    c.out.push(c.touches(l.from, l.to) ? mark("myst-src").range(l.from, l.to) : Decoration.replace({ widget: new Chip("", "myst-target", undefined, t.label) }).range(l.from, l.to));
  }
}

/** `[](#label)` and `[text](#label)`. */
function links(c: Ctx, sc: MystScan) {
  for (const l of sc.links) {
    if (c.touches(l.from, l.to)) continue;
    const e = lookupTarget(c.ix, c.cfg, l.label);
    if (l.textTo === l.textFrom) c.out.push(Decoration.replace({ widget: xrefChip(refDisplay("ref", e, l.label), !!e, l.label) }).range(l.from, l.to));
    else if (!e) c.out.push(mark("myst-xref-missing").range(l.textFrom, l.textTo));
  }
}

function citations(c: Ctx, sc: MystScan) {
  const lookup = c.cfg.citationLookup;
  for (const k of sc.citations) {
    if (c.touches(k.from, k.to)) { c.out.push(mark("myst-src").range(k.from, k.to)); continue; }
    const known = lookup ? citationKeys(k).every((key) => lookup(key)) : true;
    c.out.push(Decoration.replace({ widget: new Chip(formatCitation(k, lookup), `myst-cite ${known ? "" : "myst-cite-missing"}`) }).range(k.from, k.to));
  }
}

/** `{.class #id k=v}` lines and `[text]{..}` spans. */
function attributes(c: Ctx, sc: MystScan) {
  const { doc, out } = c;
  const classes = (cs: string[]) => cs.map((k) => `myst-attr-${k}`).join(" ");
  for (const a of sc.attrLines) {
    const l = c.line(a.line);
    const chip = [...a.attrs.classes.map((k) => "." + k), a.attrs.id ? "#" + a.attrs.id : "", ...Object.entries(a.attrs.kv).map(([k, v]) => `${k}=${v}`)].filter(Boolean).join(" ");
    out.push(c.touches(l.from, l.to) ? mark("myst-src").range(l.from, l.to) : Decoration.replace({ widget: new Chip(`{${chip}}`, "myst-attrs") }).range(l.from, l.to));
    // classes apply to the next block (MyST attrs_block): expose them as myst-attr-<class> on that line
    for (let i = a.line + 1; i < doc.lines; i++) {
      const nl = doc.line(i + 1);
      if (!nl.text.trim()) continue;
      if (a.attrs.classes.length) out.push(lineDeco(classes(a.attrs.classes)).range(nl.from));
      break;
    }
  }
  for (const a of sc.attrSpans) {
    if (c.touches(a.from, a.to)) continue;
    const cls = classes(a.attrs.classes);
    if (a.kind === "span") out.push(hide.range(a.from, a.textFrom), mark(`myst-span ${cls}`).range(a.textFrom, a.textTo), hide.range(a.textTo, a.to));
    else { out.push(hide.range(a.attrsFrom, a.to)); if (a.kind === "code" && cls) out.push(mark(cls).range(a.textFrom, a.textTo)); }
  }
}

/* ------------------------------ math ------------------------------ */

function math(c: Ctx, sc: MystScan) {
  const { cfg, doc, ix, out } = c;
  if (cfg.amsMath && cfg.renderMath) {
    for (const a of sc.amsBlocks) {
      if (c.touches(a.from, a.to)) continue;  // cursor inside: raw LaTeX
      out.push(Decoration.replace({ widget: new MathWidget(doc.sliceString(a.from, a.to), true, cfg.renderMath, ix.numberAt.has(a.from) ? `(${ix.numberAt.get(a.from)})` : undefined), block: true }).range(a.from, a.to));
    }
  }
  if (!cfg.mathLabels) return;
  const drawn = new Set<number>();
  if (cfg.renderMath) {
    // labelled display math is drawn by us (so the number can sit at the right of the equation, like LaTeX)
    for (const b of sc.mathBlocks) {
      if (c.touches(b.from, b.to)) continue;
      const m = sc.mathLabels.find((x) => x.from >= b.from && x.to <= b.to);
      const src = /^\s*\$\$([\s\S]*?)\$\$\s*\([^)]*\)\s*$/.exec(doc.sliceString(b.from, b.to))?.[1];
      if (!m || src === undefined) continue;
      const n = ix.numberAt.get(m.from);
      out.push(Decoration.replace({ widget: new MathWidget(src.trim(), true, cfg.renderMath, n ? `(${n})` : `(${m.label})`), block: true }).range(b.from, b.to));
      drawn.add(m.from);
    }
  }
  for (const m of sc.mathLabels) {
    if (drawn.has(m.from)) continue;
    const n = ix.numberAt.get(m.from);
    out.push(n && !c.touches(m.from, m.to) ? Decoration.replace({ widget: new Chip(`(${n})`, "myst-eq-label myst-eq-number", m.label) }).range(m.from, m.to) : mark("myst-eq-label").range(m.from, m.to));
  }
}

function lookupTarget(ix: DocIndex, cfg: { projectTarget?: (l: string) => TargetEntry | undefined }, label: string) {
  return ix.targets.get(label) ?? cfg.projectTarget?.(label);
}

export const mystField = StateField.define<MystState>({
  create(state) { const t = state.doc.toString(), s = scan(t), ix = buildIndex(s, t); return { scan: s, index: ix, deco: build(state, s, ix) }; },
  update(v, tr) {
    let { scan: sc, index: ix } = v;
    if (tr.docChanged) { const t = tr.newDoc.toString(); sc = scan(t); ix = buildIndex(sc, t); }
    else if (!tr.selection && !tr.effects.some((e) => e.is(refresh))) return v;
    return { scan: sc, index: ix, deco: build(tr.state, sc, ix) };
  },
  provide: (f) => [
    EditorView.decorations.from(f, (v) => v.deco),
    // Cmd/Ctrl-click a cross-reference to jump to its target (this note, or another note via the host)
    EditorView.domEventHandlers({
      mousedown(e, view) {
        const el = (e.target as HTMLElement | null)?.closest?.("[data-myst-ref]") as HTMLElement | null;
        if (!el || !(e.metaKey || e.ctrlKey)) return false;
        const label = el.dataset.mystRef!;
        const hit = view.state.field(f).index.targets.get(label);
        if (hit) view.dispatch({ selection: { anchor: hit.pos }, scrollIntoView: true });
        else view.state.facet(configFacet).openTarget?.(label);
        e.preventDefault();
        return true;
      },
    }),
  ],
});
