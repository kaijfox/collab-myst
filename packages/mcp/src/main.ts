import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { resolveOptions } from "./options";
import { RemoteClient } from "./remote/client";
import { RemoteNotes } from "./remote/notes";
import { Store } from "./remote/store";
import { createServer, notesFor } from "./server";

const SYNC_MS = 30_000;
const REMOTE_INSTRUCTIONS = " The notes live on another computer. While it is unreachable, reads come from a local copy and changes are " +
  "held and delivered later; results say so. If a held change can't be applied, a later result reports it: re-read the note and redo it.";

async function main() {
  const o = resolveOptions(process.argv.slice(2), process.env, process.cwd());
  const transport = new StdioServerTransport();
  if (o.mode === "local") {
    console.error(`[wdiff-mcp] vault: ${o.vault}`);
    return createServer(notesFor(o.vault)).connect(transport);
  }
  console.error(`[wdiff-mcp] remote: ${o.url} (local copy in ${o.cacheDir})`);
  const notes = new RemoteNotes(new RemoteClient(o.url, o.key), new Store(o.cacheDir));
  await createServer(notes, REMOTE_INSTRUCTIONS).connect(transport);
  const sync = async () => {
    try { await notes.sync(); } catch (e) { console.error("[wdiff-mcp] sync:", e instanceof Error ? e.message : e); }
    setTimeout(sync, SYNC_MS).unref(); // unref: the client closing stdin must still end the process
  };
  void sync();
}
main().catch((e) => { console.error(`[wdiff-mcp] ${e instanceof Error ? e.message : e}`); process.exit(1); });
