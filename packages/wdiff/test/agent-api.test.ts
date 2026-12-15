// @vitest-environment jsdom
/**
 * The plugin side of the agent API: editor adapter -> handler -> real HTTP server on loopback.
 * Obsidian itself is replaced by a NoteBuffers stub that returns real CodeMirror views.
 */
import { describe, it, expect, beforeAll, afterEach } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { history, undo } from "@codemirror/commands";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { wdiffExtension, defaultConfig } from "../src/cm";
import { editEditor, readEditor } from "../src/cm/agent";
import { handleEdit, handleRead, handleRespond, NoteBuffers } from "../src/obsidian/agent-handler";
import { startAgentServer, AgentServer } from "../src/obsidian/agent-server";
import { ENDPOINT_DIR_NAME, endpointFileName, EndpointInfo } from "@shared/agent-protocol";
import { projectBase } from "../src/core/model";

beforeAll(() => {
  const r = () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, toJSON() {} });
  (Range.prototype as any).getClientRects = () => []; (Range.prototype as any).getBoundingClientRect = r;
  (Element.prototype as any).getClientRects = () => [];
});

const open = (doc: string, anchor = 0, suggest = false) => {
  const config = { ...defaultConfig(), suggest };
  return new EditorView({ state: EditorState.create({ doc, selection: { anchor }, extensions: [history(), wdiffExtension(config)] }), parent: document.body });
};
const buffers = (notes: Record<string, EditorView>): NoteBuffers => ({ find: (p) => notes[p] ?? null });
const nodeReq = createRequire(import.meta.url); // stands in for Electron's window.require
const text = (v: EditorView) => v.state.doc.toString();

describe("editor adapter", () => {
  it("reads the projection or the raw markup", () => {
    const v = open("a {--b--}{++c++}");
    expect(readEditor(v).text).toBe("a c");
    expect(readEditor(v, "markup").text).toBe("a {--b--}{++c++}");
  });
  it("applies edits as ONE transaction / one undo step, recorded as suggestions", () => {
    const v = open("one two three four");
    editEditor(v, [{ old: "two", new: "2" }, { old: "four", new: "4" }]);
    expect(text(v)).toBe("one {--two--}{++2++} three {--four--}{++4++}");
    undo(v);
    expect(text(v)).toBe("one two three four");
  });
  it("maps the user's cursor and selection through the edit", () => {
    const v = open("hello brown world", 17); // caret at end
    editEditor(v, [{ old: "brown", new: "red" }]);
    expect(v.state.selection.main.head).toBe(text(v).length);
  });
  it("is not rewritten by suggest mode (bypasses the filter) even when suggest is ON", () => {
    const v = open("a b c", 0, true);
    editEditor(v, [{ old: "b", new: "x" }]);
    expect(text(v)).toBe("a {--b--}{++x++} c");
  });
  it("fails loudly and leaves the document untouched", () => {
    const v = open("a b");
    const r = editEditor(v, [{ old: "zzz", new: "x" }]);
    expect(r.ok).toBe(false);
    expect(text(v)).toBe("a b");
  });
  it("keeps the base text of the document intact across user edits and agent edits mixed", () => {
    const v = open("alpha beta gamma", 0, true);
    v.dispatch({ changes: { from: 0, insert: "X" }, userEvent: "input.type" });
    editEditor(v, [{ old: "beta", new: "B" }]);
    expect(projectBase(text(v))).toBe("alpha beta gamma");
  });
});

describe("handler", () => {
  it("answers not-open for notes without an editor", () => {
    expect(handleRead(buffers({}), { path: "n.md" })).toEqual({ status: "not-open" });
    expect(handleEdit(buffers({}), { path: "n.md", edits: [{ old: "a", new: "b" }] })).toEqual({ status: "not-open" });
  });
  it("reads unsaved buffer text and applies edits", () => {
    const v = open("one two");
    const b = buffers({ "dir/n.md": v });
    expect(handleRead(b, { path: "./dir/n.md" })).toEqual({ status: "ok", text: "one two", comments: [] });
    expect(handleEdit(b, { path: "dir/n.md", edits: [{ old: "two", new: "2" }] })).toEqual({ status: "applied", edits: 1 });
    expect(handleRead(b, { path: "dir/n.md" })).toEqual({ status: "ok", text: "one 2", comments: [] });
  });
  it("reports edit failures with the index", () => {
    const v = open("a b");
    const r = handleEdit(buffers({ "n.md": v }), { path: "n.md", edits: [{ old: "a", new: "c" }, { old: "q", new: "z" }] });
    expect(r).toMatchObject({ status: "error", index: 1 });
    expect(text(v)).toBe("a b");
  });
  it("validates input", () => {
    expect(handleRead(buffers({}), {})).toMatchObject({ status: "error" });
    expect(handleEdit(buffers({}), { path: "n.md", edits: [{ old: 1 } as any] })).toMatchObject({ status: "error" });
    expect(handleEdit(buffers({}), { path: "n.md", edits: "x" as any })).toMatchObject({ status: "error" });
  });
});

describe("HTTP server", () => {
  let server: AgentServer | null = null;
  const vault = fs.mkdtempSync(path.join(os.tmpdir(), "wdiff-vault-"));
  const file = path.join(os.tmpdir(), ENDPOINT_DIR_NAME, endpointFileName(vault));
  afterEach(() => { server?.close(); server = null; });

  const call = (info: EndpointInfo, method: string, url: string, body?: unknown, headers: Record<string, string> = {}) =>
    new Promise<{ code: number; json: any }>((resolve, reject) => {
      const rq = http.request({ host: "127.0.0.1", port: info.port, method, path: url, headers: { authorization: `Bearer ${info.token}`, ...headers } }, (rs) => {
        let d = ""; rs.on("data", (c) => (d += c)); rs.on("end", () => resolve({ code: rs.statusCode!, json: d ? JSON.parse(d) : null }));
      });
      rq.on("error", reject); if (body !== undefined) rq.write(typeof body === "string" ? body : JSON.stringify(body)); rq.end();
    });

  it("publishes an endpoint file (0600), serves read/edit, and removes the file on close", async () => {
    const v = open("one two");
    server = await startAgentServer({ buffers: buffers({ "n.md": v }), vaultRoot: vault, require: nodeReq });
    expect(server).toBeTruthy();
    const info = JSON.parse(fs.readFileSync(file, "utf8")) as EndpointInfo;
    expect(info).toMatchObject({ port: server!.info.port, vault, pid: process.pid });
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);

    expect((await call(info, "GET", "/v1/ping")).json).toMatchObject({ plugin: "wdiff-markup", vault });
    expect((await call(info, "POST", "/v1/edit", { path: "n.md", edits: [{ old: "two", new: "2" }] })).json).toEqual({ status: "applied", edits: 1 });
    expect((await call(info, "POST", "/v1/read", { path: "n.md" })).json).toEqual({ status: "ok", text: "one 2", comments: [] });
    expect((await call(info, "POST", "/v1/read", { path: "other.md" })).json).toEqual({ status: "not-open" });

    server!.close(); server = null;
    expect(fs.existsSync(file)).toBe(false);
  });
  it("rejects a bad token, a browser Origin, bad JSON and unknown routes", async () => {
    server = await startAgentServer({ buffers: buffers({}), vaultRoot: vault, require: nodeReq });
    const info = server!.info;
    expect((await call({ ...info, token: "nope" }, "GET", "/v1/ping")).code).toBe(401);
    expect((await call(info, "GET", "/v1/ping", undefined, { origin: "https://evil.example" })).code).toBe(403);
    expect((await call(info, "POST", "/v1/read", "{not json")).code).toBe(400);
    expect((await call(info, "GET", "/v1/nope")).code).toBe(404);
  });
  it("close() leaves a replacement endpoint file (another window) alone", async () => {
    server = await startAgentServer({ buffers: buffers({}), vaultRoot: vault, require: nodeReq });
    fs.writeFileSync(file, JSON.stringify({ token: "someone-else" }));
    server!.close(); server = null;
    expect(fs.existsSync(file)).toBe(true);
    fs.unlinkSync(file);
  });
  it("returns null where Node is unavailable (mobile)", async () => {
    expect(await startAgentServer({ buffers: buffers({}), vaultRoot: vault, require: null })).toBeNull();
  });
});

describe("respond", () => {
  it("writes a literal response as one undoable transaction, even in suggest mode", () => {
    const v = open("{> 1. why <}\nbody", 0, true);
    expect(handleRespond(buffers({ "n.md": v }), { path: "n.md", id: "1", text: "because" })).toEqual({ status: "responded", action: "added" });
    expect(text(v)).toBe("{> 1. why <}\n{> 1! because <}\nbody");
    undo(v);
    expect(text(v)).toBe("{> 1. why <}\nbody");
  });
  it("reports an unknown thread, a closed note and bad input", () => {
    const v = open("{> 1. why <}");
    expect(handleRespond(buffers({ "n.md": v }), { path: "n.md", id: "2", text: "x" })).toMatchObject({ status: "error" });
    expect(text(v)).toBe("{> 1. why <}");
    expect(handleRespond(buffers({}), { path: "n.md", id: "1", text: "x" })).toEqual({ status: "not-open" });
    expect(handleRespond(buffers({}), { path: "n.md", id: 1 as any, text: "x" })).toMatchObject({ status: "error" });
  });
});
