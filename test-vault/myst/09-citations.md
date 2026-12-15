---
bibliography:
  - refs.bib
---
EXPECT: with refs.bib found via the frontmatter above → "Cockett et al. (2015)", "(Cockett et al., 2015; Heagy et al., 2017)", "(see Cockett et al., 2015, fig 1)", "(2015)", "World Health Organization (2020)". An unknown key (@nobody2000) is shown as the plain citekey with a dotted underline. Remove the frontmatter `bibliography` → everything shows as citekeys. Not citations: the email, the URL, the link, the code span.

Narrative: @cockett2015 and with suffix @cockett2015 [pg. 22].
Parenthetical: [@cockett2015], grouped [@cockett2015; @heagy2017], prefix/suffix [see @cockett2015, fig 1], year only [-@cockett2015].
Corporate author: @who2020. Unknown: @nobody2000.
Roles: {cite}`cockett2015`, {cite:t}`heagy2017`, {cite:p}`cockett2015; heagy2017`, {cite:p}`{see}cockett2015{fig 1}`.
Footnote (Obsidian native)[^1].

Not citations: me@example.com, https://hackmd.io/@turingway/B1OnVLe-3, [@jupyter-book](https://jupyterbook.org), `@code`.

[^1]: Footnotes are Obsidian's own.
