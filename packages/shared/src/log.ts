/** Fallback registry: every time we degrade because an Obsidian internal wasn't as expected, say so once. */
const seen = new Set<string>();
export const fallbacks: string[] = [];
export function fallback(msg: string) {
  if (seen.has(msg)) return;
  seen.add(msg);
  fallbacks.push(msg);
  console.warn(`FALLBACK ${msg}`); // msg already starts with the plugin label
}
