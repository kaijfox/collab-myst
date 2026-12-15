EXPECT: the added fence opener is a normal code block opener (new-document semantics): everything below becomes code until a closing fence. Cursor on the markup reveals it. (This is the PDF's 'blast radius' case: decide if acceptable.)

{++```python++}
x = 1
y = 2
{--```--}
callMethod()
