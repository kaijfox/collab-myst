// Bundles the MCP server and its dependencies into one runnable file: dist/wdiff-mcp.cjs
import esbuild from "esbuild";
import path from "node:path";
import { fileURLToPath } from "node:url";
const dir = path.dirname(fileURLToPath(import.meta.url));
await esbuild.build({
  entryPoints: [path.join(dir, "src/main.ts")],
  outfile: path.join(dir, "dist/wdiff-mcp.cjs"),
  bundle: true, platform: "node", format: "cjs", target: "node18", logLevel: "info",
  alias: { "@shared": path.join(dir, "../shared/src"), "@wdiff-core": path.join(dir, "../wdiff/src/core") },
});
