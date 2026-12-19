// @vitest-environment jsdom
/**
 * Loads the BUILT main.js (CommonJS) with a minimal mock of the `obsidian` module and drives
 * onload / commands / the parser hook. Verifies the artifact is loadable and wired; it does NOT
 * verify behaviour inside real Obsidian.
 */
import { describe, it, expect, beforeAll, vi } from "vitest";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import Module from "node:module";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import * as cmLanguage from "@codemirror/language";
import * as cmState from "@codemirror/state";
import * as cmView from "@codemirror/view";
import { StreamLanguage } from "@codemirror/language";
import os from "node:os";
import { ENDPOINT_DIR_NAME, endpointFileName } from "@shared/agent-protocol";

const main = path.resolve(__dirname, "../main.js");

class Plugin {
  commands: Record<string, any> = {}; exts: any[] = []; tabs: any[] = []; statusEl: any;
  manifest = { version: "0.1.0" };
  constructor(public app: any) {}
  async loadData() { return null; } async saveData() {}
  registerEditorExtension(e: any) { this.exts.push(e); }
  registerMarkdownPostProcessor(f: any) { (this as any).post = f; }
  addCommand(c: any) { this.commands[c.id] = c; }
  addSettingTab(t: any) { this.tabs.push(t); }
  addStatusBarItem() { this.statusEl = { addClass() {}, onClickEvent() {}, setText: (t: string) => (this.statusEl.text = t), toggleClass() {}, text: "" }; return this.statusEl; }
}
class MarkdownView {}
class Notice { static log: string[] = []; constructor(m: string) { Notice.log.push(m); } }
class PluginSettingTab { constructor(public app: any, public plugin: any) {} }
class Setting {}

let Plug: any;
const mockApp = (basePath?: string) => ({
  workspace: { iterateAllLeaves() {}, onLayoutReady: (f: () => void) => f() },
  vault: { adapter: { getBasePath: basePath ? () => basePath : undefined } },
});
beforeAll(() => {
  (Range.prototype as any).getClientRects = () => []; (Range.prototype as any).getBoundingClientRect = () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 });
  (Element.prototype as any).getClientRects = () => [];
  const req = createRequire(import.meta.url);
  const code = fs.readFileSync(main, "utf8");
  const m: any = new (Module as any)(main); m.filename = main; m.paths = (Module as any)._nodeModulePaths(path.dirname(main));
  const origLoad = (Module as any)._load;
  (Module as any)._load = function (request: string, ...rest: any[]) {
    // like Obsidian: hand the plugin the host's single instance of each CodeMirror package
    if (request === "@codemirror/state") return cmState;
    if (request === "@codemirror/view") return cmView;
    if (request === "@codemirror/language") return cmLanguage;
    if (request === "obsidian") return { Plugin, MarkdownView, Notice, PluginSettingTab, Setting, App: class {} };
    return origLoad.call(this, request, ...rest);
  };
  try { m._compile(code, main); } finally { (Module as any)._load = origLoad; }
  Plug = m.exports.default ?? m.exports;
  void req;
});

describe("built main.js", () => {
  it("exports a Plugin class and onload registers extension, status bar, settings tab and commands", async () => {
    const p = new Plug(mockApp());
    await p.onload();
    expect(p.exts.length).toBe(1);
    expect(p.tabs.length).toBe(1);
    for (const id of ["toggle-suggest", "accept-at-cursor", "reject-at-cursor", "accept-all", "reject-all", "toggle-markup", "debug-dump"]) {
      expect(p.commands[id], id).toBeTruthy();
    }
    p.onunload();
  });
  it("toggle-suggest flips the shared config and the status bar", async () => {
    const p = new Plug(mockApp());
    await p.onload();
    p.commands["toggle-suggest"].callback();
    expect(p.config.suggest).toBe(true);
    expect(p.statusEl.text).toContain("Suggesting");
    p.commands["toggle-suggest"].callback();
    expect(p.config.suggest).toBe(false);
  });
  it("the registered extension works end-to-end in a real EditorView incl. the parser hook + debug dump", async () => {
    const p = new Plug(mockApp());
    await p.onload();
    p.config.suggest = true;
    const lang = StreamLanguage.define({
      startState: () => ({}), token(st: any) { st.skipToEnd(); return null; },
    } as any);
    const view = new EditorView({
      state: EditorState.create({ doc: "hello {--x--}", selection: { anchor: 5 }, extensions: [lang, p.exts[0]] }),
      parent: document.body,
    });
    await new Promise((r) => setTimeout(r, 10)); // parser hook installs on a timer
    const parser = (lang as any).streamParser;
    expect(Symbol.for("obsidian-wdiff-myst.stream-filter") in parser).toBe(true);
    view.dispatch({ changes: { from: 5, insert: "!" }, userEvent: "input.type" });
    expect(view.state.doc.toString()).toBe("hello{++!++} {--x--}");
    // debug dump through the registered command
    let copied = "";
    (navigator as any).clipboard = { writeText: (s: string) => { copied = s; return Promise.resolve(); } };
    p.commands["debug-dump"].editorCallback({}, Object.assign(new MarkdownView(), { editor: { cm: view } }));
    const dump = JSON.parse(copied);
    expect(dump.parser.hooked).toBe(true);
    expect(dump.groups.map((g: any) => g.kind)).toEqual(["add", "del"]);
    p.onunload();
  });
  it("starts the agent API on load (desktop) and removes its endpoint on unload", async () => {
    const vault = fs.mkdtempSync(path.join(os.tmpdir(), "wdiff-smoke-"));
    (window as any).require = createRequire(import.meta.url); // Electron's window.require
    try {
      const p = new Plug(mockApp(vault));
      await p.onload();
      await p.syncAgentApi(); // onLayoutReady already kicked it off; this awaits a (re)start
      const file = path.join(os.tmpdir(), ENDPOINT_DIR_NAME, endpointFileName(fs.realpathSync(vault)));
      expect(JSON.parse(fs.readFileSync(file, "utf8")).vault).toBe(fs.realpathSync(vault));
      p.onunload();
      expect(fs.existsSync(file)).toBe(false);
    } finally { delete (window as any).require; }
  });
  it("does not start the agent API when the setting is off", async () => {
    const vault = fs.mkdtempSync(path.join(os.tmpdir(), "wdiff-smoke-"));
    (window as any).require = createRequire(import.meta.url);
    try {
      const p = new Plug(mockApp(vault));
      await p.onload();
      p.settings.agentApi = false;
      await p.syncAgentApi();
      expect(fs.existsSync(path.join(os.tmpdir(), ENDPOINT_DIR_NAME, endpointFileName(fs.realpathSync(vault))))).toBe(false);
      p.onunload();
    } finally { delete (window as any).require; }
  });
  it("serves the network API from the built bundle when enabled in the home-folder config", async () => {
    const vault = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "wdiff-smoke-")));
    fs.writeFileSync(path.join(vault, "n.md"), "a b");
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "wdiff-home-"));
    const dir = path.join(home, ".config", "wdiff-markup", endpointFileName(vault).replace(/\.json$/, ""));
    vi.stubEnv("XDG_CONFIG_HOME", ""); vi.stubEnv("XDG_STATE_HOME", "");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "config.json"), JSON.stringify({ enabled: true, host: "127.0.0.1", port: 0, key: "k" }));
    const homedir = vi.spyOn(createRequire(import.meta.url)("node:os"), "homedir").mockReturnValue(home);
    (window as any).require = createRequire(import.meta.url);
    try {
      const p = new Plug(mockApp(vault));
      await p.onload();
      await vi.waitFor(() => expect(p.remote?.port).toBeGreaterThan(0));
      const res = await fetch(`http://127.0.0.1:${p.remote.port}/v1/remote/op`, {
        method: "POST", headers: { authorization: "Bearer k" },
        body: JSON.stringify({ id: "1", op: { kind: "edit", path: "n.md", edits: [{ old: "b", new: "c" }] } }),
      });
      expect(await res.json()).toMatchObject({ ok: true, markup: "a {--b--}{++c++}" });
      p.onunload();
      expect(p.remote.port).toBeNull();
    } finally { homedir.mockRestore(); vi.unstubAllEnvs(); delete (window as any).require; }
  });
  it("loads where Node is unavailable (mobile): nothing requires a Node module at load", () => {
    const code = fs.readFileSync(main, "utf8");
    const m: any = new (Module as any)(main);
    const load = (request: string) => {
      if (request.startsWith("node:")) throw new Error(`Node module required at load: ${request}`);
      return request === "obsidian" ? { Plugin, MarkdownView, Notice, PluginSettingTab, Setting, App: class {} }
        : request === "@codemirror/state" ? cmState : request === "@codemirror/view" ? cmView : cmLanguage;
    };
    m.require = load;
    expect(() => m._compile(code, main)).not.toThrow();
  });
});
