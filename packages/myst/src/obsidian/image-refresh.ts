/**
 * Obsidian draws `![](…)` and `![[…]]` images itself and doesn't reload them when the file is rewritten. This points
 * every <img> of that file at its new URL (`getResourcePath` ends in `?mtime`); the note itself is not touched.
 *
 * An editor keeps the element of an embed that is scrolled out of the page and puts it back later, so the DOM alone
 * isn't enough: elements are also reached through the editor's decorations. `widget.containerEl` is undocumented; if it
 * goes away, only off-screen images stay stale.
 */
import { EditorView } from "@codemirror/view";

const IMAGE_EXTENSIONS = new Set(["avif", "bmp", "gif", "jpeg", "jpg", "png", "svg", "webp"]);
export const isImage = (extension: string) => IMAGE_EXTENSIONS.has(extension.toLowerCase());

const withoutQuery = (url: string) => url.split("?")[0];

/** Set `url` on every <img> under `root` that shows the same file under another query. */
export function retargetImages(root: ParentNode, url: string) {
  const file = withoutQuery(url);
  root.querySelectorAll("img").forEach((img) => {
    const src = img.getAttribute("src");
    if (src && src !== url && withoutQuery(src) === file) img.setAttribute("src", url);
  });
}

/** The same for the elements an editor's widgets hold, attached to the page or not. */
export function retargetWidgetImages(cm: EditorView, url: string) {
  for (const source of cm.state.facet(EditorView.decorations)) {
    const set = typeof source === "function" ? source(cm) : source;
    for (const it = set.iter(); it.value; it.next()) {
      const el: unknown = (it.value.spec.widget as { containerEl?: unknown } | undefined)?.containerEl;
      // duck-typed: popout windows have their own `Element`
      if (el && typeof el === "object" && "querySelectorAll" in el) retargetImages(el as ParentNode, url);
    }
  }
}
