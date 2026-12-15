import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { agentEdit, agentRead, agentRespond, minimalReplacement, readProjection } from "../src/core/agent-edit";
import { projectBase, projectCurrent } from "../src/core/model";
import { lexAll } from "../src/core/lexer";

const ok = (m: string, e: { old: string; new: string }[]) => {
  const r = agentEdit(m, e);
  if (!r.ok) throw new Error(r.error);
  return r;
};

describe("readProjection", () => {
  it("hides markup and deletions", () => {
    expect(readProjection("The {--slow--}{++quick++} fox")).toBe("The quick fox");
  });
});

describe("minimalReplacement", () => {
  it("marks only the differing word", () => {
    expect(minimalReplacement("the brown fox", "the red fox", 10)).toEqual({ from: 14, to: 19, insert: "red" });
  });
  it("snaps to word boundaries instead of splitting a word", () => {
    expect(minimalReplacement("brown", "blown", 0)).toEqual({ from: 0, to: 5, insert: "blown" });
  });
  it("punctuation is a boundary: only the word changes", () => {
    expect(minimalReplacement("red fox.", "red wolf.", 0)).toEqual({ from: 4, to: 7, insert: "wolf" });
    expect(minimalReplacement("(a-b)", "(a-c)", 0)).toEqual({ from: 3, to: 4, insert: "c" });
  });
  it("never splits a surrogate pair", () => {
    const r = minimalReplacement("x 😀 y", "x 😁 y", 0);
    expect(r).toEqual({ from: 2, to: 4, insert: "😁" });
  });
  it("appending is a pure insertion", () => {
    expect(minimalReplacement("a b", "a b c", 0)).toEqual({ from: 3, to: 3, insert: " c" });
  });
  it("removing is a pure deletion", () => {
    expect(minimalReplacement("a b c", "a b", 0)).toEqual({ from: 3, to: 5, insert: "" });
  });
});

describe("agentEdit", () => {
  it("records a replacement as del+add and leaves the base alone", () => {
    const m = "the brown fox";
    const r = ok(m, [{ old: "brown", new: "red" }]);
    expect(r.markup).toBe("the {--brown--}{++red++} fox");
    expect(projectBase(r.markup)).toBe(m);
    expect(projectCurrent(r.markup)).toBe("the red fox");
  });
  it("matches through hidden deletions (anchors are in the current text)", () => {
    const m = "The {--slow--}{++quick++} {--brown--} fox";
    const r = ok(m, [{ old: "quick  fox", new: "quick fox jumps" }]);
    expect(projectCurrent(r.markup)).toBe("The quick fox jumps");
    expect(projectBase(r.markup)).toBe(projectBase(m));
  });
  it("editing inside one's own earlier addition rewrites the addition", () => {
    const r = ok("a b", [{ old: "b", new: "c" }, { old: "c", new: "d" }]);
    expect(projectCurrent(r.markup)).toBe("a d");
    expect(projectBase(r.markup)).toBe("a b");
    expect(r.markup).toBe("a {--b--}{++d++}");
  });
  it("later edits may anchor on text an earlier edit produced", () => {
    const r = ok("x y", [{ old: "x", new: "p q" }, { old: "q y", new: "q z" }]);
    expect(projectCurrent(r.markup)).toBe("p q z");
  });
  it("changes are sequential: applying them in order reproduces the markup", () => {
    const m = "one two three four";
    const r = ok(m, [{ old: "two", new: "2" }, { old: "four", new: "4" }]);
    let doc = m;
    for (const c of r.changes) doc = doc.slice(0, c.from) + c.insert + doc.slice(c.to);
    expect(doc).toBe(r.markup);
  });
  it("is all-or-nothing", () => {
    const r = agentEdit("one two", [{ old: "one", new: "1" }, { old: "nope", new: "x" }]);
    expect(r).toMatchObject({ ok: false, index: 1 });
  });
  it("fails loudly on missing, ambiguous, empty and identical anchors", () => {
    expect(agentEdit("a a", [{ old: "a", new: "b" }])).toMatchObject({ ok: false, error: expect.stringContaining("more than once") });
    expect(agentEdit("a", [{ old: "z", new: "b" }])).toMatchObject({ ok: false, error: expect.stringContaining("not found") });
    expect(agentEdit("a", [{ old: "", new: "b" }])).toMatchObject({ ok: false });
    expect(agentEdit("a", [{ old: "a", new: "a" }])).toMatchObject({ ok: false });
    expect(agentEdit("a", [])).toMatchObject({ ok: false });
  });
  it("cannot match deleted text", () => {
    expect(agentEdit("keep {--gone--} here", [{ old: "gone", new: "x" }])).toMatchObject({ ok: false });
  });
  it("refuses an insertion containing a literal closer rather than corrupting markup", () => {
    const r = agentEdit("a {++b++} c", [{ old: "b", new: "x ++} y" }]);
    expect(r.ok).toBe(false);
  });
  it("markers in new text are refused (agents see clean text; they would otherwise be silently stripped)", () => {
    expect(agentEdit("a b", [{ old: "b", new: "{++x++}" }]).ok).toBe(false);
  });

  it("property: base unchanged, current equals naive replacement", () => {
    const word = fc.stringOf(fc.constantFrom("a", "b", "c", " ", "\n", "*"), { minLength: 0, maxLength: 5 });
    const startMarkup = fc.array(fc.oneof(
      word.map((s) => s),
      word.map((s) => `{--${s.replace(/-/g, "")}--}`),
      word.map((s) => `{++${s.replace(/\+/g, "")}++}`),
    ), { maxLength: 6 }).map((a) => a.join(""));
    fc.assert(fc.property(startMarkup, fc.nat(30), fc.nat(8), word, (m, at, len, neu) => {
      const vis = projectCurrent(m);
      const old = vis.slice(Math.min(at, vis.length), Math.min(at + len + 1, vis.length));
      if (old === "" || old === neu || vis.split(old).length !== 2) return;
      const r = agentEdit(m, [{ old, new: neu }]);
      if (!r.ok) return; // refusals are allowed; corruption is not
      expect(projectBase(r.markup)).toBe(projectBase(m));
      expect(projectCurrent(r.markup)).toBe(vis.replace(old, () => neu));
    }), { numRuns: 1500 });
  });
});

describe("comments for agents", () => {
  const m = "{> 1. Totally unclear <}\nTrials are {> 1: compared in groups <} of two. {> remark <}";
  it("reads clean text plus structured comments (no syntax visible)", () => {
    const r = agentRead(m);
    expect(r.text).toBe("\nTrials are compared in groups of two. ");
    expect(r.comments).toEqual([
      { id: "1", comments: ["Totally unclear"], references: ["compared in groups"] },
      { comments: ["remark"], near: "Trials are compared in groups of two. ‹remark›" },
    ]);
  });
  it("comments inside deleted text are gone", () => {
    expect(agentRead("a {--b {> 1. x <}--} c").comments).toEqual([]);
  });
  it("edit inside referenced text nests the suggestion in the reference", () => {
    const r = ok(m, [{ old: "compared in groups", new: "compared in two groups" }]);
    expect(r.markup).toContain("{> 1: compared in {++two ++}groups <}");
  });
  it("an edit spanning a reference boundary is split around the markup", () => {
    const r = ok(m, [{ old: "are compared in", new: "are in" }]);
    expect(agentRead(r.markup).text).toBe("\nTrials are in groups of two. ");
    expect(r.markup).toContain("{> 1. Totally unclear <}");
    expect(lexAll(r.markup).comments.map((c) => c.role)).toEqual(["note", "ref", "note"]);
    expect(r.markup.match(/\{> 1: /g)!.length).toBe(1);
    expect(projectBase(r.markup)).toBe(m);
  });
  it("a trailing full stop outside the reference stays put", () => {
    const t = "{> 3: the quick red fox <}.";
    const r = ok(t, [{ old: "red fox.", new: "red wolf." }]);
    expect(r.markup).toBe("{> 3: the quick red {--fox--}{++wolf++} <}.");
  });
  it("literal add/del markup in `new` is an error, not silently stripped", () => {
    const r = agentEdit("a note: x", [{ old: "note: ", new: "node, e.g. {++y++} is not an addition" }]);
    expect(r.ok).toBe(false);
    expect(r.ok ? "" : r.error).toMatch(/cannot be written as literal/);
  });
  it("a rewrite keeps referenced words matched, so the reference survives", () => {
    const t = "several places:\n{> 2: first place <} … {> 2: second place <}";
    const r = ok(t, [{ old: "several places:\nfirst place … second place", new: "several places, such as one place and a second place" }]);
    expect(agentRead(r.markup).text).toBe("several places, such as one place and a second place");
    expect(r.markup).toContain("{> 2: {--first--} place <}");
    expect(projectBase(r.markup)).toBe(t);
    expect(lexAll(r.markup).comments.length).toBe(2);
  });
  it("punctuation is matched: only the words around it change", () => {
    const r = ok("x a, b; c y", [{ old: "a, b; c", new: "p, q; r" }]);
    expect(r.markup).toBe("x {--a--}{++p++}, {--b--}{++q++}; {--c--}{++r++} y");
  });
  it("plain words elsewhere are not matched (a rewrite stays one block)", () => {
    const r = ok("the old big cat sat", [{ old: "old big cat sat", new: "new small cat ran" }]);
    expect(r.markup).toBe("the {--old big cat sat--}{++new small cat ran++}");
  });
  it("agents cannot add comment syntax", () => {
    expect(() => ok(m, [{ old: "two", new: "{> x <}" }])).toThrow(/comment/);
  });
});

describe("responses", () => {
  const doc = "{> 1. Why not least squares? <}\nWe {> 1: fit <} the curve.\n";
  const respond = (m: string, id: string, text: string, replace?: number) => {
    const r = agentRespond(m, { id, text, replace });
    if (!r.ok) throw new Error(r.error);
    return r;
  };
  it("are hidden from the text, and listed with their thread", () => {
    const m = doc + "{> 1! Huber loss. <}\n{> 9! orphan <}\n";
    const r = agentRead(m);
    expect(r.text).toBe("\nWe fit the curve.\n\n\n");
    expect(r.comments[0]).toEqual({ id: "1", comments: ["Why not least squares?"], responses: ["Huber loss."], references: ["fit"] });
    expect(r.comments[1]).toMatchObject({ id: "9", responses: ["orphan"] }); // an id without a comment is not an error to read
  });
  it("go on their own line after a standalone note, literally (never a suggestion)", () => {
    expect(respond(doc, "1", "Huber loss.").markup).toBe("{> 1. Why not least squares? <}\n{> 1! Huber loss. <}\nWe {> 1: fit <} the curve.\n");
  });
  it("a thread of only a reference gets the response inline after it; a second response follows the first", () => {
    const a = respond("We {> 2: fit <} it.", "2", "Done.").markup;
    expect(a).toBe("We {> 2: fit <} {> 2! Done. <} it.");
    expect(respond("{> 1. q <}\n{> 1! a <}\nx", "1", "b").markup).toBe("{> 1. q <}\n{> 1! a <}\n{> 1! b <}\nx");
  });
  it("an unknown id is an error and writes nothing; so are comment syntax and empty text", () => {
    expect(agentRespond(doc, { id: "7", text: "x" })).toMatchObject({ ok: false, error: expect.stringContaining('no comment "7"') });
    expect(agentRespond(doc, { id: "1", text: "a <} b" }).ok).toBe(false);
    expect(agentRespond(doc, { id: "1", text: "  " }).ok).toBe(false);
    expect(agentRespond("{--{> 1. gone <}--} x", { id: "1", text: "x" }).ok).toBe(false); // a comment inside a deletion is gone
  });
  it("replace rewrites or removes the nth response", () => {
    const m = "{> 1. q <}\n{> 1! a <}\n{> 1! b <}\nx";
    expect(respond(m, "1", "B", 2)).toMatchObject({ action: "replaced", markup: "{> 1. q <}\n{> 1! a <}\n{> 1! B <}\nx" });
    expect(respond(m, "1", "", 1)).toMatchObject({ action: "removed", markup: "{> 1. q <}\n{> 1! b <}\nx" });
    expect(agentRespond(m, { id: "1", text: "z", replace: 3 }).ok).toBe(false);
  });
  it("multi-line text collapses to one line", () => {
    expect(respond(doc, "1", "a\n  b").markup).toContain("{> 1! a b <}");
  });
  it("edit_note anchors never match inside a response, and an edit spanning one leaves it intact", () => {
    const m = "one {> 1! two <} three";
    expect(agentEdit(m, [{ old: "two", new: "2" }]).ok).toBe(false);
    const r = ok("a {> 1! keep <} b c", [{ old: "a  b", new: "a  x" }]);
    expect(r.markup).toContain("{> 1! keep <}");
    expect(lexAll(r.markup).comments.map((c) => c.role)).toEqual(["resp"]);
  });
});
