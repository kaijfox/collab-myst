import { describe, it, expect } from "vitest";
import { parseAttrs } from "../src/core/attrs";
import { findCitations, citeRole, formatCitation } from "../src/core/citations";
import { parseBibtex, parseCslJson } from "../src/core/bib";
import { CitationRegistry } from "../src/core/citation-registry";
import { scan } from "../src/core/scan";
import { buildIndex, refDisplay } from "../src/core/index";

describe("attrs", () => {
  it("parses classes, id, key=value; rejects roles and prose", () => {
    expect(parseAttrs(".a .b #id w=100px t=\"x y\"")).toEqual({ id: "id", classes: ["a", "b"], kv: { w: "100px", t: "x y" } });
    expect(parseAttrs("note")).toBeNull();
    expect(parseAttrs("")).toBeNull();
  });
  it("scan finds block lines and inline spans", () => {
    const sc = scan("{.big #sec}\nPara [t]{.hl} and `a = 1`{l=python} ![i](x.png){w=10px} [plain](#lbl)");
    expect(sc.attrLines.length).toBe(1);
    expect(sc.attrSpans.map((a) => a.kind)).toEqual(["span", "code", "image"]);
    expect(sc.links.map((l) => l.label)).toEqual(["lbl"]);
  });
});

describe("citations", () => {
  const cite = (s: string) => findCitations(s, 0);
  it("narrative, parenthetical, grouped, prefix/suffix, year-only", () => {
    expect(cite("see @cockett2015 [pg. 22] ok")[0]).toMatchObject({ narrative: true, items: [{ key: "cockett2015", suffix: "pg. 22" }] });
    const g = cite("[@a1; @b2]")[0];
    expect(g.narrative).toBe(false); expect(g.items.map((i) => i.key)).toEqual(["a1", "b2"]);
    expect(cite("[e.g. @a1, pg. 22]")[0].items[0]).toMatchObject({ prefix: "e.g.", suffix: "pg. 22" });
    expect(cite("[-@a1]")[0].items[0].yearOnly).toBe(true);
  });
  it("ignores emails, URLs, links, code and footnotes", () => {
    for (const s of ["mail me@example.com", "https://hackmd.io/@turingway/x", "[@jupyter-book](http://x)", "`@a1`", "[^1]"]) expect(cite(s)).toEqual([]);
  });
  it("roles: cite (narrative), cite:p (parenthetical), prefix/suffix, multiple", () => {
    expect(citeRole("cite:p", "{see}a1{fig 1}; b2", 0, 1)).toMatchObject({ narrative: false, items: [{ key: "a1", prefix: "see", suffix: "fig 1" }, { key: "b2" }] });
    expect(citeRole("cite", "a1", 0, 1)!.narrative).toBe(true);
    expect(citeRole("ref", "a1", 0, 1)).toBeNull();
  });
  it("formatting: citekey without data, author-year with data", () => {
    const c = cite("[@a1, p. 3; @zz]")[0];
    const lookup = (k: string) => k === "a1" ? { id: "a1", authors: [{ family: "Cockett" }, { family: "Heagy" }, { family: "X" }], year: "2015" } : undefined;
    expect(formatCitation(c)).toBe("(a1, p. 3; zz)");
    expect(formatCitation(c, lookup)).toBe("(Cockett et al., 2015, p. 3; zz)");
    expect(formatCitation(cite("@a1")[0], lookup)).toBe("Cockett et al. (2015)");
    expect(formatCitation(cite("[-@a1]")[0], lookup)).toBe("(2015)");
  });
  it("registry: first provider that knows the key wins; changes notify", () => {
    const r = new CitationRegistry(); let n = 0; r.onChange(() => n++);
    const h = r.register({ id: "p", get: (k) => (k === "x" ? { id: "x", authors: [], year: "1" } : undefined) });
    expect(r.lookup("x")?.year).toBe("1"); expect(r.lookup("y")).toBeUndefined();
    h.unregister(); expect(r.lookup("x")).toBeUndefined(); expect(n).toBe(2);
  });
});

describe("bibliography readers", () => {
  it("BibTeX", () => {
    const e = parseBibtex(`@article{cockett2015,\n author = {Cockett, Rowan and Kang, Seogi},\n title = {SimPEG: {An} open source framework},\n year = 2015,\n doi = "10.1/x"\n}\n@comment{x}\n@book{who, author={{World Health Organization}}, date={2020-01-01}, title={T}}`);
    expect(e.map((x) => x.id)).toEqual(["cockett2015", "who"]);
    expect(e[0]).toMatchObject({ year: "2015", title: "SimPEG: An open source framework", doi: "10.1/x" });
    expect(e[0].authors[0]).toEqual({ family: "Cockett", given: "Rowan" });
    expect(e[1].authors[0]).toEqual({ literal: "World Health Organization" }); expect(e[1].year).toBe("2020");
  });
  it("malformed BibTeX (unterminated quote, unbalanced brace, no key) never throws", () => {
    expect(() => parseBibtex('@article{k, title = "never closed, year = 2000}')).not.toThrow();
    expect(() => parseBibtex("@article{k, title = {open")).not.toThrow();
    expect(() => parseBibtex("@article{}\n@")).not.toThrow();
    expect(parseCslJson("not json")).toEqual([]);
  });
  it("CSL-JSON", () => {
    const e = parseCslJson(JSON.stringify([{ id: "k", author: [{ family: "F", given: "G" }], issued: { "date-parts": [[1999]] }, title: "T", DOI: "d" }]));
    expect(e[0]).toMatchObject({ id: "k", year: "1999", doi: "d" });
  });
});

describe("target index and numbering", () => {
  const doc = [
    "(sec)=", "## A section", "",
    "```{figure} a.png", ":name: fig-a", "A caption", "```", "",
    "```{figure} b.png", ":name: fig-b", "Second", "```", "",
    ":::{table} Tab cap", ":name: tab-a", "| a |", ":::", "",
    "$$", "x", "$$ (eq1)", "",
    "\\begin{align}", "y", "\\end{align}", "",
    "```{math}", ":label: eq3", "z", "```",
  ].join("\n");
  const ix = buildIndex(scan(doc), doc);
  it("numbers figures, tables, equations independently in document order", () => {
    expect(ix.targets.get("fig-a")).toMatchObject({ kind: "figure", number: 1, title: "A caption" });
    expect(ix.targets.get("fig-b")?.number).toBe(2);
    expect(ix.targets.get("tab-a")).toMatchObject({ kind: "table", number: 1 });
    expect(ix.targets.get("eq1")?.number).toBe(1);
    expect(ix.targets.get("eq3")?.number).toBe(3);        // the unlabelled align block is #2
    expect(ix.targets.get("sec")).toMatchObject({ kind: "heading", title: "A section" });
    expect(ix.targets.get("a-section")?.kind).toBe("heading"); // implicit GitHub slug
  });
  it("equation numbering follows MyST: only labelled $$ / {math}; amsmath unless starred (matrices included)", () => {
    const d = "$$\na\n$$\n\n$$\nb\n$$ (l1)\n\n```{math}\nunlabelled\n```\n\n```{math}\n:label: l2\nc\n```\n\n\\begin{pmatrix}\n1\n\\end{pmatrix}\n\n\\begin{gather*}\ng\n\\end{gather*}\n\n\\begin{equation}\ne\n\\end{equation}";
    const x = buildIndex(scan(d), d);
    expect(x.targets.get("l1")?.number).toBe(1);
    expect(x.targets.get("l2")?.number).toBe(2);
    expect([...x.numberAt.values()].sort()).toEqual([1, 2, 3, 4]);   // l1, l2, pmatrix, equation — not the bare $$, the unlabelled {math} or gather*
  });
  it("display text", () => {
    const f = ix.targets.get("fig-b");
    expect(refDisplay("numref", f, "fig-b")).toBe("Fig. 2");
    expect(refDisplay("numref", f, "fig-b", "Fig. %s")).toBe("Fig. 2");
    expect(refDisplay("ref", f, "fig-b")).toBe("Second");
    expect(refDisplay("eq", ix.targets.get("eq1"), "eq1")).toBe("(1)");
    expect(refDisplay("ref", undefined, "gone")).toBe("gone");
  });
});
