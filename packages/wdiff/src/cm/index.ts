import { Extension } from "@codemirror/state";
import { configFacet, WdiffConfig } from "./config";
import { wdiffField, noteBlockLayer } from "./field";
import { wdiffFilter } from "./filters";

/** The whole CM6 side of wdiff, minus the Obsidian-specific parser hook (see obsidian/parser-hook.ts). */
export function wdiffExtension(config: WdiffConfig): Extension {
  return [configFacet.of(config), wdiffField, noteBlockLayer, wdiffFilter];
}
export { wdiffField, hiddenRanges } from "./field";
export { configFacet, refresh, defaultConfig } from "./config";
export type { WdiffConfig } from "./config";
export { resolveAt, addComment, removeComment, gotoOrCreateNote, addLabel, removeLabel } from "./commands";
export { wdiffBypass } from "./filters";
