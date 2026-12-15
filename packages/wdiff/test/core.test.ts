import { describe, it, expect } from "vitest";
import { lex, lexAll, editGroups, scanLine, noCarry } from "../src/core/lexer";
import { suggestEdit } from "../src/core/suggest";
import { protectedRanges } from "../src/core/comments";
import { parse, serialize, projectBase, projectCurrent, applyEdit, baseOf, currentOf, markupToCurrent, currentToMarkup, resolveChanges, flattenMarkers } from "../src/core/model";

const g = (s: string) => lex(s).map((x) => [x.kind, s.slice(x.contentFrom, x.contentTo)]);

describe("lexer", () => {
  it("finds add and del", () => {
    expect(g("a {++b++} c {--d--} e")).toEqual([["add", "b"], ["del", "d"]]);
  });
  it("first closer wins; look-alike delimiters inside are content", () => {
    expect(g("{++a {--b++} c--}")).toEqual([["add", "a {--b"]]);
  });
  it("unclosed opener is literal", () => {
    expect(g("x {++ never closed\n\nmore")).toEqual([]);
    expect(g("{-- {++a++}")).toEqual([["add", "a"]]);
  });
  it("stray closer is literal", () => { expect(g("a ++} b --} c")).toEqual([]); });
  it("empty group", () => { expect(g("{++++}")).toEqual([["add", ""]]); });
  it("multi-line groups", () => {
    const s = "a {--one\ntwo\n\nthree--} b";
    expect(g(s)).toEqual([["del", "one\ntwo\n\nthree"]]);
  });
  it("document that begins with a group, and is entirely deleted", () => {
    expect(g("{--all gone--}")).toEqual([["del", "all gone"]]);
    expect(projectCurrent("{--all gone--}")).toBe("");
  });
  it("delimiters inside code spans are markup (context-free decision)", () => {
    expect(g("`{++x++}`")).toEqual([["add", "x"]]);
  });
  it("adjacent markers form one edit group; nested-looking markers do not nest", () => {
    const s = "{--a--}{++b++} x {++c++}";
    expect(editGroups(lex(s)).map((e) => [e.from, e.to])).toEqual([[0, 14], [17, 24]]);
  });
  it("scanLine carries state across lines", () => {
    const r = scanLine("tail--} more", { kind: "del", refs: [], note: null, resp: false }, () => true);
    expect(r.carry).toEqual(noCarry());
    expect(r.pieces.map((p) => [p.mode, p.delim ?? ""])).toEqual([["del", ""], ["del", "close"], ["plain", ""]]);
  });
});

describe("projections and mapping", () => {
  const m = "foo {--bar--}{++baz++} qux";
  it("base/current", () => {
    expect(projectBase(m)).toBe("foo bar qux");
    expect(projectCurrent(m)).toBe("foo baz qux");
  });
  it("markupToCurrent / currentToMarkup", () => {
    const gs = lex(m);
    expect(markupToCurrent(gs, 4)).toBe(4);
    expect(markupToCurrent(gs, m.indexOf(" qux"))).toBe(projectCurrent(m).indexOf(" qux"));
    expect(currentToMarkup(m, gs, 4, "left")).toBe(4);
    expect(currentToMarkup(m, gs, 4, "right")).toBe(m.indexOf("baz"));
  });
  it("parse/serialize round-trips untouched markup verbatim", () => {
    expect(serialize(parse(m))).toBe(m);
    expect(serialize(parse("{++b++}{--a--}"))).toBe("{++b++}{--a--}");
  });
});

describe("applyEdit", () => {
  const run = (markup: string, from: number, to: number, ins: string) => {
    const it = applyEdit(parse(markup), from, to, ins);
    return serialize(it);
  };
  it("insert in plain text creates an add", () => expect(run("hello", 5, 5, "!")).toBe("hello{++!++}"));
  it("insert inside plain splits keep", () => expect(run("hello", 2, 2, "X")).toBe("he{++X++}llo"));
  it("typing grows the add", () => expect(run("he{++X++}llo", 3, 3, "Y")).toBe("he{++XY++}llo"));
  it("insert adjacent to an add grows it", () => {
    expect(run("a{++X++}b", 1, 1, "Y")).toBe("a{++YX++}b");
    expect(run("a{++X++}b", 2, 2, "Y")).toBe("a{++XY++}b");
  });
  it("delete plain wraps in del", () => expect(run("hello", 1, 3, "")).toBe("h{--el--}lo"));
  it("delete inside an add removes outright", () => expect(run("a{++XYZ++}b", 2, 3, "")).toBe("a{++XZ++}b"));
  it("delete whole add vanishes", () => expect(run("a{++X++}b", 1, 2, "")).toBe("ab"));
  it("delete adjacent to del merges", () => expect(run("h{--e--}llo", 1, 2, "")).toBe("h{--el--}lo"));
  it("replace selection = del + add", () => expect(run("hello", 1, 4, "ipp")).toBe("h{--ell--}{++ipp++}o"));
  it("retyping the same text cancels", () => expect(run("hello", 1, 4, "ell")).toBe("hello"));
  it("delete then retype cancels across two edits", () => {
    const a = applyEdit(parse("hello"), 1, 2, "");
    expect(serialize(applyEdit(a, 1, 1, "e"))).toBe("hello");
  });
  it("spans hidden deletion: del stays, flanks become dels and merge", () => {
    expect(run("ab{--X--}cd", 1, 3, "")).toBe("a{--bXc--}d");
  });
  it("document entirely deleted", () => expect(run("abc", 0, 3, "")).toBe("{--abc--}"));
  it("insert into empty doc", () => expect(run("", 0, 0, "x")).toBe("{++x++}"));
  it("deletion at the start of the document", () => expect(run("abc", 0, 1, "")).toBe("{--a--}bc"));
  it("untouched groups elsewhere stay verbatim", () => {
    expect(run("{++b++}{--a--} text", 10, 11, "")).toContain("{++b++}{--a--}");
  });
  it("multi-line deletion", () => expect(run("a\nb\nc", 1, 4, "")).toBe("a{--\nb\n--}c"));
});

describe("resolve", () => {
  const m = "a {--old--}{++new++} b {++x++}";
  const apply = (mode: "accept" | "reject") => {
    let out = "", pos = 0;
    for (const c of resolveChanges(m, lex(m), mode)) { out += m.slice(pos, c.from) + c.insert; pos = c.to; }
    return out + m.slice(pos);
  };
  it("accept = current projection", () => expect(apply("accept")).toBe(projectCurrent(m)));
  it("reject = base projection", () => expect(apply("reject")).toBe(projectBase(m)));
});

describe("paste flattening", () => {
  it("flattens complete markers to accept form", () => {
    expect(flattenMarkers("a {++b++} c {--d--} e")).toBe("a b c  e");
  });
});

describe("comments", () => {
  const c = (s: string) => lexAll(s).comments.map((x) => [x.role, x.id, s.slice(x.headerTo, x.bodyTo)]);
  it("note with id, note without id, reference", () => {
    expect(c("{> 1. Totally unclear <} and {> 1: whose reward <} x {> plain <}")).toEqual([
      ["note", "1", "1. Totally unclear"], ["ref", "1", "whose reward"], ["note", "", "plain"],
    ]);
  });
  it("`id!` is a response: its own role, id kept in the body, opaque and protected like a note", () => {
    expect(c("{> 1. q <} {> 1! done <}")).toEqual([["note", "1", "1. q"], ["resp", "1", "1! done"]]);
    const t = "a {> 1! x\n y <} b";
    expect(lexAll(t).comments.map((x) => x.role)).toEqual(["resp"]); // multi-line body: the carry knows it is a response
    const m = "{> 1. q <} {> 1: r <} {> 1! a <}", resp = lexAll(m).comments.find((x) => x.role === "resp")!;
    expect(protectedRanges(lexAll(m).comments).some(([a, b]) => a <= resp.from && b >= resp.to)).toBe(true);
    // a suggestion spanning a response leaves it intact (the editor makes the user's typing *inside* one literal)
    const e = suggestEdit("a {> 1! keep <} b", [{ from: 0, to: 17, insert: "" }]);
    expect(e.ok && lexAll(e.markup).comments.map((x) => x.role)).toEqual(["resp"]);
  });
  it("id charset; anything else is a plain note", () => {
    expect(c("{> a-b_9: x <}")[0].slice(0, 2)).toEqual(["ref", "a-b_9"]);
    expect(c("{> a b: x <}")[0].slice(0, 2)).toEqual(["note", ""]);
    expect(c("{> : x <}")[0].slice(0, 2)).toEqual(["note", ""]);
  });
  it("many refs/notes may share an id", () => {
    expect(c("{> 2: a <} {> 2: b <} {> 2. c <} {> 2. d <}").map((x) => x[1])).toEqual(["2", "2", "2", "2"]);
  });
  it("note body is opaque; reference body is transparent", () => {
    expect(g("{> 1. a {++b++} <}{++x++}")).toEqual([["add", "x"]]);
    expect(g("{> 1: a {++b++} <}")).toEqual([["add", "b"]]);
  });
  it("refs overlap add/del; spans multiple lines", () => {
    const s = "{> 1: a {++b <} c++}\nd";
    expect(g(s)).toEqual([["add", "b <} c"]]);
    const lx = lexAll("{> 1: a\nb <} {> 1. x\ny <}");
    expect(lx.comments.map((x) => [x.role, x.from, x.to])).toEqual([["ref", 0, 12], ["note", 13, 25]]);
  });
  it("unclosed opener and stray closer are literal", () => {
    expect(lexAll("{> never closed").comments).toEqual([]);
    expect(lexAll("stray <} here").comments).toEqual([]);
  });
  it("comments are text for the diff model; deleting one is a tracked deletion", () => {
    const m = "a {> 1: b <} c {--{> 2. gone <}--}";
    expect(projectCurrent(m)).toBe("a {> 1: b <} c ");
    expect(projectBase(m)).toBe("a {> 1: b <} c {> 2. gone <}");
    expect(g(m)).toEqual([["del", "{> 2. gone <}"]]);
  });
  it("add/del closer inside a wrapped note does not end the group", () => {
    expect(g("{--{> n --} <}--}")).toEqual([["del", "{> n --} <}"]]);
  });
});

describe("suggest breaks around comment markup", () => {
  const m = "x {> 1: fo o <} y";
  it("a deletion across the reference header keeps the markup balanced", () => {
    const r = suggestEdit(m, [{ from: 0, to: m.indexOf("o <}") + 1 - 1, insert: "" }], "delete");
    if (!r.ok) throw new Error(r.reason);
    expect(lexAll(r.markup).comments.length).toBe(1);
    expect(projectBase(r.markup)).toBe(m);
    expect(r.markup.startsWith("{--x --}{> 1: {--fo --}")).toBe(true);
  });
  it("an insertion inside a hidden header moves to its edge", () => {
    const r = suggestEdit(m, [{ from: 5, to: 5, insert: "Z" }], "input");
    if (!r.ok) throw new Error(r.reason);
    expect(lexAll(r.markup).comments.length).toBe(1);
  });
  it("deleting a whole note leaves it alone", () => {
    const n = "a {> n <} b";
    const r = suggestEdit(n, [{ from: 1, to: 10, insert: "" }], "delete");
    if (!r.ok) throw new Error(r.reason);
    expect(r.markup).toContain("{> n <}");
    expect(projectBase(r.markup)).toBe(n);
  });
});

describe("partial accept/reject", () => {
  const m = "a {++ two words++} b";
  const run = (mk: string, mode: "accept" | "reject", from: number, to: number) => {
    let out = "", pos = 0;
    for (const c of resolveChanges(mk, lex(mk), mode, from, to)) { out += mk.slice(pos, c.from) + c.insert; pos = c.to; }
    return out + mk.slice(pos);
  };
  it("selection from before the group to inside it resolves only the covered part", () => {
    const to = m.indexOf("words");
    expect(run(m, "accept", 0, to)).toBe("a  two {++words++} b");
    expect(run(m, "reject", 0, to)).toBe("a {++words++} b");
  });
  it("selection inside content; whole content / touching only = whole group", () => {
    expect(run(m, "accept", m.indexOf("two"), m.indexOf("two") + 3)).toBe("a {++ ++}two{++ words++} b");
    expect(run(m, "accept", 0, m.length)).toBe("a  two words b");
    expect(run(m, "accept", 2, 2)).toBe("a  two words b");
  });
  it("deletions: rejecting part restores that part", () => {
    const d = "a {--one two--} b";
    expect(run(d, "reject", d.indexOf("one"), d.indexOf(" two"))).toBe("a one{-- two--} b");
    expect(run(d, "accept", d.indexOf("one"), d.indexOf(" two"))).toBe("a {-- two--} b");
  });
  it("never splits a comment inside the content", () => {
    const c = "{++foo {> n <} bar++}";
    const out = run(c, "accept", 0, c.indexOf("<}") - 2);
    expect(lexAll(out).comments.length).toBe(1);
    expect(projectCurrent(out)).toBe(projectCurrent(c));
  });
  it("property: partial accept keeps the current text, partial reject keeps the base", () => {
    const docs = ["x {--ab--}{++cd++} y {++efgh++} z {--ij--}", "{++😀😀 two++}{--😀--}"];
    for (const mk of docs) for (let a = 0; a <= mk.length; a++) for (let b = a; b <= mk.length; b++) {
      expect(projectCurrent(run(mk, "accept", a, b))).toBe(projectCurrent(mk));
      expect(projectBase(run(mk, "reject", a, b))).toBe(projectBase(mk));
    }
  });
});
