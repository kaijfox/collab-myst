import { Facet, StateEffect } from "@codemirror/state";

/** Shared mutable settings box (one per plugin; read by every editor). Changing it requires dispatching `refresh`. */
export interface WdiffConfig {
  suggest: boolean;
  showDeletions: "hidden" | "strikethrough";
  /** show all markup in every group (the "source view" of the diff) */
  showAllMarkup: boolean;
  onSuggestRefused?: (reason: string) => void;
}
export const defaultConfig = (): WdiffConfig => ({ suggest: false, showDeletions: "hidden", showAllMarkup: false });

export const configFacet = Facet.define<WdiffConfig, WdiffConfig>({
  combine: (v) => v[0] ?? defaultConfig(),
});
export const refresh = StateEffect.define<null>();
