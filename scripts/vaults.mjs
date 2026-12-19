// Vaults that receive the built plugins (<vault>/.obsidian/plugins/<id>/). They differ per computer, so list them in
// ~/.config/wdiff-markup/vaults.json ($XDG_CONFIG_HOME is honoured): an array of paths, absolute, ~/… or relative to the repo.
// `[]` installs nowhere. Without the file, only the repo's test-vault is used.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const config = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "wdiff-markup", "vaults.json");

function configured() {
  try { return JSON.parse(fs.readFileSync(config, "utf8")); }
  catch (e) { if (e.code === "ENOENT") return ["test-vault"]; throw e; }
}

export const vaults = configured()
  .map((v) => path.resolve(root, v.replace(/^~(?=$|\/)/, os.homedir())))
  .filter((v) => {
    // never create folders for a vault that isn't on this computer
    const present = fs.existsSync(path.join(v, ".obsidian"));
    if (!present) console.warn(`[install] skipping ${v}: not an Obsidian vault on this computer`);
    return present;
  });
