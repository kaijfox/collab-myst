/**
 * The plugin's network server and the MCP's remote mode together over real HTTP. "Offline" is the server
 * being stopped; only Obsidian's open editors are faked.
 */
import { describe, it, expect, afterEach } from "vitest";
import { ChangeSet, EditorState, TransactionSpec } from "@codemirror/state";
import { createRequire } from "node:module";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { RemoteController } from "../../wdiff/src/obsidian/remote/controller";
import { Ledger } from "../../wdiff/src/obsidian/remote/ledger";
import { RemoteClient } from "../src/remote/client";
import { RemoteNotes } from "../src/remote/notes";
import { Store } from "../src/remote/store";
import { makeVault, tmp } from "./helpers";

const nodeReq = createRequire(import.meta.url);
let cleanup: (() => void)[] = [];
afterEach(() => { cleanup.forEach((f) => f()); cleanup = []; });

/** Enough of an EditorView for the agent adapter. */
function editor(doc: string) {
  const view = { state: EditorState.create({ doc }), dispatch(spec: TransactionSpec) { view.state = view.state.update(spec).state; } };
  return view;
}

async function freePort() {
  const s = http.createServer();
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  const { port } = s.address() as any;
  await new Promise((r) => s.close(r));
  return port as number;
}

async function setup(files: Record<string, string>, open: Record<string, ReturnType<typeof editor>> = {}) {
  const vault = makeVault(files), home = tmp(), port = await freePort();
  const controller = new RemoteController({
    basePath: vault, home, require: nodeReq, notify: (m) => { throw new Error(m); },
    buffers: { find: (p) => (open[p] as any) ?? null },
  });
  cleanup.push(() => controller.stop());
  const online = () => controller.update({ enabled: true, host: "127.0.0.1", port });
  const offline = () => controller.update({ enabled: false });
  await online();
  const cache = tmp(), url = `http://127.0.0.1:${port}`;
  /** a new agent session on the same computer */
  const session = (key = controller.config.key) => new RemoteNotes(new RemoteClient(url, key, 2000), new Store(cache));
  const file = (rel: string) => fs.readFileSync(path.join(vault, rel), "utf8");
  const write = (rel: string, body: string) => fs.writeFileSync(path.join(vault, rel), body);
  const vaultDir = (base: string) => path.join(home, base, "wdiff-markup", fs.readdirSync(path.join(home, base, "wdiff-markup"))[0]);
  const log = () => fs.readFileSync(path.join(vaultDir(".local/state"), "remote.log"), "utf8");
  /** edit each note once from the agent computer, so that it keeps a copy (the text reads as before, plus "!") */
  const edited = async (...rels: string[]) => {
    for (const rel of rels) await session().edit(rel, [{ old: files[rel], new: files[rel] + "!" }]);
  };
  return { vault, controller, online, offline, session, file, write, log, vaultDir, edited, url, cache };
}

describe("online", () => {
  it("keeps the key and the log apart", async () => {
    const s = await setup({ "n.md": "a" });
    await s.session().edit("n.md", [{ old: "a", new: "b" }]);
    expect(fs.readdirSync(s.vaultDir(".config"))).toEqual(["config.json"]);
    expect(fs.readdirSync(s.vaultDir(".local/state")).sort()).toEqual(["applied.json", "remote.log"]);
  });

  it("edits closed notes in the file and open notes in the editor, and logs them", async () => {
    const view = editor("unsaved words");
    const s = await setup({ "closed.md": "one two", "open.md": "disk" }, { "open.md": view });
    const agent = s.session();
    expect(await agent.edit("closed.md", [{ old: "two", new: "2" }])).toMatchObject({ via: "file", edits: 1 });
    expect(s.file("closed.md")).toBe("one {--two--}{++2++}");
    expect((await agent.read("open.md")).text).toBe("unsaved words");
    expect((await agent.edit("open.md", [{ old: "words", new: "text" }])).via).toBe("obsidian");
    expect(view.state.doc.toString()).toBe("unsaved {--words--}{++text++}");
    expect(s.file("open.md")).toBe("disk");
    expect(s.log()).toMatch(/edit closed\.md: file\n.*edit open\.md: obsidian\n/);
  });

  it("reaches a file outside the vault only while it is open", async () => {
    const outside = path.join(fs.realpathSync(tmp()), "o.md");
    fs.writeFileSync(outside, "secret");
    const open: Record<string, ReturnType<typeof editor>> = {};
    const s = await setup({}, open);
    const agent = s.session();
    await expect(agent.read(outside)).rejects.toThrow(/not open in Obsidian/);
    await expect(agent.edit(outside, [{ old: "secret", new: "x" }])).rejects.toThrow(/not open in Obsidian/);
    open[outside] = editor("secret");
    expect((await agent.read(outside)).text).toBe("secret");
    expect(fs.readFileSync(outside, "utf8")).toBe("secret");
  });

  it("refuses a wrong key without holding anything, and refuses browsers", async () => {
    const s = await setup({ "n.md": "a" });
    await expect(s.session("wrong").edit("n.md", [{ old: "a", new: "b" }])).rejects.toThrow(/access key/);
    expect(new Store(s.cache).held()).toEqual([]);
    const res = await fetch(`${s.url}/v1/remote/sync`, { method: "POST", headers: { origin: "http://evil", authorization: `Bearer ${s.controller.config.key}` }, body: "{}" });
    expect(res.status).toBe(403);
    expect(s.file("n.md")).toBe("a");
  });

  it("applies a resent operation once, also after a server restart", async () => {
    const s = await setup({ "n.md": "foo" });
    const send = () => new RemoteClient(s.url, s.controller.config.key).call("/v1/remote/op", { id: "same", op: { kind: "edit", path: "n.md", edits: [{ old: "foo", new: "foo bar" }] } });
    await Promise.all([send(), send()]);
    await s.offline(); await s.online();
    expect(await send()).toMatchObject({ kind: "reply", reply: { ok: true } });
    expect(s.file("n.md")).toBe("foo{++ bar++}");
  });
});

describe("offline", () => {
  it("keeps copies only of notes edited from this computer", async () => {
    const s = await setup({ "mine.md": "one", "only-read.md": "two", "untouched.md": "three" });
    const agent = s.session();
    await s.edited("mine.md");
    await agent.read("only-read.md");
    await agent.sync();
    expect(Object.keys(new Store(s.cache).versions())).toEqual(["mine.md"]);
    s.write("mine.md", "changed by the user");
    await agent.sync();
    await s.offline();
    expect((await agent.read("mine.md")).text).toBe("changed by the user");
    await expect(agent.read("only-read.md")).rejects.toThrow(/only notes edited from here/);
  });

  it("holds edits, shows them in reads, and delivers them later around the user's own changes", async () => {
    const s = await setup({ "n.md": "alpha beta gamma" });
    await s.edited("n.md");
    await s.session().sync();
    await s.offline();
    const agent = s.session();
    expect((await agent.edit("n.md", [{ old: "beta", new: "B" }])).via).toBe("held");
    expect((await agent.edit("./n.md", [{ old: "alpha B", new: "A B" }])).via).toBe("held");
    const read = await agent.read(path.join(s.vault, "n.md"));
    expect(read.text).toBe("A B gamma!");
    expect(read.notices![0]).toMatch(/unreachable.*2 held/);

    s.write("n.md", s.file("n.md") + ", and the user's addition");
    await s.online();
    await s.session().sync(); // a later session delivers
    expect((await s.session().read("n.md")).text).toBe("A B gamma!, and the user's addition");
  });

  it("rejects a bad anchor immediately and holds nothing", async () => {
    const s = await setup({ "n.md": "x" });
    await s.edited("n.md");
    await s.offline();
    await expect(s.session().edit("n.md", [{ old: "zzz", new: "y" }])).rejects.toThrow(/not found/);
    await expect(s.session().edit("unknown.md", [{ old: "a", new: "b" }])).rejects.toThrow(/No copy/);
    expect(new Store(s.cache).held()).toEqual([]);
  });

  it("reports a change that no longer fits once, keeps it on disk, and delivers the rest", async () => {
    const s = await setup({ "n.md": "old words", "m.md": "keep" });
    const agent = s.session();
    await s.edited("n.md", "m.md");
    await s.offline();
    await agent.edit("n.md", [{ old: "words", new: "terms" }]);
    await agent.edit("m.md", [{ old: "keep", new: "kept" }]);
    s.write("n.md", "rewritten");
    await s.online();
    const next = await agent.read("m.md");
    expect(next.text).toBe("kept!");
    expect(next.notices!.join()).toMatch(/could NOT be applied[\s\S]*not found[\s\S]*terms/);
    expect((await agent.read("m.md")).notices).toEqual([]);
    expect(fs.readdirSync(path.join(s.cache, "failed")).filter((n) => n.endsWith(".json"))).toHaveLength(1);
    expect(s.file("n.md")).toBe("rewritten");
  });

  it("still reads a note when a held change no longer fits the local copy", async () => {
    const s = await setup({ "n.md": "a b" });
    await s.edited("n.md");
    await s.offline();
    await s.session().edit("n.md", [{ old: "b", new: "c" }]);
    new Store(s.cache).put("n.md", "rewritten");
    expect((await s.session().read("n.md")).text).toBe("rewritten");
  });

  it("an answer from something that is not the notes server does not discard held changes", async () => {
    const s = await setup({ "n.md": "a b" });
    await s.edited("n.md");
    await s.offline();
    await s.session().edit("n.md", [{ old: "b!", new: "c" }]);
    const other = http.createServer((_q, r) => { r.writeHead(200); r.end("<html>sign in</html>"); });
    await new Promise<void>((r) => other.listen(Number(new URL(s.url).port), "127.0.0.1", r));
    await s.session().sync();
    await new Promise((r) => other.close(r));
    expect(new Store(s.cache).held()).toHaveLength(1);
    await s.online();
    await s.session().sync();
    expect((await s.session().read("n.md")).text).toBe("a c");
  });

  it("delivers held changes before a newer one", async () => {
    const s = await setup({ "n.md": "a" });
    const agent = s.session();
    await s.edited("n.md");
    await s.offline();
    await agent.edit("n.md", [{ old: "a!", new: "a b" }]);
    await s.online();
    await agent.edit("n.md", [{ old: "a b", new: "a b c" }]); // anchors on the held change
    expect((await agent.read("n.md")).text).toBe("a b c");
  });

  it("holds a new note and a comment response; a replace aimed at changed text is not applied", async () => {
    const s = await setup({ "n.md": "{> 1. why <}\nbody" });
    const agent = s.session();
    await agent.respond("n.md", { id: "1", text: "first" });
    await s.offline();
    expect((await agent.create("new.md", "hi")).via).toBe("held");
    expect((await agent.read("new.md")).text).toBe("hi");
    await agent.respond("n.md", { id: "1", text: "mine", replace: 1 });
    s.write("n.md", "{> 1. why <}\n{> 1! edited by user <}\nbody");
    await s.online();
    const out = await agent.read("n.md");
    expect(s.file("new.md")).toBe("hi");
    expect(s.file("n.md")).toContain("edited by user");
    expect(out.notices!.join()).toMatch(/has changed since/);
  });

  it("drops local copies of deleted notes", async () => {
    const s = await setup({ "gone.md": "x" });
    const agent = s.session();
    await s.edited("gone.md");
    fs.rmSync(path.join(s.vault, "gone.md"));
    await agent.sync();
    await s.offline();
    await expect(agent.read("gone.md")).rejects.toThrow(/No copy/);
  });
});

describe("ledger", () => {
  it("keeps one previous log once the cap is reached", () => {
    const dir = tmp(), ledger = new Ledger(dir, { maxLogBytes: 100 });
    for (let i = 0; i < 20; i++) ledger.log(`entry ${i}`);
    expect(fs.readdirSync(dir).sort()).toEqual(["remote.1.log", "remote.log"]);
    expect(fs.statSync(path.join(dir, "remote.log")).size).toBeLessThan(200);
  });
});
