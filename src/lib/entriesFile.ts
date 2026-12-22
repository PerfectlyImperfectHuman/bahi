/**
 * Every khata entry, sale and expense as one spreadsheet (CSV) for the shop's
 * accountant. Pure: no database, easy to test.
 */
import type { Expense, Transaction } from "@/types";
import { cell } from "./itemsFile";
import { roundMoney, toLocalDateInput } from "./utils";

const TYPE: Record<Transaction["type"], string> = {
  sale: "Cash sale",
  credit: "Udhar given",
  payment: "Payment received",
  purchase: "Bought on credit",
  supplier_payment: "Paid to supplier",
  return: "Goods returned",
};

/** One row per entry, oldest first. `names` maps customer/supplier ids to names; `branches` branch ids to names. */
export function entriesCsv(txns: Transaction[], expenses: Expense[], names: Map<string, string>, branches?: Map<string, string>): string {
  const head = ["date", "time", "type", "customer_or_supplier", "amount", "paid_by", "bill_no", "note", ...(branches ? ["branch"] : [])];
  const rows: { at: string; cols: (string | number)[] }[] = [];
  const time = (iso: string) => {
    const d = new Date(iso);
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  };
  const br = (id?: string) => (branches ? [branches.get(id || "main") ?? id ?? ""] : []);
  for (const t of txns) {
    const who = names.get(t.customerId || t.supplierId || "") ?? "";
    rows.push({
      at: t.date,
      cols: [toLocalDateInput(t.date), time(t.date), (t.opening ? "Old balance — " : "") + TYPE[t.type], who, roundMoney(t.amount), t.method || "cash", t.receiptNo ?? "", t.description ?? "", ...br(t.branchId)],
    });
  }
  for (const e of expenses)
    rows.push({ at: e.date, cols: [toLocalDateInput(e.date), time(e.date), `Expense — ${e.category}`, "", roundMoney(e.amount), e.method || "cash", "", e.note ?? "", ...br(e.branchId)] });
  rows.sort((a, b) => a.at.localeCompare(b.at));
  return "\uFEFF" + [head.join(","), ...rows.map((r) => r.cols.map((v) => cell(v)).join(","))].join("\r\n") + "\r\n";
}
