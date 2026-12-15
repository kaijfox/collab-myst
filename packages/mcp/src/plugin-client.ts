/**
 * Talks to the wdiff plugin's local agent API. The only question it answers for the router is:
 *   "is Obsidian's editor in play, and what did it say?"
 *
 *   absent        -> no plugin to ask (no endpoint file, connection refused, stale/foreign endpoint)
 *   unresponsive  -> something answered the connection but didn't complete (timeout, reset, garbage):
 *                    Obsidian may be running with unsaved buffers, so callers must NOT fall back to the file
 *   reply         -> the plugin's answer
 */
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { AgentReply, API_VERSION, ENDPOINT_DIR_NAME, endpointFileName, EndpointInfo, ROUTES } from "@shared/agent-protocol";

export type PluginCall =
  | { kind: "reply"; reply: AgentReply }
  | { kind: "absent" }
  | { kind: "unresponsive"; detail: string };

export class PluginClient {
  constructor(private vaultRoot: string, private timeoutMs = 4000, private tmpDir = os.tmpdir()) {}

  private endpoint(vault = this.vaultRoot, file = path.join(this.tmpDir, ENDPOINT_DIR_NAME, endpointFileName(vault))): EndpointInfo | null {
    try {
      // on a shared /tmp another user could plant this file and receive our requests: trust only our own
      if (process.getuid && fs.statSync(file).uid !== process.getuid()) return null;
      const info = JSON.parse(fs.readFileSync(file, "utf8")) as EndpointInfo;
      return info.vault === vault && info.api === API_VERSION && info.port > 0 && !!info.token ? info : null;
    } catch { return null; }
  }

  /** Vault roots of every other running plugin instance (other Obsidian windows). */
  otherVaults(): string[] {
    const dir = path.join(this.tmpDir, ENDPOINT_DIR_NAME);
    let names: string[];
    try { names = fs.readdirSync(dir).filter((n) => n.endsWith(".json")); } catch { return []; }
    const out: string[] = [];
    for (const n of names) {
      try {
        const v = (JSON.parse(fs.readFileSync(path.join(dir, n), "utf8")) as EndpointInfo).vault;
        if (typeof v === "string" && v !== this.vaultRoot && this.endpoint(v)) out.push(v);
      } catch { /* unreadable or foreign */ }
    }
    return out;
  }

  /** Ask the plugin serving `vault` (default: ours). */
  async call(route: typeof ROUTES.read | typeof ROUTES.edit | typeof ROUTES.respond, body: unknown, vault = this.vaultRoot): Promise<PluginCall> {
    const ep = this.endpoint(vault);
    if (!ep) return { kind: "absent" };
    return new Promise<PluginCall>((resolve) => {
      let done = false;
      const finish = (r: PluginCall) => { if (!done) { done = true; clearTimeout(timer); rq.destroy(); resolve(r); } };
      const payload = JSON.stringify(body);
      const rq = http.request({
        host: "127.0.0.1", port: ep.port, method: "POST", path: route,
        headers: { authorization: `Bearer ${ep.token}`, "content-type": "application/json", "content-length": Buffer.byteLength(payload) },
      }, (rs) => {
        const chunks: Buffer[] = [];
        rs.on("data", (c) => chunks.push(c));
        rs.on("error", (e) => finish({ kind: "unresponsive", detail: e.message }));
        rs.on("end", () => {
          // 401/403: a different process owns that port now (stale endpoint file) — there is no plugin behind it
          if (rs.statusCode === 401 || rs.statusCode === 403) return finish({ kind: "absent" });
          try {
            const reply = JSON.parse(Buffer.concat(chunks).toString("utf8")) as AgentReply;
            if (rs.statusCode === 200 && reply && typeof (reply as any).status === "string") return finish({ kind: "reply", reply });
            finish({ kind: "unresponsive", detail: `unexpected response (HTTP ${rs.statusCode})` });
          } catch { finish({ kind: "unresponsive", detail: `unreadable response (HTTP ${rs.statusCode})` }); }
        });
      });
      const timer = setTimeout(() => finish({ kind: "unresponsive", detail: `no answer within ${this.timeoutMs} ms` }), this.timeoutMs);
      rq.on("error", (e: NodeJS.ErrnoException) => finish(e.code === "ECONNREFUSED" ? { kind: "absent" } : { kind: "unresponsive", detail: e.message }));
      rq.end(payload);
    });
  }
}
