import { describe, it, expect } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import fs from "node:fs";
import path from "node:path";
import { createServer } from "../src/server";
import { Notes } from "@shared/notes";
import { PluginClient } from "@shared/plugin-client";
import { makeVault, tmp } from "./helpers";

const text = (r: any) => r.content[0].text as string;

async function connect(vault: string) {
  const tmpDir = tmp();
  const server = createServer(new Notes({ vaultRoot: vault, plugin: new PluginClient(vault, 300, tmpDir), direct: { lockDir: path.join(tmpDir, "l") } }));
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "t", version: "0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

describe("MCP tools (in-memory transport)", () => {
  it("lists the four tools", async () => {
    const c = await connect(makeVault());
    expect((await c.listTools()).tools.map((t) => t.name).sort()).toEqual(["create_note", "edit_note", "read_note", "respond"]);
  });
  it("read -> edit -> read round trip on a file", async () => {
    const vault = makeVault({ "n.md": "The quick brown fox" });
    const c = await connect(vault);
    expect(text(await c.callTool({ name: "read_note", arguments: { path: "n.md" } }))).toBe("The quick brown fox");
    const e = await c.callTool({ name: "edit_note", arguments: { path: "n.md", edits: [{ old: "quick brown", new: "slow red" }] } });
    expect(text(e)).toMatch(/Recorded 1 edit .*written to the file/);
    expect(fs.readFileSync(path.join(vault, "n.md"), "utf8")).toBe("The {--quick brown--}{++slow red++} fox");
    expect(text(await c.callTool({ name: "read_note", arguments: { path: "n.md" } }))).toBe("The slow red fox");
    expect(text(await c.callTool({ name: "read_note", arguments: { path: "n.md", view: "markup" } }))).toContain("{--quick brown--}");
  });
  it("respond writes a literal response into an existing thread and refuses an unknown one", async () => {
    const vault = makeVault({ "n.md": "{> 1. why <}\nbody" });
    const c = await connect(vault);
    const r = await c.callTool({ name: "respond", arguments: { path: "n.md", id: "1", text: "because" } });
    expect(text(r)).toMatch(/Response added in thread "1".*written to the file/);
    expect(fs.readFileSync(path.join(vault, "n.md"), "utf8")).toBe("{> 1. why <}\n{> 1! because <}\nbody");
    const read: any = await c.callTool({ name: "read_note", arguments: { path: "n.md" } });
    expect(read.content.map((x: any) => x.text).join("\n")).toContain('"responses"');
    const bad: any = await c.callTool({ name: "respond", arguments: { path: "n.md", id: "9", text: "x" } });
    expect(bad.isError).toBe(true);
    expect(text(bad)).toMatch(/no comment "9"/);
    expect(fs.readFileSync(path.join(vault, "n.md"), "utf8")).toBe("{> 1. why <}\n{> 1! because <}\nbody");
    const rm = await c.callTool({ name: "respond", arguments: { path: "n.md", id: "1", text: "", replace: 1 } });
    expect(text(rm)).toMatch(/removed/);
    expect(fs.readFileSync(path.join(vault, "n.md"), "utf8")).toBe("{> 1. why <}\nbody");
  });
  it("errors come back as isError results, not protocol failures", async () => {
    const c = await connect(makeVault({ "n.md": "a a" }));
    const r: any = await c.callTool({ name: "edit_note", arguments: { path: "n.md", edits: [{ old: "a", new: "b" }] } });
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/more than once/);
    const m: any = await c.callTool({ name: "read_note", arguments: { path: "missing.md" } });
    expect(m.isError).toBe(true);
  });
  it("validates arguments", async () => {
    const c = await connect(makeVault({ "n.md": "a" }));
    const r: any = await c.callTool({ name: "edit_note", arguments: { path: "n.md", edits: [] } }).catch((e) => ({ isError: true, e }));
    expect(r.isError).toBe(true);
  });
});

describe("built bundle over stdio", () => {
  const bundle = path.resolve(__dirname, "../dist/wdiff-mcp.cjs");
  it.skipIf(!fs.existsSync(bundle))("starts, lists tools and edits a file", async () => {
    const vault = makeVault({ "n.md": "hello world" });
    const transport = new StdioClientTransport({ command: process.execPath, args: [bundle, "--vault", vault], stderr: "pipe" });
    const c = new Client({ name: "t", version: "0" });
    await c.connect(transport);
    try {
      expect((await c.listTools()).tools).toHaveLength(4);
      await c.callTool({ name: "edit_note", arguments: { path: "n.md", edits: [{ old: "world", new: "there" }] } });
      expect(fs.readFileSync(path.join(vault, "n.md"), "utf8")).toBe("hello {--world--}{++there++}");
    } finally { await c.close(); }
  }, 15000);
});
