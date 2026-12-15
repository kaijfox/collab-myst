Steps (turn on **wdiff: Toggle suggest mode**; status bar shows ✎ Suggesting):
1. Type a word at the end of line A → it appears tinted; source shows {++word++}. Keep typing: stays one addition.
2. Select 'brown' in line B and type 'red' → {--brown--}{++red++}.
3. Backspace twice at end of line C → characters become hidden deletions, not removed.
4. Backspace right after a hidden deletion deletes the visible char before it.
5. Cmd-Z undoes each action in ONE step.
6. Type `++}` → refused with a notice, nothing changes.
Run **Reject all changes** → note must equal its original text.

Line A: start
Line B: the brown fox
Line C: abcdef
