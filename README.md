# obsidian-wdiff-myst

Internal monorepo of Obsidian tooling for collaborative (human + agent) markdown writing. Not published.

| Package | What it is |
|---|---|
| `packages/wdiff` | Obsidian plugin `wdiff-markup`: tracked changes stored in the text itself, suggest mode, accept/reject, reading-view pass. |
| `packages/myst` | Obsidian plugin `myst-live-preview`: Live Preview rendering of MyST (directives, roles, targets, math, citations, cross-refs, figures). Applies to every note. |
| `packages/mcp` | `wdiff-mcp` (stdio MCP server): lets agents `read_note` / `edit_note` / `create_note` so their edits become tracked suggestions (needs the wdiff plugin; the myst plugin is independent of it). Has its own [README](packages/mcp/README.md). |
| `packages/shared` | Code used by more than one package: the stream-parser filter and its hook, logging, issue reports (plugins), and the note operations and wire protocols (wdiff plugin and MCP; these use `wdiff/src/core`). Bundled into each build (plugins don't import each other). |

Each plugin is laid out the same way: `core/` pure logic (no Obsidian/CodeMirror, unit-tested), `cm/` CodeMirror adapters (decorations, state fields, parser filter), `obsidian/` glue (plugin class, settings, commands).

## Commands

```sh
npm install
npm test                 # vitest, all packages (includes a smoke test that loads the built main.js)
npm run typecheck
npm run build            # builds both plugins + the MCP, and installs plugins into your vaults (below)
npm run build -w packages/myst
node esbuild.config.mjs dev   # (from a plugin dir) watch + reinstall on change
```

Build output is copied to `<vault>/.obsidian/plugins/<id>/` for each vault on this computer. List them in `vaults.local.json` at the repo root (gitignored), e.g. `["test-vault", "~/Documents/notes"]`; `[]` skips installing (a computer without Obsidian). Without the file only `test-vault/` is used, and listed folders that aren't vaults are skipped with a warning. `NO_INSTALL=1` skips installing for one build. `main.js` is gitignored but the smoke test needs it, so build before `npm test` on a fresh clone.

## Read before changing things

- **`docs/decisions.md`** — why it works the way it does. The key finding (D1): Obsidian's editor does *not* use Lezer markdown; it runs a CM5 HyperMD mode through `StreamLanguage`. Both plugins therefore wrap that stream parser's methods (`shared/src/stream-filter.ts`, `parser-hook.ts`) so Markdown parses as if deleted text / MyST delimiters weren't there. That file pair is the only code relying on undocumented Obsidian behaviour; if patching fails the plugins fall back to decorations only.
- **`docs/myst-coverage.md`** — which MyST features are handled, partial or skipped.
- **`docs/myst-skill/SKILL.md`** — agent skill describing the MyST syntax this repo supports. Users copy or symlink it into `~/.claude/skills/myst`.
- **`test-vault/`** — an Obsidian vault of manual test notes (`wdiff/`, `myst/`); each note starts with an `EXPECT:` line. Unit tests can't see real Obsidian rendering, so check changes here too.

## Conventions

- Keep logic in `core/` and pass Obsidian-only things (e.g. `renderMath`) in through config so `cm/` stays testable.
- Anything depending on Obsidian internals goes in `shared/` hook code, never scattered.
- Record non-obvious design decisions (alternatives, why, confidence) in `docs/decisions.md`.
- Diagnostics: both plugins have a "Report rendering problem" command (writes JSON to `<Obsidian user-data>/plugin-issue-reports/`) and a debug dump.
