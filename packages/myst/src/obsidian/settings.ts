import { App, PluginSettingTab, Setting } from "obsidian";
import type MystPlugin from "./main";
import { defaultFeatures, Feature, MystFeatures } from "../cm/config";

export interface MystSettings extends MystFeatures { parserIntegration: boolean; bibliography: string }
export const DEFAULT_SETTINGS: MystSettings = { ...defaultFeatures(), bibliography: "", parserIntegration: true };

export class MystSettingTab extends PluginSettingTab {
  constructor(app: App, private plugin: MystPlugin) { super(app, plugin); }
  display() {
    const { containerEl } = this;
    containerEl.empty();
    const toggle = (key: Feature | "parserIntegration", name: string, desc: string) =>
      new Setting(containerEl).setName(name).setDesc(desc).addToggle((t) =>
        t.setValue(this.plugin.settings[key]).onChange(async (v) => { this.plugin.settings[key] = v; await this.plugin.saveSettings(); }));
    toggle("directives", "Directives", "Render ```{note} … ``` and :::{note} … ::: blocks as styled boxes with a title.");
    toggle("roles", "Roles", "Render {name}`content` inline (hides the {name} and backticks).");
    toggle("targets", "Targets", "Render (label)= lines as an anchor chip.");
    toggle("mathLabels", "Math labels", "Style the (label) after a closing $$.");
    toggle("comments", "Comments", "Dim % comment lines (a single leading %; %% is Obsidian's own comment).");
    toggle("amsMath", "LaTeX environments", "Typeset bare \\begin{align}…\\end{align} (and equation, gather, matrix, …) blocks with Obsidian's math renderer, as MyST's amsmath extension does.");
    toggle("citations", "Citations", "Render @key, [@a; @b] and {cite} roles. Shows the citekey unless a bibliography is available (see below).");
    toggle("xrefs", "Cross-references", "Resolve {ref}, {numref}, {eq} and [](#label) to captions, numbers and headings. Cmd/Ctrl-click jumps to the target.");
    toggle("attrs", "Attributes", "Hide {.class #id} attribute syntax; classes become myst-attr-<class> for CSS snippets.");
    toggle("figures", "Figures", "Show the image of {image} / {figure} directives above the block, and reload images (including ![]() and ![[]]) when their file changes.");
    new Setting(containerEl).setName("Bibliography files").setDesc("Vault paths of .bib or CSL-JSON files, comma-separated. Notes can also list files in their frontmatter `bibliography:` (MyST convention). Other plugins can register citation sources through the plugin API.")
      .addText((t) => t.setValue(this.plugin.settings.bibliography).onChange(async (v) => { this.plugin.settings.bibliography = v; await this.plugin.saveSettings(); this.plugin.reloadBibliography(); }));
    toggle("parserIntegration", "Render directive bodies as Markdown",
      "Patches Obsidian's editor parser (undocumented internals) so bodies of note/warning/… directives are parsed as Markdown instead of code. Takes effect after reloading the app.");
  }
}
