/** Locating the vault. */
import fs from "node:fs";
import path from "node:path";
import { ToolError } from "@shared/note-path";

/** `--vault <dir>` > $WDIFF_VAULT > nearest ancestor of `cwd` containing `.obsidian`. Returns the real path. */
export function resolveVaultRoot(argv: string[], env: NodeJS.ProcessEnv, cwd: string): string {
  const i = argv.indexOf("--vault");
  let dir = i >= 0 ? argv[i + 1] : env.WDIFF_VAULT;
  if (!dir) {
    for (let d = path.resolve(cwd); ; d = path.dirname(d)) {
      if (fs.existsSync(path.join(d, ".obsidian"))) { dir = d; break; }
      if (path.dirname(d) === d) break;
    }
  }
  if (!dir) throw new ToolError("No vault: pass --vault <dir>, set WDIFF_VAULT, or run inside a vault (a folder containing .obsidian).");
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new ToolError(`Vault folder does not exist: ${dir}`);
  return fs.realpathSync(dir);
}
