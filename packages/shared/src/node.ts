/** Node's `require` as Electron exposes it to plugins; null where there is no Node (mobile). */
export type NodeRequire = (module: string) => any;
export const nodeRequire = (): NodeRequire | null =>
  ((typeof window !== "undefined" && (window as any).require) as NodeRequire | false | undefined) || null;
