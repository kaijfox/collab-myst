/** Which notes this server works on: a vault on this computer, or one served by another computer. */
import crypto from "node:crypto";
import path from "node:path";
import { ToolError } from "@shared/note-path";
import { stateHome } from "@shared/user-dirs";
import { resolveVaultRoot } from "./vault";

export type Options =
  | { mode: "local"; vault: string }
  | { mode: "remote"; url: string; key: string; cacheDir: string };

const flag = (argv: string[], name: string) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);

export function resolveOptions(argv: string[], env: NodeJS.ProcessEnv, cwd: string): Options {
  const url = flag(argv, "--remote") ?? env.WDIFF_REMOTE;
  // an explicit --vault beats a WDIFF_REMOTE left in the environment
  if (!url || (flag(argv, "--vault") && !argv.includes("--remote"))) return { mode: "local", vault: resolveVaultRoot(argv, env, cwd) };
  if (!URL.canParse(url) || !/^https?:$/.test(new URL(url).protocol)) throw new ToolError(`--remote needs a URL like http://host:port, not "${url}"`);
  const key = env.WDIFF_KEY;
  if (!key) throw new ToolError("Remote mode needs the access key in WDIFF_KEY (Obsidian: wdiff settings, Copy setup command).");
  const name = crypto.createHash("sha256").update(new URL(url).origin).digest("hex").slice(0, 16);
  return { mode: "remote", url, key, cacheDir: flag(argv, "--cache") ?? path.join(stateHome(), "wdiff-mcp", name) };
}
