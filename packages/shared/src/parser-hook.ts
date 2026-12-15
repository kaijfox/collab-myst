/**
 * THE ONE PLACE per plugin that depends on undocumented Obsidian behaviour (docs/decisions.md D2):
 *   - Obsidian's editor language is a StreamLanguage (HyperMD CM5 mode) reachable through
 *     `state.facet(language)`; its `.streamParser` is patched in place so the Markdown mode sees a
 *     filtered view of each line. If any of that is not as expected we log a FALLBACK and the
 *     plugin keeps working with decorations only.
 */
import { language } from "@codemirror/language";
import { EditorView, ViewPlugin } from "@codemirror/view";
import { Transaction } from "@codemirror/state";
import { installFilter, installedLabels, Installed, LineFilter } from "./stream-filter";
import { fallback } from "./log";

export interface HookOptions {
  label: string;
  filter: LineFilter<any>;
  enabled: () => boolean;
  /** does this document contain anything the filter would change? (skip the re-parse if not) */
  relevant: (doc: string) => boolean;
}

export function parserOf(view: EditorView): any | null {
  const lang: any = view.state.facet(language);
  const p = lang?.streamParser;
  return p && typeof p.token === "function" && typeof p.startState === "function" ? p : null;
}

export function createParserHook(opts: HookOptions) {
  const hooked = new Map<object, Installed>();

  function ensure(view: EditorView) {
    if ((view as any).destroyed || !opts.enabled()) return;
    const parser = parserOf(view);
    if (!parser) {
      fallback(`[${opts.label}] editor language has no stream parser (Obsidian changed its editor?) — Markdown rendering will not account for this plugin's syntax`);
      return;
    }
    if (!hooked.has(parser)) {
      try { hooked.set(parser, installFilter(parser, opts.filter, opts.label)); }
      catch (e) { fallback(`[${opts.label}] could not patch the stream parser: ${String(e)}`); return; }
    }
    // Existing parse trees predate the patch: force one full re-parse (same trick Obsidian's own
    // resetSyntaxHighlighting uses: re-insert the first character).
    if (view.state.doc.length > 0 && opts.relevant(view.state.doc.toString())) {
      view.dispatch({
        changes: { from: 0, to: 1, insert: view.state.doc.sliceString(0, 1) },
        annotations: [Transaction.userEvent.of("set"), Transaction.addToHistory.of(false)],
      });
    }
  }

  return {
    extension: ViewPlugin.define((view) => {
      // dispatching inside a plugin constructor is illegal: defer
      setTimeout(() => { try { ensure(view); } catch (e) { fallback(`[${opts.label}] parser hook failed: ${String(e)}`); } }, 0);
      return {};
    }),
    unhookAll() { for (const h of hooked.values()) h.dispose(); hooked.clear(); },
    status(view: EditorView) {
      const p = parserOf(view);
      return { hasStreamParser: !!p, parserName: p?.name ?? null, wrappers: p ? installedLabels(p) : [], hooked: !!p && hooked.has(p) };
    },
  };
}
