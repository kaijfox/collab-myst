import { describe, it, expect } from "vitest";
import { ProjectIndex } from "../src/core/project-index";

describe("ProjectIndex", () => {
  const note = "(fig-a)=\n```{figure} a.png\n:name: fig-b\nCaption.\n```\n\n# Heading One\n";
  it("finds labels, headings and :name: targets and says which file defines them", () => {
    const ix = new ProjectIndex();
    ix.set("a.md", note);
    expect(ix.lookup("fig-a")?.file).toBe("a.md");
    expect(ix.lookup("fig-b")).toMatchObject({ file: "a.md", kind: "figure", number: 1 });
    expect(ix.lookup("heading-one")?.kind).toBe("heading");
    expect(ix.lookup("nope")).toBeUndefined();
  });
  it("re-indexing a file replaces its old targets", () => {
    const ix = new ProjectIndex();
    ix.set("a.md", "(old)=\ntext\n");
    ix.set("a.md", "(new)=\ntext\n");
    expect(ix.lookup("old")).toBeUndefined();
    expect(ix.lookup("new")).toBeTruthy();
  });
  it("forgets deleted notes (a ref to a deleted note must show as unresolved)", () => {
    const ix = new ProjectIndex();
    ix.set("a.md", "(x)=\ntext\n");
    ix.remove("a.md");
    expect(ix.lookup("x")).toBeUndefined();
    expect(ix.size).toBe(0);
  });
  it("follows renames so click-to-open goes to the new path", () => {
    const ix = new ProjectIndex();
    ix.set("a.md", "(x)=\ntext\n");
    ix.rename("a.md", "dir/b.md");
    expect(ix.lookup("x")?.file).toBe("dir/b.md");
    ix.rename("missing.md", "z.md"); // no-op
    expect(ix.size).toBe(1);
  });
});

describe("ProjectIndex change reporting", () => {
  it("reports a change only when what a reference would display changes", () => {
    const ix = new ProjectIndex();
    expect(ix.set("a.md", "plain text\n")).toBe(false);
    expect(ix.set("a.md", "# Title\n")).toBe(true);
    expect(ix.set("a.md", "intro\n\n# Title\n")).toBe(false); // only moved
    expect(ix.set("a.md", "# Other\n")).toBe(true);
  });
});
