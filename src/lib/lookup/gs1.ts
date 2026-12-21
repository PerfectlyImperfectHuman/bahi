/**
 * What a barcode number itself tells us, before any database is asked.
 *
 * The first digits of an EAN-13 are the GS1 member organisation that issued
 * it — roughly the country where the brand registered the code (896 =
 * Pakistan). Codes starting 02 or 20–29 are never in any database: they are
 * printed by the shop's own weighing scale or label printer.
 */
import { gs1CheckDigitOk } from "@/lib/scan";

/** Barcode as stored: digits only, UPC-A (12) widened to EAN-13 so both spellings match. */
export function normalizeCode(raw: string): string {
  const c = raw.trim().replace(/\s+/g, "");
  if (/^\d{12}$/.test(c)) return "0" + c;
  return c;
}

/** All spellings a database may have used for the same product. */
export function codeVariants(raw: string): string[] {
  const c = raw.trim();
  const out = new Set([c]);
  if (/^\d{12}$/.test(c)) out.add("0" + c);
  if (/^0\d{12}$/.test(c)) out.add(c.slice(1));
  return [...out];
}

/** True for codes worth looking up in product databases. */
export function isLookupable(code: string): boolean {
  const c = normalizeCode(code);
  if (!/^\d{8}$|^\d{13,14}$/.test(c)) return false;
  if (isInStoreCode(c)) return false;
  return gs1CheckDigitOk(c);
}

/** Shop-printed codes (weighing scales, own labels): no database knows them. */
export function isInStoreCode(code: string): boolean {
  const c = normalizeCode(code);
  if (c.length !== 13) return false;
  return /^(02|2[0-9])/.test(c);
}

// Ordered from the most specific prefix to the least.
const ORIGINS: [RegExp, string, string][] = [
  [/^896/, "Pakistan", "پاکستان"],
  [/^890/, "India", "بھارت"],
  [/^(69\d)/, "China", "چین"],
  [/^628/, "Saudi Arabia", "سعودی عرب"],
  [/^629/, "UAE", "متحدہ عرب امارات"],
  [/^626/, "Iran", "ایران"],
  [/^627/, "Kuwait", "کویت"],
  [/^622/, "Egypt", "مصر"],
  [/^86[89]/, "Turkey", "ترکی"],
  [/^489/, "Hong Kong", "ہانگ کانگ"],
  [/^471/, "Taiwan", "تائیوان"],
  [/^955/, "Malaysia", "ملائیشیا"],
  [/^899/, "Indonesia", "انڈونیشیا"],
  [/^885/, "Thailand", "تھائی لینڈ"],
  [/^893/, "Vietnam", "ویتنام"],
  [/^888/, "Singapore", "سنگاپور"],
  [/^880/, "South Korea", "جنوبی کوریا"],
  [/^(45|49)/, "Japan", "جاپان"],
  [/^(93|94)/, "Australia / New Zealand", "آسٹریلیا / نیوزی لینڈ"],
  [/^50/, "United Kingdom", "برطانیہ"],
  [/^(40|41|42|43|44)/, "Germany", "جرمنی"],
  [/^(3[0-7])/, "France", "فرانس"],
  [/^(80|81|82|83)/, "Italy", "اٹلی"],
  [/^(84)/, "Spain", "اسپین"],
  [/^87/, "Netherlands", "نیدرلینڈز"],
  [/^(54)/, "Belgium / Luxembourg", "بیلجیم"],
  [/^76/, "Switzerland", "سوئٹزرلینڈ"],
  [/^73/, "Sweden", "سویڈن"],
  [/^57/, "Denmark", "ڈنمارک"],
  [/^(46)/, "Russia", "روس"],
  [/^(0[0-1]|0[6-9]|1[0-3])/, "USA / Canada", "امریکہ / کینیڈا"],
];

/** "Pakistan" for 896…, or null when the prefix says nothing useful. */
export function originOf(code: string, lang: "en" | "ur"): string | null {
  const c = normalizeCode(code);
  if (c.length !== 13 || isInStoreCode(c)) return null;
  for (const [re, en, ur] of ORIGINS) if (re.test(c)) return lang === "ur" ? ur : en;
  return null;
}
