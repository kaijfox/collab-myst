import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { resolveNote, ToolError } from "@shared/note-path";
import { resolveVaultRoot } from "../src/vault";
import { makeVault, tmp } from "./helpers";

describe("resolveVaultRoot", () => {
  it("prefers --vault, then WDIFF_VAULT, then the nearest ancestor with .obsidian", () => {
    const a = makeVault(), b = makeVault();
    expect(resolveVaultRoot(["--vault", a], { WDIFF_VAULT: b }, "/")).toBe(a);
    expect(resolveVaultRoot([], { WDIFF_VAULT: b }, "/")).toBe(b);
    fs.mkdirSync(path.join(a, "x/y"), { recursive: true });
    expect(resolveVaultRoot([], {}, path.join(a, "x/y"))).toBe(a);
  });
  it("fails clearly when there is none", () => {
    expect(() => resolveVaultRoot([], {}, tmp())).toThrow(ToolError);
    expect(() => resolveVaultRoot(["--vault", "/nonexistent-zzz"], {}, "/")).toThrow(/does not exist/);
  });
});

describe("resolveNote", () => {
  const root = fs.realpathSync(makeVault({ "a/n.md": "x" }));
  it("normalises vault-relative paths", () => {
    expect(resolveNote(root, "./a/n.md")).toEqual({ rel: "a/n.md", abs: path.join(root, "a/n.md") });
    expect(resolveNote(root, "a\\n.md").rel).toBe("a/n.md");
    expect(resolveNote(root, "new/dir/n.md").rel).toBe("new/dir/n.md"); // not existing yet is fine
  });
  it("accepts absolute paths, inside and outside the vault", () => {
    expect(resolveNote(root, path.join(root, "a/n.md"))).toEqual({ rel: "a/n.md", abs: path.join(root, "a/n.md") });
    const outside = fs.realpathSync(tmp());
    expect(resolveNote(root, path.join(outside, "x.md"))).toEqual({ rel: null, abs: path.join(outside, "x.md") });
  });
  it("follows symlinks, relative and absolute", () => {
    const outside = fs.realpathSync(tmp());
    fs.writeFileSync(path.join(outside, "x.md"), "y");
    fs.symlinkSync(outside, path.join(root, "link"));
    // still addressed through the vault, but the real file is outside
    expect(resolveNote(root, "link/x.md")).toEqual({ rel: "link/x.md", abs: path.join(outside, "x.md") });
    expect(resolveNote(root, path.join(root, "link/x.md"))).toEqual({ rel: "link/x.md", abs: path.join(outside, "x.md") });
    // an outside symlink into the vault resolves to the vault note
    const back = path.join(tmp(), "back");
    fs.symlinkSync(path.join(root, "a"), back);
    expect(resolveNote(root, path.join(back, "n.md"))).toEqual({ rel: "a/n.md", abs: path.join(root, "a/n.md") });
  });
  it("refuses non-markdown, `..` escapes and .obsidian", () => {
    expect(() => resolveNote(root, "a/n.txt")).toThrow(/Markdown/);
    expect(() => resolveNote(root, "../x.md")).toThrow(/escapes/);
    expect(() => resolveNote(root, "a/../../x.md")).toThrow(/escapes/);
    expect(() => resolveNote(root, ".obsidian/x.md")).toThrow(/\.obsidian/);
    expect(() => resolveNote(root, path.join(root, ".obsidian/x.md"))).toThrow(/\.obsidian/);
  });
});
