// Shared build for a plugin package: bundles main.js and places main.js + manifest.json + styles.css
// into every vault's .obsidian/plugins/<id>/ (the kf-views convention). `dev` watches and rebuilds.
import esbuild from "esbuild";
import fs from "node:fs";
import path from "node:path";
import { vaults } from "./vaults.mjs";

export async function buildPlugin(dir, mode) {
  const dev = mode === "dev";
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));
  const dests = vaults.map((v) => path.join(v, ".obsidian", "plugins", manifest.id));
  const install = () => {
    for (const d of dests) {
      fs.mkdirSync(d, { recursive: true });
      for (const f of ["main.js", "manifest.json", "styles.css"]) fs.copyFileSync(path.join(dir, f), path.join(d, f));
      console.log(`[${manifest.id}] -> ${d}`);
    }
  };
  const ctx = await esbuild.context({
    entryPoints: [path.join(dir, "src/obsidian/main.ts")],
    bundle: true,
    external: ["obsidian", "electron", "@codemirror/*", "@lezer/*", "node:*"],
    format: "cjs", target: "es2020", platform: "browser", logLevel: "info",
    sourcemap: dev ? "inline" : false, minify: false, treeShaking: true,
    alias: { "@shared": path.join(dir, "../shared/src"), "@wdiff-core": path.join(dir, "../wdiff/src/core") },
    // NO_INSTALL=1 builds without touching any vault. main.js also stays in the package (gitignored): the built-plugin smoke test loads it.
    outfile: path.join(dir, "main.js"),
    plugins: [{ name: "install", setup(b) { b.onEnd((r) => { if (!r.errors.length && !process.env.NO_INSTALL) install(); }); } }],
  });
  await ctx.rebuild();
  if (dev) { console.log("Watching..."); await ctx.watch(); } else { await ctx.dispose(); }
}
