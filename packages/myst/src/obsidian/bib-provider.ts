/**
 * Built-in citation source, MyST-native: reads the files named in `bibliography:` frontmatter of any note
 * (plus the "Bibliography files" setting). .bib → BibTeX, .json → CSL-JSON. Re-reads on file changes.
 * Reference managers plug in by exporting such a file (Zotero: Better BibTeX "keep updated" auto-export).
 */
import { App, TFile, normalizePath } from "obsidian";
import { parseBibtex, parseCslJson } from "../core/bib";
import type { CitationEntry } from "../core/citations";
import type { CitationProvider } from "../core/citation-registry";

export class BibFilesProvider implements CitationProvider {
  id = "bibliography-files";
  private entries = new Map<string, CitationEntry>();
  private files = new Set<string>();
  constructor(private app: App, private extra: () => string, private onChange: () => void) {}

  get(key: string) { return this.entries.get(key); }
  get fileList() { return [...this.files]; }

  /** Collect bibliography paths from settings + every note's frontmatter, then (re)load them. */
  async reload() {
    const paths = new Set<string>();
    for (const p of this.extra().split(",").map((x) => x.trim()).filter(Boolean)) paths.add(normalizePath(p));
    for (const f of this.app.vault.getMarkdownFiles()) {
      const b = this.app.metadataCache.getFileCache(f)?.frontmatter?.bibliography;
      for (const p of Array.isArray(b) ? b : b ? [b] : []) {
        if (typeof p !== "string" || /^https?:/.test(p)) continue;   // remote bibliographies: not fetched
        const dir = f.parent?.path ?? "";
        const rel = this.app.vault.getAbstractFileByPath(normalizePath(dir ? `${dir}/${p}` : p));
        paths.add(rel ? rel.path : normalizePath(p));
      }
    }
    const next = new Map<string, CitationEntry>();
    this.files = new Set();
    for (const p of paths) {
      const f = this.app.vault.getAbstractFileByPath(p);
      if (!(f instanceof TFile)) continue;
      try {
        const text = await this.app.vault.cachedRead(f);
        for (const e of f.extension === "json" ? parseCslJson(text) : parseBibtex(text)) if (!next.has(e.id)) next.set(e.id, e);
        this.files.add(p);
      } catch (e) { console.warn("[myst] could not read bibliography", p, e); }
    }
    this.entries = next;
    this.onChange();
  }
  isBibFile(path: string) { return this.files.has(path); }
}
