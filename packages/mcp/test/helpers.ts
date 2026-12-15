import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { ENDPOINT_DIR_NAME, endpointFileName, EndpointInfo, API_VERSION } from "@shared/agent-protocol";

export const tmp = (prefix = "wdiff-mcp-") => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));

export function makeVault(files: Record<string, string> = {}) {
  const root = tmp("wdiff-vault-");
  fs.mkdirSync(path.join(root, ".obsidian"));
  for (const [rel, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), body);
  }
  return root;
}

/** A stand-in for the plugin: serves `handler(route, body)` on loopback and publishes an endpoint file in `tmpDir`. */
export async function fakePlugin(vault: string, tmpDir: string, handler: (route: string, body: any, rs: http.ServerResponse) => void) {
  const token = "tok";
  const server = http.createServer((rq, rs) => {
    if (rq.headers.authorization !== `Bearer ${token}`) { rs.writeHead(401); return rs.end("{}"); }
    let d = ""; rq.on("data", (c) => (d += c));
    rq.on("end", () => handler(rq.url!, JSON.parse(d || "{}"), rs));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as any).port;
  const info: EndpointInfo = { api: API_VERSION, port, token, pid: process.pid, vault };
  const dir = path.join(tmpDir, ENDPOINT_DIR_NAME);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, endpointFileName(vault)), JSON.stringify(info));
  return { port, close: () => new Promise<void>((r) => { server.closeAllConnections?.(); server.close(() => r()); }) };
}
export const json = (rs: http.ServerResponse, body: unknown, code = 200) => { rs.writeHead(code, { "content-type": "application/json" }); rs.end(JSON.stringify(body)); };
