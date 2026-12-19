/** What remote agents have changed: ids already applied (so a resend is harmless) and a size-capped log. */
import fs from "node:fs";
import path from "node:path";

export interface LedgerOptions { maxIds?: number; maxLogBytes?: number }

export class Ledger {
  private ids: string[];
  constructor(private dir: string, private o: LedgerOptions = {}) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    try { this.ids = JSON.parse(fs.readFileSync(this.file("applied.json"), "utf8")); }
    catch (e: any) { if (e.code !== "ENOENT") console.warn("[wdiff] applied-ids file unreadable, starting empty", e); this.ids = []; }
  }

  private file = (name: string) => path.join(this.dir, name);

  applied = (id: string): boolean => this.ids.includes(id);

  record(id: string) {
    this.ids = [...this.ids, id].slice(-(this.o.maxIds ?? 2000));
    const tmp = this.file("applied.json.tmp");
    fs.writeFileSync(tmp, JSON.stringify(this.ids), { mode: 0o600 });
    fs.renameSync(tmp, this.file("applied.json"));
  }

  /** One line per change; the previous log is kept when the current one reaches the cap. */
  log(line: string) {
    const current = this.file("remote.log");
    try { if (fs.statSync(current).size >= (this.o.maxLogBytes ?? 1024 * 1024)) fs.renameSync(current, this.file("remote.1.log")); }
    catch (e: any) { if (e.code !== "ENOENT") throw e; }
    fs.appendFileSync(current, `${new Date().toISOString()} ${line.replace(/[\r\n]+/g, " ")}\n`, { mode: 0o600 });
  }
}
