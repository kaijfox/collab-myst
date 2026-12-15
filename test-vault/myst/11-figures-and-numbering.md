EXPECT:
- the image (put any picture named pic.png in the vault) shows above each figure
- titles 'Figure 1', 'Figure 2' (+ anchor); {numref} gives 'Figure 2', 'Fig. 1' (custom %s), 'Table 1', 'Eq. (3)'; {eq} gives '(1)'
- Labelled `$$` blocks show their number instead of '(label)'
- an amsmath \begin{align} gets (2) at the right even without a label
- align* is unnumbered
- a plain  `$$` without a label is unnumbered (MyST rules)
- the labelled {math} directive gets title 'Equation (3)'.

```{figure} fig.png
:name: fig-one
:width: 50%
(a) First caption is a long line of text that will overflow.
(b) Multiline captions are very important for scientific figures, so failing to wrap properly would be *huge* problem!
```

```{figure} fig.png
:name: fig-two
:width: 300px
Second caption.
```

:::{table} A table
:name: tab-one
| a   | b   |
| --- | --- |
| 1   | 2   |
:::

$$
a^2 + b^2 = c^2
$$ (pyth)

\begin{align}
x &= y \\
y &= z
\end{align}

\begin{align*}
\text{unnumbered} &= \text{true}
\end{align*}

```{math}
:label: third
e^{i\pi} + 1 = 0
```

See {numref}`fig-two`, {numref}`Fig. %s <fig-one>`, {numref}`tab-one`, {numref}`third`, {eq}`pyth`, {eq}`third`, {ref}`fig-one`.
