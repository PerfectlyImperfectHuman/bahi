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
  return foldMemo(s ?? "");
}
const FOLDED = new Map<string, string>();
function foldMemo(s: string): string {
  let v = FOLDED.get(s);
  if (v === undefined) {
    if (FOLDED.size > 20000) FOLDED.clear();
    v = foldOf(s);
    FOLDED.set(s, v);
  }
  return v;
}
function foldOf(s: string): string {
  return s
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
  return soundOfLatin(latin(word));
}
/**
 * Other ways an Urdu word can sound: "و" is a vowel or a "v" ("سیور" = saver,
 * "کوائل" = coil, "ایوری" = every). Latin words have only their own.
 */
const URDU_OF = new Map<string, Set<string>>();
/** Remember which Urdu words a Latin search word came from, for their other sounds. */
const noteUrdu = (s: string) => {
  const ws = fold(s).split(" ");
  const note = (w: string) => {
    if (!/[\u0600-\u06FF]/.test(w) || URDU_OF.size > 20000) return;
    const l = latin(w);
    if (!URDU_OF.has(l)) URDU_OF.set(l, new Set());
    URDU_OF.get(l)!.add(w);
  };
  ws.forEach((w, i) => {
    note(w);
    // Two Urdu words that are one English word ("ایوری ڈے" = everyday, "لائف بوائے" = Lifebuoy).
    if (ws[i + 1] && /[\u0600-\u06FF]/.test(ws[i + 1])) note(w + ws[i + 1]);
  });
};
const fromUrdu = (w: string) => /[\u0600-\u06FF]/.test(w) || URDU_OF.has(w);
const soundKeys = (word: string): string => {
  const from = URDU_OF.get(word);
  if (from && !/[\u0600-\u06FF]/.test(word)) return [...new Set([soundKey(word), ...[...from].flatMap((u) => urduKeys(u).split(" "))])].join(" ");
  return urduKeys(word);
};
const urduKeys = memo((word: string) => {
  const own = soundKey(word);
  if (!/[\u0600-\u06FF]/.test(word)) return own;
  const asV = soundOfLatin(latin(fold(word).replace(/و(?!$)/g, "ڤ")).replace(/ڤ/g, "v"));
  const asVowel = soundOfLatin(latin(fold(word).replace(/(?<!^)و/g, "ا")));
  return [...new Set([own, asV, asVowel])].join(" ");
});
const soundsAlike = (a: string, b: string) => {
  const kb = soundKeys(b).split(" ");
  return soundKeys(a)
    .split(" ")
    .some((k) => k.length >= 2 && kb.includes(k));
};
function soundOfLatin(l: string): string {
  let w = l
    .replace(/[^a-z]/g, "")
    .replace(/(.)\1+/g, "$1") // maggi ~ میگی
    .replace(/^[ai](?=s[ptkc])/, "") // Urdu writes "sp", "st" with a vowel first: اسپیگیٹی ~ spaghetti
    .replace(/aw(?![aeiou])/g, "a"); // dawn ~ ڈان
  if (!w) return "";
  w = w
    .replace(/^kn/, "n") // knorr ~ نار
    .replace(/[ts]ion/g, "shan") // correction ~ کریکشن, national ~ نیشنل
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
const SIM = new Map<string, Map<string, number>>();
export function wordSimilarity(a: string, b: string): number {
  if (a === b) return 1;
  let row = SIM.get(a);
  if (!row) {
    if (SIM.size > 2000) SIM.clear();
    SIM.set(a, (row = new Map()));
  }
  let v = row.get(b);
  if (v === undefined) {
    v = wordSimilarityOf(a, b);
    row.set(b, v);
  }
  return v;
}
function wordSimilarityOf(a: string, b: string): number {
  const la = latin(a);
  const lb = latin(b);
  if (la === lb) return 1;
  const ka = soundKey(a);
  const kb = soundKey(b);
  const spell = jaroWinkler(la, lb);
  const sound = ka && kb ? (ka === kb ? 1 : jaroWinkler(ka, kb)) : 0;
  // Same sound skeleton: another spelling or the other script ("naeem" / "نعیم", "nadeem" / "ندیم").
  // The skeleton is lossy (z/s, no vowels), so the spelling still decides how close.
  if ((ka === kb && ka.length >= 2) || ((fromUrdu(a) || fromUrdu(b)) && soundsAlike(a, b))) {
    // Urdu is written mostly without vowels, so across scripts the same three or more sounds are a strong match ("وکس" = Vicks).
    const cross = fromUrdu(a) !== fromUrdu(b) && Math.min(ka.length, kb.length) >= 3 && soundsAlike(a, b);
    return Math.max(spell, 0.7 + 0.3 * spell, cross ? 0.88 : 0);
  }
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
white safed sufaid kabuli سفید
black kala kali kaala kale kaale کالا کالی کالے
green hara hari sabz ہرا ہری سبز
blue neela nila neeli nili نیلا نیلی
pink gulabi گلابی
brown bhoora بھورا
purple jamni جامنی
yellow peela peeli پیلا پیلی
jaggery gur gurr گڑ
kidney_beans rajma lobia lobiya لوبیا
chickpeas chickpea chana chane chanay bengal_gram چنا چنے
urad maash mash ماش
mung moong mong مونگ
semolina sooji suji سوجی
all_purpose_flour white_flour maida meda میدہ
cumin jeera zeera zira زیرہ
cloves clove laung long لونگ
cardamom elaichi ilaichi الائچی
cinnamon darchini dar_chini دارچینی دار_چینی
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
aa_battery pencil_cell aa_cell aa پنسل_سیل
aaa_battery aaa triple_a aaa_cell ٹرپل_اے
cell cells battery batteries sel سیل بیٹری
milk_powder powdered_milk powder_milk dry_milk formula_milk
tempered_glass screen_protector screen_guard glass_protector protector ٹیمپرڈ_گلاس
flash_drive usb usb_drive pen_drive flash یو_ایس_بی
bangles bangle choori chooriyan churi churiyan چوڑی چوڑیاں
peek_freans peekfreans peek_frean
lu_biscuits lu
nestle نیسلے
micro_usb v8 microusb
masoor red_lentils مسور
broken tota toota totay ٹوٹا ٹوٹے
pickle pickles achar achaar اچار
nimko nimco namkoo نمکو
toilet_cleaner harpic
and & aind اینڈ
bottle botal بوتل liquid
dishwash dish_wash dishwashing bartan bartan_dhone برتن برتن_دھونے
earphone earphones handsfree hands_free headphone headphones earbuds ہینڈز_فری ہینڈزفری ائیرفون
memory_card micro_sd sd_card میموری_کارڈ
copy notebook note_book kapi کاپی
cf zukam zukaam nazla flu cold_flu زکام نزلہ
plain sada saada simple regular normal classic سادہ
size number no nmbr saiz نمبر سائز
dandruff khushki خشکی
head_shoulders head_&_shoulders h&s hns head_and_shoulders head_and_shoulder head_n_shoulders ہیڈ_اینڈ_شولڈرز ہیڈ_اینڈ_شولڈر
seven_up 7_up سیون_اپ
wire taar tar تار
rusk rusks rus russ رس
pen pens qalam قلم
bulb bulbs balb بلب
cable cables data_cable taar tar ڈیٹا_کیبل کیبل تار
charger chargers charjar چارجر
salt namak nimak نمک
tea chai chae chaye patti pati چائے پتی ٹی
soap sabun saban bar صابن
oil cooking_oil tel oyl تیل آئل aail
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
juice joos drink_powder juice_powder جوس
chips crisps لیز
salted plain namkeen namak نمکین
chocolate choclate چاکلیٹ
cadbury
can tin tin_pack کین ٹن
loose khula khuli khule single singal کھلا کھلی کھلے سنگل لوز
sweet meetha mitha meethi میٹھا میٹھی
powder pisi pisa pissi pisi_hui ground پسی پسا پاؤڈر
inhaler pump puffer accuhaler انہیلر پمپ
eye eyes aankh ankh آنکھ
skin jild جلد
ointment oint tube cream_tube مرہم
deodorant deo body_spray ڈیوڈرنٹ ڈیو
feeder milk_bottle doodh_ki_botal فیڈر
isabgol ispaghol ispaghula isapgol psyllium husk chilka اسپغول چھلکا
baby bachon bachay bachon_ka kids bacha بچوں بچے بچہ
cough khansi khaansi کھانسی
fever bukhar bukhaar بخار
pain dard درد
diarrhea dast loose_motion دست
constipation qabz قبض
vomiting ulti qay vomit قے الٹی
acidity tezabiat tezaabiat جلن تیزابیت
allergy kharish khujli الرجی خارش
vitamin vitamins multivitamin ملٹی_وٹامن وٹامن
nasal naak nose naak_band ناک
extra caffeine
zinc
effervescent ghulne_wali ghulne fizzy
vitamin_b b_complex b1 b6 b12 vitamin_b12
detergent washing_powder surf سرف
tissue tissues tishu ٹشو
chicken murghi murgh مرغی
meat gosht گوشت
spice masala mix مصالحہ مسالہ
chili chilli pepper mirch mirchi مرچ
turmeric haldi ہلدی
tablet tablets tab tabs goli goliyan گولی گولیاں
capsule capsules cap caps کیپسول
injection inj injections teeka tika ٹیکہ انجکشن
syrup syp syrp suspension susp سیرپ
sharbat sherbet شربت
medicine dawai dawa دوائی دوا
paracetamol پیراسیٹامول
ibuprofen
co_amoxiclav amoxiclav amoxicillin_clavulanate amoxicillin_clavulanic
amoxicillin amoxycillin
omeprazole omeprazol
esomeprazole
metronidazole
mefenamic mefenamic_acid
metformin
clopidogrel
diclofenac
azithromycin
ciprofloxacin
cetirizine
levocetirizine
loratadine
salbutamol
fluticasone fluticasone_salmeterol
cefixime
domperidone
loperamide
montelukast
amlodipine
losartan
atorvastatin
rosuvastatin
dexamethasone
chlorpheniramine
famotidine
ranitidine
`
  .trim()
  .split("\n");

const UNIT_OF: Record<string, string> = {
  g: "g", gm: "g", gms: "g", gram: "g", grams: "g", grm: "g",
  kg: "kg", kgs: "kg", kilo: "kg", kilos: "kg", kilogram: "kg", klo: "kg", kilu: "kg",
  l: "l", ltr: "l", litre: "l", liter: "l", litres: "l", liters: "l", litr: "l", leter: "l", litar: "l", lter: "l", litter: "l", lt: "l",
  v: "v", volt: "v", volts: "v", mcg: "mcg", iu: "iu",
  ml: "ml", mg: "mg", cl: "cl", w: "w", watt: "w", watts: "w", wat: "w", vat: "w",
  page: "pg", pages: "pg", pg: "pg", pgs: "pg", safhe: "pg", safhay: "pg", safhat: "pg",
  pc: "pc", pcs: "pc", piece: "pc", pieces: "pc", adad: "pc",
  gb: "gb", tb: "tb", mb: "mb", mah: "mah", cc: "cc", m: "m", mm: "mm",
};
for (const [ur, u] of [["گرام", "g"], ["کلو", "kg"], ["لیٹر", "l"], ["ملی", "ml"], ["واٹ", "w"], ["وولٹ", "v"], ["صفحے", "pg"], ["صفحات", "pg"], ["پیج", "pg"], ["عدد", "pc"], ["پیس", "pc"]] as const) UNIT_OF[latin(ur)] = u;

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
/**
 * Well-known brands and what they are, so the kind finds the brand ("biscuit" → Sooper,
 * "شیمپو" → Sunsilk). One way only: "gala" never finds Sooper.
 */
const KIND = `
biscuit: sooper gala marie prince candi tuc rio zeera_plus nankhatai bakeri digestive oreo tiger cocomo chocolicious party slanty
shampoo: sunsilk head_shoulders pantene clear dove herbal_essences tresemme
soap: lux safeguard lifebuoy dettol capri palmolive dove tibet
toothpaste: colgate pepsodent sensodyne close_up closeup medicam aquafresh
detergent: ariel bonus brite express_power
tea: tapal lipton vital supreme danedar
milk: olpers milkpak nesvita nurpur haleeb dayfresh good_milk prema anhaar
oil: dalda habib sufi eva kisan mezan meezan seasons canolive soya_supreme
ghee: dalda habib sufi kisan mezan meezan naz
coke: pepsi sprite fanta 7up seven_up mirinda dew pakola next
juice: nestle_fruita shezan tang frooto slice maaza
chips: lays kurkure super_crisp oye_hoye cheetos pringles wavy
noodles: knorr maggi indomie shan_noodles
spice: shan national mehran ahmed
ketchup: national mitchells
water: nestle_pure_life aquafina nestle_water
chocolate: dairy_milk cadbury kitkat snickers mars perk bounty
diaper: pampers molfix canbebe huggies bona
pads: always butterfly
cigarette: gold_leaf capstan gold_flake dunhill marlboro benson classic morven pine
toilet_cleaner: harpic domex
dishwash: max lemon_max vim joy
sharbat: rooh_afza jam_e_shirin roohafza ~syrup ~syp ~suspension
milk_powder: everyday nido lactogen nesvita anmol
feeder: pigeon
peek_freans: sooper rio peanut_pik chocolicious gluco marie cake_up
lu_biscuits: prince tuc candi wheatable bakeri oreo tiger
nestle: milkpak everyday nido cerelac lactogen pure_life nesvita fruita maggi kitkat
dandruff: head_shoulders clear
paracetamol: panadol calpol febrol tylenol disprol
ibuprofen: brufen advil
co_amoxiclav: augmentin amclav velosef
cadbury: dairy_milk perk bournville
cough: hydryllin benylin tixylix cofcol pulmonol acefyl
fever: panadol calpol febrol disprol
pain: panadol brufen ponstan disprin arinac voren
diarrhea: ors peditral flagyl imodium
constipation: isabgol duphalac lactulose
vomiting: gravinate motilium
acidity: risek gaviscon mucaine nexum omega
allergy: softin rigix avil
vitamin: surbex neurobion cac_1000 cac sangobion becefol
nasal: otrivin
zinc: surbex
effervescent: cac cac_1000
vitamin_b: neurobion becefol
fluticasone: seretide flixotide
baby: johnsons johnson cerelac pampers canbebe molfix gripe_water woodward
amoxicillin: amoxil
omeprazole: risek omega losec
esomeprazole: nexum esso
metronidazole: flagyl
mefenamic: ponstan
metformin: glucophage
clopidogrel: lowplat plavix
diclofenac: voren dicloran
azithromycin: azomax
ciprofloxacin: ciproxin
cetirizine: rigix zyrtec
levocetirizine: xyzal
loratadine: softin
salbutamol: ventolin
cefixime: cefspan
domperidone: motilium
loperamide: imodium
montelukast: myteka
amlodipine: norvasc
losartan: eziday
atorvastatin: lipiget
rosuvastatin: rovista
dexamethasone: dexa decadron
chlorpheniramine: piriton
famotidine: famot
`
  .trim()
  .split("\n")
  .map((l) => l.split(": "));
const KIND_OF = new Map<string, Set<string>>();
/** Kinds that are makers, not things. */
const MAKERS = new Set<string>();
const WEAK_KIND = new Set<string>();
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
for (const [kind, brands] of KIND) {
  const meanings = MEANING.get(kind);
  if (!meanings) continue;
  if (["peek_freans", "lu_biscuits", "nestle"].includes(kind)) meanings.forEach((m) => MAKERS.add(m));
  for (const b0 of brands.split(" ")) {
    // "~": a weak link, below a real brand of that kind ("sharbat" is Rooh Afza before any syrup).
    const key = b0.replace(/^~/, "");
    if (b0.startsWith("~")) meanings.forEach((m) => WEAK_KIND.add(`${m} ${key}`));
    const first = key.split("_")[0];
    const spellings = [...MEANING.keys()].filter((k) => sameMeaning(k, key));
    for (const k of new Set([key, first, ...spellings])) {
      if (!KIND_OF.has(k)) KIND_OF.set(k, new Set());
      for (const m of meanings) KIND_OF.get(k)!.add(m);
    }
  }
}
/** "biscuit" typed, "Sooper" saved: the brand is that kind of thing. */
/** The item's own name already says what it is ("Dalda Ghee"): believe that over the brand. */
const statesKind = (w: string, words: string[]) => {
  const kw = KIND_OF.get(w);
  // A maker's name ("Nestle Nesvita") does not say what the thing is.
  return !!kw && words.some((x) => x !== w && [...(MEANING.get(x) ?? [])].some((m) => kw.has(m) && !MAKERS.has(m)));
};
/** The meanings of a typed word, or of the shop word it is a slip of ("biscut" → biscuit). */
const SLIP = new Map<string, Set<string> | null>();
const meaningOf = (q: string): Set<string> | undefined => {
  const own = MEANING.get(q);
  if (own || q.length < 4) return own;
  if (!SLIP.has(q)) {
    let best: [number, string] = [0, ""];
    for (const k of MEANING.keys()) {
      if (k.includes("_") || Math.abs(k.length - q.length) > 2) continue;
      const sim = wordSimilarity(q, k);
      if (sim > best[0]) best = [sim, k];
    }
    if (SLIP.size > 5000) SLIP.clear();
    SLIP.set(q, best[0] >= 0.9 ? MEANING.get(best[1])! : null);
  }
  return SLIP.get(q) ?? undefined;
};
const isKindOf = (q: string, w: string) => {
  const mq = meaningOf(q);
  const kw = KIND_OF.get(w);
  if (!mq || !kw) return false;
  for (const m of mq) if (kw.has(m)) return true;
  return false;
};

/** Latin letters spelt out in Urdu ("پیناڈول سی ایف" = Panadol CF). */
const LETTER: Record<string, string> = { "اے": "a", "بی": "b", "سی": "c", "ڈی": "d", "ای": "e", "ایف": "f", "جی": "g", "ایچ": "h", "آئی": "i", "جے": "j", "کے": "k", "ایل": "l", "ایم": "m", "این": "n", "او": "o", "پی": "p", "کیو": "q", "آر": "r", "ایس": "s", "ٹی": "t", "یو": "u", "وی": "v", "ڈبلیو": "w", "ایکس": "x", "وائی": "y", "زیڈ": "z" };
/** English digits written in Urdu, read only next to a spelt letter ("وی ایٹ" = V8). */
const DIGIT_SAID: Record<string, string> = { "ون": "1", "ٹو": "2", "تھری": "3", "فور": "4", "فائیو": "5", "سکس": "6", "سیون": "7", "ایٹ": "8", "نائن": "9", "زیرو": "0" };
const SAID = { ...DIGIT_SAID, ...LETTER };
const SAID_KEYS = Object.keys(SAID).sort((a, b) => b.length - a.length).join("|");
const LETTER_RUN = new RegExp(`(?:^|(?<=\\s))(?:${SAID_KEYS})(?:\\s+(?:${SAID_KEYS}))+(?=\\s|$)`, "g");
const spelt = (s: string) =>
  s.replace(LETTER_RUN, (run) => {
    const parts = run.split(/\s+/);
    return parts.some((l) => l in LETTER) ? parts.map((l) => SAID[l as keyof typeof SAID]).join("") : run;
  });

/** The search words of a text, worked out once per text (search runs on every key press). */
const TOKS = new Map<string, readonly string[]>();
const toks = (s0: string): string[] => {
  let v = TOKS.get(s0);
  if (v === undefined) {
    if (TOKS.size > 20000) TOKS.clear();
    v = Object.freeze(toksOf(s0));
    TOKS.set(s0, v);
  }
  return v as string[];
};
const toksOf = (s0: string) => {
  noteUrdu(s0);
  const t = searchTokens(spelt(s0));
  if (!t) return [];
  const ts = t.split("\u0001");
  const out: string[] = [];
  const said = (w: string | undefined) => (w === undefined ? undefined : w in NUM_WORD ? NUM_WORD[w] : isNum(w) ? Number(w) : undefined);
  for (let i = 0; i < ts.length; i++) {
    // A number said in words counts only as a size: "do sau gram", "دس کلو", "ایک سو نوے", "four number",
    // "size char", "lactogen do" (last word). Not "do" or "so" in the middle of words, which are ordinary words too.
    let j = i;
    const half = SAADHE.has(ts[j]) && said(ts[j + 1]) !== undefined ? (j++, 0.5) : 0;
    let n = said(ts[j]);
    if (n !== undefined) j++;
    if (n !== undefined) n += half;
    let scaled = false;
    if (ts[j] in SCALE_WORD && (n !== undefined || ts[j + 1] in UNIT_OF)) {
      n = (n ?? 1) * SCALE_WORD[ts[j++]];
      scaled = true;
      const rest = said(ts[j]);
      if (rest !== undefined && rest < 100) {
        n += rest;
        j++;
      }
    }
    const wordy = scaled || half > 0 || !isNum(ts[i]);
    const last = j === ts.length && i > 0 && !NOT_LAST.has(ts[i]);
    const afterSize = i > 0 && SIZE_WORD.has(ts[i - 1]);
    if (n !== undefined && wordy && (scaled || half > 0 || (ts[j] ?? "") in UNIT_OF || SIZE_WORD.has(ts[j] ?? "") || afterSize || last || (j === i + 1 && ALONE.has(ts[i])))) {
      out.push(String(Math.round(n * 1000) / 1000));
      i = j - 1;
      continue;
    }
    // "olpers pao", "surf aadha": a part of a kilo or litre said alone.
    if (n !== undefined && j === i + 1 && n < 1 && FRACTION.has(ts[i]) && !((ts[j] ?? "") in UNIT_OF)) {
      out.push(String(n), "kg");
      continue;
    }
    out.push(ts[i]);
  }
  return out;
};
/** Small joining words that say nothing about the item ("پانی کی بوتل"). */
const STOP = new Set(["ki", "ka", "ke", "kay", "of", "the", "for", "wala", "wali", "wale", "vala", "vali", "vale"].concat(["کی", "کا", "کے", "والا", "والی", "والے"].map((w) => latin(w))));
const isNum = (t: string) => /^\d+(\.\d+)?$/.test(t);

/** The numbers in a text that are sizes or strengths ("1.5", "500"). */
const SCALE_UP: Record<string, string> = { kg: "g", g: "mg", l: "ml" };
const SCALE_DOWN: Record<string, string> = { g: "kg", mg: "g", ml: "l" };
/** Number words in a size ("ایک لیٹر", "das kilo", "پانچ سو گرام", "پینتالیس واٹ"). */
const NUM_WORD: Record<string, number> = {
  aik: 1, ek: 1, one: 1, half: 0.5, adha: 0.5, aadha: 0.5, adhi: 0.5, aadhi: 0.5, dedh: 1.5, derh: 1.5, dairh: 1.5, darh: 1.5, dhed: 1.5, deidh: 1.5, dhai: 2.5, dhaai: 2.5, sawa: 1.25, quarter: 0.25, pao: 0.25, paao: 0.25,
  do: 2, two: 2, tin: 3, teen: 3, three: 3, char: 4, chaar: 4, four: 4, panch: 5, paanch: 5, five: 5, che: 6, chhe: 6, chay: 6, six: 6, saat: 7, sat: 7, seven: 7,
  aath: 8, ath: 8, eight: 8, nau: 9, nine: 9, das: 10, dus: 10, ten: 10, gyarah: 11, gyara: 11, barah: 12, baara: 12, twelve: 12, terah: 13, chaudah: 14, pandrah: 15,
  solah: 16, satrah: 17, atharah: 18, unees: 19, bees: 20, twenty: 20, pachees: 25, pachis: 25, tees: 30, thirty: 30, chalees: 40, chalis: 40, pachas: 50, pachaas: 50, fifty: 50,
  saath: 60, sattar: 70, pachattar: 75, assi: 80, nabbe: 90, sau: 100, so: 100, hundred: 100,
};
"ایک دو تین چار پانچ چھ سات آٹھ نو دس گیارہ بارہ تیرہ چودہ پندرہ سولہ سترہ اٹھارہ انیس بیس اکیس بائیس تئیس چوبیس پچیس چھبیس ستائیس اٹھائیس انتیس تیس اکتیس بتیس تینتیس چونتیس پینتیس چھتیس سینتیس اڑتیس انتالیس چالیس اکتالیس بیالیس تینتالیس چوالیس پینتالیس چھیالیس سینتالیس اڑتالیس انچاس پچاس اکیاون باون ترپن چون پچپن چھپن ستاون اٹھاون انسٹھ ساٹھ اکسٹھ باسٹھ تریسٹھ چونسٹھ پینسٹھ چھیاسٹھ سڑسٹھ اڑسٹھ انہتر ستر اکہتر بہتر تہتر چوہتر پچھتر چھہتر ستتر اٹھتر اناسی اسی اکیاسی بیاسی تراسی چوراسی پچاسی چھیاسی ستاسی اٹھاسی نواسی نوے اکانوے بانوے ترانوے چورانوے پچانوے چھیانوے ستانوے اٹھانوے ننانوے سو"
  .split(" ")
  .forEach((w, i) => (NUM_WORD[latin(w)] = i + 1)); // "bara" (بارہ) is 12 only before a unit; alone it is "big"
for (const [ur, n] of [["آدھا", 0.5], ["آدھی", 0.5], ["ڈیڑھ", 1.5], ["ڈھائی", 2.5], ["ون", 1], ["ٹو", 2], ["تھری", 3], ["فور", 4], ["فائیو", 5], ["سکس", 6], ["سیون", 7], ["ایٹ", 8], ["نائن", 9], ["سوا", 1.25], ["پاؤ", 0.25], ["پونے", 0.75]] as const) NUM_WORD[latin(ur)] = n;
/** Number words that are never ordinary words, read as a number even alone ("ریسک چالیس" = Risek 40). */
// Not the ones that are also everyday words once written in Latin letters ("bara" big, "sath" with, "anis" a name).
const NOT_ALONE = ["das", "dus", "sau", "so", "bees", "tees", "assi", "ten", "hundred", "saath", "sath", "bara", "sola", "chon", "str", "anis", "noe", "tis", "bis", "sattar"];
/** Number words that are also common words: never read as a number just for being last ("pepsi tin" is a can). */
const NOT_LAST = new Set([...NOT_ALONE, "tin", "no", "so", "for", "sat", "ath", "che", "ek", "aik"]);
const ALONE = new Set(Object.keys(NUM_WORD).filter((w) => NUM_WORD[w] >= 10 && !NOT_ALONE.includes(w) && !NOT_ALONE.includes(latin(w))));
/** Parts of a kilo or litre ("pao", "آدھا"). */
const FRACTION = new Set(Object.keys(NUM_WORD).filter((w) => NUM_WORD[w] < 1));
/** "size 4", "4 number": the number is a size. */
const SIZE_WORD = new Set(["number", "no", "nmbr", "num", "size", "saiz", "stage", "plus", latin("نمبر"), latin("سائز"), latin("پلس"), latin("اسٹیج")]);
/** "saadhe aath sau" = 850. */
const SAADHE = new Set(["saadhe", "sadhe", "sarhe", "saarhe", latin("ساڑھے")]);
/** Words that say how it comes, not what it is: not finding them is no loss ("coke badi bottle"). */
const SOFT = new Set(["bottle", "botal", "pack", "packet", "pkt", "dabba", "machine", "mashin", "hui", "hua", "hue", "plus", "stage", "pcs", "piece", ...["بوتل", "ڈبہ", "مشین", "ہوئی", "ہوا", "پیکٹ"].map((w) => latin(w))]);
/** "sau" / "hazar" after a number word multiply it ("do sau gram" = 200 g). */
const SCALE_WORD: Record<string, number> = { sau: 100, so: 100, hundred: 100, hazar: 1000, hazaar: 1000, thousand: 1000, [latin("سو")]: 100, [latin("ہزار")]: 1000 };

/** The sizes in a text, each with the same size in the next unit up or down ("1g" is also 1000 mg). */
const SIZES = new WeakMap<readonly string[], number[][]>();
const numbersOf = (ts: string[]) => {
  const known = SIZES.get(ts);
  if (known) return known;
  const out: number[][] = [];
  ts.forEach((t, i) => {
    if (!isNum(t)) return;
    const n = Number(t);
    const same = [n];
    const unit = UNIT_OF[ts[i + 1] ?? ""];
    if (unit && SCALE_UP[unit]) same.push(Math.round(n * 1000 * 1000) / 1000);
    if (unit && SCALE_DOWN[unit]) same.push(Math.round((n / 1000) * 1000) / 1000);
    out.push(same);
  });
  if (Object.isFrozen(ts)) SIZES.set(ts, out);
  return out;
};
/** Every size typed is one the text has, in any of its forms ("500mg" fits "Ponstan 500"). */
const sizesFit = (q: number[][], t: number[][]) => {
  const all = t.flat();
  return q.every((same) => same.some((n) => all.includes(n)));
};
/** Or close to it: packs a little under the round size are asked for by it ("ایک کلو" for Tapal 950g). */
const sizesNear = (q: number[][], t: number[][]) => {
  const all = t.flat();
  return q.every((same) => same.some((n) => all.some((m) => m === n || (n >= 100 && Math.abs(m - n) / n <= 0.06))));
};

/** How well one typed word matches one word of the text, 0–1. */
function tokenMatch(q: string, w: string, kinds = true): number {
  if (q === w) return 1;
  if (sameMeaning(q, w)) return 0.99;
  if (kinds && isKindOf(q, w)) return [...(meaningOf(q) ?? [])].some((m) => WEAK_KIND.has(`${m} ${w}`)) ? 0.86 : 0.9;
  // One word of a phrase ("powder" in "washing powder") is a near match, a little below the phrase itself.
  if (w.includes("_") !== q.includes("_")) {
    const [one, phrase] = w.includes("_") ? [q, w] : [w, q];
    const whole = wordSimilarity(one, phrase.replace(/_/g, "")); // "handfree" ~ "hands free"
    if (whole >= 0.84) return whole;
    const part = Math.max(...phrase.split("_").map((x) => (x === one ? 1 : sameMeaning(one, x) ? 0.99 : x.length > 2 ? wordSimilarity(one, x) : 0)));
    if (part >= 0.95) return 0.9 * part;
  }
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
 * "coke 1.5" never picks the 500 ml bottle. Returns 0 or 0.3–0.72.
 */
function looseScore(query: string, text: string, df?: Map<string, number>): number {
  const q = toks(query).filter((x) => !STOP.has(x));
  const t = toks(text);
  if (!q.length || !t.length) return 0;
  const qNums = numbersOf(q);
  const tNums = numbersOf(t);
  if (qNums.length && tNums.length && !sizesNear(qNums, tNums)) return 0;
  const words = q.filter((x) => !isNum(x) && !(x in UNIT_OF));
  const tWords = t.filter((x) => !isNum(x) && !(x in UNIT_OF));
  if (!words.length) return qNums.length && sizesNear(qNums, tNums) ? 0.5 : 0;
  // Two words written as one, either side ("sun silk" / "sunsilk", "life buoy" / "لائف بوائے").
  const tJoined = tWords.map((w, i) => (tWords[i + 1] ? w + tWords[i + 1] : "")).filter(Boolean);
  const kindOk = tWords.map((w) => !KIND_OF.has(w) || !statesKind(w, tWords));
  let bestWord = "";
  const single = (qw: string) => {
    let best = 0;
    for (let k = 0; k < tWords.length; k++) {
      const w = tWords[k];
      const m = tokenMatch(qw, w, kindOk[k]);
      if (m > best) [best, bestWord] = [m, w];
    }
    if (best < 0.97 && qw.length >= (best < 0.84 ? 2 : 6)) for (const w of tJoined) best = Math.max(best, wordSimilarity(qw, w));
    return best;
  };
  // A word most items share ("biscuit", "masala") says less than one only this item has ("sooper").
  const weight = (w: string) => (df ? 1 / Math.log2(1 + (df.get(w) ?? 1)) : 1);
  let matched = 0;
  let sum = 0;
  let found = 0;
  let soft = 0; // soft words not found
  const isSoft = (w: string) => SOFT.has(w) || sameMeaning(w, "big") || sameMeaning(w, "small") || sameMeaning(w, "saada");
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
        if (Math.min(w.length, pair.length) / Math.max(w.length, pair.length) >= 0.7 || soundKey(pair) === soundKey(w)) pairBest = Math.max(pairBest, wordSimilarity(pair, w), w.startsWith(pair) ? 0.95 : 0);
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
    } else if (isSoft(words[i])) soft++;
  }
  const asked = words.length - soft;
  // Most of what was typed must be found; an extra word ("tablet", "sabun") is forgiven.
  if (!matched || matched < Math.ceil(asked * 0.5) || (asked >= 2 && matched < 2 && asked - matched > 1)) return 0;
  const quality = sum / matched;
  const coverage = found / (found + (asked - matched));
  const sizeHit = qNums.length > 0 && sizesFit(qNums, tNums) ? 0.04 : 0;
  // Shops save the brand first: a first word that matches is the stronger clue ("tibet cream" → Tibet Snow).
  const brand = tWords[0] && tokenMatch(words[0], tWords[0], false) >= 0.9 ? 0.02 : 0;
  // A short text that is all matched ranks above a long one ("lux soap" → "Lux Soap", not "Lux Shampoo").
  const extra = Math.max(0, tWords.length - matched) * 0.01 + (asked - matched) * 0.03 + soft * 0.015;
  return Math.max(0.3, Math.min(0.72, 0.5 + 0.12 * ((quality - 0.84) / 0.16) + 0.08 * coverage + sizeHit + brand - extra - (qNums.length && !tNums.length ? 0.03 : 0)));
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
    if (tNums.length && !sizesNear(qNums, tNums)) return 0;
  }
  const words = t.split(/[\s\-/.,()]+/).filter(Boolean);
  const qWords = q.split(" ").filter(Boolean);
  // "salt" typed is not the start of "salted": both are shop words with their own meaning.
  const clash = qWords.some((qw) => MEANING.has(qw) && !words.includes(qw) && words.some((w) => w.startsWith(qw) && MEANING.has(w) && !sameMeaning(qw, w)));
  if (!clash) {
    if (t.startsWith(q)) return 0.95;
    if (qWords.every((qw) => words.some((w) => w.startsWith(qw)))) return 0.9;
    if (t.includes(q)) return 0.85;
  }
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
  scored.sort((a, b) => b.s - a.s || a.i - b.i);
  // "bara", "chota", "saada": among the close matches, the biggest, the smallest, the plainest.
  const qt = toks(q);
  const want = qt.some((w) => sameMeaning(w, "big")) ? "big" : qt.some((w) => sameMeaning(w, "small")) ? "small" : qt.some((w) => sameMeaning(w, "saada")) ? "plain" : "";
  if (want && scored.length > 1) {
    const close = scored.filter((r) => r.s >= scored[0].s - 0.04);
    const plainKey = (t: string) => {
      const ws = toks(t).filter((w) => !isNum(w) && !(w in UNIT_OF));
      return (ws.some((w) => sameMeaning(w, "saada")) ? 100 : 0) - ws.length;
    };
    const key = (r: { x: T }) => (want === "plain" ? plainKey(text(r.x)) : sizeOf(text(r.x)));
    // Items with no size written stay after the ones that have one.
    const sized = (r: { x: T }) => (want === "plain" || sizeOf(text(r.x)) > 0 ? 0 : 1);
    close.sort((a, b) => sized(a) - sized(b) || (want === "small" ? key(a) - key(b) : key(b) - key(a)) || b.s - a.s || a.i - b.i);
    return [...close, ...scored.slice(close.length)].map((r) => r.x);
  }
  return scored.map((r) => r.x);
}

/** An item's size in grams or millilitres ("Tapal 950g" = 950, "Olpers 1Ltr" = 1000); unknown sizes sort as middling. */
function sizeOf(text: string): number {
  const t = toks(text);
  for (let i = 0; i < t.length; i++) {
    if (!isNum(t[i])) continue;
    const unit = UNIT_OF[t[i + 1] ?? ""];
    return Number(t[i]) * (unit === "kg" || unit === "l" ? 1000 : 1);
  }
  return 0;
}

/** A phone number typed in a search box (3+ digits) found in a saved number. */
export function phoneHit(phone: string | undefined, query: string): boolean {
  const d = fold(query).replace(/\D/g, "");
  return d.length >= 3 && (phone ?? "").replace(/\D/g, "").includes(d);
}
