/**
 * "Report a rendering problem": select the text that looks wrong, run the command, say what you expected.
 * One JSON file per report is written to <Obsidian user-data dir>/plugin-issue-reports/ so they can be collected
 * later (macOS: ~/Library/Application Support/obsidian/plugin-issue-reports/). Desktop only (needs Node fs).
 */
import { App, Notice } from "obsidian";
import { nodeRequire } from "./node";

export interface IssueContext {
  plugin: string; version: string;
  notePath: string | null;
  selection: { from: number; to: number; text: string };
  /** ±3 lines around the selection, with line numbers */
  context: { line: number; text: string }[];
  /** plugin-specific diagnostics (syntax nodes, decorations, parser status, config …) */
  diagnostics: unknown;
}

export function userDataDir(): string {
  const req = nodeRequire();
  if (!req) throw new Error("no Node access (mobile?)");
  const os = req("os"), path = req("path");
  const home = os.homedir();
  if (process.platform === "darwin") return path.join(home, "Library", "Application Support", "obsidian");
  if (process.platform === "win32") return path.join(process.env.APPDATA ?? path.join(home, "AppData", "Roaming"), "obsidian");
  return path.join(process.env.XDG_CONFIG_HOME ?? path.join(home, ".config"), "obsidian");
}

export function writeReport(ctx: IssueContext, comment: string): string {
  const req = nodeRequire();
  if (!req) throw new Error("no Node access (mobile?)");
  const fs = req("fs"), path = req("path");
  const dir = path.join(userDataDir(), "plugin-issue-reports");
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const file = path.join(dir, `${stamp}-${ctx.plugin}.json`);
  fs.writeFileSync(file, JSON.stringify({ ...ctx, comment, reportedAt: new Date().toISOString(), status: "open" }, null, 2));
  return file;
}

/** Contextual lines around a selection, from any CM6 state. */
export function contextLines(state: { doc: { lineAt(p: number): { number: number; text: string }; line(n: number): { number: number; text: string }; lines: number } }, from: number, to: number) {
  const a = state.doc.lineAt(from).number, b = state.doc.lineAt(to).number;
  const out: { line: number; text: string }[] = [];
  for (let n = Math.max(1, a - 3); n <= Math.min(state.doc.lines, b + 3); n++) out.push({ line: n, text: state.doc.line(n).text });
  return out;
}

/** Ask what went wrong, then save. `build` is called lazily so diagnostics reflect the moment of the report. */
export function promptAndReport(app: App, build: () => IssueContext) {
  // defined lazily: `obsidian`'s Modal does not exist in unit-test mocks
  const { Modal } = require("obsidian") as typeof import("obsidian");
  const ctx = build();
  class ReportModal extends Modal {
    onOpen() {
      const { contentEl } = this;
      contentEl.createEl("h3", { text: `Report a rendering problem (${ctx.plugin})` });
      contentEl.createEl("p", { text: `Selected: “${ctx.selection.text.slice(0, 120).replace(/\n/g, "↵")}”`, cls: "mod-muted" });
      const ta = contentEl.createEl("textarea", { attr: { rows: "6", placeholder: "What did you expect, and what happened instead?", style: "width:100%" } });
      const save = () => {
        try { const f = writeReport(ctx, ta.value); new Notice(`Saved report: ${f}`, 8000); this.close(); }
        catch (e) { new Notice(`Could not save report: ${(e as Error).message}`); }
      };
      ta.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); } });
      contentEl.createEl("button", { text: "Save report (⌘↵)", cls: "mod-cta" }).addEventListener("click", save);
      setTimeout(() => ta.focus(), 0);
    }
    onClose() { this.contentEl.empty(); }
  }
  new ReportModal(app).open();
}
