/** Reaching the CodeMirror editors behind Obsidian's markdown views. (`editor.cm` is not in the public typings.) */
import { App, MarkdownView } from "obsidian";
import type { EditorView } from "@codemirror/view";

export const cmOf = (view: MarkdownView | null | undefined): EditorView | null => ((view?.editor as any)?.cm as EditorView | undefined) ?? null;

/** Every open markdown editor (loaded views only). */
export function eachEditor(app: App, fn: (cm: EditorView, view: MarkdownView) => void) {
  app.workspace.iterateAllLeaves((leaf) => {
    if (!(leaf.view instanceof MarkdownView)) return;
    const cm = cmOf(leaf.view);
    if (cm) fn(cm, leaf.view);
  });
}
