// @vitest-environment jsdom
import { describe, it, expect, beforeAll } from "vitest";
import { EditorState, EditorSelection } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { StreamLanguage } from "@codemirror/language";
import { mystExtension, defaultConfig, mystField, refresh, MystConfig } from "../src/cm";
import { mystLineFilter } from "../src/cm/parser-filter";
import { installFilter } from "@shared/stream-filter";
import { wdiffLineFilter } from "../../wdiff/src/cm/parser-filter";
import { runParser } from "./harness";
import fs from "node:fs";
import path from "node:path";

beforeAll(() => {
  (Range.prototype as any).getClientRects = () => []; (Range.prototype as any).getBoundingClientRect = () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 });
  (Element.prototype as any).getClientRects = () => [];
});

function make(doc: string, cursor = 0, cfg: Partial<MystConfig> = {}) {
  const state = EditorState.create({ doc, selection: EditorSelection.cursor(cursor), extensions: [mystExtension({ ...defaultConfig(), ...cfg })] });
  return new EditorView({ state, parent: document.body });
}
const decos = (v: EditorView) => {
  const out: { from: number; to: number; cls: string; kind: "line" | "mark" | "hide" | "widget"; text?: string; anchor?: string }[] = [];
  for (const it = v.state.field(mystField).deco.iter(); it.value; it.next()) {
    const s: any = it.value.spec;
    out.push({ from: it.from, to: it.to, cls: s.class ?? "", kind: s.widget ? "widget" : s.class ? (it.from === it.to ? "line" : "mark") : "hide", text: s.widget?.text, anchor: s.widget?.anchor });
  }
  return out;
};

describe("raw-body directives (code-block)", () => {
  const doc = "x\n```{code-block} python\n:caption: example\nprint(1)\n```\ny";
  it("title (with caption) is a block widget above the fence; caption line hidden unless cursor is inside", () => {
    const out = decos(make(doc, 0));
    expect(out.find((x) => x.kind === "widget")?.text).toBe("Code block: python — example");
    const capFrom = doc.indexOf(":caption");
    expect(out.some((x) => x.kind === "hide" && x.from === capFrom)).toBe(true);
    const inside = decos(make(doc, doc.indexOf("print")));
    expect(inside.some((x) => x.kind === "hide" && x.from === capFrom)).toBe(false);
    expect(inside.some((x) => x.kind === "mark" && x.cls === "myst-dir-option")).toBe(true);
  });
});

describe("MyST syntax coverage (decorations)", () => {
  it("no-argument admonition: text after the name is content; title is a block widget, only the fence prefix hidden", () => {
    const doc = "```{note} Short **content**\n```";
    const d = decos(make(doc, doc.length));
    const w = d.find((x) => x.kind === "widget");
    expect(w?.text).toBe("Note");
    expect(d.some((x) => x.kind === "hide" && x.from === 0 && x.to === "```{note} ".length)).toBe(true);
  });
  it(":class: tip styles an admonition as a tip; :name: shows an anchor in the title", () => {
    const doc = "::::{admonition} Mine\n:class: tip\n:name: my-ref\nbody\n::::";
    const d = decos(make(doc, doc.length));
    expect(d.some((x) => x.cls.includes("myst-adm-tip"))).toBe(true);
    expect(d.find((x) => x.kind === "widget")?.anchor).toBe("my-ref");
  });
  it("{ref}`text <target>` shows only the text; % comments dimmed; amsmath blocks typeset", () => {
    const render = (s: string) => { const e = document.createElement("i"); e.textContent = s; return e; };
    const doc = "{ref}`Shown <tgt>`\n% hi\n\\begin{align}\na\n\\end{align}\nend";
    const d = decos(make(doc, doc.length, { renderMath: render }));
    expect(d.find((x) => x.kind === "widget" && x.from === 0)?.text).toBe("Shown");
    expect(d.some((x) => x.cls === "myst-comment")).toBe(true);
    expect(d.some((x) => x.kind === "widget" && doc.slice(x.from, x.to).startsWith("\\begin{align}"))).toBe(true);
  });
});

describe("math role", () => {
  it("typeset through the injected renderer, source when the cursor touches it", () => {
    const render = (s: string) => { const e = document.createElement("i"); e.textContent = "R:" + s; return e; };
    const doc = "a {math}`E=mc^2` b";
    const out = decos(make(doc, 0, { renderMath: render }));
    expect(out.some((x) => x.kind === "widget" && x.from === 2)).toBe(true);
    expect(decos(make(doc, 6, { renderMath: render })).some((x) => x.kind === "widget")).toBe(false);
    expect(decos(make(doc, 0)).some((x) => x.cls.includes("myst-role-math"))).toBe(true);
  });
});

describe("directives", () => {
  const doc = "intro\n```{admonition} Heads up\nbody **md**\n```\nafter";
  it("opener becomes a title chip, closer is hidden, body lines get box classes", () => {
    const d = decos(make(doc, 0));
    expect(d.find((x) => x.kind === "widget")?.text).toBe("Heads up");
    expect(d.filter((x) => x.kind === "line" && x.cls.includes("myst-adm-admonition")).length).toBe(3);
    expect(d.some((x) => x.kind === "hide" && x.from === doc.indexOf("```\nafter") && x.to === doc.indexOf("```\nafter") + 3)).toBe(true);
  });
  it("cursor on the opener line reveals the source instead of the chip", () => {
    const d = decos(make(doc, 8));
    expect(d.some((x) => x.kind === "widget")).toBe(false);
    expect(d.some((x) => x.cls === "myst-src")).toBe(true);
  });
  it("admonition uses its argument as the title", () => {
    expect(decos(make(":::{admonition} My Title\nx\n:::", 27)).find((x) => x.kind === "widget")?.text).toBe("My Title");
  });
  it("nested directives each get classes, with depth-appropriate chips", () => {
    const d = decos(make("::::{note}\n:::{tip}\nx\n:::\n::::", 24));
    expect(d.filter((x) => x.kind === "widget").map((x) => x.text)).toEqual(["Note", "Tip"]);
  });
  it("config switches constructs off", () => {
    expect(decos(make(doc, 0, { directives: false })).length).toBe(0);
  });
});

describe("roles, targets, math labels", () => {
  it("role hides {name} and backticks, marks content", () => {
    const t = "see {sub}`lbl` ok";
    const d = decos(make(t, 0));
    expect(d.filter((x) => x.kind === "hide").map((x) => [x.from, x.to])).toEqual([[4, 10], [13, 14]]);
    expect(d.find((x) => x.cls.includes("myst-role-sub"))).toMatchObject({ from: 10, to: 13 });
  });
  it("role reveals when the cursor is in it", () => {
    expect(decos(make("see {sub}`lbl` ok", 8)).some((x) => x.kind === "hide")).toBe(false);
  });
  it("target line becomes a chip", () => {
    expect(decos(make("(sec-a)=\n# T", 5)).some((x) => x.kind === "widget" && x.anchor === "sec-a")).toBe(false); // cursor on it => source
    expect(decos(make("(sec-a)=\n# T", 10)).some((x) => x.kind === "widget" && x.anchor === "sec-a")).toBe(true);
  });
  it("labeled math label is replaced by its equation number; source label when the cursor is on it", () => {
    const doc = "$$\nx\n$$ (eq1)";
    expect(decos(make(doc, 0)).find((x) => x.kind === "widget")?.text).toBe("(1)");
    expect(decos(make(doc, doc.length)).some((x) => x.cls === "myst-eq-label" && x.kind === "mark")).toBe(true);
  });
  it("equation numbering counts labelled $$ blocks, {math} directives and non-starred amsmath in document order", () => {
    const doc = "$$\na\n$$ (e1)\n\n\\begin{align}\nb\n\\end{align}\n\n\\begin{align*}\nc\n\\end{align*}\n\n```{math}\n:label: e3\nd\n```\n\nsee {eq}`e3` and {eq}`e1` and {numref}`e3` and {ref}`nope`";
    const d = decos(make(doc, 0, { renderMath: (s) => document.createElement("i") }));
    const texts = d.filter((x) => x.kind === "widget").map((x) => x.text);
    expect(texts).toContain("(1)");
    expect(texts).toContain("(3)");          // e3 via {eq}
    expect(texts).not.toContain("Eq. (3)");  // {numref} of an equation reads the same as {eq}: "(3)"
    expect(texts).toContain("nope");         // unresolved ref shows its label
  });
  it("table directive: no box, caption block above, fence/option lines hidden (Obsidian draws the table)", () => {
    const doc = ":::{table} Cap\n:name: t1\n| a |\n| - |\n| 1 |\n:::\nafter";
    const d = decos(make(doc, doc.length));
    expect(d.some((x) => x.kind === "line" && x.cls.includes("myst-dir"))).toBe(false);
    expect(d.some((x) => x.kind === "widget" && x.from === 0)).toBe(true);
    const cap = Array.from(document.querySelectorAll(".myst-caption")).pop()!;
    expect(cap.textContent).toBe("Table 1: Cap");
    expect(cap.querySelector(".myst-fig-label")?.textContent).toBe("Table 1: ");
    expect(d.filter((x) => x.kind === "hide").length).toBe(3);
  });
  it("labelled $$ block is drawn by us with its number as a tag; cursor inside shows the source", () => {
    const render = () => document.createElement("i");
    const doc = "a\n\n$$\nx^2\n$$ (lbl)\n\nb";
    const d = decos(make(doc, 0, { renderMath: render }));
    const w = d.find((x) => x.kind === "widget" && doc.slice(x.from, x.to).startsWith("$$"));
    expect(w).toBeTruthy();
    expect(decos(make(doc, doc.indexOf("x^2"), { renderMath: render })).some((x) => x.kind === "widget" && doc.slice(x.from, x.to).startsWith("$$"))).toBe(false);
  });
  it("figure: image widget + caption styling, no box; fence/option lines hidden unless the cursor is inside", () => {
    const doc = "```{figure} pic.png\n:name: f1\n:width: 50%\nThe caption\n\nlegend\n```\nafter";
    const o = { resolveImage: (p: string) => "app://" + p };
    const d = decos(make(doc, doc.length, o));
    expect(d.some((x) => x.kind === "line" && x.cls.includes("myst-dir"))).toBe(false);
    expect(d.filter((x) => x.cls === "myst-figcap").length).toBe(1);               // caption paragraph only, not the legend
    expect(d.filter((x) => x.kind === "hide").length).toBe(0);                      // no zero-height hidden lines any more
    const head = doc.indexOf("\nThe caption");
    expect(d.some((x) => x.kind === "widget" && x.from === 0 && x.to === head)).toBe(true);   // opener + options = the image block
    const closer = doc.lastIndexOf("```");
    expect(d.some((x) => x.kind === "widget" && x.from === closer && x.to === closer + 3)).toBe(true);   // closer = empty block
    expect(d.some((x) => x.kind === "widget" && x.text === "Fig. 1: ")).toBe(true);
    const img = Array.from(document.querySelectorAll(".myst-figure img")).pop() as HTMLImageElement | undefined;
    expect(img?.style.width).toBe("50%");
    const inside = decos(make(doc, doc.indexOf("caption"), o));
    expect(inside.some((x) => x.kind === "hide")).toBe(false);
    expect(inside.some((x) => x.kind === "widget" && x.from === 0)).toBe(true);      // image still shown
  });
  it("{math} directive is typeset like a $$ block (number tag when labelled); source when the cursor is inside", () => {
    const render = (src: string) => { const e = document.createElement("i"); e.textContent = src; return e; };
    const doc = "a\n\n```{math} x^2\n:label: lab\ny &= z \\\\\n   &= w\n\nsecond\n```\n\nb";
    const d = decos(make(doc, 0, { renderMath: render }));
    const w = d.find((x) => x.kind === "widget" && doc.slice(x.from, x.to).startsWith("```{math}"));
    expect(w).toBeTruthy();
    expect(d.some((x) => x.kind === "widget" && x.text?.includes("Equation"))).toBe(false);   // no code-block title chip
    const html = Array.from(document.querySelectorAll(".myst-math-block")).pop()!.textContent!;
    expect(html).toContain("\\begin{aligned}x^2");      // alignment wrapped
    expect(html).toContain("x^2");                       // argument form is part of the body
    expect(html).toContain("(1)");                       // labelled → numbered
    expect(decos(make(doc, doc.indexOf("second"), { renderMath: render })).some((x) => x.kind === "widget" && doc.slice(x.from, x.to).startsWith("```{math}"))).toBe(false);
  });
  it("citations render as formatted text from the lookup, else the citekey; attrs and figures", () => {
    const lookup = (k: string) => k === "a1" ? { id: "a1", authors: [{ family: "Cockett" }], year: "2015" } : undefined;
    const doc = "x [@a1, p. 3; @zz] and @a1 {cite:p}`a1`\n\n{.big #sec}\nPara [t]{.hl}\n\n```{figure} pic.png\n:name: f1\nCap\n```\n\n{ref}`f1` {numref}`f1`";
    const d = decos(make(doc, 0, { citationLookup: lookup, resolveImage: (p) => "app://" + p }));
    const texts = d.filter((x) => x.kind === "widget").map((x) => x.text);
    expect(texts).toContain("(Cockett, 2015, p. 3; zz)");
    expect(texts).toContain("Cockett (2015)");
    expect(texts).toContain("(Cockett, 2015)");
    expect(texts).toContain("{.big #sec}");
    expect(texts).toContain("Cap");           // {ref} to a figure shows its caption
    expect(texts).toContain("Fig. 1");       // {numref}
    expect(d.some((x) => x.cls.includes("myst-attr-big"))).toBe(true);
    expect(d.some((x) => x.cls.includes("myst-span"))).toBe(true);
  });
});

function mockMode() {
  return {
    startState: () => ({ fence: false }),
    copyState: (s: any) => ({ ...s }),
    blankLine: () => null,
    token(stream: any, s: any): string | null {
      if (stream.sol() && stream.match(/^```/)) { s.fence = !s.fence; stream.skipToEnd(); return "formatting-code-block"; }
      stream.skipToEnd();
      return s.fence ? "codeblock" : "text";
    },
  };
}
const mk = () => (StreamLanguage.define(mockMode() as any) as any).streamParser;

describe("parser filter: Markdown-bodied directives are Markdown, not code", () => {
  const doc = "```{note} T\n:class: x\nbody line\n```\nafter\n```python\ncode\n```";
  it("without the filter the note body is a code block (the problem)", () => {
    const { toks } = runParser(mk(), doc);
    expect(toks.find((t) => t[0] === "body line")![1]).toBe("codeblock");
  });
  it("with the filter the body is text; fence/option lines are hidden; real code fences untouched", () => {
    const p = mk(); installFilter(p, mystLineFilter, "myst");
    const { toks } = runParser(p, doc);
    expect(toks.find((t) => t[0] === "body line")![1]).toBe("text");
    expect(toks.find((t) => t[0] === "after")![1]).toBe("text");
    expect(toks.find((t) => t[0] === "code")![1]).toBe("codeblock");
    expect(toks.filter((t) => t[1] === "myst-hidden").map((t) => t[0])).toEqual(["```{note} ", ":class: x", "```"]);
  });
  it("raw-body directive (code-block) stays code", () => {
    const p = mk(); installFilter(p, mystLineFilter, "myst");
    const { toks } = runParser(p, "```{code-block} python\nx = 1\n```");
    expect(toks.find((t) => t[0] === "x = 1")![1]).toBe("codeblock");
  });
});

describe("composition: wdiff + myst installed on the same parser", () => {
  it("diff markup inside a directive body: deleted text hidden, body still Markdown", () => {
    const p = mk();
    installFilter(p, wdiffLineFilter, "wdiff");
    installFilter(p, mystLineFilter, "myst");
    const { toks } = runParser(p, "```{note}\nkeep {--gone--}{++new++}\n```");
    expect(toks.map((t) => t[0]).join("")).toBe("```{note}\nkeep {--gone--}{++new++}\n```".replace(/\n/g, ""));
    expect(toks.some((t) => t[1] === "wdiff-hidden")).toBe(false); // adopted into the neighbouring token
    const keep = toks.find((t) => t[0].startsWith("keep"))!;
    expect(keep[1]).toBe("text");
    expect(keep[0]).toContain("{--gone--}");
  });
  it("either order works", () => {
    const p = mk();
    installFilter(p, mystLineFilter, "myst");
    installFilter(p, wdiffLineFilter, "wdiff");
    const { toks } = runParser(p, "```{note}\nkeep {--gone--}\n```");
    expect(toks.find((t) => t[0].startsWith("keep"))![1]).toBe("text");
    expect(toks.some((t) => t[1] === "wdiff-hidden")).toBe(false);
    expect(toks.find((t) => t[0] === "{--gone--}")![1]).toBe("text"); // continues the previous token's style
  });
});

describe("corpus: every test-vault note", () => {
  const dir = path.resolve(__dirname, "../../../test-vault/myst");
  const stubs: Partial<MystConfig> = {
    renderMath: (src) => { const e = document.createElement("span"); e.textContent = src; return e; },
    resolveImage: (p) => `app://${p}`,
    citationLookup: (k) => (k === "known" ? { id: "known", authors: [{ family: "Doe" }], year: "2020" } : undefined),
  };
  for (const name of fs.readdirSync(dir).filter((f) => f.endsWith(".md"))) {
    it(`${name}: decorations build for a cursor on every line (no throw, ranges inside the document)`, () => {
      const doc = fs.readFileSync(path.join(dir, name), "utf8");
      const starts = [0, ...[...doc.matchAll(/\n/g)].map((m) => m.index! + 1)].filter((i) => i <= doc.length);
      for (const at of starts) {
        const v = make(doc, at, stubs);
        for (const d of decos(v)) { expect(d.from).toBeGreaterThanOrEqual(0); expect(d.to).toBeLessThanOrEqual(doc.length); }
        v.destroy();
      }
    });
  }
});

describe("PDF figures", () => {
  const doc = "```{figure} plots/a.pdf#page=2\n:width: 50%\nCaption.\n```";
  const widgets = (v: EditorView) => { const out: any[] = []; for (const it = v.state.field(mystField).deco.iter(); it.value; it.next()) { const w = (it.value.spec as any).widget; if (w?.src) out.push(w); } return out; };
  const tick = () => new Promise((r) => setTimeout(r, 20));
  it("asks renderPdf for the page, with the available width and the :width: option, and shows its canvas (no <img>)", async () => {
    const calls: [string, number, any][] = [];
    const v = make(doc, doc.length, { resolveImage: () => "app://x", renderPdf: async (p, n, fit) => { calls.push([p, n, fit]); return document.createElement("canvas"); } });
    const dom: HTMLElement = widgets(v)[0].toDOM(v);
    await tick();
    expect(calls.length).toBeGreaterThan(0); // the view itself also draws the widget
    for (const [p, n, fit] of calls) { expect([p, n]).toEqual(["plots/a.pdf", 2]); expect(fit).toMatchObject({ width: "50%", scale: 0 }); expect(fit.box).toBeGreaterThan(0); }
    expect(dom.querySelector("img")).toBeNull();
    expect(dom.querySelector("canvas")).toBeTruthy();
  });
  it("survives an unreadable PDF", async () => {
    const plain = "```{figure} a.pdf\nCaption.\n```";
    const v = make(plain, plain.length, { renderPdf: async () => null });
    const dom: HTMLElement = widgets(v)[0].toDOM(v);
    await tick();
    expect(dom.querySelector("canvas")).toBeNull();
  });
  it("non-PDF figures still use <img>", () => {
    const d = "```{figure} a.png\nC.\n```";
    const v = make(d, d.length, { resolveImage: () => "app://a.png", renderPdf: async () => null });
    expect((widgets(v)[0].toDOM(v) as HTMLElement).querySelector("img")).toBeTruthy();
  });
});

describe("figures follow their file", () => {
  it("redraws an image or PDF figure only when the file's version changes", () => {
    for (const arg of ["a.png", "a.pdf"]) {
      let version = 1;
      const doc = "```{figure} " + arg + "\nC.\n```";
      const v = make(doc, doc.length, { resolveImage: (p) => "app://" + p, renderPdf: async () => null, fileVersion: () => version });
      const widget = () => { for (const it = v.state.field(mystField).deco.iter(); it.value; it.next()) { const w = (it.value.spec as any).widget; if (w?.src) return w; } };
      const before = widget();
      v.dispatch({ effects: refresh.of(null) });
      expect(widget().eq(before)).toBe(true);
      version = 2;
      v.dispatch({ effects: refresh.of(null) });
      expect(widget().eq(before)).toBe(false);
    }
  });
});
