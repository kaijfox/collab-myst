/** The HTTP rules both agent APIs share: bearer token, no browsers, bounded JSON bodies. */
import type { NodeRequire } from "@shared/node";

const MAX_BODY = 8 * 1024 * 1024;

export interface JsonRequest { method: string; path: string; from: string; body: any }
export interface JsonResponse { code: number; body: unknown }
export interface JsonServer { port: number; close(): void }

export function startJsonServer(req: NodeRequire, opts: {
  host: string;
  port: number;
  token: string;
  handle: (request: JsonRequest) => JsonResponse | Promise<JsonResponse>;
}): Promise<JsonServer> {
  const http = req("http"), crypto = req("crypto");
  const digest = (s: string) => crypto.createHash("sha256").update(s).digest();
  const expected = digest(`Bearer ${opts.token}`);

  const server = http.createServer((rq: any, rs: any) => {
    const send = (code: number, body: unknown) => { rs.writeHead(code, { "content-type": "application/json" }); rs.end(JSON.stringify(body)); };
    if (rq.headers.origin) return send(403, { error: "browser requests are not accepted" });
    // constant-time: digests have equal length whatever was sent
    if (!crypto.timingSafeEqual(digest(rq.headers.authorization ?? ""), expected)) return send(401, { error: "bad token" });

    let size = 0; const chunks: Buffer[] = [];
    rq.on("data", (c: Buffer) => { size += c.length; if (size > MAX_BODY) { send(413, { ok: false, error: "too large" }); rq.destroy(); } else chunks.push(c); });
    rq.on("end", async () => {
      if (size > MAX_BODY) return;
      let body: unknown;
      try { body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {}; } catch { return send(400, { ok: false, error: "invalid JSON" }); }
      try {
        const out = await opts.handle({ method: rq.method, path: (rq.url ?? "").split("?")[0], from: rq.socket.remoteAddress ?? "?", body: body ?? {} });
        send(out.code, out.body);
      } catch (e) { send(500, { ok: false, error: `internal error: ${(e as Error).message}` }); }
    });
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(opts.port, opts.host, () => resolve({
      port: server.address().port,
      close: () => { server.close(); server.closeAllConnections?.(); },
    }));
  });
}
