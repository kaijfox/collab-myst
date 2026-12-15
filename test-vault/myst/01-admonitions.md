EXPECT: a blue 'Note' box whose body is MARKDOWN (bold, list); a box titled 'My Title'; an orange warning; short-hand note (content on the opener line, title 'Note' above); no raw fence text unless the cursor is on it.

```{note}
Body with **bold** and a list:

- one
- two
```

:::{admonition} My Title
Colon-fenced body, also markdown.
:::

:::{warning}
orange box
:::

```{note} Short-hand: this text is the CONTENT (notes take no argument), with **bold**.
```
