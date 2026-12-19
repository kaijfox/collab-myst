/**
 * Cross-reference targets of the OTHER notes in a project: a per-file index kept current by the plugin
 * (set on create/modify, remove on delete, rename on move). Pure; the Obsidian glue only feeds it text.
 */
import { buildIndex, TargetEntry } from "./index";
import { scan } from "./scan";

export type ProjectTarget = TargetEntry & { file: string };

/** The parts of a target a reference displays (not `pos`, which moves with every edit above it). */
const shown = (m?: Map<string, ProjectTarget>) => JSON.stringify([...(m?.values() ?? [])].map((t) => [t.label, t.kind, t.title, t.number]));

export class ProjectIndex {
  private byFile = new Map<string, Map<string, ProjectTarget>>();

  /** Returns whether what other notes can see of this file's targets changed. */
  set(file: string, text: string): boolean {
    const m = new Map<string, ProjectTarget>();
    for (const [label, t] of buildIndex(scan(text), text).targets) m.set(label, { ...t, file });
    const before = shown(this.byFile.get(file));
    this.byFile.set(file, m);
    return shown(m) !== before;
  }
  remove(file: string) { this.byFile.delete(file); }
  rename(from: string, to: string) {
    const m = this.byFile.get(from);
    if (!m) return;
    this.byFile.delete(from);
    for (const t of m.values()) t.file = to;
    this.byFile.set(to, m);
  }
  /** First file that defines the label (insertion order). */
  lookup = (label: string): ProjectTarget | undefined => {
    for (const m of this.byFile.values()) { const t = m.get(label); if (t) return t; }
    return undefined;
  };
  get size() { return this.byFile.size; }
}
