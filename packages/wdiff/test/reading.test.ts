// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { renderWdiff } from "../src/obsidian/reading";

const run = (html: string, showDeletions: "hidden" | "strikethrough" = "hidden") => {
  const el = document.createElement("div"); el.innerHTML = html;
  renderWdiff(el, { showDeletions });
  return el.innerHTML;
};

describe("renderWdiff (reading view / table / callout)", () => {
  it("substitution in a table cell", () => {
    expect(run("<table><tr><td>{--a--}{++b++}</td><td>c</td></tr></table>")).toBe('<table><tbody><tr><td><span class="wdiff-add">b</span></td><td>c</td></tr></tbody></table>');
  });
  it("group spanning inline elements", () => {
    expect(run("<p>x {++a <strong>b</strong> c++} y</p>")).toBe('<p>x <span class="wdiff-add">a </span><strong><span class="wdiff-add">b</span></strong><span class="wdiff-add"> c</span> y</p>');
  });
  it("emptied elements are removed; strikethrough option keeps deletions", () => {
    expect(run("<p>a<strong>{--gone--}</strong>b</p>")).toBe("<p>ab</p>");
    expect(run("<p>a{--gone--}b</p>", "strikethrough")).toBe('<p>a<del class="wdiff-del wdiff-del-inert">gone</del>b</p>');
  });
  it("text without markup is untouched", () => {
    expect(run("<p>plain <em>text</em></p>")).toBe("<p>plain <em>text</em></p>");
  });
});
