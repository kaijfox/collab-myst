// @vitest-environment jsdom
/**
 * Both halves for real: the plugin's HTTP server over live CodeMirror editors, and the MCP's Notes router
 * discovering it through the endpoint file. Only Obsidian itself is stubbed (which note is open where).
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { wdiffExtension, defaultConfig } from "../../wdiff/src/cm";
import { startAgentServer, AgentServer } from "../../wdiff/src/obsidian/agent-server";
import { Notes } from "@shared/notes";
import { PluginClient } from "@shared/plugin-client";
import { makeVault, tmp } from "./helpers";

const nodeReq = createRequire(import.meta.url);
let server: AgentServer | null, view: EditorView, vault: string, notes: Notes;

beforeAll(async () => {
  (Range.prototype as any).getClientRects = () => []; (Range.prototype as any).getBoundingClientRect = () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 });
  (Element.prototype as any).getClientRects = () => [];
  vault = makeVault({ "open.md": "disk version", "closed.md": "closed note here" });
  view = new EditorView({ state: EditorState.create({ doc: "open note, with unsaved typing", extensions: [wdiffExtension(defaultConfig())] }), parent: document.body });
  server = await startAgentServer({ buffers: { find: (p) => (p === "open.md" ? view : null) }, vaultRoot: vault, require: nodeReq });
  notes = new Notes({ vaultRoot: vault, plugin: new PluginClient(vault), direct: { lockDir: path.join(tmp(), "locks") } });
});
afterAll(() => server?.close());

describe("MCP -> plugin -> editor", () => {
  it("an open note is edited in the editor (unsaved text included), never on disk", async () => {
    expect((await notes.read("open.md")).text).toBe("open note, with unsaved typing");
    expect(await notes.edit("open.md", [{ old: "unsaved typing", new: "agent help" }])).toEqual({ edits: 1, via: "obsidian" });
    expect(view.state.doc.toString()).toBe("open note, with {--unsaved typing--}{++agent help++}");
    expect(fs.readFileSync(path.join(vault, "open.md"), "utf8")).toBe("disk version");
  });
  it("a note that is not open is edited in its file", async () => {
    expect(await notes.edit("closed.md", [{ old: "note", new: "page" }])).toEqual({ edits: 1, via: "file" });
    expect(fs.readFileSync(path.join(vault, "closed.md"), "utf8")).toBe("closed {--note--}{++page++} here");
  });
  it("the user's concurrent typing is kept; an anchor the user changed fails loudly", async () => {
    view.dispatch({ changes: { from: 0, insert: "USER " } }); // typing elsewhere does not disturb an anchored edit
    await notes.edit("open.md", [{ old: "note,", new: "page," }]);
    expect(view.state.doc.toString()).toContain("USER open {--note--}{++page++}, with");
    view.dispatch({ changes: { from: 5, to: 9, insert: "shut" } }); // the user rewrote "open" -> the old anchor is gone
    await expect(notes.edit("open.md", [{ old: "open page", new: "x" }])).rejects.toThrow(/not found/);
  });
  it("after the plugin shuts down the same call falls back to the file", async () => {
    server!.close(); server = null;
    expect((await notes.edit("closed.md", [{ old: "here", new: "there" }])).via).toBe("file");
  });
});
