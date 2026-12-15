EXPECT: `{.big #para}` line becomes a faint chip, its class `myst-attr-big` lands on the next paragraph (style it with a CSS snippet); "[marked]{.hl}" shows just "marked" with class myst-attr-hl; `a = 1`{l=python} and the image attrs hide their braces. References resolve: {ref} shows the heading text / caption; [](#sec-a) shows 'Section A'; [text](#nope) and {ref}`nope` are red-wavy (unresolved). Cmd/Ctrl-click a reference jumps to its target (also into other notes).

{.big #para}
This is a paragraph with an id and a class.

A [marked]{.hl} span and inline code `a = 1`{l=python}.

(sec-a)=
## Section A

- {ref}`sec-a` → the heading text; {ref}`Custom text <sec-a>` → "Custom text"
- [](#sec-a) → heading text; [explicit](#sec-a) stays Obsidian's link; [broken](#nope)
- {ref}`para` → first words of the paragraph target
- {ref}`nope`
