import { byDateAsc, roundMoney } from "@/lib/utils";
import type { TrKey, TrVars } from "@/lib/tr";
import type { Transaction } from "@/types";
import type { PartyKind } from "./PartyFormSheet";

type Tr = (key: TrKey, vars?: TrVars) => string;

export interface RegisterLine {
  t: Transaction;
  /** Adds to the balance (customer udhar / supplier goods). */
  plus: number;
  /** Takes from the balance (payments). */
  minus: number;
  /** Shown but does not change the balance (cash bill to a known customer). */
  info: boolean;
  balance: number;
}

/** Running balance, oldest first. */
export function buildRegister(kind: PartyKind, txns: Transaction[], opening: number): RegisterLine[] {
  let bal = opening;
  return [...txns].sort(byDateAsc).map((t) => {
    let plus = 0;
    let minus = 0;
    let info = false;
    if (kind === "c") {
      if (t.type === "credit") plus = t.amount;
      else if (t.type === "payment" || (t.type === "return" && t.toKhata)) minus = t.amount;
      else info = true;
    } else {
      if (t.type === "purchase") plus = t.amount;
      else if (t.type === "supplier_payment") minus = t.amount;
      else info = true;
    }
    bal = roundMoney(bal + plus - minus);
    return { t, plus, minus, info, balance: bal };
  });
}

/** What a register line is, in words: the note, the bill items, or the kind of entry. */
export function describe(l: RegisterLine, tr: Tr): string {
  const t = l.t;
  if (t.items?.length) {
    const first = t.items[0].name;
    const what = t.items.length > 1 ? tr("bill_n_items", { name: first, n: t.items.length - 1 }) : first;
    return t.type === "return" ? `${tr("txn_return")}: ${what}` : what;
  }
  if (t.description) return t.description;
  switch (t.type) {
    case "credit":
      return tr("udhar");
    case "payment":
      return tr(t.method && t.method !== "cash" ? (t.method === "bank" ? "paid_bank" : t.method === "wallet" ? "paid_wallet" : "paid_cheque") : "payment_cash");
    case "purchase":
      return tr("goods_taken");
    case "supplier_payment":
      return tr("payment_made");
    case "return":
      return tr("txn_return");
    default:
      return tr("cash_bill");
  }
}

