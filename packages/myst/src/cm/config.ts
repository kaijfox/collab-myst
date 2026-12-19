import { Facet, StateEffect } from "@codemirror/state";
import type { CitationLookup } from "../core/citations";
import type { TargetEntry } from "../core/index";

/** The on/off switches for each family of MyST constructs: listed once, used by the settings and the config. */
export const FEATURES = ["directives", "roles", "targets", "mathLabels", "comments", "amsMath", "citations", "xrefs", "attrs", "figures"] as const;
export type Feature = (typeof FEATURES)[number];
export type MystFeatures = Record<Feature, boolean>;

/** How a PDF figure will be shown: the width available to it and the `:width:` / `:scale:` options as written. */
export interface PdfFit { box: number; width: string; scale: number }

/** Shared mutable settings box (one per plugin; read by every editor). Changing it requires dispatching `refresh`. */
export interface MystConfig extends MystFeatures {
  /** typeset `{math}` roles and math blocks (supplied by the Obsidian glue: obsidian.renderMath); absent => styled source */
  renderMath?: (src: string, display: boolean) => HTMLElement;
  /** citekey → bibliographic entry (from the CitationRegistry); absent/undefined result ⇒ the citekey is shown */
  citationLookup?: CitationLookup;
  /** targets in OTHER notes of the project (in-file targets are found by the index) */
  projectTarget?: (label: string) => TargetEntry | undefined;
  /** open a target that lives in another note */
  openTarget?: (label: string) => void;
  /** image path (as written in `{image}`/`{figure}`) → URL the webview can load, or null */
  resolveImage?: (path: string) => string | null;
  /** changes whenever the file behind a figure path does (mtime): the URL alone can't tell, see `stable` in field.ts */
  fileVersion?: (path: string) => number | undefined;
  /** draw page `page` (1-based) of a PDF figure onto a canvas sized for how it will be shown (transparent background); null if unreadable */
  renderPdf?: (path: string, page: number, fit: PdfFit) => Promise<HTMLCanvasElement | null>;
}

export const defaultFeatures = (): MystFeatures => Object.fromEntries(FEATURES.map((f) => [f, true])) as MystFeatures;
export const defaultConfig = (): MystConfig => defaultFeatures();
export const configFacet = Facet.define<MystConfig, MystConfig>({ combine: (v) => v[0] ?? defaultConfig() });
export const refresh = StateEffect.define<null>();
