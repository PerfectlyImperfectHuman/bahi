/**
 * zakat.ts — the Zakat sum for a shop (pure, no data access).
 *
 * Net zakatable wealth = cash + stock at cost + udhar to receive + bank +
 * gold & silver + other − what the shop owes. Zakat is 2.5% of it when it is
 * at least the nisab. Nisab by silver is 52.5 tola (612.36 g), by gold 7.5 tola
 * (87.48 g). Amounts that are not real numbers, or below 0, count as 0.
 */
import { roundMoney } from "@/lib/utils";

export const SILVER_NISAB_TOLA = 52.5;
export const GOLD_NISAB_TOLA = 7.5;
export const TOLA_GRAMS = 11.6638;
export const ZAKAT_RATE = 0.025;

export type NisabBy = "silver" | "gold";

export interface ZakatInput {
  cash: number;
  stock: number;
  receivable: number;
  bank: number;
  gold: number;
  other: number;
  payables: number;
  nisabBy: NisabBy;
  /** Rupees per tola of the metal the nisab is counted by. */
  ratePerTola: number;
}

export interface ZakatResult {
  assets: number;
  payables: number;
  /** Assets − payables, never below 0. */
  net: number;
  /** 0 when the rate is not known yet. */
  nisab: number;
  rateKnown: boolean;
  /** Net wealth is at least the nisab (false while the rate is unknown). */
  above: boolean;
  /** 2.5% of net, rounded up to the whole rupee; 0 below nisab. */
  due: number;
}

const pos = (n: number) => (Number.isFinite(n) && n > 0 ? n : 0);

export function nisabOf(by: NisabBy, ratePerTola: number): number {
  return roundMoney((by === "gold" ? GOLD_NISAB_TOLA : SILVER_NISAB_TOLA) * pos(ratePerTola));
}

export function zakatOf(i: ZakatInput): ZakatResult {
  const assets = roundMoney(pos(i.cash) + pos(i.stock) + pos(i.receivable) + pos(i.bank) + pos(i.gold) + pos(i.other));
  const payables = roundMoney(pos(i.payables));
  const net = Math.max(0, roundMoney(assets - payables));
  const nisab = nisabOf(i.nisabBy, i.ratePerTola);
  const rateKnown = nisab > 0;
  const above = rateKnown && net >= nisab;
  const due = above ? Math.ceil(roundMoney(net * ZAKAT_RATE)) : 0;
  return { assets, payables, net, nisab, rateKnown, above, due };
}
