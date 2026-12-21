/**
 * Reports as spreadsheets (CSV) for the shop's accountant. Column names are
 * English so any accountant or Excel template can read them; names and notes
 * stay as written (Urdu included: the file starts with a BOM so Excel reads it).
 * Pure functions: no database, easy to test.
 */
import type { Expense, Transaction } from "@/types";
import { profitOf } from "@/data/ledger";
import { cell } from "@/lib/itemsFile";
import { endOfLocalDay, isWithin, startOfLocalDay, toLocalDateInput } from "@/lib/utils";
import { saleWay, type ItemStat, type Range } from "./compute";

const csv = (head: string[], rows: (string | number)[][]) =>
  "\uFEFF" + [head.join(","), ...rows.map((r) => r.map(cell).join(","))].join("\r\n") + "\r\n";

const inRange = (iso: string, r: Range) => isWithin(iso, startOfLocalDay(r.start), endOfLocalDay(r.end));
const hhmm = (iso: string) => {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};
const WAY_NAME = { cash: "Cash", wallet: "JazzCash/Easypaisa", bank: "Bank", cheque: "Cheque", udhar: "Udhar" } as const;

/**
 * Every sale, udhar and return in the range, oldest first. Returns are
 * negative so the Amount column adds up to the period's sales. Profit is
 * blank when a line has no cost price.
 */
export function salesCsv(txns: Transaction[], r: Range, customers: Map<string, string>): string {
  const list = txns
    .filter((t) => (t.type === "sale" || t.type === "credit" || t.type === "return") && !t.opening && inRange(t.date, r))
    .sort((a, b) => a.date.localeCompare(b.date));
  const rows = list.map((t) => {
    const p = profitOf(t);
    const ret = t.type === "return";
    return [
      toLocalDateInput(t.date),
      hhmm(t.date),
      t.receiptNo ?? "",
      ret ? "Return" : t.type === "credit" ? "Udhar" : "Sale",
      t.customerId ? (customers.get(t.customerId) ?? "") : "",
      ret ? (t.toKhata ? "Off khata" : WAY_NAME[saleWay({ ...t, type: "sale" })]) : WAY_NAME[saleWay(t)],
      p.revenue,
      ret ? 0 : (t.discount ?? 0),
      ret ? 0 : (t.tax ?? 0),
      p.known ? p.cost : "",
      p.known ? Math.round((p.revenue - p.cost) * 100) / 100 : "",
      t.items?.length ? t.items.map((i) => `${i.name} x${i.qty}`).join("; ") : t.description || "",
    ];
  });
  return csv(["date", "time", "bill_no", "type", "customer", "paid_by", "amount", "discount", "tax", "cost", "profit", "items_or_note"], rows);
}

/** Every item sold in the range, largest money first. */
export function itemsCsv(rows: ItemStat[]): string {
  return csv(
    ["item", "unit", "qty_sold", "sales", "cost", "profit", "sold_below_cost_by"],
    rows.map((i) => [i.name, i.unit, i.qty, i.revenue, i.profit === null ? "" : i.cost, i.profit ?? "", i.belowCost || ""]),
  );
}

/** Every expense in the range, oldest first. */
export function expensesCsv(expenses: Expense[], r: Range): string {
  const list = expenses.filter((e) => inRange(e.date, r)).sort((a, b) => a.date.localeCompare(b.date));
  return csv(
    ["date", "category", "paid_from", "amount", "note"],
    list.map((e) => [toLocalDateInput(e.date), e.category || "Other", e.method === "wallet" ? "JazzCash/Easypaisa" : e.method === "bank" ? "Bank" : "Galla", e.amount, e.note || ""]),
  );
}
