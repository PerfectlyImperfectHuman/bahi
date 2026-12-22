/**
 * bills.ts — bills as a whole: the entries that make one bill (the sale or
 * udhar entry, and the part paid on it), undoing a bill, and how much of a
 * bill has already been brought back.
 */
import { requirePerm } from "./actor";
import type { Transaction, TxnItem } from "@/types";
import { customerBalanceOf } from "./ledger";
import { db } from "./schema";
import { writeTx, deleteRecord, asRec, ValidationError, addTrash } from "./core";

/** Entries with product lines a customer was billed for, or goods brought back. */
export const isBill = (t: Transaction) => (t.type === "sale" || t.type === "credit" || t.type === "return") && !!t.items?.length && !t.opening;

/** Every entry saved as part of this bill (the bill itself and the part paid on it). */
export async function billEntries(receiptNo: string): Promise<Transaction[]> {
  if (!receiptNo) return [];
  const direct = await db.transactions.where("receiptNo").equals(receiptNo).toArray();
  // Older "paid on bill" payments carry the number only in their note (bills made before the number was saved on them).
  const main = direct.find((t) => t.items?.length);
  const legacy =
    main && main.customerId && !direct.some((t) => t.type === "payment")
      ? (await db.transactions.where("customerId").equals(main.customerId).toArray()).filter(
          (t) => t.type === "payment" && !t.receiptNo && !!t.description && t.description.endsWith(" " + receiptNo),
        )
      : [];
  return [...direct, ...legacy];
}

/** One kind of line on a bill: the item, or the item in a pack ("Tea#Carton"). */
export const lineKey = (i: Pick<TxnItem, "productId" | "pack">) => (i.pack ? `${i.productId}#${i.pack}` : i.productId);

/** Quantity already brought back per product line of a bill (keyed by lineKey). */
export async function returnedQty(receiptNo: string): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!receiptNo) return out;
  const rets = await db.transactions.filter((t) => t.type === "return" && t.returnOf === receiptNo).toArray();
  for (const r of rets) for (const i of r.items ?? []) out.set(lineKey(i), Math.round(((out.get(lineKey(i)) ?? 0) + i.qty) * 1000) / 1000);
  return out;
}

/**
 * Undo a whole bill: its entries go to the Recycle bin together (stock and
 * the khata go back), so restoring brings the whole bill back. A bill that
 * has had goods returned can't be undone; undo the returns first.
 */
export async function deleteBill(receiptNo: string): Promise<number> {
  requirePerm("delete");
  let n = 0;
  await writeTx(["transactions", "trash"], async () => {
    const entries = await billEntries(receiptNo);
    if (!entries.length) throw new ValidationError("Bill not found", "err_not_found");
    const isReturn = entries.some((t) => t.type === "return");
    if (!isReturn && (await db.transactions.filter((t) => t.type === "return" && t.returnOf === receiptNo).count()))
      throw new ValidationError("This bill has returns", "err_bill_has_returns");
    const main = entries.find((t) => t.items?.length) ?? entries[0];
    await addTrash(
      "transaction",
      `${isReturn ? "Return" : "Bill"} ${receiptNo} ${main.amount}`,
      entries.map((t) => ({ table: "transactions", data: asRec(t) })),
    );
    for (const t of entries) await deleteRecord("transactions", t.id);
    n = entries.length;
  });
  return n;
}

/** A customer's khata balance right after the entries saved at `at` (for reprinting an old bill). */
export async function balanceAt(customerId: string, at: string): Promise<number> {
  const list = await db.transactions.where("customerId").equals(customerId).toArray();
  return customerBalanceOf(list.filter((t) => t.date <= at));
}

/**
 * Goods brought back against a bill can't be more than what is still left
 * on it (sold, minus what earlier returns already took back).
 */
export async function checkReturn(returnOf: string, items: TxnItem[]): Promise<void> {
  const bill = (await db.transactions.filter((t) => t.receiptNo === returnOf && (t.type === "sale" || t.type === "credit")).toArray())[0];
  if (!bill) throw new ValidationError("Bill not found", "err_not_found");
  const sold = new Map<string, number>();
  for (const i of bill.items ?? []) sold.set(lineKey(i), (sold.get(lineKey(i)) ?? 0) + i.qty);
  const back = await returnedQty(returnOf);
  const asked = new Map<string, { qty: number; name: string }>();
  for (const i of items) {
    const a = asked.get(lineKey(i));
    asked.set(lineKey(i), { qty: (a?.qty ?? 0) + i.qty, name: i.name });
  }
  for (const [id, a] of asked) {
    const left = Math.round(((sold.get(id) ?? 0) - (back.get(id) ?? 0)) * 1000) / 1000;
    if (a.qty > left + 1e-9) throw new ValidationError(`Too many ${a.name}`, "err_return_too_many", { name: a.name, n: Math.max(0, left), no: returnOf });
  }
}
