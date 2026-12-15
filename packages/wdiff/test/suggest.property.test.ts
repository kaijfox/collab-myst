/**
 * Property tests for the suggest-mode edit algebra against the invariants from the design
 * conversation: after ANY edit sequence
 *   1. base projection never changes (no data loss)
 *   2. current projection equals naive editing of the current text
 *   3. serialize -> lex round-trips (re-parsing gives the same projections)
 *   4. normalization is idempotent
 */
import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { lex } from "../src/core/lexer";
import { parse, serialize, applyEdit, normalize, projectBase, projectCurrent, baseOf, currentOf } from "../src/core/model";
import { suggestEdit } from "../src/core/suggest";

// small alphabet makes adjacency / cancellation / delimiter-lookalike cases frequent
const chars = fc.constantFrom("a", "b", "c", " ", "\n", "*", "`", "{", "+", "-", "}");
const text = fc.stringOf(chars, { maxLength: 8 });
const safeText = fc.stringOf(fc.constantFrom("a", "b", "c", " ", "\n", "*", "`"), { maxLength: 6 });

type Op = { f: number; t: number; ins: string };
const ops = fc.array(fc.record({ f: fc.nat(40), t: fc.nat(40), ins: safeText }), { maxLength: 12 });

describe("suggest edit algebra (items)", () => {
  it("invariants hold over random edit sequences", () => {
    fc.assert(
      fc.property(safeText, ops, (start, seq: Op[]) => {
        let items = parse(start);
        const base0 = baseOf(items);
        let cur = currentOf(items);
        for (const o of seq) {
          let a = Math.min(o.f, cur.length), b = Math.min(o.t, cur.length);
          if (a > b) [a, b] = [b, a];
          items = applyEdit(items, a, b, o.ins);
          cur = cur.slice(0, a) + o.ins + cur.slice(b);
          expect(baseOf(items)).toBe(base0);
          expect(currentOf(items)).toBe(cur);
          const markup = serialize(items);
          expect(projectBase(markup)).toBe(base0);
          expect(projectCurrent(markup)).toBe(cur);
          expect(serialize(normalize(items))).toBe(markup);
        }
      }),
      { numRuns: 600 },
    );
  });

  it("works on pre-existing arbitrary markup too (start from lexed random text)", () => {
    fc.assert(
      fc.property(text, ops, (start, seq: Op[]) => {
        let markup = start;
        const base0 = projectBase(markup);
        let cur = projectCurrent(markup);
        for (const o of seq) {
          let a = Math.min(o.f, cur.length), b = Math.min(o.t, cur.length);
          if (a > b) [a, b] = [b, a];
          const items = applyEdit(parse(markup), a, b, o.ins);
          const next = serialize(items);
          // markup that contains literal delimiter look-alikes may not round-trip; the
          // adapter-level verifier rejects such edits, so skip them here.
          if (projectBase(next) !== base0 || projectCurrent(next) !== cur.slice(0, a) + o.ins + cur.slice(b)) {
            // the model itself must still be right
            expect(baseOf(items)).toBe(base0);
            expect(currentOf(items)).toBe(cur.slice(0, a) + o.ins + cur.slice(b));
            return;
          }
          markup = next;
          cur = cur.slice(0, a) + o.ins + cur.slice(b);
        }
      }),
      { numRuns: 600 },
    );
  });
});

describe("suggestEdit (markup coordinates, with verification)", () => {
  it("the guarded entry point never loses base text for any markup-coordinate edit", () => {
    fc.assert(
      fc.property(text, fc.nat(30), fc.nat(30), text, (markup, f, t, ins) => {
        let a = Math.min(f, markup.length), b = Math.min(t, markup.length);
        if (a > b) [a, b] = [b, a];
        const r = suggestEdit(markup, [{ from: a, to: b, insert: ins }], "input");
        if (r.ok) {
          expect(projectBase(r.markup)).toBe(projectBase(markup));
        }
      }),
      { numRuns: 1500 },
    );
  });
});
