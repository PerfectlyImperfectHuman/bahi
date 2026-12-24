/**
 * Accuracy on blind test sets: realistic shopkeeper voice lines and item
 * searches written independently of this code, by separate writers
 * (src/test/corpus/ to corpus7/; different people, items and
 * phrasing). Each set is split in two: "dev" lines may be looked at while
 * improving the code; "held" lines are only ever counted, so the score on them
 * is an honest estimate of how often the app gets a new line wrong.
 */
import { describe, expect, it } from "vitest";
import voice1 from "./corpus/voice.json";
import search1 from "./corpus/search.json";
import voice2 from "./corpus2/voice.json";
import search2 from "./corpus2/search.json";
import voice3 from "./corpus3/voice.json";
import search3 from "./corpus3/search.json";
import search4 from "./corpus4/search.json";
import search5 from "./corpus5/search.json";
import search6 from "./corpus6/search.json";
import search7 from "./corpus7/search.json";
import { matchInLine, parseVoice } from "@/lib/voice/parse";
import { searchList } from "@/lib/textMatch";

type Line = { text: string; customer: string; amount: number; kind: "credit" | "payment" };
type Query = { q: string; expect: string };
const SHOW = process.env.ACCURACY_SHOW === "1";

function voiceErrors(customers: string[], lines: Line[]) {
  const people = customers.map((name) => ({ name }));
  const bad: string[] = [];
  for (const l of lines) {
    const p = parseVoice(l.text);
    const who = matchInLine(l.text, people, 3)[0]?.person.name;
    const errs = [
      who !== l.customer && `name ${who ?? "-"}≠${l.customer} (heard "${p.name}")`,
      p.amount !== l.amount && `amount ${p.amount}≠${l.amount}`,
      p.kind !== l.kind && `kind ${p.kind}≠${l.kind}`,
    ].filter(Boolean);
    if (errs.length) bad.push(`${l.text}  →  ${errs.join("; ")}`);
  }
  return bad;
}

function searchErrors(items: string[], qs: Query[]) {
  const bad: string[] = [];
  for (const { q, expect: want } of qs) {
    const got = searchList(items, q, (x) => x)[0];
    if (got !== want) bad.push(`${q}  →  ${got ?? "-"} (want ${want})`);
  }
  return bad;
}

const half = <T>(xs: T[], held: boolean) => xs.filter((_, i) => i % 2 === (held ? 1 : 0));

/**
 * Most wrong allowed. Dev halves: under 3%. Held-out halves of sets 1–3 were
 * later studied too, so they now only catch a step backwards.
 *
 * The honest numbers are each set's first score, before anything was fixed
 * from it (every set was scored once, blind, then studied):
 *   set 3 search 9–11%; sets 4 and 5: 8% and 11–14%; sets 6 and 7 (600 queries,
 *   written after all the fixes from sets 1–5): 10.0% wrong at the top, 6.2%
 *   not in the top 3. Each new writer brings words no one has given the app yet
 *   (symptoms, pack names, generic medicine names). In the app, search also learns
 *   the shop's own words from what is picked (lib/searchMemory.ts).
 */
const SETS = [
  { name: "set 1", voice: voice1, search: search1, held: { voice: 0.03, search: 0.03 } },
  { name: "set 2", voice: voice2, search: search2, held: { voice: 0.03, search: 0.03 } },
  { name: "set 3", voice: voice3, search: search3, held: { voice: 0.035, search: 0.03 } },
];
/** Search-only sets 4–7, all studied: under 3% wrong on each. */
const SEARCH_ONLY = [
  { name: "set 4", search: search4 },
  { name: "set 5", search: search5 },
  { name: "set 6", search: search6 },
  { name: "set 7", search: search7 },
];

describe("accuracy on blind test sets", () => {
  for (const set of SETS)
    for (const held of [false, true]) {
      const tag = `${set.name} ${held ? "held-out" : "dev"}`;
      it(`voice entries (${tag})`, () => {
        const lines = half(set.voice.lines as Line[], held);
        const bad = voiceErrors(set.voice.customers as string[], lines);
        const rate = bad.length / lines.length;
        console.log(`voice ${tag}: ${bad.length}/${lines.length} wrong = ${(rate * 100).toFixed(1)}%`);
        if (SHOW && !held) console.log(bad.join("\n"));
        expect(rate).toBeLessThan(held ? set.held.voice : 0.03);
      });
      it(`item search (${tag})`, () => {
        const qs = half(set.search.queries as Query[], held);
        const bad = searchErrors(set.search.items as string[], qs);
        const rate = bad.length / qs.length;
        console.log(`search ${tag}: ${bad.length}/${qs.length} wrong = ${(rate * 100).toFixed(1)}%`);
        if (SHOW && !held) console.log(bad.join("\n"));
        expect(rate).toBeLessThan(held ? set.held.search : 0.03);
      });
    }
});

describe("accuracy on later search sets", () => {
  for (const set of SEARCH_ONLY)
    it(`item search (${set.name})`, () => {
      const qs = set.search.queries as Query[];
      const bad = searchErrors(set.search.items as string[], qs);
      const rate = bad.length / qs.length;
      console.log(`search ${set.name}: ${bad.length}/${qs.length} wrong = ${(rate * 100).toFixed(1)}%`);
      if (SHOW) console.log(bad.join("\n"));
      expect(rate).toBeLessThan(0.03);
    });
});
