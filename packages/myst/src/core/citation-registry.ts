/**
 * The seam between the citation SYNTAX (this plugin) and the citation DATA (anything).
 * A provider only has to answer `get(key)` synchronously from its own cache and call `changed()` when that cache
 * changes (e.g. after an async load). The built-in provider reads the MyST-native `bibliography:` files; any
 * other plugin (Zotero, Citations, …) can register another without this plugin knowing about it.
 */
import type { CitationEntry } from "./citations";

export interface CitationProvider {
  id: string;
  get(key: string): CitationEntry | undefined;
}
export interface ProviderHandle { unregister(): void; changed(): void }

export class CitationRegistry {
  private providers: CitationProvider[] = [];
  private listeners = new Set<() => void>();
  get size() { return this.providers.length; }
  register(p: CitationProvider): ProviderHandle {
    this.providers = [...this.providers.filter((x) => x.id !== p.id), p];
    this.notify();
    return { unregister: () => { this.providers = this.providers.filter((x) => x !== p); this.notify(); }, changed: () => this.notify() };
  }
  /** First provider that knows the key wins (registration order). */
  lookup = (key: string): CitationEntry | undefined => {
    for (const p of this.providers) { const e = p.get(key); if (e) return e; }
    return undefined;
  };
  onChange(fn: () => void) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  private notify() { for (const l of this.listeners) l(); }
}
