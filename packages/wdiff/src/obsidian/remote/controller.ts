/** Starts, stops and retries the network server to match the machine-local config. */
import fs from "node:fs";
import { Notes } from "@shared/notes";
import { PluginClient } from "@shared/plugin-client";
import type { NodeRequire } from "@shared/node";
import type { NoteBuffers } from "../agent-handler";
import { loadRemoteConfig, newKey, RemoteConfig, remoteDirs, saveRemoteConfig } from "./config";
import { inProcessHost } from "./host";
import { Ledger } from "./ledger";
import { startRemoteServer } from "./server";

export interface RemoteControllerDeps {
  basePath: string;
  buffers: NoteBuffers;
  notify: (message: string) => void;
  require?: NodeRequire;
  /** override of the home folder (tests) */
  home?: string;
  retryMs?: number;
}

export class RemoteController {
  config: RemoteConfig;
  private vaultRoot: string;
  private dirs: ReturnType<typeof remoteDirs>;
  private server: { port: number; close(): void } | null = null;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private queue: Promise<void> = Promise.resolve();
  private stopped = false;

  constructor(private d: RemoteControllerDeps) {
    this.vaultRoot = fs.realpathSync(d.basePath);
    this.dirs = remoteDirs(this.vaultRoot, d.home);
    this.config = loadRemoteConfig(this.dirs.config);
  }

  /** the listening port, or null when not listening */
  get port(): number | null { return this.server?.port ?? null; }

  /** Persist a settings change and restart to match. */
  update(change: Partial<RemoteConfig>): Promise<void> {
    this.config = { ...this.config, ...change };
    saveRemoteConfig(this.dirs.config, this.config);
    return this.sync();
  }
  regenerateKey = () => this.update({ key: newKey() });

  /** Calls are serialised. */
  sync(): Promise<void> {
    return (this.queue = this.queue.then(() => this.restart(false)));
  }

  stop() { this.stopped = true; this.halt(); }

  private halt() {
    if (this.retry) clearTimeout(this.retry);
    this.retry = null;
    this.server?.close();
    this.server = null;
  }

  private async restart(retrying: boolean) {
    this.halt();
    if (!this.config.enabled || this.stopped) return;
    const { host, port, key } = this.config;
    try {
      const vaultRoot = this.vaultRoot;
      const plugin = inProcessHost(vaultRoot, this.d.buffers, new PluginClient(vaultRoot));
      const server = await startRemoteServer({
        vaultRoot, host, port, key, require: this.d.require,
        notes: new Notes({ vaultRoot, plugin, outsideFiles: false }),
        ledger: new Ledger(this.dirs.state),
      });
      if (this.stopped) server.close(); else this.server = server;
    } catch (e) {
      // e.g. the chosen network interface is not up yet, or the port is taken
      if (!retrying) this.d.notify(`wdiff: network access could not start (${(e as Error).message}). Retrying.`);
      this.retry = setTimeout(() => { this.queue = this.queue.then(() => this.restart(true)); }, this.d.retryMs ?? 30_000);
    }
  }
}
