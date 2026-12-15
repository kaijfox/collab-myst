---
name: myst
description: MyST Markdown syntax beyond CommonMark — directives, roles, admonitions, figures, tables, math, labels and cross-references, citations, attributes. Use when writing or editing MyST documents (`{note}`, `:::`, `{ref}`, `(label)=`, `@cite`).
---

MyST = CommonMark + **directives** (blocks) and **roles** (inline). Subset below = what this repo's tooling recognises; stick to it.

## Directives

````
```{name} argument
:key: value
:flag:

body
```
````

- `:::{name}` is equivalent to the backtick form; any of `` ` ``, `:`, `~` (3+) work, ≤3 spaces indent.
- Close with the same character, at least as many. **Nest by making the outer fence longer** (`::::` around `:::`).
- Options: `:key: value` lines directly after the opener (a blank/body line ends them). Multi-line value: `:key: |` then `:   continued` lines. Alternative: a `---` … `---` YAML block right after the opener.
- **Markdown body** (parsed as Markdown): note, warning, tip, important, caution, danger, attention, hint, error, seealso, admonition, dropdown, card, sidebar, topic, margin, aside, epigraph, pull-quote, `prf:*` (theorem, proof, lemma, definition, example, remark, proposition, corollary, axiom, algorithm, criterion, property, observation, conjecture, assumption), proof, theorem, lemma, definition, example, remark, proposition, corollary, exercise, solution, tab-set, tab-item, grid, grid-item-card, div, figure, figure-md, table, list-table, glossary, versionadded, versionchanged, deprecated, container.
- **Raw body** (everything else, e.g. `code-block`, `math`, `image`, `csv-table`, `include`, `eval-rst`): body is literal, not Markdown.
- Bare `:::class-name` (no braces) = container with that CSS class.

## Admonitions

`note tip warning important caution danger attention hint error seealso` — no argument; the type is the title. Text after the name on the opener line is the content: ```` ```{note} Short text. ```` (then close the fence).
`{admonition} Title` with `:class: tip|warning|…` takes that type's style. `{versionadded} 1.2`, `{versionchanged} 1.2`, `{deprecated} 1.2` take a version argument; body is the explanation.

## Figures, tables, code, math

```
:::{figure} path/to/img.png
:name: fig-label
:width: 50%
:align: center

Caption = first paragraph. Later paragraphs are legend.
:::
```
- Options read: `:name:`, `:width:`, `:height:`, `:scale:`, `:align:`. `{image} path` takes the same options, no caption.
- `{table} Caption` + `:name: tab-label` + blank line + GFM pipe table. (`list-table`, `csv-table` also exist.)
- `{code-block} python` + `:caption:` (+ `:name:` to label/number it). A plain fenced block with a language needs no directive.
- Math: `$inline$`; `$$…$$` block, labelled by a trailing `(label)` after the closing `$$`; `{math}` directive (equation as body or argument, `:label:`); blank-line-separated equations in one `{math}` are separate. Bare `\begin{align}…\end{align}` (equation, multline, gather, align, alignat, flalign, eqnarray, matrix variants) works without `$$`. `&`/`\\` outside an environment is wrapped in `aligned`.
- **Numbering** (per document, in order): figures ("Fig. N"), tables, `code-block`s that have `:name:` ("Listing N"), equations. Equations numbered: labelled `$$`, labelled `{math}`, and every non-starred amsmath environment (matrices too). Plain `$$` and `\begin{align*}` are not.

## Labels and cross-references

- Targets: `(label)=` on its own line before a heading/paragraph; `:name:` (or `:label:` for math) on a directive; `{#id}` attribute line; `$$ … $$ (label)`. Headings also get GitHub-style slugs (`## A section` → `a-section`).
- `[](#label)` — text filled in (heading text / caption). `[text](#label)` — your text.
- Roles: `{ref}`label`` (heading text or caption), `{ref}`Custom text <label>``, `{numref}`label`` ("Fig. 2"), `{numref}`Fig. %s <label>`` (`%s` or `{number}` = number), `{eq}`label`` → "(1)", `{math:numref}`, `{doc}`path``, `{download}`text <file>``, `{term}`word``.
- Labels: no spaces; use lowercase-hyphen.

## Roles (inline)

`{name}`content`` — no space between. Used: `sub`, `sup`, `kbd`, `math`, `ref`, `numref`, `eq`, `doc`, `download`, `term`, `cite`, `cite:t`, `cite:p`.

## Citations

Frontmatter `bibliography: [refs.bib]` (BibTeX or CSL-JSON). Then:
`@key` narrative · `@key [p. 3]` · `[@key]` parenthetical · `[@a; @b]` group · `[see @a, p. 2]` prefix/suffix · `[-@a]` year only · roles `{cite}`a``, `{cite:t}`a``, `{cite:p}`a; b``, `{cite:p}`{see}a{fig 1}``.
Not citations: emails, URLs, link text, code spans.

## Attributes

`{.class #id key=value}` alone on a line applies to the next block (and `#id` becomes a link target). Inline: `[text]{.cls}`, `![alt](img.png){w=100px}`, `` `code`{l=python} ``. Values may be quoted.

## Other

- Comments: a line starting `% ` is dropped from output.
- Frontmatter is YAML between `---` lines at the top.

## Gotchas

- `{name}` goes immediately after the fence; roles are `{name}` + backticks with nothing between.
- A longer outer fence is required to nest; an inner fence of equal length closes the outer one.
- Raw-body directives won't render Markdown inside; put prose in a Markdown-body directive instead.
- Options must be contiguous with the opener.
- `(label)=` must directly precede what it labels (≤1 blank line).
- Footnotes, tables, lists, headings, math delimiters are plain Markdown/GFM.
