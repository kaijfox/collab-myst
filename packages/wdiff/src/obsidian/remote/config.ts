/**
 * Network-access settings and the secret key. Kept per vault in the user's config folder rather than in the
 * plugin's data.json: data.json is inside the vault, so syncing or committing the vault would copy the key and
 * switch the server on elsewhere.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { endpointFileName } from "@shared/agent-protocol";
import { DEFAULT_REMOTE_PORT } from "@shared/remote-protocol";
import { configHome, stateHome } from "@shared/user-dirs";

export interface RemoteConfig { enabled: boolean; host: string; port: number; key: string }

export const newKey = (): string => crypto.randomBytes(24).toString("base64url");

const vaultDir = (base: string, vaultRoot: string) => path.join(base, "wdiff-markup", endpointFileName(vaultRoot).replace(/\.json$/, ""));

/** Where this vault's settings and key live (`config`), and, apart from them, its log and applied ids (`state`). */
export const remoteDirs = (vaultRoot: string, home?: string) =>
  ({ config: vaultDir(configHome(home), vaultRoot), state: vaultDir(stateHome(home), vaultRoot) });

export function loadRemoteConfig(dir: string): RemoteConfig {
  const defaults: RemoteConfig = { enabled: false, host: "0.0.0.0", port: DEFAULT_REMOTE_PORT, key: newKey() };
  let raw: string;
  try { raw = fs.readFileSync(path.join(dir, "config.json"), "utf8"); }
  catch (e: any) { if (e.code === "ENOENT") return defaults; throw e; }
  return { ...defaults, ...JSON.parse(raw) };
}

export function saveRemoteConfig(dir: string, config: RemoteConfig) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(dir, "config.json"), JSON.stringify(config, null, 1), { mode: 0o600 });
}
