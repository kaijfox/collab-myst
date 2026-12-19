/** One request to the notes computer, with the outcomes a caller treats differently kept apart. */
import type { Reply } from "@shared/remote-protocol";

export type RemoteCall<T> =
  /** the server gave a verdict (possibly refusing this operation) */
  | { kind: "reply"; reply: Reply<T> }
  /** no usable answer: hold and try later (the request may or may not have arrived) */
  | { kind: "unreachable"; detail: string }
  /** the server rejects this client: a setup problem, so never hold */
  | { kind: "refused"; detail: string };

export class RemoteClient {
  constructor(private url: string, private key: string, private timeoutMs?: number) {}

  async call<T>(route: string, body: unknown, timeoutMs = 8_000): Promise<RemoteCall<T>> {
    try {
      const res = await fetch(new URL(route, this.url), {
        method: "POST", body: JSON.stringify(body), signal: AbortSignal.timeout(this.timeoutMs ?? timeoutMs),
        // no connection reuse: a pooled socket left over from before a server restart would read as "offline"
        headers: { authorization: `Bearer ${this.key}`, "content-type": "application/json", connection: "close" },
      });
      const text = await res.text();
      if (res.status === 401 || res.status === 403) return { kind: "refused", detail: "the notes computer rejected the access key" };
      let reply: any;
      try { reply = JSON.parse(text); } catch { /* handled below */ }
      if (typeof reply?.ok === "boolean") return { kind: "reply", reply };
      // some other service or a network sign-in page answering: that says nothing about the operation
      return { kind: "unreachable", detail: `unexpected response (HTTP ${res.status})` };
    } catch (e: any) {
      return { kind: "unreachable", detail: e?.cause?.code ?? e?.message ?? String(e) };
    }
  }
}
