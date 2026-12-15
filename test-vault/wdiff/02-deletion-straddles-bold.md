EXPECT: 'bar baz' plain (NOT bold). The deleted ** must not open bold. 2nd line: 'foo' plain then a literal ** at the end (stray closer survives).

foo {--**--}bar baz and more

{--**--}foo**
