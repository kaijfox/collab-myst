/** The "network access" section of the settings tab. */
import { Notice, Setting, TextComponent } from "obsidian";
import type { RemoteController } from "./controller";

export function displayRemoteSettings(containerEl: HTMLElement, remote: RemoteController, redraw: () => void) {
  const { config } = remote;
  // on "change" (leaving the field), not per keystroke: each save restarts the server
  const onCommit = (t: TextComponent, value: string, save: (v: string) => void) => {
    t.setValue(value);
    t.inputEl.addEventListener("change", () => save(t.getValue().trim()));
  };
  new Setting(containerEl)
    .setName("Network access for agents on other computers")
    .setDesc("Lets a wdiff MCP server elsewhere read and edit this vault, and any Markdown file open in Obsidian. Requires the access key. Traffic is not encrypted by this plugin: use it only over an encrypted network.")
    .addToggle((t) => t.setValue(config.enabled).onChange(async (enabled) => { await remote.update({ enabled }); redraw(); }));
  if (!config.enabled) return;

  new Setting(containerEl)
    .setName("Listen address")
    .setDesc("0.0.0.0 accepts connections on every network this computer is on. Enter one of its addresses to accept only on that network.")
    .addText((t) => onCommit(t, config.host, (host) => { if (host) void remote.update({ host }); }));
  new Setting(containerEl)
    .setName("Port")
    .setDesc("Each vault needs its own port.")
    .addText((t) => onCommit(t, String(config.port), (v) => {
      const port = Number(v);
      if (Number.isInteger(port) && port >= 1024 && port <= 65535) void remote.update({ port });
    }));
  new Setting(containerEl)
    .setName("Connect another computer")
    .setDesc("Copies the setup command, including the access key. Replace HOST with this computer's address on your network and the path with where wdiff-mcp.cjs is there.")
    .addButton((b) => b.setButtonText("Copy setup command").onClick(async () => {
      const command = `claude mcp add wdiff --env WDIFF_KEY=${remote.config.key} -- node /path/to/wdiff-mcp.cjs --remote http://HOST:${remote.config.port}`;
      await navigator.clipboard.writeText(command);
      new Notice("wdiff: setup command copied");
    }))
    .addButton((b) => b.setButtonText("New key").setWarning().onClick(async () => {
      await remote.regenerateKey();
      new Notice("wdiff: new key created; other computers must be set up again");
    }));
}
