// @vitest-environment jsdom
/**
 * Real @codemirror/state + @codemirror/view (jsdom) exercising the adapter layer:
 * decorations, reveal, atomic ranges, transaction filters, undo, and the PDF's edge-case corpus.
 */
import { describe, it, expect, beforeAll } from "vitest";
import { EditorState, EditorSelection } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { history, undo, redo, deleteCharBackward, deleteCharForward } from "@codemirror/commands";
import { wdiffExtension, wdiffField, defaultConfig, refresh, resolveAt, addComment, removeComment, gotoOrCreateNote, addLabel, removeLabel, WdiffConfig } from "../src/cm";
import { projectBase, projectCurrent } from "../src/core/model";

beforeAll(() => {
  // jsdom lacks layout APIs CM6 measures with
  const r = () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, toJSON() {} });
  (Range.prototype as any).getClientRects = () => [];
  (Range.prototype as any).getBoundingClientRect = r;
  (Element.prototype as any).getClientRects = () => [];
});

function make(doc: string, opts: Partial<WdiffConfig> = {}, sel?: number | [number, number]) {
  const config = { ...defaultConfig(), ...opts };
  const state = EditorState.create({
    doc,
    selection: sel === undefined ? undefined : Array.isArray(sel) ? EditorSelection.single(sel[0], sel[1]) : EditorSelection.cursor(sel),
    extensions: [history(), EditorState.allowMultipleSelections.of(true), wdiffExtension(config)],
  });
  const view = new EditorView({ state, parent: document.body });
  return { view, config };
}
const text = (v: EditorView) => v.state.doc.toString();
const decos = (v: EditorView) => {
  const out: { from: number; to: number; cls: string; hide: boolean }[] = [];
  const it = v.state.field(wdiffField).deco.iter();
  while (it.value) {
    const spec: any = it.value.spec;
    out.push({ from: it.from, to: it.to, cls: spec.class ?? "", hide: !spec.class && it.to > it.from });
    it.next();
  }
  return out;
};
const type = (v: EditorView, s: string) => {
  const sel = v.state.selection.main;
  v.dispatch({ changes: { from: sel.from, to: sel.to, insert: s }, userEvent: "input.type" });
};

describe("decorations", () => {
  it("hides deletions and delimiters; tints additions", () => {
    const { view } = make("a {--b--}{++c++} d", {}, 0);
    const d = decos(view);
    expect(d.filter((x) => x.hide).map((x) => [x.from, x.to])).toEqual([[2, 9], [9, 12], [13, 16]]);
    expect(d.some((x) => x.cls === "wdiff-add" && x.from === 12 && x.to === 13)).toBe(true);
  });
  it("whole-line additions get no line decoration (they would clash with heading/list styling)", () => {
    const d = decos(make("keep\n{++new line++}\nkeep", {}, 0).view);
    expect(d.some((x) => x.cls === "wdiff-add-line")).toBe(false);
  });
  it("indentation at a line start inside an addition is not tinted", () => {
    const doc = "{++\n- four\n\t- five++}";
    const d = decos(make(doc, {}, 0).view).filter((x) => x.cls === "wdiff-add");
    expect(d.some((x) => doc.slice(x.from, x.to).includes("\t"))).toBe(false);
    expect(d.some((x) => doc.slice(x.from, x.to) === "- five")).toBe(true);
  });
  it("multi-line deletion hidden across line breaks (needs a StateField)", () => {
    const { view } = make("a {--x\ny\nz--} b", {}, 0);
    expect(decos(view).some((x) => x.hide && x.from === 2 && x.to === 13)).toBe(true);
  });
  it("reveals a group with a deletion when the cursor touches it, hides again when it leaves", () => {
    const { view } = make("ab {--del--} cd", {}, 0);
    expect(decos(view).some((x) => x.hide)).toBe(true);
    view.dispatch({ selection: { anchor: 3 } }); // touches the group's left edge
    expect(decos(view).some((x) => x.hide)).toBe(false);
    expect(decos(view).filter((x) => x.cls === "wdiff-delim").length).toBe(2);
    view.dispatch({ selection: { anchor: 14 } });
    expect(decos(view).some((x) => x.hide)).toBe(true);
  });
  it("typing flow: cursor inside an addition does NOT reveal, even next to a deletion", () => {
    const { view } = make("{--old--}{++new++}", {}, 14); // inside the add content
    expect(decos(view).some((x) => x.hide)).toBe(true);
    expect(decos(view).some((x) => x.cls === "wdiff-delim")).toBe(false);
  });
  it("showAllMarkup reveals everything", () => {
    const { view, config } = make("a {--b--} {++c++}", {}, 0);
    config.showAllMarkup = true; view.dispatch({ effects: refresh.of(null) });
    expect(decos(view).some((x) => x.hide)).toBe(false);
  });
  it("strikethrough mode keeps deleted text visible and inert", () => {
    const { view } = make("a {--b--} c", { showDeletions: "strikethrough" }, 0);
    expect(decos(view).some((x) => x.cls.includes("wdiff-del-inert") && x.from === 5 && x.to === 6)).toBe(true);
  });
});

describe("suggest mode through real transactions", () => {
  it("typing creates one add that grows", () => {
    const { view } = make("hello", { suggest: true }, 5);
    type(view, "a"); type(view, "b");
    expect(text(view)).toBe("hello{++ab++}");
    expect(view.state.selection.main.head).toBe(text(view).indexOf("++}"));
  });
  it("selection replace => del+add, caret at end of the add", () => {
    const { view } = make("hello world", { suggest: true }, [0, 5]);
    type(view, "howdy");
    expect(text(view)).toBe("{--hello--}{++howdy++} world");
    expect(view.state.selection.main.head).toBe(text(view).indexOf("++} world"));
  });
  it("backspace wraps the char in a del; the caret stays put visually", () => {
    const { view } = make("abc", { suggest: true }, 3);
    deleteCharBackward(view);
    expect(text(view)).toBe("ab{--c--}");
    expect(projectCurrent(text(view))).toBe("ab");
    deleteCharBackward(view); // right after hidden deletion: must hit 'b', not the hidden text
    expect(text(view)).toBe("a{--bc--}");
  });
  it("forward delete", () => {
    const { view } = make("abc", { suggest: true }, 0);
    deleteCharForward(view);
    expect(text(view)).toBe("{--a--}bc");
  });
  it("undo is one step per edit and restores the exact markup", () => {
    const { view } = make("hello", { suggest: true }, 5);
    type(view, "x");
    expect(text(view)).toBe("hello{++x++}");
    undo(view);
    expect(text(view)).toBe("hello");
    redo(view);
    expect(text(view)).toBe("hello{++x++}");
  });
  it("base text never changes across a mixed edit session", () => {
    const { view } = make("The quick brown fox", { suggest: true }, 4);
    const base = projectBase(text(view));
    type(view, "very ");
    view.dispatch({ selection: { anchor: 10 } });
    deleteCharForward(view); deleteCharForward(view);
    view.dispatch({ selection: { anchor: 0 } });
    type(view, "Oh! ");
    expect(projectBase(text(view))).toBe(base);
  });
  it("programmatic (non user-event) changes pass through untouched", () => {
    const { view } = make("abc", { suggest: true }, 0);
    view.dispatch({ changes: { from: 0, insert: "Z" } });
    expect(text(view)).toBe("Zabc");
  });
  it("typing a literal closer is refused (would corrupt the add) — doc unchanged, reported", () => {
    let refused = "";
    const { view } = make("abc", { suggest: true, onSuggestRefused: (r) => (refused = r) }, 3);
    type(view, "++}");
    expect(text(view)).toBe("abc");
    expect(refused).not.toBe("");
    type(view, "x"); // later edits still work
    expect(text(view)).toBe("abc{++x++}");
  });
  it("pasting complete markers inside suggest mode is flattened to accept-form", () => {
    const { view } = make("abc", { suggest: true }, 3);
    view.dispatch({ changes: { from: 3, insert: "{++Z++}{--q--}" }, userEvent: "input.paste" });
    expect(text(view)).toBe("abc{++Z++}");
  });
});

describe("suggest mode OFF: no accidental corruption of hidden markup", () => {
  // cursor at the end keeps the group hidden; the changes below simulate what atomic ranges make
  // deleteCharBackward/Forward produce: a deletion covering exactly the hidden group.
  const hiddenGroup = () => make("ab{--XYZ--}cd", {}, 13);
  it("Backspace over a hidden deletion deletes the visible char before it; the group survives", () => {
    const { view } = hiddenGroup();
    view.dispatch({ changes: { from: 2, to: 11 }, userEvent: "delete.backward" });
    expect(text(view)).toBe("a{--XYZ--}cd");
  });
  it("Delete over a hidden deletion deletes the visible char after it", () => {
    const { view } = hiddenGroup();
    view.dispatch({ changes: { from: 2, to: 11 }, userEvent: "delete.forward" });
    expect(text(view)).toBe("ab{--XYZ--}d");
  });
  it("cutting purely hidden text is refused", () => {
    const { view } = hiddenGroup();
    view.dispatch({ changes: { from: 2, to: 11 }, userEvent: "delete.cut" });
    expect(text(view)).toBe("ab{--XYZ--}cd");
  });
  it("an insertion point inside a hidden delimiter snaps to the group edge", () => {
    const { view } = hiddenGroup();
    view.dispatch({ changes: { from: 4, insert: "!" }, userEvent: "input.type" });
    expect(text(view)).toBe("ab!{--XYZ--}cd");
  });
  it("a selection delete that starts inside hidden markup extends to cover the whole group (never half a delimiter)", () => {
    const { view } = hiddenGroup();
    view.dispatch({ changes: { from: 4, to: 12 }, userEvent: "delete.selection" });
    expect(text(view)).toBe("abd");
  });
  it("edits inside a revealed group are literal (you can edit the markup itself)", () => {
    const { view } = make("ab{--XYZ--}cd", {}, 6);
    view.dispatch({ changes: { from: 5, to: 6, insert: "" }, userEvent: "delete.backward" });
    expect(text(view)).toBe("ab{--YZ--}cd");
  });
});

describe("accept / reject", () => {
  it("accepts the group at the cursor only", () => {
    const { view } = make("{--a--}{++b++} x {++c++}", {}, 3);
    resolveAt(view, "accept", "cursor");
    expect(text(view)).toBe("b x {++c++}");
  });
  it("reject all restores the base", () => {
    const src = "{--a--}{++b++} x {++c++}";
    const { view } = make(src, {}, 0);
    resolveAt(view, "reject", "all");
    expect(text(view)).toBe(projectBase(src));
  });
});

describe("edge-case corpus (PDF) — what the user sees", () => {
  it("deletion at the start of the document", () => {
    const { view } = make("{--Old title--}New title", {}, 20);
    expect(decos(view).some((x) => x.hide && x.from === 0 && x.to === 15)).toBe(true);
  });
  it("document entirely deleted", () => {
    const { view } = make("{--everything--}", {}, 0);
    // cursor touches => revealed; move cursor can't go anywhere else (doc is only the group)
    expect(projectCurrent(text(view))).toBe("");
  });
  it("adjacent groups reveal as one unit", () => {
    const { view } = make("x {--a--}{++b++} y", {}, 2);
    expect(view.state.field(wdiffField).revealed).toEqual([0]);
    expect(decos(view).filter((d) => d.cls === "wdiff-delim").length).toBe(4);
  });
});

describe("review fixes", () => {
  it("auto-paired brackets keep the caret between them in suggest mode", () => {
    const { view } = make("abc", { suggest: true }, 3);
    view.dispatch({ changes: { from: 3, insert: "()" }, selection: { anchor: 4 }, userEvent: "input.type" });
    expect(text(view)).toBe("abc{++()++}");
    expect(view.state.selection.main.head).toBe(text(view).indexOf(")++}"));
  });
  it("IME composition is never rewritten", () => {
    const { view } = make("abc", { suggest: true }, 3);
    view.dispatch({ changes: { from: 3, insert: "あ" }, userEvent: "input.type.compose" });
    expect(text(view)).toBe("abcあ");
  });
  it("backspace after a hidden deletion does not split an emoji", () => {
    const { view } = make("a😀{--x--}b", { suggest: true }, 11);
    view.dispatch({ changes: { from: 3, to: 10 }, userEvent: "delete.backward" });
    expect(text(view)).toBe("a{--😀x--}b");
  });
  it("struck-through deletions are protected when suggest is off", () => {
    const { view } = make("a {--old--} b", { showDeletions: "strikethrough" }, 12);
    view.dispatch({ changes: { from: 6, to: 7, insert: "" }, userEvent: "delete.backward" });
    expect(text(view)).toContain("{--old--}"); // the struck-through text itself is untouched
  });
});

describe("comments", () => {
  const doc = "x {> 1: ref text <} y {> 1. the note <} z";
  const refFrom = doc.indexOf("{> 1:"), refBody = doc.indexOf("ref text"), noteFrom = doc.indexOf("{> 1.");
  it("hides delimiters, marks the ref and the note", () => {
    const { view } = make(doc, {}, 0);
    const d = decos(view);
    expect(d.filter((x) => x.hide).map((x) => doc.slice(x.from, x.to))).toEqual(["{> 1: ", " <}", "{> ", " <}"]);
    expect(d.some((x) => x.cls === "wdiff-ref" && doc.slice(x.from, x.to) === "ref text")).toBe(true);
    expect(d.some((x) => x.cls === "wdiff-note" && doc.slice(x.from, x.to) === "1. the note")).toBe(true);
  });
  it("a note reveals when touched; a ref only when its delimiters are", () => {
    expect(decos(make(doc, {}, noteFrom + 6).view).filter((x) => x.hide).length).toBe(2); // note open, ref hidden only
    expect(decos(make(doc, {}, refBody + 3).view).filter((x) => x.hide).length).toBe(4);  // mid-ref: all still hidden
    expect(decos(make(doc, {}, refBody).view).filter((x) => x.hide).length).toBe(2);       // at ref start: ref revealed
  });
  it("suggest mode tracks an edit in the middle of a referenced text (add nested in the reference)", () => {
    const { view } = make(doc, { suggest: true }, refBody + 3);
    type(view, "Q");
    expect(projectBase(text(view))).toBe(doc);
    expect(projectCurrent(text(view))).toBe(doc.replace("ref text", "refQ text"));
    expect(text(view)).toContain("{> 1: ref{++Q++} text <}");
  });
  it("suggest mode: deleting text next to a note is tracked and leaves the note intact", () => {
    const { view } = make(doc, { suggest: true }, doc.indexOf("{> 1. the"));
    deleteCharBackward(view); // the space before the note
    expect(projectBase(text(view))).toBe(doc);
    expect(projectCurrent(text(view))).toBe(doc.replace("y {> 1.", "y{> 1."));
    expect(text(view)).toContain("{> 1. the note <}");
  });
  it("suggest off: editing inside referenced text is ordinary", () => {
    const { view } = make(doc, {}, refBody + 3);
    deleteCharBackward(view);
    expect(text(view)).toBe(doc.replace("ref text", "re text"));
  });
});

describe("comment commands", () => {
  it("selection → reference with the next id selected; works in suggest mode untracked", () => {
    const { view } = make("a {> 1. n <} b word c", { suggest: true }, [15, 19]);
    expect(addComment(view)).toBe("reference");
    expect(text(view)).toBe("a {> 1. n <} b {> 2: word <} c");
    const m = view.state.selection.main;
    expect(text(view).slice(m.from, m.to)).toBe("2");
  });
  it("no selection → labelled note with caret after the label; first id is 1", () => {
    const { view } = make("ab", {}, 1);
    expect(addComment(view)).toBe("note");
    expect(text(view)).toBe("a{> 1.  <}b");
    expect(view.state.selection.main.head).toBe(7);
    const r = make("hello", {}, [0, 5]).view; addComment(r);
    expect(text(r)).toBe("{> 1: hello <}");
  });
  it("typing inside a response is plain text, even in suggest mode", () => {
    const doc = "{> 1. q <}\n{> 1! old <}\nbody";
    const at = doc.indexOf("old");
    const { view } = make(doc, { suggest: true }, [at, at + 3]);
    type(view, "new");
    expect(text(view)).toBe("{> 1. q <}\n{> 1! new <}\nbody");
  });
  it("refuses a selection that would interleave delimiters", () => {
    const { view } = make("a {> 1: b c <} d", {}, [10, 15]); // from inside the ref to after its closer
    expect(addComment(view)).toBe("refused");
  });
  it("remove: unwraps a reference, deletes a note; innermost at the cursor", () => {
    const a = make("x {> 1: ref <} y", {}, 8).view; expect(removeComment(a)).toBeGreaterThan(0); expect(text(a)).toBe("x ref y");
    const b = make("x {> 1. note <} y", {}, 7).view; removeComment(b); expect(text(b)).toBe("x  y");
    const c = make("{> 1: a {> 2: b <} c <}", {}, 12).view; removeComment(c); expect(text(c)).toBe("{> 1: a b c <}");
    const d = make("{> 1: a <} {> 2: b <}", {}, [0, 21]).view; removeComment(d); expect(text(d)).toBe("a b");
  });
});

describe("comment navigation and labels", () => {
  const base = "intro\n\npara {> 1: ref <} here\nmore";
  it("creates the note on its own line after the nearest blank line above, keeping the blank line", () => {
    const { view } = make(base, {}, base.indexOf("ref") + 1);
    expect(gotoOrCreateNote(view)).toBe("created");
    expect(text(view)).toBe("intro\n\n{> 1.  <}\npara {> 1: ref <} here\nmore");
    expect(view.state.selection.main.head).toBe(text(view).indexOf("{> 1. ") + 6);
  });
  it("no blank line above → document start; goes to the existing note instead of creating", () => {
    const d = "para {> 2: ref <}\n\nx";
    const { view } = make(d, {}, 10);
    gotoOrCreateNote(view);
    expect(text(view)).toBe("{> 2.  <}\npara {> 2: ref <}\n\nx");
    view.dispatch({ selection: EditorSelection.cursor(text(view).indexOf("ref") + 1) });
    expect(gotoOrCreateNote(view)).toBe("went");
    expect(view.state.selection.main.head).toBe(text(view).indexOf(" <}"));
    expect(text(view).match(/\{> 2\./g)!.length).toBe(1);
  });
  it("not in a reference → nothing", () => {
    expect(gotoOrCreateNote(make("plain {> 1: r <}", {}, 1).view)).toBe("no-reference");
  });
  it("add label numbers every unlabelled note in the selection (all selected); remove label strips them", () => {
    const d = "{> a <} x {> 1. b <} y {> c <}";
    const { view } = make(d, {}, [0, d.length]);
    expect(addLabel(view)).toBe(2);
    expect(text(view)).toBe("{> 2. a <} x {> 1. b <} y {> 2. c <}");
    expect(view.state.selection.ranges.map((r) => text(view).slice(r.from, r.to))).toEqual(["2", "2"]);
    view.dispatch({ selection: EditorSelection.single(0, text(view).length) });
    expect(removeLabel(view)).toBe(3);
    expect(text(view)).toBe("{> a <} x {> b <} y {> c <}");
  });
});

describe("comment highlighting", () => {
  const doc = "{> 1: a <} {> 2: b <} {> 1. n1 <} {> 2. n2 <} {> free <}";
  const active = (pos: number) => decos(make(doc, {}, pos).view).filter((d) => d.cls.includes("wdiff-active")).map((d) => doc.slice(d.from, d.to));
  it("caret in a reference highlights it and the notes with the same id, nothing else", () => {
    expect(active(doc.indexOf("a <"))).toEqual(["a", "1. n1"]);
  });
  it("caret in a note highlights its references too", () => {
    expect(active(doc.indexOf("n2") + 1)).toEqual(["b", "2. n2"]);
  });
  it("nothing active elsewhere or for id-less notes", () => {
    expect(active(doc.indexOf("free") + 1)).toEqual([]);
  });
});
