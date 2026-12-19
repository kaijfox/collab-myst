/** Per-user folders, following the XDG base directory convention on every platform. */
import os from "node:os";
import path from "node:path";

const dir = (variable: string, fallback: string, home?: string): string =>
  // an explicit home (tests) ignores the environment
  (home === undefined && process.env[variable]) || path.join(home ?? os.homedir(), fallback);

/** settings and secrets */
export const configHome = (home?: string) => dir("XDG_CONFIG_HOME", ".config", home);
/** logs and other data that should survive restarts */
export const stateHome = (home?: string) => dir("XDG_STATE_HOME", path.join(".local", "state"), home);
