/**
 * Understand a spoken (or typed) khata line:
 *   "Ali ko 500 udhar"            → Ali, 500, udhar diya
 *   "علی نے پانچ سو روپے جمع کرائے" → Ali, 500, paisay mile
 *   "Bilal paid 1,200"            → Bilal, 1200, paisay mile
 *   "aslam ko dhai hazar diye"    → Aslam, 2500, udhar diya
 * Works with Urdu script, Roman Urdu and English, digits in either script,
 * and number words (with lakh / hazar / sau and dedh, dhai, sawa, paune).
 * The result is only a suggestion: the screen always asks before saving.
 */

export type VoiceKind = "credit" | "payment";

export interface VoiceParse {
  name: string;
  amount: number;
  kind: VoiceKind | null;
}

// ── Numbers ─────────────────────────────────────────────────────────────────

const UR_1_100 =
  "ایک دو تین چار پانچ چھ سات آٹھ نو دس گیارہ بارہ تیرہ چودہ پندرہ سولہ سترہ اٹھارہ انیس بیس اکیس بائیس تئیس چوبیس پچیس چھبیس ستائیس اٹھائیس انتیس تیس اکتیس بتیس تینتیس چونتیس پینتیس چھتیس سینتیس اڑتیس انتالیس چالیس اکتالیس بیالیس تینتالیس چوالیس پینتالیس چھیالیس سینتالیس اڑتالیس انچاس پچاس اکاون باون ترپن چون پچپن چھپن ستاون اٹھاون انسٹھ ساٹھ اکسٹھ باسٹھ تریسٹھ چونسٹھ پینسٹھ چھیاسٹھ سڑسٹھ اڑسٹھ انہتر ستر اکہتر بہتر تہتر چوہتر پچھتر چھہتر ستتر اٹھہتر اناسی اسی اکیاسی بیاسی تراسی چوراسی پچاسی چھیاسی ستاسی اٹھاسی نواسی نوے اکانوے بانوے ترانوے چورانوے پچانوے چھیانوے ستانوے اٹھانوے ننانوے".split(" ");

const WORD: Record<string, number> = {
  // English
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
  // Roman Urdu
  ek: 1, aik: 1, do: 2, teen: 3, tin: 3, char: 4, chaar: 4, panch: 5, paanch: 5, chhe: 6, che: 6, chay: 6, saat: 7, sat: 7,
  aath: 8, ath: 8, nau: 9, no: 9, das: 10, dus: 10, gyarah: 11, gyara: 11, barah: 12, bara: 12, terah: 13, tera: 13,
  chaudah: 14, choda: 14, pandrah: 15, pandra: 15, solah: 16, sola: 16, satrah: 17, satra: 17, atharah: 18, athara: 18,
  unnis: 19, unees: 19, bees: 20, bis: 20, pachees: 25, pachis: 25, tees: 30, tis: 30, chalees: 40, chalis: 40,
  pachas: 50, pachaas: 50, saath: 60, sath: 60, sattar: 70, satar: 70, pachattar: 75, assi: 80, asi: 80, nabbe: 90, nave: 90,
};
UR_1_100.forEach((w, i) => (WORD[w] = i + 1));
// Common other spellings in Urdu script.
Object.assign(WORD, { اک: 1, چھے: 6, نوّے: 90, سٹھ: 60 });

const SCALE: Record<string, number> = {
  hundred: 100, sau: 100, so: 100, سو: 100,
  thousand: 1000, hazar: 1000, hazaar: 1000, hajar: 1000, ہزار: 1000, k: 1000,
  lakh: 100000, lac: 100000, lakh_: 100000, لاکھ: 100000,
  crore: 10000000, karor: 10000000, کروڑ: 10000000,
};

/** Multipliers said before a scale: dedh sau = 150, dhai hazar = 2500. */
const FRACTION: Record<string, number> = {
  dedh: 1.5, dairh: 1.5, ڈیڑھ: 1.5, dhai: 2.5, dhaai: 2.5, adhai: 2.5, ڈھائی: 2.5, اڑھائی: 2.5,
  half: 0.5, adha: 0.5, آدھا: 0.5,
};
/** sawa = +¼, paune = −¼ of the next number: sawa sau = 125, paune do sau = 175. */
const QUARTER: Record<string, 0.25 | -0.25> = { sawa: 0.25, سوا: 0.25, paune: -0.25, pone: -0.25, پونے: -0.25 };

const DIGITS: Record<string, string> = {
  "۰": "0", "۱": "1", "۲": "2", "۳": "3", "۴": "4", "۵": "5", "۶": "6", "۷": "7", "۸": "8", "۹": "9",
  "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4", "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9",
};

function normalise(text: string): string {
  return text
    .replace(/[۰-۹٠-٩]/g, (d) => DIGITS[d] ?? d)
    .replace(/(\d),(\d)/g, "$1$2")
    .replace(/(\d)\s*(k)\b/gi, "$1 $2")
    .replace(/[‌‍ًٌٍَُِّْٰ]/g, "") // zero-width joiners and Urdu diacritics
    .replace(/[.!?؟،,;:"'()]/g, " ")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

const isNumWord = (w: string) => /^\d+(\.\d+)?$/.test(w) || w in WORD || w in SCALE || w in FRACTION || w in QUARTER;

/** Value of a run of number words ("do lakh pachas hazar" → 250000). */
export function wordsToNumber(words: string[]): number | null {
  let total = 0;
  let current = 0;
  let pendingFrac = 0;
  let pendingQuarter = 0;
  let seen = false;
  for (const w of words) {
    if (/^\d+(\.\d+)?$/.test(w)) {
      current += Number(w);
      seen = true;
    } else if (w in WORD) {
      current += WORD[w];
      seen = true;
    } else if (w in FRACTION) {
      pendingFrac = FRACTION[w];
      seen = true;
    } else if (w in QUARTER) {
      pendingQuarter = QUARTER[w];
      seen = true;
    } else if (w in SCALE) {
      const s = SCALE[w];
      let base = pendingFrac || current || 1;
      if (pendingQuarter) base += pendingQuarter;
      pendingFrac = 0;
      pendingQuarter = 0;
      if (s === 100) current = base * 100;
      else {
        total += base * s;
        current = 0;
      }
      seen = true;
    } else return null;
  }
  if (!seen) return null;
  const n = total + current + (pendingFrac && !current ? pendingFrac : 0);
  return Math.round(n * 100) / 100;
}

// ── Meaning ─────────────────────────────────────────────────────────────────

const CREDIT_WORDS = ["udhar", "udhaar", "udaar", "uddhar", "ادھار", "credit", "loan", "baqi", "baaki", "باقی", "le", "liya", "lia", "liye", "لیا", "لیے", "لے"];
const PAY_WORDS = ["jama", "jamaa", "جمع", "wapis", "wapas", "واپس", "paid", "pay", "payment", "received", "receive", "got", "mile", "mila", "ملے", "ملا", "wasool", "wusool", "وصول", "ada", "ادا", "کرائے", "karaye", "karwaye"];
const GAVE = ["diye", "diya", "dia", "de", "dey", "gave", "given", "give", "دیے", "دیئے", "دیا", "دے"];
const TO = ["ko", "کو", "to"]; // shop gave TO the person → udhar
const FROM = ["ne", "نے", "se", "سے", "from"]; // the person gave → paisay mile
const FILLER = new Set([
  "rs", "rupay", "rupaye", "rupee", "rupees", "roopay", "روپے", "روپیہ", "روپئے", "pkr",
  "ka", "ki", "ke", "کا", "کی", "کے", "hai", "ہے", "hain", "ہیں", "gaya", "gaye", "gayi", "گیا", "گئے", "گئی", "kar", "kiya", "کیا", "کر",
  "aur", "اور", "and", "ka", "khata", "کھاتہ", "mein", "میں", "main", "in", "on", "of", "the", "a", "an", "for", "par", "پر", "abhi", "ابھی", "aaj", "آج",
  "diya", "has", "have", "liye",
]);

export function parseVoice(text: string): VoiceParse {
  const words = normalise(text).split(" ").filter(Boolean);
  // The longest run of number words is the amount.
  let best: { start: number; end: number; value: number } | null = null;
  for (let i = 0; i < words.length; i++) {
    if (!isNumWord(words[i]) || words[i] in SCALE) continue;
    let j = i;
    while (j < words.length && isNumWord(words[j])) j++;
    // "do" (two) is also a Roman Urdu verb ("de do"); only count it next to other number words.
    const run = words.slice(i, j);
    if (run.length === 1 && (run[0] === "do" || run[0] === "no" || run[0] === "so" || run[0] === "de")) continue;
    const value = wordsToNumber(run);
    if (value !== null && value > 0 && (!best || j - i > best.end - best.start)) best = { start: i, end: j, value };
  }
  const has = (list: string[]) => words.some((w) => list.includes(w));
  let kind: VoiceKind | null = null;
  const credit = has(CREDIT_WORDS);
  const pay = has(PAY_WORDS);
  if (pay && !credit) kind = "payment";
  else if (credit && !pay) kind = "credit";
  else if (has(GAVE)) kind = has(FROM) ? "payment" : has(TO) ? "credit" : null;
  else if (has(TO)) kind = "credit";
  else if (has(FROM)) kind = "payment";

  // The name: words before "ko / ne / se", else everything that is not a number or a keyword.
  const marker = words.findIndex((w) => TO.includes(w) || FROM.includes(w));
  const skip = (w: string, i: number) =>
    (best && i >= best.start && i < best.end) ||
    FILLER.has(w) ||
    CREDIT_WORDS.includes(w) ||
    PAY_WORDS.includes(w) ||
    GAVE.includes(w) ||
    TO.includes(w) ||
    FROM.includes(w) ||
    /^\d/.test(w);
  const source = marker > 0 ? words.slice(0, marker).map((w, i) => [w, i] as const) : words.map((w, i) => [w, i] as const);
  const name = source
    .filter(([w, i]) => !skip(w, i))
    .map(([w]) => w)
    .join(" ")
    .trim();
  return { name, amount: best?.value ?? 0, kind };
}

// ── Finding the customer ────────────────────────────────────────────────────

const UR_TO_LATIN: Record<string, string> = {
  ا: "a", آ: "a", ب: "b", پ: "p", ت: "t", ٹ: "t", ث: "s", ج: "j", چ: "ch", ح: "h", خ: "kh", د: "d", ڈ: "d", ذ: "z", ر: "r", ڑ: "r", ز: "z", ژ: "z",
  س: "s", ش: "sh", ص: "s", ض: "z", ط: "t", ظ: "z", ع: "a", غ: "gh", ف: "f", ق: "q", ک: "k", گ: "g", ل: "l", م: "m", ن: "n", ں: "n", و: "o", ہ: "h", ھ: "h",
  ء: "", ی: "i", ے: "e", ئ: "i", ۃ: "h", ي: "i", ك: "k", ه: "h", ة: "h",
};

/** A rough sound-skeleton so "علی", "Ali" and "aly" all meet. */
export function nameKey(s: string): string {
  const latin = s
    .toLowerCase()
    .split("")
    .map((c) => UR_TO_LATIN[c] ?? c)
    .join("")
    .replace(/[^a-z ]/g, "")
    .replace(/kh/g, "k").replace(/sh/g, "s").replace(/ch/g, "c").replace(/gh/g, "g").replace(/ph/g, "f").replace(/q/g, "k").replace(/z/g, "s").replace(/w/g, "v");
  // Keep the first letter of each word, then consonants only (vowels differ most between scripts).
  return latin
    .split(" ")
    .filter(Boolean)
    .map((w) => w[0] + w.slice(1).replace(/[aeiouyh]/g, ""))
    .join(" ")
    .replace(/(.)\1+/g, "$1")
    .replace(/[aeiouy]/g, "a");
}

function distance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}

/** Customers ranked by how well their name matches what was said (best first, 0–1). */
export function matchNames<T extends { name: string }>(heard: string, people: T[], limit = 3): { person: T; score: number }[] {
  const h = nameKey(heard);
  if (!h) return [];
  const hFirst = h.split(" ")[0];
  return people
    .map((person) => {
      const k = nameKey(person.name);
      if (!k) return { person, score: 0 };
      const whole = 1 - distance(h, k) / Math.max(h.length, k.length);
      const first = 1 - distance(hFirst, k.split(" ")[0]) / Math.max(hFirst.length, k.split(" ")[0].length);
      const exact = person.name.trim().toLowerCase() === heard.trim().toLowerCase() ? 1 : 0;
      return { person, score: Math.max(exact, whole, first * 0.9) };
    })
    .filter((x) => x.score >= 0.6)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}
