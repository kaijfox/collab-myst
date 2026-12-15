EXPECT: stays an ordinary code block (body is code, not markdown). A title bar 'Code block: python — example' sits above it (visible whatever the cursor does); the :caption: line is hidden unless the cursor is inside the block.

```{code-block} python
:caption: example
print('**not bold**')
```
