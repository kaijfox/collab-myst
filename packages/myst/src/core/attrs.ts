/** MyST attrs_block / attrs_inline attribute syntax: `{.class #id key=value key="a b"}`. Pure. */
export interface Attrs { id?: string; classes: string[]; kv: Record<string, string> }

const TOKEN = /\s*(?:\.([\w-]+)|#([\w:.-]+)|([\w-]+)=("[^"]*"|'[^']*'|[^\s"']+))/y;

/** null unless the whole string is a non-empty attribute list (so `{note}` or prose in braces is never mistaken for one). */
export function parseAttrs(inner: string): Attrs | null {
  const a: Attrs = { classes: [], kv: {} };
  TOKEN.lastIndex = 0;
  let pos = 0, n = 0;
  while (pos < inner.length) {
    TOKEN.lastIndex = pos;
    const m = TOKEN.exec(inner);
    if (!m) return /^\s*$/.test(inner.slice(pos)) && n > 0 ? a : null;
    pos = TOKEN.lastIndex; n++;
    if (m[1]) a.classes.push(m[1]);
    else if (m[2]) a.id = m[2];
    else a.kv[m[3]] = m[4].replace(/^(["'])(.*)\1$/, "$2");
  }
  return n > 0 ? a : null;
}
