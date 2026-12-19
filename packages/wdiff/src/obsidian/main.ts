import { MarkdownView, Notice, Plugin } from "obsidian";
import { EditorView } from "@codemirror/view";
import { addComment, addLabel, defaultConfig, gotoOrCreateNote, removeLabel, refresh, removeComment, resolveAt, WdiffConfig, wdiffExtension } from "../cm";
import { createParserHook } from "@shared/parser-hook";
import { wdiffLineFilter } from "../cm/parser-filter";
import { DEFAULT_SETTINGS, WdiffSettings, WdiffSettingTab } from "./settings";
import { dumpState } from "./debug";
import { renderWdiff } from "./reading";
import { contextLines, promptAndReport } from "@shared/issue-report";
import { cmOf, eachEditor } from "@shared/editors";
import { isAbsoluteNotePath, normalizeNotePath } from "@shared/agent-protocol";
import { nodeRequire } from "@shared/node";
import { AgentServer, startAgentServer } from "./agent-server";
import type { NoteBuffers } from "./agent-handler";
import type { RemoteController } from "./remote/controller";

export default class WdiffPlugin extends Plugin {
  settings: WdiffSettings = DEFAULT_SETTINGS;
  config: WdiffConfig = defaultConfig();
  private status!: HTMLElement;
  private agentServer: AgentServer | null = null;
  private agentSync: Promise<void> = Promise.resolve();
  private unloaded = false;
  /** network access for remote agents; null on mobile */
  remote: RemoteController | null = null;
  hook = createParserHook({
    label: "wdiff", filter: wdiffLineFilter,
    enabled: () => this.settings.parserIntegration,
    relevant: (doc) => /\{[+-]{2}/.test(doc),
  });

  async onload() {
    this.settings = { ...DEFAULT_SETTINGS, ...(await this.loadData()) };
    this.config.showDeletions = this.settings.showDeletions;
    this.config.onSuggestRefused = (r) => new Notice(`wdiff: couldn't record that edit as a suggestion (${r}). Nothing changed.`);

    this.registerEditorExtension([
      wdiffExtension(this.config),
      this.hook.extension,
    ]);
    // Reading view + Live Preview widgets (tables, callouts) are rendered from HTML, not by the editor
    this.registerMarkdownPostProcessor((el) => {
      if (this.config.showAllMarkup) return;
      try { renderWdiff(el, { showDeletions: this.settings.showDeletions }); } catch (e) { console.warn("[wdiff] reading-view pass failed", e); }
    });
    this.addSettingTab(new WdiffSettingTab(this.app, this));
    this.app.workspace.onLayoutReady(() => { void this.syncAgentApi(); void this.startRemote(); });

    this.status = this.addStatusBarItem();
    this.status.addClass("wdiff-status");
    this.status.onClickEvent(() => this.toggleSuggest());
    this.renderStatus();

    const ed = (id: string, name: string, fn: (v: EditorView) => void) =>
      this.addCommand({ id, name, editorCallback: (_e, view) => { const cm = cmOf(view as MarkdownView); if (cm) fn(cm); } });

    this.addCommand({ id: "toggle-suggest", name: "Toggle suggest mode", callback: () => this.toggleSuggest() });
    ed("accept-at-cursor", "Accept change at cursor (or in selection)", (v) => this.report(resolveAt(v, "accept", "cursor")));
    ed("reject-at-cursor", "Reject change at cursor (or in selection)", (v) => this.report(resolveAt(v, "reject", "cursor")));
    ed("accept-all", "Accept all changes in note", (v) => this.report(resolveAt(v, "accept", "all")));
    ed("reject-all", "Reject all changes in note", (v) => this.report(resolveAt(v, "reject", "all")));
    ed("add-comment", "Add comment (on the selection, or a free-standing note)", (v) => {
      if (addComment(v) === "refused") new Notice("wdiff: can't add a comment here (it would cut through another comment)");
    });
    ed("goto-or-create-comment", "Go to / create the comment for the referenced text at the cursor", (v) => {
      const r = gotoOrCreateNote(v);
      if (r === "no-reference") new Notice("wdiff: the cursor is not in a referenced text");
      else if (r === "refused") new Notice("wdiff: can't place a comment line here (it would split another comment)");
    });
    ed("add-comment-label", "Add a label to the comment(s) in the selection", (v) => {
      if (!addLabel(v)) new Notice("wdiff: no unlabelled comment in the selection");
    });
    ed("remove-comment-label", "Remove the label from the comment(s) in the selection", (v) => {
      if (!removeLabel(v)) new Notice("wdiff: no labelled comment note in the selection (a reference needs its label)");
    });
    ed("remove-comment", "Remove comment at cursor (or in selection)", (v) => {
      const n = removeComment(v);
      new Notice(n ? "wdiff: comment removed" : "wdiff: no comment here");
    });
    this.addCommand({
      id: "toggle-markup", name: "Toggle raw markup view (show all {++ ++} {-- --})",
      callback: () => { this.config.showAllMarkup = !this.config.showAllMarkup; this.refreshAll(); new Notice(`wdiff: raw markup ${this.config.showAllMarkup ? "shown" : "hidden"}`); },
    });
    ed("report-issue", "Report rendering problem (select the text first)", (v) => {
      const sel = v.state.selection.main;
      const from = sel.empty ? v.state.doc.lineAt(sel.head).from : sel.from, to = sel.empty ? v.state.doc.lineAt(sel.head).to : sel.to;
      promptAndReport(this.app, () => ({
        plugin: "wdiff", version: this.manifest.version, notePath: this.app.workspace.getActiveFile()?.path ?? null,
        selection: { from, to, text: v.state.sliceDoc(from, to) }, context: contextLines(v.state, from, to),
        diagnostics: dumpState(v, this.manifest.version, this.hook.status(v)),
      }));
    });
    ed("debug-dump", "Debug: dump what wdiff sees at the cursor (copies JSON)", (v) => {
      const dump = dumpState(v, this.manifest.version, this.hook.status(v));
      const json = JSON.stringify(dump, null, 2);
      console.log("[wdiff] debug dump", dump);
      navigator.clipboard?.writeText(json).then(() => new Notice("wdiff: debug JSON copied to clipboard (also in the console)"), () => new Notice("wdiff: debug JSON in the console"));
    });
  }

  onunload() { this.unloaded = true; this.hook.unhookAll(); this.stopAgentApi(); this.remote?.stop(); }

  /** Editors currently holding a note (loaded MarkdownViews; deferred background tabs hold nothing yet). */
  private buffers: NoteBuffers = {
    // `path` is vault-relative, or absolute (then compared with each editor's real file path, symlinks resolved)
    find: (path) => {
      let found: EditorView | null = null;
      const abs = isAbsoluteNotePath(path);
      eachEditor(this.app, (cm, view) => {
        if (found || !view.file) return;
        if (abs ? this.realPathOf(view.file.path) === path : normalizeNotePath(view.file.path) === path) found = cm;
      });
      return found;
    },
  };

  /** Absolute real path (forward slashes) of a vault file, or of a file Obsidian reports by absolute path. */
  private realPathOf(p: string): string | null {
    const req = nodeRequire();
    const base = (this.app.vault.adapter as { getBasePath?: () => string }).getBasePath?.();
    if (!req) return null;
    try {
      const full = isAbsoluteNotePath(p) ? p : base ? req("path").join(base, p) : null;
      return full ? normalizeNotePath(req("fs").realpathSync(full)) : null;
    } catch { return null; }
  }

  /** Start or stop the local agent API to match the setting (desktop only). Calls are serialised. */
  syncAgentApi(): Promise<void> {
    return (this.agentSync = this.agentSync.then(() => this.applyAgentApi()));
  }
  private async applyAgentApi() {
    this.stopAgentApi();
    if (!this.settings.agentApi || this.unloaded) return;
    const req = nodeRequire();
    const base = (this.app.vault.adapter as { getBasePath?: () => string }).getBasePath?.();
    if (!req || !base) return;
    try {
      const server = await startAgentServer({
        buffers: this.buffers, vaultRoot: req("fs").realpathSync(base),
        log: (m, e) => console.warn(`[wdiff] agent API: ${m}`, e),
      });
      if (this.unloaded) server?.close(); else this.agentServer = server;
    } catch (e) { console.warn("[wdiff] agent API could not start", e); }
  }
  private stopAgentApi() { this.agentServer?.close(); this.agentServer = null; }

  private async startRemote() {
    const req = nodeRequire();
    const basePath = (this.app.vault.adapter as { getBasePath?: () => string }).getBasePath?.();
    if (!req || !basePath) return;
    try {
      // loaded only here: it needs Node, which mobile doesn't have
      const { RemoteController } = await import("./remote/controller");
      if (this.unloaded) return;
      this.remote = new RemoteController({ basePath, buffers: this.buffers, require: req, notify: (m) => new Notice(m) });
      await this.remote.sync();
    } catch (e) {
      console.warn("[wdiff] network access unavailable", e);
      new Notice(`wdiff: network access unavailable (${(e as Error).message})`);
    }
  }

  private report(n: number) { new Notice(n ? `wdiff: resolved ${n} change${n > 1 ? "s" : ""}` : "wdiff: no change here"); }
  private toggleSuggest() {
    this.config.suggest = !this.config.suggest;
    this.renderStatus(); this.refreshAll();
    new Notice(`wdiff: suggest mode ${this.config.suggest ? "ON — edits are recorded as changes" : "off"}`);
  }
  private renderStatus() {
    this.status.setText(this.config.suggest ? "✎ Suggesting" : "");
    this.status.toggleClass("mod-active", this.config.suggest);
  }
  refreshAll() { eachEditor(this.app, (cm) => cm.dispatch({ effects: refresh.of(null) })); }
  async saveSettings() {
    await this.saveData(this.settings);
    this.config.showDeletions = this.settings.showDeletions;
    this.refreshAll();
  }
}
