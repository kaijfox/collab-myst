import type { PdfFit } from "../cm/config";

/** CSS width the figure is shown at: `:width:` (px or % of the box) > `:scale:` of natural size > natural size capped to the box. */
export function displayWidth(naturalCss: number, fit: PdfFit): number {
  const m = /^\s*([\d.]+)\s*(%|px)?\s*$/.exec(fit.width);
  if (m) return m[2] === "%" ? (fit.box * parseFloat(m[1])) / 100 : parseFloat(m[1]);
  if (fit.scale) return (naturalCss * fit.scale) / 100;
  return Math.min(naturalCss, fit.box);
}
