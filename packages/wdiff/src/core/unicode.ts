/** UTF-16 surrogate tests, so redirected deletions never split an astral character. */
export const isHighSurrogate = (t: string, i: number) => { const c = t.charCodeAt(i); return c >= 0xd800 && c < 0xdc00; };
export const isLowSurrogate = (t: string, i: number) => { const c = t.charCodeAt(i); return c >= 0xdc00 && c < 0xe000; };
