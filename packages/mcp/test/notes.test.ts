import { describe, it, expect, afterEach, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { Notes } from "@shared/notes";
import { PluginClient } from "@shared/plugin-client";
import { fakePlugin, json, makeVault, tmp } from "./helpers";

let closers: (() => Promise<void>)[] = [];
afterEach(async () => { await Promise.all(closers.map((c) => c())); closers = []; });

function setup(files: Record<string, string>, timeoutMs = 400) {
  const vault = makeVault(files), tmpDir = tmp();
  const notes = new Notes({ vaultRoot: vault, plugin: new PluginClient(vault, timeoutMs, tmpDir), direct: { lockDir: path.join(tmpDir, "locks") } });
  const plugin = (h: Parameters<typeof fakePlugin>[2]) => fakePlugin(vault, tmpDir, h).then((p) => { closers.push(p.close); return p; });
  return { vault, tmpDir, notes, plugin, file: (rel: string) => path.join(vault, rel) };
}

describe("notes outside the vault", () => {
  it("are routed to the Obsidian window that has them open (by absolute real path)", async () => {
    const s = setup({ "n.md": "x" });
    const other = fs.realpathSync(tmp());
    fs.writeFileSync(path.join(other, "o.md"), "on disk");
    const seen: any[] = [];
    const own = await s.plugin((_r, _b, rs) => json(rs, { status: "not-open" }));
    const p2 = await fakePlugin(other, s.tmpDir, (route, body, rs) => { seen.push([route, body]); json(rs, { status: "ok", text: "buffer" }); });
    closers.push(p2.close, own.close);
    expect(await s.notes.read(path.join(other, "o.md"))).toEqual({ text: "buffer", comments: [], via: "obsidian" });
    expect(seen[0][1].path).toBe(path.join(other, "o.md"));
  });

  it("fall back to the file when no window has them open", async () => {
    const s = setup({ "n.md": "x" });
    const other = fs.realpathSync(tmp());
    fs.writeFileSync(path.join(other, "o.md"), "on disk");
    await s.plugin((_r, _b, rs) => json(rs, { status: "not-open" }));
    expect(await s.notes.read(path.join(other, "o.md"))).toEqual({ text: "on disk", comments: [], via: "file" });
  });
});

describe("routing", () => {
  it("no plugin (no endpoint file): reads and edits the file", async () => {
    const s = setup({ "n.md": "one two" });
    expect(await s.notes.read("n.md")).toEqual({ text: "one two", comments: [], via: "file" });
    expect(await s.notes.edit("n.md", [{ old: "two", new: "2" }])).toEqual({ edits: 1, via: "file" });
    expect(fs.readFileSync(s.file("n.md"), "utf8")).toBe("one {--two--}{++2++}");
  });

  it("stale endpoint file, connection refused: falls back to the file", async () => {
    const s = setup({ "n.md": "a b" });
    const p = await s.plugin((_r, _b, rs) => json(rs, { status: "not-open" }));
    await p.close(); closers = []; // port now dead, file remains
    expect((await s.notes.edit("n.md", [{ old: "b", new: "c" }])).via).toBe("file");
  });

  it("plugin applies the edit: the file is NOT touched by the MCP", async () => {
    const s = setup({ "n.md": "on disk" });
    const seen: any[] = [];
    await s.plugin((route, body, rs) => { seen.push([route, body]); json(rs, { status: "applied", edits: 2 }); });
    expect(await s.notes.edit("n.md", [{ old: "a", new: "b" }, { old: "c", new: "d" }])).toEqual({ edits: 2, via: "obsidian" });
    expect(seen).toEqual([["/v1/edit", { path: "n.md", edits: [{ old: "a", new: "b" }, { old: "c", new: "d" }] }]]);
    expect(fs.readFileSync(s.file("n.md"), "utf8")).toBe("on disk");
  });

  it("plugin read returns the unsaved buffer, not the file", async () => {
    const s = setup({ "n.md": "stale" });
    await s.plugin((_r, _b, rs) => json(rs, { status: "ok", text: "unsaved buffer" }));
    expect(await s.notes.read("n.md")).toEqual({ text: "unsaved buffer", comments: [], via: "obsidian" });
  });

  it("plugin says not-open: uses the file", async () => {
    const s = setup({ "n.md": "x y" });
    await s.plugin((_r, _b, rs) => json(rs, { status: "not-open" }));
    expect((await s.notes.edit("n.md", [{ old: "y", new: "z" }])).via).toBe("file");
    expect(fs.readFileSync(s.file("n.md"), "utf8")).toBe("x {--y--}{++z++}");
  });

  it("plugin reports an anchor problem: surfaced as-is, file untouched, no fallback", async () => {
    const s = setup({ "n.md": "x y" });
    await s.plugin((_r, _b, rs) => json(rs, { status: "error", error: "`old` was not found", index: 1 }));
    await expect(s.notes.edit("n.md", [{ old: "q", new: "z" }])).rejects.toThrow(/Edit 2 failed.*not found/);
    expect(fs.readFileSync(s.file("n.md"), "utf8")).toBe("x y");
  });

  it("plugin accepts the connection but never answers: refuses, file untouched", async () => {
    const s = setup({ "n.md": "x y" }, 150);
    await s.plugin(() => { /* hang */ });
    await expect(s.notes.edit("n.md", [{ old: "y", new: "z" }])).rejects.toThrow(/did not answer.*may or may not have been applied/s);
    await expect(s.notes.read("n.md")).rejects.toThrow(/did not answer.*unsaved/s);
    expect(fs.readFileSync(s.file("n.md"), "utf8")).toBe("x y");
  });

  it("plugin answers garbage: refuses rather than writing", async () => {
    const s = setup({ "n.md": "x y" });
    await s.plugin((_r, _b, rs) => { rs.writeHead(200); rs.end("<html>"); });
    await expect(s.notes.edit("n.md", [{ old: "y", new: "z" }])).rejects.toThrow(/did not answer/);
    expect(fs.readFileSync(s.file("n.md"), "utf8")).toBe("x y");
  });

  it("a foreign process on the recorded port (401): treated as no plugin", async () => {
    const s = setup({ "n.md": "x y" });
    await s.plugin((_r, _b, rs) => json(rs, {}, 401));
    expect((await s.notes.edit("n.md", [{ old: "y", new: "z" }])).via).toBe("file");
  });

  it("an endpoint file owned by someone else is not trusted", async () => {
    const s = setup({ "n.md": "x y" });
    await s.plugin((_r, _b, rs) => json(rs, { status: "applied", edits: 1 }));
    const uid = process.getuid!();
    const spy = vi.spyOn(process, "getuid").mockReturnValue(uid + 1);
    try { expect((await s.notes.edit("n.md", [{ old: "y", new: "z" }])).via).toBe("file"); } finally { spy.mockRestore(); }
  });

  it("endpoint file for another vault is ignored", async () => {
    const s = setup({ "n.md": "x y" });
    const p = await s.plugin((_r, _b, rs) => json(rs, { status: "applied", edits: 1 }));
    const f = path.join(s.tmpDir, "wdiff-markup", fs.readdirSync(path.join(s.tmpDir, "wdiff-markup")).find((n) => n.endsWith(".json"))!);
    const info = JSON.parse(fs.readFileSync(f, "utf8")); info.vault = "/somewhere/else"; fs.writeFileSync(f, JSON.stringify(info));
    expect((await s.notes.edit("n.md", [{ old: "y", new: "z" }])).via).toBe("file");
    void p;
  });
});

describe("create", () => {
  it("creates a note and refuses to overwrite", async () => {
    const s = setup({ "old.md": "keep" });
    await s.notes.create("fresh/new.md", "# hi");
    expect(fs.readFileSync(s.file("fresh/new.md"), "utf8")).toBe("# hi");
    await expect(s.notes.create("old.md", "x")).rejects.toThrow(/already exists/);
  });
  it("rejects paths outside the vault before contacting anything", async () => {
    const s = setup({});
    await expect(s.notes.edit("../x.md", [{ old: "a", new: "b" }])).rejects.toThrow(/escapes/);
    await expect(s.notes.create("../x.md", "x")).rejects.toThrow(/escapes/);
  });
});
