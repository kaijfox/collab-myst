import { finishRenderMath, loadMathJax, MarkdownView, Notice, Plugin, renderMath, TFile } from "obsidian";
import { EditorView } from "@codemirror/view";
import { createParserHook } from "@shared/parser-hook";
import { fallbacks } from "@shared/log";
import { cmOf, eachEditor } from "@shared/editors";
import { decorationsIn, nodeChainAt, syntaxNodesIn } from "@shared/diagnostics";
import { contextLines, promptAndReport } from "@shared/issue-report";
import { mystExtension, mystField, refresh, MystConfig } from "../cm";
import { FEATURES } from "../cm/config";
import { mystLineFilter } from "../cm/parser-filter";
import { CitationRegistry, CitationProvider } from "../core/citation-registry";
import { ProjectIndex } from "../core/project-index";
import { PdfFigures } from "./pdf";
import { isImage, retargetImages, retargetWidgetImages } from "./image-refresh";
import { BibFilesProvider } from "./bib-provider";
import { DEFAULT_SETTINGS, MystSettings, MystSettingTab } from "./settings";

const BIB_RELOAD_DEBOUNCE_MS = 500;
const REFRESH_DEBOUNCE_MS = 200;

export default class MystPlugin extends Plugin {
  settings: MystSettings = DEFAULT_SETTINGS;
  config: MystConfig = { ...DEFAULT_SETTINGS };
  hook = createParserHook({
    label: "myst", filter: mystLineFilter,
    enabled: () => this.settings.parserIntegration,
    relevant: (doc) => /[`:~]{3}\{/.test(doc),
  });

  /** Citation data sources (see core/citation-registry.ts). Other plugins use `api.registerCitationProvider`. */
  citations = new CitationRegistry();
  api = {
    registerCitationProvider: (p: CitationProvider) => this.citations.register(p),
  };
  private bib!: BibFilesProvider;
  private bibTimer: number | undefined;
  private refreshTimer: number | undefined;
  /** targets of every other note of the project (cheap per-file scan, kept current by vault events) */
  private project = new ProjectIndex();

  async onload() {
    this.settings = { ...DEFAULT_SETTINGS, ...(await this.loadData()) };
    this.syncConfig();
    this.setupMath();
    this.setupCitations();
    this.setupProjectIndex();
    this.setupFigureWatch();
    const file = (path: string) => this.app.metadataCache.getFirstLinkpathDest(path.replace(/^\.\//, ""), this.app.workspace.getActiveFile()?.path ?? "");
    this.config.resolveImage = (path) => { const f = file(path); return f ? this.app.vault.getResourcePath(f) : null; };
    this.config.fileVersion = (path) => file(path)?.stat.mtime;
    const pdfs = new PdfFigures(this.app, file);
    this.config.renderPdf = (path, page, fit) => pdfs.render(path, page, fit);
    this.registerEditorExtension([mystExtension(this.config), this.hook.extension]);
    this.addSettingTab(new MystSettingTab(this.app, this));
    this.addCommand({
      id: "report-issue", name: "Report rendering problem (select the text first)",
      editorCallback: (_e, view) => { const cm = cmOf(view as MarkdownView); if (cm) this.reportIssue(cm); },
    });
    this.addCommand({
      id: "debug-dump", name: "Debug: dump what MyST sees at the cursor (copies JSON)",
      editorCallback: (_e, view) => { const cm = cmOf(view as MarkdownView); if (cm) this.debugDump(cm); },
    });
  }

  onunload() { window.clearTimeout(this.bibTimer); window.clearTimeout(this.refreshTimer); this.hook.unhookAll(); }

  /** `renderMath` throws until MathJax is loaded; never let a render failure take the editor down. */
  private setupMath() {
    let ready = false;
    loadMathJax().then(() => { ready = true; this.refreshAll(); }, (e) => console.warn("[myst] MathJax unavailable", e));
    this.config.renderMath = (src, display) => {
      const plain = () => { const c = document.createElement("code"); c.textContent = src; return c; };
      if (!ready) return plain();
      try { const el = renderMath(src, display); void finishRenderMath(); return el; } catch (e) { console.warn("[myst] renderMath failed", e); return plain(); }
    };
  }

  private setupCitations() {
    this.bib = new BibFilesProvider(this.app, () => this.settings.bibliography, () => this.refreshAll());
    this.citations.register(this.bib);
    this.citations.onChange(() => this.refreshAll());
    this.config.citationLookup = this.citations.lookup;
    const v = this.app.vault;
    const changed = (path: string) => { if (this.bib.isBibFile(path) || /\.(bib|json)$/i.test(path)) this.reloadBibliographySoon(); };
    this.registerEvent(v.on("modify", (f) => changed(f.path)));
    this.registerEvent(v.on("create", (f) => changed(f.path)));
    this.registerEvent(v.on("delete", (f) => changed(f.path)));
    this.registerEvent(v.on("rename", (f, from) => { changed(from); changed(f.path); }));
    this.registerEvent(this.app.metadataCache.on("changed", (f) => { if (f.extension === "md") this.reloadBibliographySoon(); })); // frontmatter may name a bibliography
  }

  private setupProjectIndex() {
    const index = async (f: TFile) => {
      if (f.extension !== "md") return;
      try { if (this.project.set(f.path, await this.app.vault.cachedRead(f))) this.refreshSoon(); } catch { /* unreadable file: skip */ }
    };
    this.config.projectTarget = this.project.lookup;
    this.config.openTarget = (label) => {
      const t = this.project.lookup(label);
      if (t) void this.app.workspace.openLinkText(t.file, "", false);
      else new Notice(`myst: no target “${label}” found`);
    };
    this.app.workspace.onLayoutReady(() => {
      void this.bib.reload();
      for (const f of this.app.vault.getMarkdownFiles()) void index(f);
    });
    const v = this.app.vault;
    this.registerEvent(v.on("modify", (f) => { if (f instanceof TFile) void index(f); }));
    this.registerEvent(v.on("create", (f) => { if (f instanceof TFile) void index(f); }));
    this.registerEvent(v.on("delete", (f) => { this.project.remove(f.path); this.refreshAll(); }));
    this.registerEvent(v.on("rename", (f, from) => { this.project.rename(from, f.path); this.refreshAll(); }));
  }

  /** Redraw figures when their file is rewritten or first appears (delete and rename already refresh, above). */
  private setupFigureWatch() {
    const changed = (f: unknown) => { if (f instanceof TFile && f.extension !== "md") this.refreshSoon(); };
    this.registerEvent(this.app.vault.on("modify", changed));
    this.registerEvent(this.app.vault.on("create", changed));
    this.registerEvent(this.app.vault.on("modify", (f) => { if (f instanceof TFile && isImage(f.extension)) this.refreshImages(f); }));
  }

  /** Images Obsidian draws itself (see image-refresh.ts). */
  private refreshImages(file: TFile) {
    if (!this.settings.figures) return;
    const url = this.app.vault.getResourcePath(file);
    this.app.workspace.iterateAllLeaves((leaf) => retargetImages(leaf.view.containerEl, url));
    eachEditor(this.app, (cm) => retargetWidgetImages(cm, url));
  }

  private reportIssue(cm: EditorView) {
    const st = cm.state, sel = st.selection.main;
    const from = sel.empty ? st.doc.lineAt(sel.head).from : sel.from, to = sel.empty ? st.doc.lineAt(sel.head).to : sel.to;
    promptAndReport(this.app, () => {
      const f = st.field(mystField);
      return {
        plugin: "myst", version: this.manifest.version, notePath: this.app.workspace.getActiveFile()?.path ?? null,
        selection: { from, to, text: st.sliceDoc(from, to) }, context: contextLines(st, from, to),
        diagnostics: {
          config: this.configForDump(), parser: this.hook.status(cm),
          syntaxNodes: syntaxNodesIn(st, from, to), decorations: decorationsIn(f.deco, from, to), constructs: f.scan,
          targets: [...f.index.targets.values()], bibliographyFiles: this.bib.fileList, fallbacksTriggered: fallbacks,
        },
      };
    });
  }

  private debugDump(cm: EditorView) {
    const st = cm.state, pos = st.selection.main.head, line = st.doc.lineAt(pos);
    const f = st.field(mystField);
    const dump = {
      plugin: `myst ${this.manifest.version}`, cursor: { pos, line: line.number, text: line.text },
      config: this.configForDump(), parser: this.hook.status(cm),
      syntaxNodeChainAtCursor: nodeChainAt(st, pos), syntaxNodesOnLine: syntaxNodesIn(st, line.from, line.to, Infinity, Infinity),
      constructs: f.scan, decorationsNearCursorLine: decorationsIn(f.deco, line.from - 1, line.to + 1), fallbacksTriggered: fallbacks,
    };
    console.log("[myst] debug dump", dump);
    navigator.clipboard?.writeText(JSON.stringify(dump, null, 2)).then(() => new Notice("myst: debug JSON copied"), () => new Notice("myst: debug JSON in console"));
  }

  /** The config without its function-valued members (not serialisable). */
  private configForDump() {
    return { ...this.config, citationLookup: undefined, projectTarget: undefined, openTarget: undefined, resolveImage: undefined, fileVersion: undefined, renderPdf: undefined, renderMath: undefined };
  }

  /** Re-read bibliography files, coalescing bursts (every note edit fires `changed`). */
  private reloadBibliographySoon() {
    window.clearTimeout(this.bibTimer);
    this.bibTimer = window.setTimeout(() => void this.bib.reload(), BIB_RELOAD_DEBOUNCE_MS);
  }
  reloadBibliography() { void this.bib.reload(); }

  private refreshSoon() {
    window.clearTimeout(this.refreshTimer);
    this.refreshTimer = window.setTimeout(() => this.refreshAll(), REFRESH_DEBOUNCE_MS);
  }
  private refreshAll() { eachEditor(this.app, (cm) => cm.dispatch({ effects: refresh.of(null) })); }

  private syncConfig() {
    for (const f of FEATURES) this.config[f] = this.settings[f];
  }
  async saveSettings() {
    await this.saveData(this.settings);
    this.syncConfig();
    this.refreshAll();
  }
}
