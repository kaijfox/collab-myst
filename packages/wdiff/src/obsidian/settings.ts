import { App, PluginSettingTab, Setting } from "obsidian";
import type WdiffPlugin from "./main";
import { displayRemoteSettings } from "./remote/settings";

export interface WdiffSettings {
  showDeletions: "hidden" | "strikethrough";
  /** patch Obsidian's Markdown parser so deleted text/delimiters are invisible to it */
  parserIntegration: boolean;
  /** local endpoint through which the wdiff MCP server edits notes that are open in an editor */
  agentApi: boolean;
}
export const DEFAULT_SETTINGS: WdiffSettings = { showDeletions: "hidden", parserIntegration: true, agentApi: true };

export class WdiffSettingTab extends PluginSettingTab {
  constructor(app: App, private plugin: WdiffPlugin) { super(app, plugin); }
  display() {
    const { containerEl } = this;
    containerEl.empty();
    new Setting(containerEl)
      .setName("Deleted text")
      .setDesc("Hide deletions completely, or show them struck through. Markup is always revealed when the cursor touches a change.")
      .addDropdown((d) => d.addOption("hidden", "Hidden").addOption("strikethrough", "Struck through")
        .setValue(this.plugin.settings.showDeletions)
        .onChange(async (v) => { this.plugin.settings.showDeletions = v as WdiffSettings["showDeletions"]; await this.plugin.saveSettings(); }));
    new Setting(containerEl)
      .setName("Render Markdown as if changes were applied")
      .setDesc("Patches Obsidian's editor parser (undocumented internals) so deleted text and markers don't break bold, headings or code fences. Turn off if editing misbehaves; takes effect after reloading the app.")
      .addToggle((t) => t.setValue(this.plugin.settings.parserIntegration)
        .onChange(async (v) => { this.plugin.settings.parserIntegration = v; await this.plugin.saveSettings(); }));
    new Setting(containerEl)
      .setName("Agent API (for the wdiff MCP server)")
      .setDesc("Listens on 127.0.0.1 (random port, token in the OS temp folder) so the MCP server can record an AI agent's edits as suggestions in notes you have open, without racing your typing. If you turn this off while Obsidian is running, the MCP server cannot see your open notes and will write to files directly.")
      .addToggle((t) => t.setValue(this.plugin.settings.agentApi)
        .onChange(async (v) => { this.plugin.settings.agentApi = v; await this.plugin.saveSettings(); await this.plugin.syncAgentApi(); }));
    if (this.plugin.remote) displayRemoteSettings(containerEl, this.plugin.remote, () => this.display());
  }
}
