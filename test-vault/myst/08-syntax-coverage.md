EXPECT (one box/effect per block, see docs/myst-coverage.md): tip-coloured box titled 'Styled as tip' with an anchor; green 'Added in version 1.2.3' box; plain bordered container with no title; code-block titled 'Code block: python — …' with option lines hidden (also the `---` YAML form and the multi-line `:caption: |` form); 'Shown text' for the ref (the <target> part hidden); the % line dimmed; both align blocks typeset (the one inside $$ is Obsidian's own).

:::{admonition} Styled as tip
:class: tip
:name: styled-tip
Colour comes from `:class: tip`.
:::

:::{versionadded} 1.2.3
Explanation of the new feature.
:::

:::bg-primary
A container with a CSS class (colon_fence, no braces).
:::

```{code-block} python
:caption: |
:     Multi-line
:     caption
print('hi')
```

```{figure} img.png
---
name: fig-a
---
Caption text
```

See {ref}`Shown text <some-target>`, {numref}`Fig %s <fig-a>` and {eq}`mymath`.

% this is a MyST comment
%% this is an Obsidian comment

\begin{align}
a &= b \\
c &= d
\end{align}

$$
\begin{align}
x &= y
\end{align}
$$ (mymath)
