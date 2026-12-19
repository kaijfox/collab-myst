/**
 * What the agent computer keeps on disk: a copy of the notes, operations not yet delivered, and operations that
 * could not be applied. One file per item, each replaced atomically, so a session killed at any moment leaves
 * nothing half-written. Owner-only: it holds note contents.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { NoteOp } from "@shared/note-ops";

export interface Copy { path: string; markup: string; /** absent: refetch at next sync */ version?: string; at: string }
export interface Held { id: string; op: NoteOp; at: string }
export interface Failed extends Held { error: string }

export class Store {
  constructor(readonly dir: string) {
    for (const sub of ["notes", "held", "failed/new"]) fs.mkdirSync(path.join(dir, sub), { recursive: true, mode: 0o700 });
  }

  private write(file: string, data: unknown) {
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
    fs.renameSync(tmp, file);
  }
  private read<T>(file: string): T | null {
    try { return JSON.parse(fs.readFileSync(file, "utf8")) as T; }
    catch (e: any) { if (e.code === "ENOENT") return null; throw e; }
  }
  /** items of a folder, in file name order */
  private list<T>(sub: string): { file: string; item: T }[] {
    const dir = path.join(this.dir, sub);
    return fs.readdirSync(dir).filter((n) => n.endsWith(".json")).sort()
      .map((n) => ({ file: path.join(dir, n), item: this.read<T>(path.join(dir, n))! }));
  }

  private copyFile = (p: string) => path.join(this.dir, "notes", crypto.createHash("sha256").update(p).digest("hex") + ".json");
  get = (p: string): Copy | null => this.read<Copy>(this.copyFile(p));
  put(p: string, markup: string, version?: string) {
    this.write(this.copyFile(p), { path: p, markup, version, at: new Date().toISOString() } satisfies Copy);
  }
  remove(p: string) { fs.rmSync(this.copyFile(p), { force: true }); }
  /** versions of the synced copies */
  versions(): Record<string, string> {
    // a copy without a version is sent as "" so the server reports its removal too
    return Object.fromEntries(this.list<Copy>("notes").map(({ item }) => [item.path, item.version ?? ""]));
  }

  get vaultRoot(): string | null { return this.read<string>(path.join(this.dir, "vault-root.json")); }
  set vaultRoot(root: string | null) { this.write(path.join(this.dir, "vault-root.json"), root); }

  /** Queue an operation. Callers hold the cache lock, which makes the sequence number unique. */
  hold(id: string, op: NoteOp) {
    const last = this.list<Held>("held").at(-1);
    const seq = last ? Number(path.basename(last.file, ".json")) + 1 : 1;
    this.write(path.join(this.dir, "held", `${String(seq).padStart(10, "0")}.json`), { id, op, at: new Date().toISOString() } satisfies Held);
  }
  held = () => this.list<Held>("held");
  delivered(file: string) { fs.rmSync(file, { force: true }); }
  failed(file: string, held: Held, error: string) {
    this.write(path.join(this.dir, "failed/new", `${held.id}.json`), { ...held, error } satisfies Failed);
    fs.rmSync(file, { force: true });
  }
  /** Failures not yet reported; they stay on disk under failed/. */
  takeFailures(): Failed[] {
    return this.list<Failed>("failed/new").map(({ file, item }) => {
      fs.renameSync(file, path.join(this.dir, "failed", path.basename(file)));
      return item;
    });
  }
}
