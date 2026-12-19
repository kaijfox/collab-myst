import { describe, it, expect } from "vitest";
import { resolveOptions } from "../src/options";
import { makeVault } from "./helpers";

describe("resolveOptions", () => {
  it("is remote with a URL and key, local otherwise", () => {
    const vault = makeVault();
    expect(resolveOptions(["--vault", vault], { WDIFF_REMOTE: "http://h:1" }, "/")).toEqual({ mode: "local", vault });
    expect(resolveOptions(["--remote", "http://h:1", "--cache", "/c"], { WDIFF_KEY: "k" }, "/")).toEqual({ mode: "remote", url: "http://h:1", key: "k", cacheDir: "/c" });
    expect(() => resolveOptions(["--remote", "http://h:1"], {}, "/")).toThrow(/WDIFF_KEY/);
    expect(() => resolveOptions(["--remote", "h:1"], { WDIFF_KEY: "k" }, "/")).toThrow(/URL/);
  });
});
