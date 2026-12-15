/**
 * PDF figures: page N of a vault PDF drawn onto a canvas with Obsidian's bundled pdf.js — no viewer chrome, and a
 * transparent background (anything the PDF itself paints still shows).
 *
 * The canvas is rendered at exactly the size it will be shown (CSS width × devicePixelRatio) so the browser never
 * rescales it. Pages are cached by file + mtime + page + pixel width (bucketed) and handed out as fresh canvas copies.
 */
import { App, loadPdfJs, TFile } from "obsidian";
import type { PdfFit } from "../cm/config";
import { displayWidth } from "../core/pdf-fit";

const CSS_PX_PER_PT = 96 / 72;
const BUCKET_PX = 128, MAX_PIXELS = 16_000_000, CACHE_SIZE = 12;

export class PdfFigures {
  private cache = new Map<string, Promise<HTMLCanvasElement | null>>();
  constructor(private app: App, private resolve: (path: string) => TFile | null) {}

  async render(path: string, page: number, fit: PdfFit): Promise<HTMLCanvasElement | null> {
    const file = this.resolve(path);
    if (!file) return null;
    const doc = await this.open(file);
    if (!doc) return null;
    const pg = await doc.getPage(Math.min(page, doc.numPages));
    const naturalCss = pg.getViewport({ scale: CSS_PX_PER_PT }).width;
    const css = Math.max(1, displayWidth(naturalCss, fit));
    const dpr = window.devicePixelRatio || 1;
    const px = Math.ceil((css * dpr) / BUCKET_PX) * BUCKET_PX;
    const key = `${file.path}|${file.stat.mtime}|${page}|${px}`;
    let p = this.cache.get(key);
    if (!p) {
      p = this.draw(pg, px).catch((e) => { console.warn("[myst] could not render PDF figure", path, e); this.cache.delete(key); return null; });
      this.cache.set(key, p);
      if (this.cache.size > CACHE_SIZE) this.cache.delete(this.cache.keys().next().value!);
    }
    const src = await p;
    if (!src) return null;
    const out = document.createElement("canvas");
    out.width = src.width; out.height = src.height;
    out.style.width = `${css}px`;
    out.style.aspectRatio = `${src.width} / ${src.height}`;
    out.getContext("2d")!.drawImage(src, 0, 0);
    return out;
  }

  private docs = new Map<string, Promise<any>>();
  private async open(file: TFile) {
    const key = `${file.path}|${file.stat.mtime}`;
    let d = this.docs.get(key);
    if (!d) {
      d = (async () => {
        const pdfjs = await loadPdfJs();
        return pdfjs.getDocument({ data: new Uint8Array(await this.app.vault.readBinary(file)) }).promise;
      })().catch((e) => { console.warn("[myst] could not open PDF", file.path, e); this.docs.delete(key); return null; });
      this.docs.set(key, d);
      if (this.docs.size > 4) { const k = this.docs.keys().next().value!; void this.docs.get(k)?.then((x) => x?.destroy()); this.docs.delete(k); }
    }
    return d;
  }

  private async draw(page: any, pixelWidth: number): Promise<HTMLCanvasElement> {
    const base = page.getViewport({ scale: 1 });
    const scale = Math.min(pixelWidth / base.width, Math.sqrt(MAX_PIXELS / (base.width * base.height)));
    const viewport = page.getViewport({ scale });
    const cv = document.createElement("canvas");
    cv.width = Math.ceil(viewport.width); cv.height = Math.ceil(viewport.height);
    await page.render({ canvasContext: cv.getContext("2d")!, viewport, background: "rgba(0,0,0,0)" }).promise;
    return cv;
  }
}
