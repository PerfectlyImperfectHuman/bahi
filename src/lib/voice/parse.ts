/**
 * Understand a spoken (or typed) khata line:
 *   "Ali ko 500 udhar"                    → Ali, 500, shop gave (udhar)
 *   "علی نے پانچ سو روپے جمع کرائے"          → Ali, 500, shop got (payment)
 *   "Bilal se saadhe teen hazar mile"     → Bilal, 3500, shop got
 *   "Aslam 1.5 lakh ka maal le gaya"      → Aslam, 150000, shop gave
 *   "Ali ko 500 cheeni ka udhar aur Bilal ne 200 jama karaye" → two entries
 * Urdu script, Roman Urdu and English; digits in any script; number words with
 * lakh / hazar / sau and dedh, dhai, sawa, paune, saadhe.
 *
 * Who gave whom is read from the little words around the verb, the way
 * Urdu grammar marks it: "ko" marks who received, "ne" who did it, "se"
 * whom it came from. "Ali ko diye" = the shop gave; "Ali ne diye" = Ali gave;
 * "Ali se liye" = the shop took from Ali. Explicit words (udhar, jama,
 * wasool, paid) weigh more. The result is only a suggestion: the screen
 * always asks before saving.
 */
import { fold, nameSimilarity } from "@/lib/textMatch";

/** credit = the shop gave (udhar / goods / money out); payment = the shop got. */
export type VoiceKind = "credit" | "payment";

export interface VoiceParse {
  name: string;
  amount: number;
  kind: VoiceKind | null;
  /** Other words that say what it was for ("cheeni", "doodh"). */
  note: string;
  /** "udhar" was said (for a supplier this means goods taken on credit). */
  udhar: boolean;
  /** How sure the direction is, 0–1. */
  sure: number;
}

// ── Numbers ─────────────────────────────────────────────────────────────────

const UR_1_100 =
  "ایک دو تین چار پانچ چھ سات آٹھ نو دس گیارہ بارہ تیرہ چودہ پندرہ سولہ سترہ اٹھارہ انیس بیس اکیس بائیس تئیس چوبیس پچیس چھبیس ستائیس اٹھائیس انتیس تیس اکتیس بتیس تینتیس چونتیس پینتیس چھتیس سینتیس اڑتیس انتالیس چالیس اکتالیس بیالیس تینتالیس چوالیس پینتالیس چھیالیس سینتالیس اڑتالیس انچاس پچاس اکاون باون ترپن چون پچپن چھپن ستاون اٹھاون انسٹھ ساٹھ اکسٹھ باسٹھ تریسٹھ چونسٹھ پینسٹھ چھیاسٹھ سڑسٹھ اڑسٹھ انہتر ستر اکہتر بہتر تہتر چوہتر پچھتر چھہتر ستتر اٹھہتر اناسی اسی اکیاسی بیاسی تراسی چوراسی پچاسی چھیاسی ستاسی اٹھاسی نواسی نوے اکانوے بانوے ترانوے چورانوے پچانوے چھیانوے ستانوے اٹھانوے ننانوے".split(" ");

/** Roman Urdu 1–99 as most people write them; spelling variants are made below. */
const ROMAN_1_99 =
  "ek do teen char panch chhe saat aath nau das gyarah barah terah chaudah pandrah solah satrah atharah unnees bees ikkees baees teis chaubees pachees chhabbees sattaees athaees untees tees ikattees battees taintees chauntees paintees chhattees saintees artees untalees chalees iktalees bayalees taintalees chawalees paintalees chhiyalees saintalees artalees unchas pachas ikyawan bawan tirpan chauwan pachpan chhappan sattawan athawan unsath saath iksath basath tirsath chaunsath painsath chhiyasath sarsath arsath unhattar sattar ikhattar bahattar tihattar chauhattar pachhattar chhihattar sathattar athattar unasi assi ikyasi bayasi tirasi chaurasi pachasi chhiyasi sattasi athasi nawasi nabbe ikyanve banve tiranve chauranve pachanve chhiyanve sattanve athanve ninyanve".split(" ");

/** Spelling variants of a Roman Urdu number word: ee/i, aa/a, chh/ch, doubled letters … */
function romanVariants(w: string): string[] {
  const out = new Set([w]);
  const rules: [RegExp, string][] = [
    [/ee/g, "i"], [/ee/g, "e"], [/aa/g, "a"], [/au/g, "o"], [/chh/g, "ch"], [/([bcdfgjklmnprstvwy])\1/g, "$1"],
    [/ah$/, "a"], [/ve$/, "we"], [/ve$/, "vay"], [/v/g, "w"], [/ai/g, "ae"], [/^ik/, "ek"], [/(?<!a)a(?!a)/g, "aa"],
  ];
  for (let round = 0; round < 2; round++) for (const v of [...out]) for (const [re, to] of rules) out.add(v.replace(re, to));
  return [...out];
}

const WORD: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};
ROMAN_1_99.forEach((w, i) => {
  for (const v of romanVariants(w)) if (!(v in WORD)) WORD[v] = i + 1;
});
Object.assign(WORD, { aik: 1, ik: 1, chay: 6, che: 6, chhay: 6, nao: 9, dus: 10, gyara: 11, bara: 12, unnis: 19, bis: 20, pachis: 25, chalis: 40, nave: 90, nabbay: 90 });
UR_1_100.forEach((w, i) => (WORD[w] = i + 1));
Object.assign(WORD, { اک: 1, چھے: 6, چھہ: 6, سٹھ: 60, نوے: 90, پانسو: 500, pansau: 500, paansau: 500, panso: 500, paanso: 500 });

const SCALE: Record<string, number> = {
  hundred: 100, sau: 100, so: 100, sao: 100, سو: 100,
  thousand: 1000, hazar: 1000, hazaar: 1000, hajar: 1000, hazzar: 1000, hzar: 1000, ہزار: 1000, k: 1000,
  lakh: 100000, lac: 100000, lakhs: 100000, lacs: 100000, laakh: 100000, لاکھ: 100000,
  crore: 10000000, karor: 10000000, karod: 10000000, crores: 10000000, کروڑ: 10000000,
};

/** Multipliers said before a scale: dedh sau = 150, dhai hazar = 2500. */
const FRACTION: Record<string, number> = {
  dedh: 1.5, dirh: 1.5, dairh: 1.5, derh: 1.5, ڈیڑھ: 1.5, dhai: 2.5, dhaai: 2.5, adhai: 2.5, arhai: 2.5, ڈھائی: 2.5, اڑھائی: 2.5,
  half: 0.5, adha: 0.5, aadha: 0.5, آدھا: 0.5,
};
/** Added to the next number before its scale: sawa sau = 125, paune do sau = 175, saadhe teen hazar = 3500. */
const PLUS: Record<string, number> = {
  sawa: 0.25, sava: 0.25, سوا: 0.25, paune: -0.25, pone: -0.25, paone: -0.25, پونے: -0.25,
  saadhe: 0.5, sadhe: 0.5, sarhe: 0.5, saarhe: 0.5, saade: 0.5, sade: 0.5, ساڑھے: 0.5, ساڑے: 0.5,
};

const NUM_RE = /^\d+(\.\d+)?$/;
const isNumWord = (w: string) => NUM_RE.test(w) || w in WORD || w in SCALE || w in FRACTION || w in PLUS;
/** Number words that are also everyday words; alone they are not an amount. */
const AMBIGUOUS = new Set(["do", "no", "so", "sau", "sao", "de", "tin", "sat", "sath", "saath", "char", "che", "chay", "chhe", "ek", "ik", "aik", "bis", "das", "nau", "nao", "k", "half", "adha", "aadha", "aath", "ath", "one", "teen", "bara", "tera", "sola", "bees"]);

function normalise(text: string): string {
  return fold(text)
    .replace(/(\d),(\d)/g, "$1$2")
    .replace(/(\d)\s*\/-/g, "$1")
    .replace(/(\d)(?=[^\d\s.,])/g, "$1 ") // 500rs → 500 rs
    .replace(/([^\d\s.,])(?=\d)/g, "$1 ") // rs500 → rs 500
    .replace(/(?<!\d)\.|\.(?!\d)/g, " ") // full stops, but not the point in 1.5
    .replace(/[!?؟،,;:"'()۔]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Value of a run of number words ("do lakh pachas hazar" → 250000). */
export function wordsToNumber(words: string[]): number | null {
  let total = 0;
  let current = 0;
  let frac = 0;
  let plus = 0;
  if (!words.length) return null;
  for (const w of words) {
    if (NUM_RE.test(w)) current += Number(w);
    else if (w in WORD) current += WORD[w];
    else if (w in FRACTION) frac = FRACTION[w];
    else if (w in PLUS) plus = PLUS[w];
    else if (w in SCALE) {
      const base = (frac || current || 1) + plus;
      frac = 0;
      plus = 0;
      if (SCALE[w] === 100) current = base * 100;
      else {
        total += base * SCALE[w];
        current = 0;
      }
    } else return null;
  }
  const n = total + current + (frac && !current ? frac : 0);
  return Math.round(n * 100) / 100;
}

// ── Meaning ─────────────────────────────────────────────────────────────────

const set = (s: string) => new Set(s.split(" "));
const UDHAR = set("udhar udhaar udaar uddhar udhr ادھار credit qarz karz قرض qarza baqi baaki baki باقی bakaya baqaya بقایا");
const GOT = set(
  "jama jamaa jamma جمع wasool wusool wasul vasool وصول ada adaa ادا paid pay payment received receive recieved got mile mila mili ملے ملا ملی aaye aaya aye aya aayi ayi aai آئے آیا آئی deposit deposited",
);
const GIVE = set("diye diya dia diyay de dey dy di gave given give giving دیے دیئے دیا دے دی bheje bheja bhej بھیجے بھیجا sent send");
const TAKE = set("liye liya lia le lay ly lie لیے لیا لے لی took taken take bought buy khareeda kharida khareedi خریدا خریدی purchased");
const RETURN = set("wapas wapis waapis واپس return returned refund refunded");
const OWE = set("dene dena deny dainay دینے دینا owes owe owed");
const WENT = set("gaya gaye gayi gya gye گیا گئے گئی");
const TO = set("ko کو to");
const AGENT = set("ne نے");
const FROM = set("se سے from");
const FILLER = set(
  "rs rupay rupaye rupee rupees ruppay roopay rupiya pkr روپے روپیہ روپئے روپیے ka ki ke کا کی کے hai ہے hain ہیں tha thay thi تھا تھے تھی kar kr kiya kiye kia کیا کیے کر kara karaye karwaye karaya karwaya karwa کرائے کروائے کرایا کروایا aur اور and mein me main میں in on of the a an for par pe پر abhi ابھی aaj آج today kal کل has have had was is are by i we hum ہم mujhe مجھے humne please plz khata کھاتہ account hisab hisaab حساب",
);
/** Words that only say "goods": not worth keeping as a note. */
const GENERIC = set("saman samaan maal mal سامان مال goods items item cheez cheezen چیز چیزیں sauda سودا");

const KEYWORD = (w: string) =>
  UDHAR.has(w) || GOT.has(w) || GIVE.has(w) || TAKE.has(w) || RETURN.has(w) || OWE.has(w) || WENT.has(w) || TO.has(w) || AGENT.has(w) || FROM.has(w) || FILLER.has(w);

/** The amount: the best run of number words (digits beat words; longer beats shorter). */
function findAmount(words: string[]): { start: number; end: number; value: number } | null {
  let best: { start: number; end: number; value: number; score: number } | null = null;
  for (let i = 0; i < words.length; i++) {
    if (!isNumWord(words[i])) continue;
    let j = i + 1;
    // After digits only a scale may follow ("500 do" is 500 and a verb, not 502).
    while (j < words.length && isNumWord(words[j]) && !(NUM_RE.test(words[j - 1]) && !(words[j] in SCALE))) j++;
    const run = words.slice(i, j);
    const next = i;
    i = j - 1;
    if (run.length === 1 && AMBIGUOUS.has(run[0])) continue;
    // A bare "hazar" / "sau" is not an amount; "dedh hazar" is.
    if (run.every((w) => w in SCALE) || (run.length === 1 && run[0] in PLUS)) continue;
    const value = wordsToNumber(run);
    if (value === null || value <= 0) continue;
    const score = (run.some((w) => NUM_RE.test(w)) ? 10 : 0) + run.length;
    if (!best || score > best.score) best = { start: next, end: j, value, score };
  }
  return best ? { start: best.start, end: best.end, value: best.value } : null;
}

export function parseVoice(text: string): VoiceParse {
  const words = normalise(text).split(" ").filter(Boolean);
  const amount = findAmount(words);
  const inAmount = (i: number) => !!amount && i >= amount.start && i < amount.end;
  const has = (s: Set<string>) => words.some((w, i) => s.has(w) && !inAmount(i));
  const at = (s: Set<string>) => words.findIndex((w, i) => s.has(w) && !inAmount(i));

  // The marker after the name tells who did what.
  const markerAt = words.findIndex((w, i) => !inAmount(i) && (TO.has(w) || AGENT.has(w) || FROM.has(w)));
  const marker = markerAt < 0 ? null : TO.has(words[markerAt]) ? "to" : AGENT.has(words[markerAt]) ? "agent" : "from";
  const english = markerAt >= 0 && (words[markerAt] === "to" || words[markerAt] === "from");

  // ── Name: before an Urdu marker; after an English "to/from"; else the first run of plain words.
  const plain = (w: string, i: number) => !inAmount(i) && !KEYWORD(w) && !NUM_RE.test(w) && !GENERIC.has(w);
  const nameIdx: number[] = [];
  if (markerAt > 0 && !english) {
    for (let i = markerAt - 1; i >= 0 && plain(words[i], i); i--) nameIdx.unshift(i);
  } else if (english) {
    for (let i = markerAt + 1; i < words.length && plain(words[i], i); i++) nameIdx.push(i);
  }
  if (!nameIdx.length) {
    const first = words.findIndex((w, i) => plain(w, i));
    if (first >= 0) for (let i = first; i < words.length && plain(words[i], i); i++) nameIdx.push(i);
  }
  const name = nameIdx.map((i) => words[i]).join(" ");
  const nameStart = nameIdx.length ? nameIdx[0] : -1;
  const note = words.filter((w, i) => plain(w, i) && !nameIdx.includes(i)).join(" ");

  // ── Direction, from evidence.
  let gave = 0; // the shop gave
  let got = 0; // the shop got
  const udharSaid = has(UDHAR);
  const paidBack = has(GOT) || has(RETURN);
  if (has(OWE)) gave += 3;
  if (udharSaid) gave += paidBack ? 0.5 : 2; // "udhar wapas kiya" = the udhar was paid back
  // "Paid 500 to Sohail": the shop paid, so English pay + "to" is the shop giving.
  const shopPaid = english && marker === "to" && words.some((w) => w === "paid" || w === "pay");
  if (shopPaid) gave += 2;
  else if (has(GOT)) got += 2;
  if (has(GIVE)) {
    const v = at(GIVE);
    const wentAfter = WENT.has(words[v + 1] ?? "");
    if (marker === "to") gave += 1.5;
    else if (marker === "agent" || marker === "from") got += 1.5;
    else if (wentAfter || (nameStart >= 0 && nameStart < v && /^[a-z]+$/.test(words[v]) && words[v].length > 2)) got += 1.5; // "Ali 500 de gaya", "Ali gave 500"
    else gave += 0.5;
  }
  if (has(TAKE)) {
    if (marker === "from") got += 1.5;
    else gave += 1.5; // "Ali ne liye", "Ali le gaya", "Ali took"
  }
  if (has(RETURN)) {
    if (marker === "to") gave += 1;
    else got += 1.5;
  }
  if (!gave && !got && marker) {
    if (marker === "to") gave += 0.5;
    else got += 0.5;
  }
  const kind: VoiceKind | null = gave > got ? "credit" : got > gave ? "payment" : null;
  const sure = gave + got ? Math.min(1, Math.abs(gave - got) / 2) : 0;
  return { name, amount: amount?.value ?? 0, kind, note, udhar: udharSaid, sure };
}

const JOIN = /\s+(aur|or|اور|and|phir|پھر|then|also)\s+/i;

/**
 * Split a line that holds more than one entry ("Ali ko 500 aur Bilal ne 200")
 * into one line per entry. Only splits where both sides have a name and an
 * amount, so "Ali and Sons 500" stays whole.
 */
export function splitVoice(text: string): string[] {
  const bits = text.split(JOIN); // [part, joiner, part, joiner, part …]
  if (bits.length < 3) return [text.trim()].filter(Boolean);
  const out: string[] = [];
  let acc = bits[0];
  for (let i = 1; i < bits.length; i += 2) {
    const next = bits[i + 1] ?? "";
    const a = parseVoice(acc);
    const b = parseVoice(next);
    if (a.amount > 0 && a.name && b.amount > 0 && b.name) {
      out.push(acc.trim());
      acc = next;
    } else acc = `${acc} ${bits[i]} ${next}`;
  }
  out.push(acc.trim());
  return out.filter(Boolean);
}

// ── Finding the customer ────────────────────────────────────────────────────

export { soundKey as nameKey } from "@/lib/textMatch";

/**
 * People ranked by how well their name matches what was said (best first).
 * `prior` (0–1, e.g. how recently they had an entry) only breaks near-ties.
 */
export function matchNames<T extends { name: string }>(heard: string, people: T[], limit = 3, prior?: (p: T) => number): { person: T; score: number }[] {
  if (!heard.trim()) return [];
  return people
    .map((person) => {
      const sim = nameSimilarity(heard, person.name);
      return { person, sim, score: sim + (prior ? 0.03 * prior(person) : 0) };
    })
    .filter((x) => x.sim >= 0.8)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ person, score }) => ({ person, score }));
}

/**
 * Choose among a recogniser's guesses: the one that reads as a whole khata
 * line (amount, direction, a name we know) wins over the one it ranked first.
 */
export function pickBest<T extends { name: string }>(alts: { text: string; confidence?: number }[], people: T[]): { text: string; index: number } {
  let best = { text: alts[0]?.text ?? "", index: 0, score: -Infinity };
  alts.forEach((a, i) => {
    if (!a.text.trim()) return;
    const parts = splitVoice(a.text);
    let s = 0;
    for (const part of parts) {
      const p = parseVoice(part);
      const m = p.name ? matchNames(p.name, people, 1)[0] : undefined;
      s += (p.amount > 0 ? 0.4 : 0) + (p.kind ? 0.15 + 0.05 * p.sure : 0) + (m ? 0.4 * Math.min(1, m.score) + (m.score >= 1 ? 0.05 : 0) : p.name ? 0.05 : 0);
    }
    s /= parts.length;
    // The recogniser's own order still counts, a little.
    s += (a.confidence !== undefined && a.confidence >= 0 ? 0.08 * a.confidence : 0) - 0.02 * i;
    if (s > best.score) best = { text: a.text, index: i, score: s };
  });
  return { text: best.text, index: best.index };
}
