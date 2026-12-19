import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createFileNote, editFileNote, readFileNote, withFileLock } from "@shared/note-files";
import { tmp } from "./helpers";

const note = (body: string) => { const d = tmp(); const f = path.join(d, "n.md"); fs.writeFileSync(f, body); return { d, f, lockDir: path.join(d, "locks") }; };
const leftovers = (d: string) => fs.readdirSync(d).filter((n) => n.endsWith(".tmp"));

describe("editFileNote", () => {
  it("records suggestions, preserves mode, leaves no temp files", async () => {
    const { d, f, lockDir } = note("one two three");
    fs.chmodSync(f, 0o640);
    expect(await editFileNote(f, [{ old: "two", new: "2" }], { lockDir })).toBe(1);
    expect(fs.readFileSync(f, "utf8")).toBe("one {--two--}{++2++} three");
    expect(fs.statSync(f).mode & 0o777).toBe(0o640);
    expect(leftovers(d)).toEqual([]);
  });
  it("fails without touching the file when an anchor is wrong", async () => {
    const { f, lockDir } = note("one two");
    await expect(editFileNote(f, [{ old: "zzz", new: "x" }], { lockDir })).rejects.toThrow(/Edit 1 failed.*not found/);
    expect(fs.readFileSync(f, "utf8")).toBe("one two");
  });
  it("round-trips CRLF files", async () => {
    const { f, lockDir } = note("line one\r\nline two\r\n");
    await editFileNote(f, [{ old: "one\nline", new: "1\nline" }], { lockDir }); // anchor spans a line break
    expect(fs.readFileSync(f, "utf8")).toBe("line {--one--}{++1++}\r\nline two\r\n");
  });
  it("retries when the file changes between read and commit (a writer that ignores our lock)", async () => {
    const { f, lockDir } = note("alpha beta");
    let tampered = false;
    await editFileNote(f, [{ old: "beta", new: "B" }], {
      lockDir, beforeCommit: () => { if (!tampered) { tampered = true; fs.writeFileSync(f, "ALPHA beta"); } },
    });
    expect(fs.readFileSync(f, "utf8")).toBe("ALPHA {--beta--}{++B++}"); // the concurrent write survived
  });
  it("gives up with nothing written when the file never settles", async () => {
    const { f, lockDir } = note("a b");
    let n = 0;
    await expect(editFileNote(f, [{ old: "b", new: "c" }], { lockDir, maxAttempts: 3, beforeCommit: () => fs.writeFileSync(f, `a b ${++n}`) }))
      .rejects.toThrow(/keeps changing/);
    expect(fs.readFileSync(f, "utf8").includes("{++")).toBe(false);
  });
  it("serialises concurrent edits: nothing is lost", async () => {
    const { f, lockDir } = note("a b c d");
    await Promise.all([
      editFileNote(f, [{ old: "a", new: "A" }], { lockDir }), editFileNote(f, [{ old: "b", new: "B" }], { lockDir }),
      editFileNote(f, [{ old: "c", new: "C" }], { lockDir }), editFileNote(f, [{ old: "d", new: "D" }], { lockDir }),
    ]);
    expect(readFileNote(f, "current").text).toBe("A B C D");
    expect(readFileNote(f, "markup").text.match(/\{--/g)!.length).toBe(4);
  });
  it("reports a missing note", async () => {
    await expect(editFileNote(path.join(tmp(), "no.md"), [{ old: "a", new: "b" }])).rejects.toThrow(/not found/);
  });
});

describe("withFileLock", () => {
  it("times out on a live lock and steals a stale one", async () => {
    const d = tmp(); const f = path.join(d, "n.md"); const lockDir = path.join(d, "locks");
    let release!: () => void;
    const held = withFileLock(f, () => new Promise<void>((r) => (release = r)), { lockDir });
    await new Promise((r) => setTimeout(r, 30));
    await expect(withFileLock(f, () => 1, { lockDir, lockTimeoutMs: 100 })).rejects.toThrow(/lock timeout/);
    release(); await held;
    // stale: a lock file nobody will remove
    const lockFile = path.join(lockDir, fs.readdirSync(lockDir)[0] ?? "x.lock");
    fs.writeFileSync(lockFile, "999999");
    fs.utimesSync(lockFile, 1, 1);
    expect(await withFileLock(f, () => "ok", { lockDir })).toBe("ok");
  });
});

describe("abandoned lock", () => {
  it("is taken over at once when its owner process has died", async () => {
    const d = tmp(), f = path.join(d, "n.md"), lockDir = path.join(d, "locks");
    let lockFile = "";
    await withFileLock(f, () => { lockFile = path.join(lockDir, fs.readdirSync(lockDir)[0]); }, { lockDir });
    fs.writeFileSync(lockFile, String(spawnSync(process.execPath, ["-e", ""]).pid));
    expect(await withFileLock(f, () => "ok", { lockDir, lockTimeoutMs: 100 })).toBe("ok");
  });
});

describe("createFileNote / readFileNote", () => {
  it("creates exclusively and never overwrites", () => {
    const d = tmp(); const f = path.join(d, "sub/new.md");
    createFileNote(f, "hello");
    expect(fs.readFileSync(f, "utf8")).toBe("hello");
    expect(() => createFileNote(f, "other")).toThrow(/already exists/);
    expect(fs.readFileSync(f, "utf8")).toBe("hello");
    expect(leftovers(path.join(d, "sub"))).toEqual([]);
  });
  it("reads the projection or the markup", () => {
    const { f } = note("a {--b--}{++c++}\r\n");
    expect(readFileNote(f, "current").text).toBe("a c\n");
    expect(readFileNote(f, "markup").text).toBe("a {--b--}{++c++}\n");
  });
});
