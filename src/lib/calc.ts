/**
 * The amount box doubles as a calculator: "250+120+80" or "12×45" — the way
 * a shopkeeper adds a few items in their head. No eval(): a tiny parser for
 * + − × ÷ with normal precedence. Anything else → null.
 */
import { parseAmount, roundMoney } from "./utils";

const OPS = /[+\-×÷*/x]/;

export function hasOperator(s: string): boolean {
  // a leading minus is not an operation here (amounts are positive)
  return OPS.test(s.replace(/,/g, "").trim().slice(1));
}

export function evaluate(expr: string): number | null {
  const s = expr.replace(/,/g, "").replace(/\s+/g, "").replace(/[x*]/g, "×").replace(/\//g, "÷");
  if (!s || s.length > 120) return null;
  const tokens = s.match(/\d*\.?\d+|[+\-×÷]/g);
  if (!tokens || tokens.join("") !== s) return null;
  // allow a dangling operator while typing: "250+" reads as 250
  while (tokens.length && /[+\-×÷]/.test(tokens[tokens.length - 1])) tokens.pop();
  if (!tokens.length || /[+\-×÷]/.test(tokens[0])) return null;

  let total = 0;
  let term = Number(tokens[0]);
  let sign = 1;
  for (let i = 1; i < tokens.length; i += 2) {
    const op = tokens[i];
    const n = Number(tokens[i + 1]);
    if (!Number.isFinite(n) || /[+\-×÷]/.test(tokens[i + 1] ?? "+")) return null;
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
  if (!hasOperator(raw)) return parseAmount(raw);
  const v = evaluate(raw);
  return v === null ? null : parseAmount(String(v));
}
