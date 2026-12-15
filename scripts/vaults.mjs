// Vaults that receive the built plugins (<vault>/.obsidian/plugins/<id>/). Add real vaults here later.
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const vaults = [path.join(root, "test-vault"), "/Users/kaifox/Documents/logseq-obsidian"];
