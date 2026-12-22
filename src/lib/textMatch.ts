/**
 * Matching names and words the way a Pakistani shop writes them: the same
 * person may be saved as "Muhammad Ali", "M. Ali", "Mohd Ali" or "محمد علی",
 * and searched or spoken as "ali", "aly" or "علی".
 *
 * Three layers, from strict to loose:
 *   1. fold():  lower case, no Urdu diacritics, Urdu/Arabic letter forms joined,
 *               Urdu/Arabic digits made 0-9.
 *   2. latin(): Urdu script written in Latin letters ("علی" → "ali"), so both
 *               scripts can be compared.
 *   3. soundKey(): a sound skeleton in the spirit of Soundex / UrduPhone —
 *               first sound kept, vowels and h dropped, sounds that Roman Urdu
 *               spells many ways joined (q/k, z/s, w/v, kh/k, sh/s, ee/i …).
 * Similarity uses Jaro–Winkler (good for short names, rewards a shared start)
 * on both the Latin form and the sound key, word by word.
 */

const DIGITS: Record<string, string> = {
  "۰": "0", "۱": "1", "۲": "2", "۳": "3", "۴": "4", "۵": "5", "۶": "6", "۷": "7", "۸": "8", "۹": "9",
  "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4", "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9",
};

/** Lower case, Urdu diacritics and joiners gone, Arabic letter forms → Urdu, digits → 0-9. */
export function fold(s: string): string {
  return (s ?? "")
    .normalize("NFC")
    .replace(/[۰-۹٠-٩]/g, (d) => DIGITS[d] ?? d)
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u200C\u200D\u0640]/g, "") // harakat, superscript alef, tatweel, ZWJ/ZWNJ
    .replace(/[يى]/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/[هة]/g, "ہ")
    .replace(/[أإٱ]/g, "ا")
    .replace(/ؤ/g, "و")
    .replace(/ۀ/g, "ہ")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "") // é → e
    .normalize("NFC")
    .replace(/\s+/g, " ")
    .trim();
}

const UR: Record<string, string> = {
  ا: "a", آ: "aa", ب: "b", پ: "p", ت: "t", ٹ: "t", ث: "s", ج: "j", چ: "ch", ح: "h", خ: "kh", د: "d", ڈ: "d", ذ: "z", ر: "r", ڑ: "r", ز: "z", ژ: "zh",
  س: "s", ش: "sh", ص: "s", ض: "z", ط: "t", ظ: "z", ع: "", غ: "gh", ف: "f", ق: "q", ک: "k", گ: "g", ل: "l", م: "m", ن: "n", ں: "n", ہ: "h", ھ: "h",
  ء: "", ئ: "i", ے: "e", ۓ: "e",
};
const isUrLetter = (c: string) => c in UR || c === "و" || c === "ی";

/** A small memo: search runs these on every item for every key press. */
function memo(fn: (s: string) => string): (s: string) => string {
  const cache = new Map<string, string>();
  return (s: string) => {
    let v = cache.get(s);
    if (v === undefined) {
      if (cache.size > 20000) cache.clear();
      v = fn(s);
      cache.set(s, v);
    }
    return v;
  };
}

/** Urdu script in Latin letters. Latin text comes back folded and unchanged. */
export const latin = memo(latinOf);
function latinOf(s: string): string {
  const f = fold(s);
  if (!/[\u0600-\u06FF]/.test(f)) return f;
  let out = "";
  const chars = [...f];
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i];
    const start = i === 0 || !isUrLetter(chars[i - 1]);
    const end = i === chars.length - 1 || !isUrLetter(chars[i + 1]);
    if (c === "و") out += start ? "w" : "o";
    else if (c === "ی") out += start ? "y" : "i";
    else if (c === "ع") out += start ? "a" : "";
    else if (c === "ہ" && end && i > 0 && isUrLetter(chars[i - 1])) out += "a"; // عائشہ → aisha
    else if (c in UR) out += UR[c];
    else out += c;
  }
  return out.replace(/\s+/g, " ").trim();
}

/** Sound skeleton of one word: "Muhammad", "Mohammed", "محمد" → "mmd"→"md". */
export const soundKey = memo(soundKeyOf);
function soundKeyOf(word: string): string {
  let w = latin(word).replace(/[^a-z]/g, "");
  if (!w) return "";
  w = w
    .replace(/ph/g, "f")
    .replace(/kh/g, "k")
    .replace(/gh/g, "g")
    .replace(/sh/g, "s")
    .replace(/ch/g, "c")
    .replace(/([tdbjkg])h/g, "$1")
    .replace(/ck/g, "k")
    .replace(/q/g, "k")
    .replace(/x/g, "ks")
    .replace(/z/g, "s")
    .replace(/w/g, "v");
  const first = /[aeiou]/.test(w[0]) ? "a" : w[0];
  const rest = w.slice(1).replace(/[aeiouyh]/g, "");
  return (first + rest).replace(/(.)\1+/g, "$1");
}

/** Jaro–Winkler similarity, 0–1. */
export function jaroWinkler(a: string, b: string): number {
  if (a === b) return a ? 1 : 0;
  const la = a.length;
  const lb = b.length;
  if (!la || !lb) return 0;
  const range = Math.max(0, Math.floor(Math.max(la, lb) / 2) - 1);
  const ma = new Array<boolean>(la).fill(false);
  const mb = new Array<boolean>(lb).fill(false);
  let m = 0;
  for (let i = 0; i < la; i++) {
    const lo = Math.max(0, i - range);
    const hi = Math.min(i + range + 1, lb);
    for (let j = lo; j < hi; j++) {
      if (mb[j] || a[i] !== b[j]) continue;
      ma[i] = mb[j] = true;
      m++;
      break;
    }
  }
  if (!m) return 0;
  let t = 0;
  for (let i = 0, k = 0; i < la; i++) {
    if (!ma[i]) continue;
    while (!mb[k]) k++;
    if (a[i] !== b[k]) t++;
    k++;
  }
  const jaro = (m / la + m / lb + (m - t / 2) / m) / 3;
  let p = 0;
  while (p < Math.min(4, la, lb) && a[p] === b[p]) p++;
  return jaro + p * 0.1 * (1 - jaro);
}

/** Words that are respect or relation, not part of who someone is. */
const HONORIFIC = new Set([
  "bhai", "bhae", "bhaijan", "bhaijaan", "sahab", "sahib", "saab", "sb", "ji", "jee", "chacha", "chachu", "chachi", "mamu", "mamoo", "khala", "phuppo",
  "baji", "aapa", "apa", "bhabhi", "uncle", "aunty", "auntie", "anti", "mr", "mrs", "ms", "miss", "haji", "hajji", "ustad", "seth", "sir", "madam",
  "بھائی", "بھائیجان", "صاحب", "جی", "چاچا", "چاچو", "چاچی", "ماموں", "خالہ", "باجی", "آپا", "بھابھی", "انکل", "آنٹی", "حاجی", "استاد", "سیٹھ",
]);
/** Short forms people write for long names. */
const SHORT: Record<string, string> = { m: "muhammad", mohd: "muhammad", md: "muhammad", muhd: "muhammad", mhd: "muhammad", "م": "muhammad" };

/** The words of a name that tell people apart (respect words dropped, "M." → muhammad). */
export function nameWords(s: string): string[] {
  const words = fold(s)
    .replace(/[^\p{L}\p{N} ]/gu, " ")
    .split(" ")
    .filter(Boolean)
    .map((w) => SHORT[w] ?? w);
  const kept = words.filter((w) => !HONORIFIC.has(w));
  return kept.length ? kept : words;
}

/** How alike two single words are, 0–1 (spelling, script and sound all count). */
export function wordSimilarity(a: string, b: string): number {
  if (a === b) return 1;
  const la = latin(a);
  const lb = latin(b);
  if (la === lb) return 1;
  const ka = soundKey(a);
  const kb = soundKey(b);
  const spell = jaroWinkler(la, lb);
  const sound = ka && kb ? (ka === kb ? 1 : jaroWinkler(ka, kb)) : 0;
  // The sound key alone is too forgiving for very short keys ("al" vs "ali" vs "aleem").
  const soundWeight = Math.min(ka.length, kb.length) >= 3 ? 0.5 : 0.35;
  return Math.max(spell, sound * soundWeight + spell * (1 - soundWeight), ka === kb && ka.length >= 2 ? 0.9 : 0);
}

/**
 * How well a spoken or typed name matches a saved one, 0–1.
 * Every word said must find a partner in the saved name; saying only the
 * first name ("Ali" for "Ali Khan") still scores high, a different surname low.
 */
export function nameSimilarity(heard: string, saved: string): number {
  const h = nameWords(heard);
  const s = nameWords(saved);
  if (!h.length || !s.length) return 0;
  if (latin(h.join(" ")) === latin(s.join(" "))) return 1;
  const used = new Set<number>();
  let sum = 0;
  let firstBonus = 0;
  h.forEach((w, i) => {
    let best = 0;
    let at = -1;
    s.forEach((x, j) => {
      if (used.has(j)) return;
      const v = wordSimilarity(w, x);
      if (v > best) {
        best = v;
        at = j;
      }
    });
    if (at >= 0) used.add(at);
    if (i === 0 && at === 0) firstBonus = 0.03;
    sum += best;
  });
  const perWord = sum / h.length;
  // Saved name has more words than were said: a small cost per missing word.
  const missing = Math.max(0, s.length - h.length);
  const whole = jaroWinkler(latin(h.join(" ")), latin(s.join(" ")));
  // Only the same name scores 1, so a near-miss never ties with it.
  return Math.min(0.97, Math.max(perWord - missing * 0.04 + firstBonus, whole));
}

// ── Search ──────────────────────────────────────────────────────────────────

/**
 * How well a search box entry matches a text (a name, an item), 0 = no match.
 * Order: whole text equal > text starts with it > a word starts with it >
 * anywhere inside > the other script / a spelling slip / sounds alike.
 */
export function searchScore(query: string, text: string): number {
  const q = fold(query);
  if (!q) return 1;
  const t = fold(text);
  if (!t) return 0;
  if (t === q) return 1;
  if (t.startsWith(q)) return 0.95;
  const words = t.split(/[\s\-/.,()]+/).filter(Boolean);
  const qWords = q.split(" ").filter(Boolean);
  if (qWords.every((qw) => words.some((w) => w.startsWith(qw)))) return 0.9;
  if (t.includes(q)) return 0.85;
  // Across scripts: compare in Latin letters.
  const lq = latin(q);
  const lt = latin(t);
  if (lq !== q || lt !== t) {
    if (lt.startsWith(lq)) return 0.8;
    if (lt.includes(lq)) return 0.75;
  }
  // Loose: every word typed is close to some word (typos, other spellings, other script).
  if (q.length < 2) return 0;
  let total = 0;
  for (const qw of qWords) {
    let best = 0;
    for (const w of words) {
      // A short query word is compared with the start of the word ("surf" ~ "surff").
      const piece = qw.length + 1 < w.length && /[a-z]/.test(w) ? w.slice(0, qw.length + 1) : w;
      best = Math.max(best, wordSimilarity(qw, piece), wordSimilarity(qw, w));
    }
    if (best < 0.84) return 0;
    total += best;
  }
  return 0.5 + 0.2 * (total / qWords.length - 0.84) / 0.16;
}

/**
 * Filter and rank a list by a search box entry. Items whose other fields
 * (phone, code) contain the query as typed are kept too. Stable: equal
 * scores keep the list's own order.
 */
export function searchList<T>(items: T[], query: string, text: (x: T) => string, extra?: (x: T, q: string) => boolean): T[] {
  const q = query.trim();
  if (!q) return items;
  const scored: { x: T; s: number; i: number }[] = [];
  items.forEach((x, i) => {
    let s = searchScore(q, text(x));
    if (!s && extra?.(x, q)) s = 0.6;
    if (s > 0) scored.push({ x, s, i });
  });
  return scored.sort((a, b) => b.s - a.s || a.i - b.i).map((r) => r.x);
}

/** A phone number typed in a search box (3+ digits) found in a saved number. */
export function phoneHit(phone: string | undefined, query: string): boolean {
  const d = fold(query).replace(/\D/g, "");
  return d.length >= 3 && (phone ?? "").replace(/\D/g, "").includes(d);
}
