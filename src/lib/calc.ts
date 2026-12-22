/**
 * The amount box doubles as a calculator: "250+120+80" or "12×45" — the way
 * a shopkeeper adds a few items in their head. No eval(): a tiny parser for
 * + − × ÷ with normal precedence. Anything else → null.
 *
 * It also reads what people actually type:
 *   - Urdu / Arabic digits: "۵۰۰" = 500
 *   - short forms: "5k" = 5,000 · "2.5 lakh" / "2.5L" = 250,000 · "1 cr" · "3 hazar"
 *   - percentages like a calculator: "1200-10%" = 1,080 · "1000+17%" = 1,170
 */
import { latinDigits, parseAmount, roundMoney } from "./utils";

const OPS = /[+\-×÷*/x%]/;
const SCALE: [RegExp, number][] = [
  [/(\d*\.?\d+)\s*(?:crore|cr|karor|کروڑ)/gi, 10_000_000],
  [/(\d*\.?\d+)\s*(?:lakh|lac|lacs|lakhs|l|لاکھ)(?![a-z])/gi, 100_000],
  [/(\d*\.?\d+)\s*(?:k|thousand|hazar|hazaar|ہزار)(?![a-z])/gi, 1_000],
];

/** "5k" → "5000", "۲ لاکھ" → "200000"; anything else unchanged. */
export function expandShort(raw: string): string {
  let s = latinDigits(raw).replace(/,/g, "");
  for (const [re, n] of SCALE) s = s.replace(re, (_m, d: string) => String(Math.round(Number(d) * n * 100) / 100));
  return s;
}

/** While typing: a "k" or "l" right after a number becomes 000 / 00000 ("5k" → "5000"). */
export function typedShort(s: string): string {
  return s.replace(/(\d)\s*[kK]$/, "$1000").replace(/(\d)\s*[lL]$/, "$100000");
}

export function hasOperator(s: string): boolean {
  // a leading minus is not an operation here (amounts are positive)
  return OPS.test(expandShort(s).trim().slice(1));
}

export function evaluate(expr: string): number | null {
  const s = expandShort(expr).replace(/\s+/g, "").replace(/[x*]/g, "×").replace(/\//g, "÷");
  if (!s || s.length > 120) return null;
  const tokens = s.match(/\d*\.?\d+%?|[+\-×÷]/g);
  if (!tokens || tokens.join("") !== s) return null;
  // allow a dangling operator while typing: "250+" reads as 250
  while (tokens.length && /[+\-×÷]/.test(tokens[tokens.length - 1])) tokens.pop();
  if (!tokens.length || /[+\-×÷]/.test(tokens[0])) return null;

  if (tokens[0].endsWith("%")) return null;
  let total = 0;
  let term = Number(tokens[0]);
  let sign = 1;
  for (let i = 1; i < tokens.length; i += 2) {
    const op = tokens[i];
    const raw = tokens[i + 1] ?? "+";
    const pct = raw.endsWith("%");
    let n = Number(pct ? raw.slice(0, -1) : raw);
    if (!Number.isFinite(n) || /^[+\-×÷]$/.test(raw)) return null;
    // Like a shop calculator: "+ 10%" / "− 10%" is a share of everything so far; "× 10%" is a tenth.
    if (pct) n = op === "+" || op === "-" ? ((total + sign * term) * n) / 100 : n / 100;
    if (op === "×") term *= n;
    else if (op === "÷") {
      if (n === 0) return null;
      term /= n;
    } else {
      total += sign * term;
      sign = op === "-" ? -1 : 1;
      term = n;
    }
  }
  total += sign * term;
  return Number.isFinite(total) ? roundMoney(total) : null;
}

/** The amount a field holds: a plain number or the result of its sum. */
export function amountOf(raw: string): number | null {
  if (!hasOperator(raw)) return parseAmount(expandShort(raw));
  const v = evaluate(raw);
  return v === null ? null : parseAmount(String(v));
}
