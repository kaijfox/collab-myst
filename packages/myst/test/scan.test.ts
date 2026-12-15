import { describe, it, expect } from "vitest";
import { scan, step, initialState } from "../src/core/scan";

describe("directives", () => {
  it("backtick and colon fences, with args", () => {
    const s = scan("```{note} Title here\nbody\n```\n\n:::{warning}\nw\n:::");
    expect(s.directives.map((d) => [d.name, d.args, d.char, d.openLine, d.closeLine])).toEqual([
      ["note", "Title here", "`", 0, 2], ["warning", "", ":", 4, 6],
    ]);
  });
  it("nesting by fence length; inner colon fences inside a longer outer", () => {
    const s = scan("::::{note}\n:::{tip}\ninner\n:::\nouter\n::::");
    expect(s.directives.map((d) => [d.name, d.depth, d.closeLine])).toEqual([["note", 0, 5], ["tip", 1, 3]]);
  });
  it("a shorter fence does not close a longer one", () => {
    const s = scan("````{note}\n```\nx\n```\n````");
    expect(s.directives[0].closeLine).toBe(4);
  });
  it("raw-body directive (code-block) body is opaque: no roles, no nested directives", () => {
    const s = scan("```{code-block} python\n:caption: x\n{ref}`a`\n```{note}\n```");
    expect(s.roles).toEqual([]);
    expect(s.directives.map((d) => d.name)).toEqual(["code-block"]);
    expect(s.directives[0].optionLines).toEqual([1]);
  });
  it("ordinary code fences are opaque and don't produce directives", () => {
    const s = scan("```python\n{ref}`x`\n```\n{ref}`y`");
    expect(s.directives).toEqual([]);
    expect(s.roles.map((r) => r.name)).toEqual(["ref"]);
    expect(s.roles[0].from).toBe(s.roles[0].contentFrom - 6);
  });
  it("unclosed directive runs to the end of the document", () => {
    const s = scan("```{note}\nbody\nmore");
    expect(s.directives[0]).toMatchObject({ closeLine: null, lastLine: 2 });
  });
  it("options only directly after the opener", () => {
    const s = scan(":::{note}\n:class: x\n:name: y\ntext\n:z: not-an-option\n:::");
    expect(s.directives[0].optionLines).toEqual([1, 2]);
  });
  it("':::' without braces is plain text, not a fence", () => {
    expect(scan(":::\nhello\n:::").directives).toEqual([]);
  });
});

describe("inline + single-line constructs", () => {
  it("roles with offsets", () => {
    const t = "see {ref}`label` and {math}`x^2`";
    const r = scan(t).roles;
    expect(r.map((x) => [x.name, t.slice(x.contentFrom, x.contentTo)])).toEqual([["ref", "label"], ["math", "x^2"]]);
    expect(t.slice(r[0].from, r[0].to)).toBe("{ref}`label`");
  });
  it("targets", () => { expect(scan("(my-label)=\n# Title").targets).toEqual([{ label: "my-label", line: 0 }]); });
  it("labeled math", () => {
    const t = "$$\nx = 1\n$$ (eq:one)";
    const m = scan(t).mathLabels;
    expect(m.map((x) => t.slice(x.from, x.to))).toEqual(["(eq:one)"]);
  });
  it("MyST syntax-page coverage: shorthand content, option continuation, YAML options, containers, ams, comments, ref text", () => {
    const sc = scan([
      "```{note} Short **content**", "```",
      "```{code-block} python", ":caption: |", ":     two", ":     lines", "x = 1", "```",
      "```{figure} a.png", "---", "name: fig-a", "---", "Caption", "```",
      ":::bg-primary", "text", ":::",
      "% a comment", "%% obsidian comment",
      "\\begin{align}", "a &= b", "\\end{align}",
      "$$", "\\begin{align}", "x", "\\end{align}", "$$",
      "see {ref}`Shown text <target-id>` and {eq}`mymath`",
    ].join("\n"));
    const [note, cb, fig, box] = sc.directives;
    expect([note.inline, note.prefixLen]).toEqual([true, "```{note} ".length]);
    expect(cb.optionLines.length).toBe(3);                // continuation lines are options, not code
    expect(cb.opts.caption).toBe("|");
    expect(fig.optionLines.length).toBe(3);               // --- / name: / ---
    expect(box.name).toBe("container");
    expect(sc.comments.length).toBe(1);                   // %% is Obsidian's comment, not MyST's
    expect(sc.amsBlocks.map((a) => a.env)).toEqual(["align"]); // the one inside $$ ... $$ is left to Obsidian
    expect(sc.roles[0].targetFrom).toBeGreaterThan(sc.roles[0].contentFrom);
    expect(sc.roles[1].targetFrom).toBeUndefined();
  });
  it("all single-line options are captured (width, scale, align …), not just name/label/caption/class", () => {
    const d = scan("```{figure} a.png\n:width: 50%\n:scale: 40 %\n:align: left\n:name: f\ncap\n```").directives[0];
    expect(d.opts).toEqual({ width: "50%", scale: "40 %", align: "left", name: "f" });
  });
  it("nothing found in plain markdown", () => {
    expect(scan("# hi\n\nplain *text* with `code` and {braces}")).toEqual({ directives: [], roles: [], targets: [], mathLabels: [], comments: [], amsBlocks: [], mathBlocks: [], headings: [{ line: 0, level: 1, text: "hi", from: 0 }], attrLines: [], attrSpans: [], links: [], citations: [] });
  });
});

describe("stepper", () => {
  it("close/open roles per line", () => {
    const st = initialState();
    expect(["```{note}", "x", "```", "y"].map((l) => step(l, st).role)).toEqual(["open", "body", "close", "plain"]);
  });
});

describe("robustness", () => {
  it("a malformed %-escape in a link label does not throw (it would break the editor field)", () => {
    const s = scan("see [x](#100%) and [y](#a%20b) and [z](#%E0%A4%A)");
    expect(s.links.map((l) => l.label)).toEqual(["100%", "a b", "%E0%A4%A"]);
  });
  it("scans the same text identically twice (module-level regexes are reset)", () => {
    const t = "[a](#x) `c`{.k} [b](#y)";
    expect(scan(t)).toEqual(scan(t));
  });
});
