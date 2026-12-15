Both plugins enabled. EXPECT: note box; 'old' hidden, 'new' green; body still markdown.

```{note}
Some {--old--}{++new++} text with **bold**.
```

KNOWN LIMITATION: a diff marker *in front of* a fence line (`{++```{note}`) is not recognised as a directive.
