EXPECT (D5/D11): markup inside backticks IS interpreted. With the cursor before/after/inside, the code span must keep both backticks together (shown or hidden as a unit). `{--y--}` alone leaves an empty double-backtick, so the rest of the line may render as code (faithful to the accepted text).

Inline: `{++x++}` and `{--y--}`.
And for comparison: `no markup`

```
{++in a fenced block++}
```
