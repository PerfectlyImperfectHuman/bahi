/**
 * promises.ts — "will pay on …" dates that were kept.
 *
 * A promise date is cleared as soon as it is kept, whatever screen the money
 * came in through (khata, bill, voice, a cleared cheque, a kist): when the
 * dues are paid off, or when a real part (at least half of what was owed) is
 * paid from three days before the promised day on. Otherwise a customer who
 * settled by cheque would later show "Overdue" with a months-old date.
 * Call inside a writeTx that covers transactions, customers and suppliers.
 */
import type { Supplier, Transaction } from "@/types";
import { addDaysLocal, roundMoney, toLocalDateInput } from "@/lib/utils";
import { db } from "./schema";
import { asRec, nowIso, putRecord } from "./core";
import { customerBalanceOf, supplierBalanceOf } from "./ledger";
import { deltaOf } from "./khata";

export async function settlePromises(posted: Transaction[]): Promise<void> {
  const seen = new Set<string>();
  for (const t of posted) {
    const kind = t.customerId ? "c" : t.supplierId ? "s" : null;
    const id = t.customerId || t.supplierId;
    if (!kind || !id || seen.has(id)) continue;
    const paid = -posted.filter((x) => (x.customerId || x.supplierId) === id).reduce((n, x) => n + deltaOf(kind, x), 0);
    if (paid <= 0) continue;
    seen.add(id);
    const person = kind === "c" ? await db.customers.get(id) : await db.suppliers.get(id);
    if (!person?.promiseDate) continue;
    const list = await db.transactions.where(kind === "c" ? "customerId" : "supplierId").equals(id).toArray();
    const balance = kind === "c" ? customerBalanceOf(list) : supplierBalanceOf((person as Supplier).openingBalance ?? 0, list);
    const before = roundMoney(balance + paid);
    const onTime = toLocalDateInput(t.date) >= addDaysLocal(person.promiseDate, -3);
    const kept = balance <= 0 || (onTime && before > 0 && paid >= before / 2);
    if (!kept) continue;
    await putRecord(kind === "c" ? "customers" : "suppliers", asRec({ ...person, promiseDate: "", updatedAt: nowIso() }));
  }
}
