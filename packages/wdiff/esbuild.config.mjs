import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildPlugin } from "../../scripts/build-plugin.mjs";
await buildPlugin(path.dirname(fileURLToPath(import.meta.url)), process.argv[2]);
