/** Locating the vault and turning agent-supplied note paths into safe absolute paths. */
import fs from "node:fs";
import path from "node:path";
import { isAbsoluteNotePath, normalizeNotePath } from "@shared/agent-protocol";

export class ToolError extends Error {}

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

export interface NoteRef {
  /** vault-relative (forward slashes) when the note is inside the vault, else null */
  rel: string | null;
  /** the real absolute path, symlinks followed */
  abs: string;
}

/**
 * Only Markdown notes. A relative path is vault-relative and may not use `..` to leave the vault; an absolute path
 * may point anywhere. Symlinks are followed in both: `abs` is the real file, and `rel` is set when the note is
 * inside the vault either by the path as given or after following symlinks.
 */
export function resolveNote(vaultRoot: string, input: string): NoteRef {
  const isAbs = isAbsoluteNotePath(input) || path.isAbsolute(input);
  const given = isAbs ? input : normalizeNotePath(input);
  if (!given || !given.toLowerCase().endsWith(".md")) throw new ToolError(`Not a Markdown note path: "${input}" (use a .md path, vault-relative or absolute)`);
  const lexical = path.resolve(vaultRoot, given);
  const within = (p: string) => p === vaultRoot || p.startsWith(vaultRoot + path.sep);
  if (!isAbs && !within(lexical)) throw new ToolError(`Path escapes the vault: "${input}"`);
  // follow symlinks of the deepest existing ancestor (the note itself may not exist yet)
  let probe = lexical, tail = "";
  while (!fs.existsSync(probe)) { tail = path.join(path.basename(probe), tail); probe = path.dirname(probe); }
  const abs = path.join(fs.realpathSync(probe), tail);
  const relOf = (p: string) => path.relative(vaultRoot, p).split(path.sep).join("/");
  const rel = within(lexical) ? relOf(lexical) : within(abs) ? relOf(abs) : null;
  if ([rel, within(abs) ? relOf(abs) : null].some((r) => r !== null && r.split("/")[0] === ".obsidian")) throw new ToolError("Refusing to touch the .obsidian folder");
  return { rel, abs };
}
