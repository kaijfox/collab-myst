// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { EditorState } from "@codemirror/state";
import { Decoration, EditorView, WidgetType } from "@codemirror/view";
import { retargetImages, retargetWidgetImages } from "../src/obsidian/image-refresh";

const holding = (...srcs: string[]) => { const d = document.createElement("div"); for (const s of srcs) d.appendChild(document.createElement("img")).setAttribute("src", s); return d; };
const srcs = (d: Element) => Array.from(d.querySelectorAll("img")).map((i) => i.getAttribute("src"));

describe("image refresh", () => {
  it("retargets only images of the changed file", () => {
    const d = holding("app://v/a.png?1", "app://v/b.png?1", "app://v/aa.png?1");
    retargetImages(d, "app://v/a.png?2");
    expect(srcs(d)).toEqual(["app://v/a.png?2", "app://v/b.png?1", "app://v/aa.png?1"]);
  });
  it("reaches the element of a widget that is not in the page", () => {
    const containerEl = holding("app://v/a.png?1");
    class Embed extends WidgetType { containerEl = containerEl; toDOM() { return document.createElement("div"); } }
    const deco = Decoration.set([Decoration.widget({ widget: new Embed() }).range(0)]);
    const cm = new EditorView({ state: EditorState.create({ doc: "x", extensions: [EditorView.decorations.of(deco)] }) });
    retargetWidgetImages(cm, "app://v/a.png?2");
    expect(containerEl.isConnected).toBe(false);
    expect(srcs(containerEl)).toEqual(["app://v/a.png?2"]);
  });
});
