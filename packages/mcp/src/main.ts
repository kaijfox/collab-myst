import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer, notesFor, resolveVaultRoot } from "./server";

async function main() {
  const vault = resolveVaultRoot(process.argv.slice(2), process.env, process.cwd());
  console.error(`[wdiff-mcp] vault: ${vault}`);
  await createServer(notesFor(vault)).connect(new StdioServerTransport());
}
main().catch((e) => { console.error(`[wdiff-mcp] ${e instanceof Error ? e.message : e}`); process.exit(1); });
