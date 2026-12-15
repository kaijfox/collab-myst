/**
 * Local HTTP endpoint (127.0.0.1, bearer token) through which the wdiff MCP server edits notes that are open
 * in an editor. Desktop only: needs Node's http/fs, reached through Electron's `window.require` (the plugin
 * bundle targets the browser, so these are not imported).
 *
 * Security: loopback only; every request needs the random token, which exists only in the endpoint file
 * (mode 0600) in the OS temp dir; requests carrying a browser `Origin` header are refused so a web page
 * cannot drive it.
 */
import { AgentReply, API_VERSION, EndpointInfo, ENDPOINT_DIR_NAME, endpointFileName, ROUTES } from "@shared/agent-protocol";
import { nodeRequire, NodeRequire } from "@shared/node";
import { handleEdit, handleRead, handleRespond, NoteBuffers } from "./agent-handler";


const MAX_BODY = 8 * 1024 * 1024;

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
  const http = req("http"), fs = req("fs"), os = req("os"), path = req("path"), crypto = req("crypto");
  const token: string = crypto.randomBytes(24).toString("hex");

  const server = http.createServer((rq: any, rs: any) => {
    const send = (code: number, body: unknown) => { rs.writeHead(code, { "content-type": "application/json" }); rs.end(JSON.stringify(body)); };
    if (rq.headers.origin) return send(403, { error: "browser requests are not accepted" });
    if (rq.headers.authorization !== `Bearer ${token}`) return send(401, { error: "bad token" });
    const url: string = (rq.url ?? "").split("?")[0];
    if (rq.method === "GET" && url === ROUTES.ping) return send(200, { plugin: "wdiff-markup", api: API_VERSION, vault: opts.vaultRoot });
    if (rq.method !== "POST" || (url !== ROUTES.read && url !== ROUTES.edit && url !== ROUTES.respond)) return send(404, { error: "not found" });

    let size = 0; const chunks: Buffer[] = [];
    rq.on("data", (c: Buffer) => { size += c.length; if (size > MAX_BODY) { send(413, { error: "too large" }); rq.destroy(); } else chunks.push(c); });
    rq.on("end", () => {
      if (size > MAX_BODY) return;
      let body: any;
      try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return send(400, { error: "invalid JSON" }); }
      let reply: AgentReply;
      try { reply = url === ROUTES.read ? handleRead(opts.buffers, body ?? {}) : url === ROUTES.edit ? handleEdit(opts.buffers, body ?? {}) : handleRespond(opts.buffers, body ?? {}); }
      catch (e) { opts.log?.("request failed", e); reply = { status: "error", error: `internal error: ${(e as Error).message}` }; }
      send(200, reply);
    });
  });

  const port: number = await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(server.address().port));
  });

  const info: EndpointInfo = { api: API_VERSION, port, token, pid: process.pid, vault: opts.vaultRoot };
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
