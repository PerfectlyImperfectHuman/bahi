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
    if (c === "و") out += start || ((chars[i + 1] === "ی" || chars[i + 1] === "ا") && !end) ? "w" : "o"; // نوید → nawid ~ naveed, نور → nor
    else if (c === "ی") out += start ? "y" : "i";
    else if (c === "ع") out += start || !end ? "a" : ""; // علی → ali, نعیم → naaim ~ naeem
    else if (c === "ہ" && end && i > 0 && isUrLetter(chars[i - 1])) out += "a"; // عائشہ → aisha
    else if (c in UR) out += UR[c];
    else out += c;
  }
  return out.replace(/\s+/g, " ").trim();
}

/** Sound skeleton of one word: "Muhammad", "Mohammed", "محمد" → "mmd"→"md". */
export const soundKey = memo(soundKeyOf);
function soundKeyOf(word: string): string {
  let w = latin(word)
    .replace(/[^a-z]/g, "")
    .replace(/(.)\1+/g, "$1") // maggi ~ میگی
    .replace(/^[ai](?=s[ptkc])/, "") // Urdu writes "sp", "st" with a vowel first: اسپیگیٹی ~ spaghetti
    .replace(/aw(?![aeiou])/g, "a"); // dawn ~ ڈان
  if (!w) return "";
  w = w
    .replace(/^kn/, "n") // knorr ~ نار
    .replace(/c(?=[eiy])/g, "s") // cerelac ~ سیریلیک
    .replace(/j/g, "g") // flagyl ~ فلیجل, colgate ~ کولگیٹ
    .replace(/c(?!h)/g, "k") // doctor ~ ڈاکٹر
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
  "bhaai", "bhaiya", "bhaiyya", "sahb", "saheb", "sahab", "saib", "chachaa", "chachoo", "haaji", "hajee", "ustaad", "ustaz", "ostad", "baaji", "sethh", "wala", "wali", "wale", "vala", "والا", "والی", "والے",
  "بھائی", "بھائیجان", "صاحب", "جی", "چاچا", "چاچو", "چاچی", "ماموں", "خالہ", "باجی", "آپا", "بھابھی", "انکل", "آنٹی", "حاجی", "استاد", "سیٹھ", "میڈم", "مس", "سر",
]);
const COMMON_TITLE = new Set(["sahab", "sahib", "saab", "sb", "sahb", "saheb", "saib", "ji", "jee", "bhai", "bhae", "bhaai", "sir", "madam", "mr", "mrs", "ms", "miss", "صاحب", "جی", "بھائی", "میڈم", "سر", "مس"]);
/** Short forms people write for long names. */
const SHORT: Record<string, string> = { molana: "maulvi", maulana: "maulvi", molvi: "maulvi", molvee: "maulvi", "مولانا": "maulvi", "مولوی": "maulvi", m: "muhammad", mohd: "muhammad", md: "muhammad", muhd: "muhammad", mhd: "muhammad", "م": "muhammad" };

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
  // Same sound skeleton: another spelling or the other script ("naeem" / "نعیم", "nadeem" / "ندیم").
  // The skeleton is lossy (z/s, no vowels), so the spelling still decides how close.
  if (ka === kb && ka.length >= 2) return Math.max(spell, 0.7 + 0.3 * spell);
  // Different consonants make a different name even when the letters look close
  // ("nadeem" / "naeem", "imran" / "irfan"), so the sound counts as much as the spelling.
  // The sound key alone is too forgiving for very short keys ("al" vs "ali" vs "aleem").
  const soundWeight = Math.min(ka.length, kb.length) >= 2 ? 0.5 : 0.35;
  return sound * soundWeight + spell * (1 - soundWeight);
}

/**
 * How well a spoken or typed name matches a saved one, 0–1.
 * Every word said must find a partner in the saved name; saying only the
 * first name ("Ali" for "Ali Khan") still scores high, a different surname low.
 */
export function nameSimilarity(heard: string, saved: string): number {
  const h = nameWords(heard);
  // Only a respect word was heard ("حاجی صاحب"): it is how this person is called, so keep it on both sides.
  // (Not a bare "sahab" / "bhai", which half the list has.)
  const titles = h.filter((w) => HONORIFIC.has(w) && !COMMON_TITLE.has(w));
  const onlyTitle = h.every((w) => HONORIFIC.has(w));
  if (onlyTitle && !titles.length) return 0;
  const s = onlyTitle
    ? fold(saved)
        .replace(/[^\p{L}\p{N} ]/gu, " ")
        .split(" ")
        .filter((w) => HONORIFIC.has(w) && !COMMON_TITLE.has(w))
    : nameWords(saved);
  if (onlyTitle) h.splice(0, h.length, ...titles);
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
  const raw = Math.max(perWord - missing * 0.04 + firstBonus, whole);
  // Near the top, the closer spelling still ranks first ("farhana": فرحانہ over فرحان).
  return raw >= 0.97 ? 0.95 + 0.02 * Math.min(1, perWord) : raw;
}

/** Respect words in a saved name that point to one person ("Haji", "Chacha"; not a bare "sahab"). */
export function titleWords(s: string): string[] {
  return fold(s)
    .replace(/[^\p{L}\p{N} ]/gu, " ")
    .split(" ")
    .filter((w) => HONORIFIC.has(w) && !COMMON_TITLE.has(w));
}

// ── Search ──────────────────────────────────────────────────────────────────

/**
 * Shop words that mean the same thing in English, Roman Urdu and Urdu, and a
 * few brands people use as the name of the thing ("surf" for washing powder).
 * Each line is one meaning; a phrase uses spaces.
 */
const LEXICON = `
egg eggs anda anday ande انڈا انڈے انڈہ
milk doodh dudh دودھ
flour atta aata آٹا
sugar cheeni chini چینی
rice chawal chaawal چاول
yogurt yoghurt curd dahi dahee دہی
bread double_roti doubleroti ڈبل_روٹی بریڈ
onion onions pyaz piyaz پیاز
potato potatoes aloo alu آلو
tomato tomatoes tamatar ٹماٹر
garlic lehsan lahsan لہسن
ginger adrak ادرک
matches matchbox match_box machis maachis ماچس
candle candles mom_batti mombatti موم_بتی
lentil lentils daal dal دال
red lal laal surkh سرخ لال
white safed sufaid سفید
black kala kali kaala kale kaale کالا کالی کالے
green hara hari ہرا ہری
yellow peela peeli پیلا پیلی
jaggery gur gurr گڑ
kidney_beans rajma lobia lobiya لوبیا
chickpeas chickpea chana chane chanay چنا چنے
urad maash mash ماش
mung moong mong مونگ
semolina sooji suji سوجی
all_purpose_flour white_flour maida meda میدہ
cumin jeera zeera zira زیرہ
cloves clove laung long لونگ
cardamom elaichi ilaichi الائچی
cinnamon darchini دارچینی
coriander dhania dhaniya دھنیا
fenugreek methi میتھی
mustard sarson سرسوں
vermicelli sewaiyan sevaiyan سویاں
gram_flour besan بیسن
mayo mayonnaise mayonez مایونیز
big large bara bari bada badi بڑا بڑی بڑے
small chhota chhoti chota choti چھوٹا چھوٹی چھوٹے
bun buns بن
dry_coconut khopra kopra copra کھوپرا
coconut nariyal ناریل
fennel saunf sonf سونف
tamarind imli املی
raisins raisin kishmish kishmesh کشمش
almonds almond badam baadam بادام
dates dried_dates chuhare chhuhare چھوہارے khajoor khajur کھجور
carom ajwain ajwaen اجوائن
papad papar پاپڑ
toffee toffees tofee taffi ٹافی ٹافیاں
baking_powder بیکنگ_پاؤڈر
aa_battery pencil_cell پنسل_سیل
micro_usb v8 microusb
masoor red_lentils مسور
broken tota toota totay ٹوٹا ٹوٹے
pickle pickles achar achaar اچار
nimko nimco namkoo نمکو
toilet_cleaner harpic
and & aind اینڈ
bottle botal بوتل
salt namak nimak نمک
tea chai chae chaye patti pati چائے پتی ٹی
soap sabun saban صابن
oil cooking_oil tel تیل آئل aail
ghee banaspati ghi گھی بناسپتی
water pani paani پانی pure_life aquafina
shampoo shampu شیمپو
toothpaste tooth_paste ٹوتھ_پیسٹ
tooth_powder manjan منجن
biscuit biscuits biskut بسکٹ
noodles noodle نوڈلز
diaper diapers pampers molfix ڈائپر پیمپر
pads pad sanitary always
cigarette cigarettes sigrat cigrette سگریٹ gold_leaf capstan dunhill marlboro
coke coca_cola کوکا_کولا کوک
butter makhan makkhan مکھن
juice joos جوس
chips crisps لیز
salted plain namkeen نمکین
chocolate choclate چاکلیٹ
detergent washing_powder surf سرف
tissue tissues tishu ٹشو
chicken murghi murgh مرغی
meat gosht گوشت
spice masala mix مصالحہ مسالہ
chili chilli pepper mirch mirchi مرچ
turmeric haldi ہلدی
tablet tablets goli goliyan گولی گولیاں
syrup sharbat شربت سیرپ
medicine dawai dawa دوائی دوا
`
  .trim()
  .split("\n");

const UNIT_OF: Record<string, string> = {
  g: "g", gm: "g", gms: "g", gram: "g", grams: "g", grm: "g",
  kg: "kg", kgs: "kg", kilo: "kg", kilos: "kg", kilogram: "kg", klo: "kg", kilu: "kg",
  l: "l", ltr: "l", litre: "l", liter: "l", litres: "l", liters: "l", litr: "l", leter: "l",
  ml: "ml", mg: "mg", cl: "cl", w: "w", watt: "w", watts: "w", wat: "w", vat: "w",
};

/** Shop words → the meanings they carry (a word may have more than one). */
const PHRASES: [RegExp, string][] = [];
const MEANING = new Map<string, Set<string>>();
LEXICON.forEach((line, i) => {
  for (const part of line.split(" ")) {
    const words = latin(part.replace(/_/g, " "));
    const key = words.replace(/ /g, "_");
    if (!MEANING.has(key)) MEANING.set(key, new Set());
    MEANING.get(key)!.add(`~${i}`);
    // A phrase is read as one word ("gram flour" is besan, not flour).
    if (words.includes(" ")) PHRASES.push([new RegExp(`(^| )${words.replace(/ /g, " ?")}(?= |$)`, "g"), `$1${key}`]);
  }
});
const sameMeaning = (a: string, b: string) => {
  const ma = MEANING.get(a);
  const mb = MEANING.get(b);
  if (!ma || !mb) return false;
  for (const m of ma) if (mb.has(m)) return true;
  return false;
};

const searchTokens = memo((s: string) =>
  PHRASES.reduce((t, [re, to]) => t.replace(re, to), latin(s).replace(/[^\p{L}\p{N}.&_ ]+/gu, " ").replace(/(\d)([a-z])/g, "$1 $2").replace(/\s+/g, " ").trim())
    .split(" ")
    .filter(Boolean)
    .join("\u0001"),
);
/** Latin letters spelt out in Urdu ("پیناڈول سی ایف" = Panadol CF). */
const LETTER: Record<string, string> = { "اے": "a", "بی": "b", "سی": "c", "ڈی": "d", "ای": "e", "ایف": "f", "جی": "g", "ایچ": "h", "آئی": "i", "جے": "j", "کے": "k", "ایل": "l", "ایم": "m", "این": "n", "او": "o", "پی": "p", "کیو": "q", "آر": "r", "ایس": "s", "ٹی": "t", "یو": "u", "وی": "v", "ڈبلیو": "w", "ایکس": "x", "وائی": "y", "زیڈ": "z" };
const LETTER_RUN = new RegExp(`(?:^|(?<=\\s))(?:${Object.keys(LETTER).join("|")})(?:\\s+(?:${Object.keys(LETTER).join("|")}))+(?=\\s|$)`, "g");
const spelt = (s: string) => s.replace(LETTER_RUN, (run) => run.split(/\s+/).map((l) => LETTER[l]).join(""));

const toks = (s0: string) => {
  const t = searchTokens(spelt(s0));
  if (!t) return [];
  const ts = t.split("\u0001");
  return ts.map((w, i) => (w in NUM_WORD && (ts[i + 1] ?? "") in UNIT_OF ? NUM_WORD[w] : w));
};
/** Small joining words that say nothing about the item ("پانی کی بوتل"). */
const STOP = new Set(["ki", "ka", "ke", "kay", "of", "the", "for", "wala", "wali", "wale", "vala", "vali", "vale"].concat(["کی", "کا", "کے", "والا", "والی", "والے"].map((w) => latin(w))));
const isNum = (t: string) => /^\d+(\.\d+)?$/.test(t);

/** The numbers in a text that are sizes or strengths ("1.5", "500"). */
const SCALE_UP: Record<string, string> = { kg: "g", g: "mg", l: "ml" };
const SCALE_DOWN: Record<string, string> = { g: "kg", mg: "g", ml: "l" };
/** Urdu number words in a size ("ایک لیٹر"). */
const NUM_WORD: Record<string, string> = {
  aik: "1", ek: "1", one: "1", half: "0.5", adha: "0.5", aadha: "0.5", adhi: "0.5", dedh: "1.5", derh: "1.5", dhai: "2.5", dhaai: "2.5",
  do: "2", two: "2", tin: "3", teen: "3", three: "3", char: "4", four: "4", panch: "5", five: "5", quarter: "0.25", pao: "0.25",
};
for (const [ur, n] of [["ایک", "1"], ["آدھا", "0.5"], ["آدھی", "0.5"], ["ڈیڑھ", "1.5"], ["ڈھائی", "2.5"], ["دو", "2"], ["تین", "3"], ["چار", "4"], ["پانچ", "5"], ["پاؤ", "0.25"]] as const) NUM_WORD[latin(ur)] = n;

/** The sizes in a text, with the same size in the next unit up or down ("1g" is also 1000 mg). */
const numbersOf = (ts: string[]) => {
  const out: number[] = [];
  ts.forEach((t, i) => {
    if (!isNum(t)) return;
    const n = Number(t);
    out.push(n);
    const unit = UNIT_OF[ts[i + 1] ?? ""];
    if (unit && SCALE_UP[unit]) out.push(Math.round(n * 1000 * 1000) / 1000);
    if (unit && SCALE_DOWN[unit]) out.push(Math.round((n / 1000) * 1000) / 1000);
  });
  return out;
};

/** How well one typed word matches one word of the text, 0–1. */
function tokenMatch(q: string, w: string): number {
  if (q === w) return 1;
  if (sameMeaning(q, w)) return 0.99;
  // Two known shop words with different meanings are never the same ("nimko" is not "namak").
  if (MEANING.has(q) && MEANING.has(w)) return Math.min(0.8, wordSimilarity(q, w));
  if (w.startsWith(q) && q.length >= 2) return 0.95;
  // A short typed word is compared with the start of the word ("surf" ~ "surff").
  const piece = q.length + 1 < w.length ? w.slice(0, q.length + 1) : w;
  return Math.max(wordSimilarity(q, piece), wordSimilarity(q, w));
}

/**
 * Word by word, for item and name lists: every typed word looks for its
 * partner (spelling slips, the other script, the same meaning in another
 * language, two words written as one: "سن سلک" ~ "Sunsilk"). Sizes must agree:
 * "coke 1.5" never picks the 500 ml bottle. Returns 0 or 0.5–0.72.
 */
function looseScore(query: string, text: string, df?: Map<string, number>): number {
  const q = toks(query).filter((x) => !STOP.has(x));
  const t = toks(text);
  if (!q.length || !t.length) return 0;
  const qNums = numbersOf(q);
  const tNums = numbersOf(t);
  if (qNums.length && tNums.length && !qNums.every((n) => tNums.includes(n))) return 0;
  const words = q.filter((x) => !isNum(x) && !(x in UNIT_OF));
  const tWords = t.filter((x) => !isNum(x) && !(x in UNIT_OF));
  if (!words.length) return qNums.length && qNums.every((n) => tNums.includes(n)) ? 0.5 : 0;
  // Two words written as one, either side ("sun silk" / "sunsilk", "life buoy" / "لائف بوائے").
  const tJoined = tWords.map((w, i) => (tWords[i + 1] ? w + tWords[i + 1] : "")).filter(Boolean);
  let bestWord = "";
  const single = (qw: string) => {
    let best = 0;
    for (const w of tWords) {
      const m = tokenMatch(qw, w);
      if (m > best) [best, bestWord] = [m, w];
    }
    if (best < 0.84 && qw.length >= 2) for (const w of tJoined) best = Math.max(best, wordSimilarity(qw, w));
    return best;
  };
  // A word most items share ("biscuit", "masala") says less than one only this item has ("sooper").
  const weight = (w: string) => (df ? 1 / Math.log2(1 + (df.get(w) ?? 1)) : 1);
  let matched = 0;
  let sum = 0;
  let found = 0;
  for (let i = 0; i < words.length; i++) {
    bestWord = "";
    const best = single(words[i]);
    const bestFor = bestWord;
    if (words[i + 1]) {
      // Two typed words that are one word of the text ("سیف گارڈ" = "Safeguard"): count them together
      // when that fits better than each on its own.
      const pair = words[i] + words[i + 1];
      const initials = words[i][0] + words[i + 1][0];
      let pairBest = 0;
      for (const w of [...tWords, ...tJoined]) {
        // Only a word about as long as the two together ("ملک پیک" = Milkpak, not "tibet cream" ~ Tibet).
        if (Math.min(w.length, pair.length) / Math.max(w.length, pair.length) >= 0.7) pairBest = Math.max(pairBest, wordSimilarity(pair, w), w.startsWith(pair) ? 0.95 : 0);
        if (w === initials && words[i].length > 1 && words[i + 1].length > 1) pairBest = Math.max(pairBest, 0.95); // "cold flu" = CF
      }
      if (pairBest >= 0.84 && 2 * pairBest > best + single(words[i + 1]) - 0.05) {
        matched += 2;
        sum += 2 * pairBest;
        found += 2;
        i++;
        continue;
      }
    }
    if (best >= 0.84) {
      matched++;
      sum += best;
      found += bestFor ? weight(bestFor) : 1;
    }
  }
  // Most of what was typed must be found; an extra word ("tablet", "sabun") is forgiven.
  if (!matched || matched < Math.ceil(words.length * 0.5) || (words.length >= 2 && matched < 2 && words.length - matched > 1)) return 0;
  const quality = sum / matched;
  const coverage = found / (found + (words.length - matched));
  const sizeHit = qNums.length > 0 && qNums.every((n) => tNums.includes(n)) ? 0.04 : 0;
  // Shops save the brand first: a first word that matches is the stronger clue ("tibet cream" → Tibet Snow).
  const brand = tWords[0] && tokenMatch(words[0], tWords[0]) >= 0.9 ? 0.02 : 0;
  // A short text that is all matched ranks above a long one ("lux soap" → "Lux Soap", not "Lux Shampoo").
  const extra = Math.max(0, tWords.length - matched) * 0.01;
  return Math.max(0.5, Math.min(0.72, 0.5 + 0.12 * ((quality - 0.84) / 0.16) + 0.08 * coverage + sizeHit + brand - extra - (qNums.length && !tNums.length ? 0.03 : 0)));
}

/**
 * How well a search box entry matches a text (a name, an item), 0 = no match.
 * Order: whole text equal > text starts with it > a word starts with it >
 * anywhere inside > the other script > word by word (slips, meanings, sizes).
 */
export function searchScore(query: string, text: string, df?: Map<string, number>): number {
  const q = fold(query);
  if (!q) return 1;
  const t = fold(text);
  if (!t) return 0;
  if (t === q) return 1;
  // A size typed that the text has a different one of is never a match ("tapal 190" ≠ "Tapal 95g").
  const qNums = numbersOf(toks(query));
  if (qNums.length) {
    const tNums = numbersOf(toks(text));
    if (tNums.length && !qNums.every((n) => tNums.includes(n))) return 0;
  }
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
    // Inside a word only when long enough to mean it ("ٹینگ" is Tang, not sTING).
    if (lt.split(" ").some((w) => w.startsWith(lq)) || (lq.length >= 5 && lt.includes(lq))) return 0.75;
  }
  if (q.length < 2) return 0;
  return looseScore(query, text, df);
}

/**
 * Filter and rank a list by a search box entry. Items whose other fields
 * (phone, code) contain the query as typed are kept too. Stable: equal
 * scores keep the list's own order.
 */
export function searchList<T>(items: T[], query: string, text: (x: T) => string, extra?: (x: T, q: string) => boolean): T[] {
  const q = query.trim();
  if (!q) return items;
  // How many items each word appears in, to weigh rare words higher.
  const df = new Map<string, number>();
  for (const x of items) for (const w of new Set(toks(text(x)))) df.set(w, (df.get(w) ?? 0) + 1);
  const scored: { x: T; s: number; i: number }[] = [];
  items.forEach((x, i) => {
    let s = searchScore(q, text(x), df);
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
