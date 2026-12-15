# MyST syntax coverage (checked against myst-parser docs, `syntax/*`, Nov 2026)

Scope: live-preview *rendering* of source. No compilation; cross-references are resolved from a light per-note scan, not a project build.
Legend: ✅ handled · ◐ partly · ➖ Obsidian handles natively · ⬜ not done (why)

| MyST feature (page) | Status |
|---|---|
| Directives: backtick fences, `:::` colon fences, `~~~`, nesting by fence length, ≤3-space indent (roles-and-directives) | ✅ |
| Short-hand: content on the opener line of no-argument admonitions (`{note} text`) | ✅ prefix hidden, text stays Markdown, title above |
| Options `:key: val`, multi-line values `:key: \|` + `:   continuation` | ✅ |
| Old-style `---` YAML option block | ✅ (lines recognised/hidden; contents not interpreted) |
| Markdown-bodied vs raw-bodied directives | ✅ list of Markdown-bodied names (admonitions, table, figure, list-table, tab/grid/card, prf:*, version*, glossary…); everything else (code-block, math, image, csv-table, eval-rst, include…) stays a code block |
| Admonition types incl. versionadded/changed/deprecated (admonitions) | ✅ titles and colours |
| `admonition` with `:class: tip` etc. | ✅ coloured as that type; `dropdown` (collapse) ⬜ |
| `:name:` / `:label:` target on directive (cross-referencing) | ✅ ⚓ in the title of boxed directives; figures/tables use the number instead |
| Bare colon container `:::class-name` (admonitions §4) | ✅ plain bordered box, no title |
| Tables: GFM tables | ➖ Obsidian's own table widget; `{table}` → caption above it ("Table N: …", figure-caption style), fence/option lines hidden; `list-table`/`csv-table` rendered as source ⬜ |
| Code: fenced + `code-block` `:caption:` | ✅ ; `:lineno-start:`/`emphasize-lines` ⬜ ; `{l=python}` inline attrs ⬜ |
| Roles `{name}\`x\`` incl. `math:numref`, `sub`, `sup`, `kbd`, `ref`, `doc`, `numref`, `eq`, `download`, `term` | ✅ |
| `{ref}\`text <target>\`` | ✅ only `text` shown |
| `{math}` role | ✅ typeset (Obsidian renderMath) |
| `{math}` directive, `:label:`, argument form, blank-line-separated equations | ✅ typeset like a `$$` block, number at the right when labelled |
| `$…$`, `$$…$$` | ➖ Obsidian ; labelled `$$ … $$ (label)` drawn by us with the equation number at the right ✅ |
| amsmath: bare `\begin{align}…\end{align}` etc. | ✅ typeset block, numbered unless starred (matrices too, as MyST does); skipped inside `$$` |
| Targets `(label)=` | ✅ anchor chip |
| `{#id}` / `{.class}` attribute lines, `[text]{.cls}`, `![](x){w=…}`, `` `code`{l=python} `` (attrs_block / attrs_inline) | ✅ braces hidden/chip; classes become `myst-attr-<class>` (style via CSS snippet); `#id` is a reference target; width/lang values not applied |
| Comments `% …` | ✅ dimmed (`%%` left to Obsidian) |
| Strikethrough `~~x~~`, task lists `- [ ]`, footnotes `[^a]`, GitHub alerts `> [!NOTE]`, headings, lists, quotes, thematic breaks | ➖ Obsidian |
| Line break `\` + newline, definition lists, field lists, smartquotes/replacements, linkify | ⬜ not rendered in LP (cosmetic) |
| Substitutions `{{ x }}`, `{sub-ref}` values | ⬜ (needs project config; per request) |
| Cross-references: `{ref}`, `{numref}` (`%s`), `{eq}`, `{math:numref}`, `[](#label)` | ✅ resolved to caption / heading / number; unresolved = red wavy; Cmd/Ctrl-click jumps (also across notes, via a per-note target scan) |
| Targets: `(label)=`, `:name:`, `{#id}`, math `:label:`, `$$ (label)`, implicit heading slugs (GitHub) | ✅ |
| Numbering of figures ("Fig. N"), tables, listings, equations — labelled `$$`, labelled `{math}`, non-starred amsmath | ✅ per note, in document order; `{eq}` and `{numref}` of an equation both read "(N)"; `{ref}` gives the caption (Sphinx rule) |
| `project:` / `inv:` / `path:` links, `[text](other.md#h)` | ⬜ (Obsidian handles file links; intersphinx needs external inventories) |
| Citations: `@key`, `[@a; @b]`, `[see @a, p. 2]`, `[-@a]`, `{cite}`/`{cite:t}`/`{cite:p}` | ✅ citekey by default; author-year when a bibliography is available (frontmatter `bibliography:` .bib/CSL-JSON, setting, or a provider registered by another plugin) |
| DOI citations (`[](doi:…)`, `@10.x/y`) and DOI fetching | ⬜ no network in the editor |
| References/bibliography list at the end | ⬜ |
| Footnotes `[^a]` | ➖ Obsidian |
| Figures: `{image}`/`{figure}` | ✅ image (`:width:`, `:height:`, `:scale:`, `:align:`) with a centred "Fig. N: caption" below it, no box; path/option lines hidden until the cursor is inside; `figure-md` still boxed ⬜ |
| Reading view | ⬜ (see decisions D9) |
