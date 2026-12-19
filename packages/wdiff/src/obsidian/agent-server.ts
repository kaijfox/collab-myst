/**
 * Local HTTP endpoint (127.0.0.1, bearer token) through which a wdiff MCP server on this computer edits notes
 * that are open in an editor. Desktop only: needs Node's http/fs, reached through Electron's `window.require` (the plugin
 * bundle targets the browser, so these are not imported).
 *
 * Security: loopback only; every request needs the random token, which exists only in the endpoint file
 * (mode 0600) in the OS temp dir; requests carrying a browser `Origin` header are refused so a web page
 * cannot drive it.
 */
import { AgentReply, API_VERSION, EndpointInfo, ENDPOINT_DIR_NAME, endpointFileName, ROUTES } from "@shared/agent-protocol";
import { nodeRequire, NodeRequire } from "@shared/node";
import { handleAgent, NoteBuffers } from "./agent-handler";
import { startJsonServer } from "./json-server";

export interface AgentServer { info: EndpointInfo; close(): void }

/** Start listening. Resolves null when Node isn't available (mobile). */
export async function startAgentServer(opts: {
  buffers: NoteBuffers;
  vaultRoot: string;
  require?: NodeRequire | null;
  log?: (msg: string, e?: unknown) => void;
}): Promise<AgentServer | null> {
  const req = opts.require === undefined ? nodeRequire() : opts.require;
  if (!req) return null;
  const fs = req("fs"), os = req("os"), path = req("path"), crypto = req("crypto");
  const token: string = crypto.randomBytes(24).toString("hex");

  const server = await startJsonServer(req, {
    host: "127.0.0.1", port: 0, token,
    handle: ({ method, path: url, body }) => {
      if (method === "GET" && url === ROUTES.ping) return { code: 200, body: { plugin: "wdiff-markup", api: API_VERSION, vault: opts.vaultRoot } };
      if (method !== "POST" || (url !== ROUTES.read && url !== ROUTES.edit && url !== ROUTES.respond)) return { code: 404, body: { error: "not found" } };
      let reply: AgentReply;
      try { reply = handleAgent(opts.buffers, url, body); }
      catch (e) { opts.log?.("request failed", e); reply = { status: "error", error: `internal error: ${(e as Error).message}` }; }
      return { code: 200, body: reply };
    },
  });

  const info: EndpointInfo = { api: API_VERSION, port: server.port, token, pid: process.pid, vault: opts.vaultRoot };
  const dir = path.join(os.tmpdir(), ENDPOINT_DIR_NAME);
  const file = path.join(dir, endpointFileName(opts.vaultRoot));
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, JSON.stringify(info), { mode: 0o600 });

  return {
    info,
    close() {
      server.close();
      try { // only remove the file if it is still ours (another Obsidian window may have replaced it)
        const cur = JSON.parse(fs.readFileSync(file, "utf8"));
        if (cur.token === token) fs.unlinkSync(file);
      } catch { /* already gone */ }
    },
  };
}
