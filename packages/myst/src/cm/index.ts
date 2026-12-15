import { Extension } from "@codemirror/state";
import { configFacet, MystConfig } from "./config";
import { mystField } from "./field";
export const mystExtension = (config: MystConfig): Extension => [configFacet.of(config), mystField];
export { mystField } from "./field";
export { refresh, defaultConfig, FEATURES } from "./config";
export type { MystConfig } from "./config";
