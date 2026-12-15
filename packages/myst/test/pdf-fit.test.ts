import { describe, it, expect } from "vitest";
import { displayWidth } from "../src/core/pdf-fit";

describe("displayWidth (what a PDF figure is rendered at)", () => {
  const nat = 1316; // a page wider than a typical column
  it("natural size, capped to the available width — the case that was rendered 5x too big", () => {
    expect(displayWidth(nat, { box: 520, width: "", scale: 0 })).toBe(520);
    expect(displayWidth(400, { box: 520, width: "", scale: 0 })).toBe(400);
  });
  it(":width: in % of the box, or px", () => {
    expect(displayWidth(nat, { box: 600, width: "50%", scale: 0 })).toBe(300);
    expect(displayWidth(nat, { box: 600, width: "250px", scale: 0 })).toBe(250);
    expect(displayWidth(nat, { box: 600, width: "250", scale: 0 })).toBe(250);
  });
  it(":scale: of natural size, but :width: wins", () => {
    expect(displayWidth(400, { box: 600, width: "", scale: 50 })).toBe(200);
    expect(displayWidth(400, { box: 600, width: "100px", scale: 50 })).toBe(100);
  });
  it("ignores unparseable widths", () => {
    expect(displayWidth(400, { box: 300, width: "auto", scale: 0 })).toBe(300);
  });
});
