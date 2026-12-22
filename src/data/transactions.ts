/**
 * transactions.ts — ledger entries (udhar, payments, sales, purchases) and expenses.
 *
 * Entries are effectively append-only facts. Customer/supplier balances and
 * product stock are DERIVED from them (see ledger.ts / inventory.ts), so an
 * entry is saved with a single record write — nothing else has to be kept in
 * step, and nothing can drift out of step.
 */
import { branchStamp } from "./branchState";
import { byStamp, requirePerm } from "./actor";
import type { Expense, Transaction, TransactionType, TxnItem, PaymentMethod } from "@/types";
import { roundMoney, startOfLocalDay, endOfLocalDay, isWithin } from "@/lib/utils";
import { db } from "./schema";
import { cleanSerial, serialStates } from "./batches";
import {
  writeTx,
  putRecord,
  deleteRecord,
  asRec,
  nowIso,
  stripUndefined,
  requireAmount,
  nonNegative,
  roundQty,
  validIso,
  ValidationError,
  addTrash,
} from "./core";
import { recomputeKistProgress } from "./kists";
import { settlePromises } from "./promises";

const CUSTOMER_TYPES: TransactionType[] = ["credit", "payment", "sale", "return"];
const SUPPLIER_TYPES: TransactionType[] = ["purchase", "supplier_payment"];

export const TRANSACTION_LABELS: Record<TransactionType, string> = {
  credit: "Udhar",
  payment: "Payment",
  sale: "Cash sale",
  purchase: "Purchase",
  supplier_payment: "Supplier payment",
  return: "Return",
};

export interface NewTransactionInput {
  type: TransactionType;
  amount: number;
  customerId?: string;
  supplierId?: string;
  description?: string;
  date?: string;
  items?: TxnItem[];
  discount?: number;
  tax?: number;
  receiptNo?: string;
  method?: PaymentMethod;
  /** Old dues brought in when the customer was added (credit only). */
  opening?: boolean;
  /** Return only: refund taken off the customer's khata. */
  toKhata?: boolean;
  /** Return only: receipt number of the original bill. */
  returnOf?: string;
  /** Legacy single-product form (kept for compatibility). */
  productId?: string;
  quantity?: number;
}

function cleanItems(items: TxnItem[] | undefined): TxnItem[] | undefined {
  if (!items || items.length === 0) return undefined;
  const out = items
    .filter((i) => i && i.productId && Number(i.qty) > 0)
    .map((i) =>
      stripUndefined({
        productId: String(i.productId),
        name: String(i.name ?? "").slice(0, 120),
        qty: roundQty(Number(i.qty)),
        unitPrice: nonNegative(i.unitPrice),
        costPrice: nonNegative(i.costPrice),
        unit: i.unit ? String(i.unit) : undefined,
        ...(i.pack && Number(i.perPack) > 0 ? { pack: String(i.pack).slice(0, 30), perPack: roundQty(Number(i.perPack)) } : {}),
        serials: Array.isArray(i.serials) && i.serials.length ? i.serials.map((c) => String(c).trim().slice(0, 40)).filter(Boolean) : undefined,
        batch: i.batch ? String(i.batch).slice(0, 40) : undefined,
        exp: i.exp && /^\d{4}-\d{2}-\d{2}$/.test(i.exp) ? i.exp : undefined,
      }),
    );
  return out.length ? out : undefined;
}

/** Validate input and build the record (pure — no database access). */
export function buildTransaction(input: NewTransactionInput): Transaction {
  const type = input.type;
  if (![...CUSTOMER_TYPES, ...SUPPLIER_TYPES].includes(type))
    throw new ValidationError(`Unknown transaction type "${type}"`);
  const isSupplier = SUPPLIER_TYPES.includes(type);
  const customerId = isSupplier ? "" : (input.customerId ?? "").trim();
  const supplierId = isSupplier ? (input.supplierId ?? "").trim() : undefined;
  if ((type === "credit" || type === "payment") && !customerId)
    throw new ValidationError("Please select a customer", "err_pick_party");
  if (type === "return" && input.toKhata && !customerId)
    throw new ValidationError("Please select a customer", "err_pick_party");
  if (isSupplier && !supplierId) throw new ValidationError("Please select a supplier", "err_pick_party");

  let items = cleanItems(input.items);
  if (!items && input.productId && input.quantity && input.quantity > 0) {
    items = cleanItems([
      {
        productId: input.productId,
        name: "",
        qty: input.quantity,
        unitPrice: roundMoney(input.amount / input.quantity),
        costPrice: 0,
      },
    ]);
  }
  const now = nowIso();
  return stripUndefined({
    id: crypto.randomUUID(),
    type,
    customerId,
    supplierId,
    partyType: isSupplier ? "supplier" : "customer",
    amount: requireAmount(input.amount),
    description: (input.description ?? "").trim().slice(0, 500),
    date: validIso(input.date),
    items,
    discount: input.discount ? nonNegative(input.discount) : undefined,
    tax: input.tax ? nonNegative(input.tax) : undefined,
    receiptNo: input.receiptNo,
    method: input.method && input.method !== "cash" ? input.method : undefined,
    // Old dues (credit) or an old advance (payment) from before Bahi: not today's cash or sales.
    opening: (type === "credit" || type === "payment") && input.opening ? true : undefined,
    toKhata: type === "return" && input.toKhata ? true : undefined,
    returnOf: type === "return" && input.returnOf ? String(input.returnOf).slice(0, 40) : undefined,
    by: byStamp(),
    ...branchStamp(),
    createdAt: now,
    updatedAt: now,
  } as Transaction);
}

/** Record an entry. Stock and balances update automatically (derived). */
export async function addTransaction(input: NewTransactionInput): Promise<Transaction> {
  return (await addTransactions([input]))[0];
}

/**
 * Record several entries all-or-nothing, e.g. an udhar bill and the part paid
 * on it: a crash between the two can never leave only one of them saved.
 */
export async function addTransactions(inputs: NewTransactionInput[]): Promise<Transaction[]> {
  const txns = inputs.map(buildTransaction);
  await writeTx(["transactions", "customers", "suppliers"], async () => {
    // Pro: a phone (IMEI) can be sold only while it is in the shop — another
    // counter may have sold it a minute ago.
    const selling = txns.filter((t) => t.type === "sale" || t.type === "credit").flatMap((t) => (t.items ?? []).flatMap((i) => i.serials ?? []));
    if (selling.length) {
      const states = serialStates(await db.transactions.where("type").anyOf("sale", "credit", "return", "purchase").toArray());
      const gone = selling.map(cleanSerial).find((c) => states.get(c)?.sold);
      if (gone) throw new ValidationError(`${gone} is already sold`, "err_serial_sold", { code: gone });
      if (new Set(selling.map(cleanSerial)).size !== selling.length) throw new ValidationError("The same IMEI is on the bill twice", "err_serial_twice");
    }
    for (const txn of txns) {
      if (txn.customerId && !(await db.customers.get(txn.customerId)))
        throw new ValidationError("Customer not found", "err_not_found");
      if (txn.supplierId && !(await db.suppliers.get(txn.supplierId)))
        throw new ValidationError("Supplier not found", "err_not_found");
      await putRecord("transactions", asRec(txn));
    }
    await settlePromises(txns);
  });
  return txns;
}

/**
 * Edit amount / note / date of an entry WITHOUT product lines. Entries with
 * products must be deleted and re-entered so items, total and stock agree.
 */
export async function updateTransaction(
  id: string,
  updates: { amount?: number; description?: string; date?: string; method?: PaymentMethod },
): Promise<void> {
  requirePerm("edit");
  await writeTx(["transactions", "kistInstallments", "cheques"], async () => {
    const t = await db.transactions.get(id);
    if (!t) throw new ValidationError("Entry not found", "err_not_found");
    const amountChanges = updates.amount !== undefined && roundMoney(updates.amount) !== t.amount;
    if (t.items?.length && amountChanges)
      throw new ValidationError("Entries with products cannot change amount — delete and re-enter", "err_items_amount");
    // A kist or cheque payment must match its installment / cheque amount.
    if (amountChanges && t.type === "payment") {
      const linked =
        (await db.kistInstallments.filter((i) => i.transactionId === id).count()) +
        (await db.cheques.filter((c) => c.clearedTransactionId === id).count());
      if (linked) throw new ValidationError("Linked payments cannot change amount", "err_linked_amount");
    }
    const next: Transaction = {
      ...t,
      amount: updates.amount !== undefined ? requireAmount(updates.amount) : t.amount,
      description:
        updates.description !== undefined ? updates.description.trim().slice(0, 500) : t.description,
      date: updates.date !== undefined ? validIso(updates.date) : t.date,
      updatedAt: nowIso(),
    };
    const changed =
      next.amount !== t.amount || next.description !== t.description || next.date !== t.date || (updates.method !== undefined && (updates.method === "cash" ? !!t.method : updates.method !== t.method));
    if (changed) next.editedAt = next.updatedAt;
    if (updates.method !== undefined) {
      if (updates.method === "cash") delete next.method;
      else next.method = updates.method;
    }
    await putRecord("transactions", asRec(next));
  });
}

/**
 * Delete one entry into the Recycle Bin. Kist installments it paid are
 * reopened, and a cheque whose clearing posted it goes back to "deposited"
 * (restoring the entry restores both).
 */
export async function deleteTransaction(id: string): Promise<void> {
  requirePerm("delete");
  await writeTx(["transactions", "trash", "kistInstallments", "kists", "cheques"], async () => {
    const txn = await db.transactions.get(id);
    if (!txn) return;
    const insts = await db.kistInstallments.filter((i) => i.transactionId === id).toArray();
    const cheques = await db.cheques.filter((c) => c.clearedTransactionId === id).toArray();
    await addTrash(
      "transaction",
      `${TRANSACTION_LABELS[txn.type] ?? txn.type} ${txn.amount}${
        txn.description ? " — " + txn.description.slice(0, 40) : ""
      }`,
      [
        { table: "transactions", data: asRec(txn) },
        // Stored as they were (paid) so a restore marks them paid again.
        ...insts.map((i) => ({ table: "kistInstallments", data: asRec(i) })),
        ...cheques.map((c) => ({ table: "cheques", data: asRec(c) })),
      ],
    );
    await deleteRecord("transactions", id);
    for (const c of cheques) {
      await putRecord(
        "cheques",
        asRec(
          stripUndefined({
            ...c,
            status: "deposited",
            clearedTransactionId: undefined,
            clearedAt: undefined,
            updatedAt: nowIso(),
          }),
        ),
      );
    }
    for (const inst of insts) {
      await putRecord(
        "kistInstallments",
        asRec(
          stripUndefined({
            ...inst,
            isPaid: false,
            paidDate: undefined,
            transactionId: undefined,
            updatedAt: nowIso(),
          }),
        ),
      );
      await recomputeKistProgress(inst.kistPlanId);
    }
  });
}

/** Newest first; ties broken by creation time. */
export function sortNewestFirst(list: Transaction[]): Transaction[] {
  return [...list].sort(
    (a, b) =>
      new Date(b.date).getTime() - new Date(a.date).getTime() ||
      (b.createdAt ?? "").localeCompare(a.createdAt ?? ""),
  );
}

export async function getTransactions(customerId?: string): Promise<Transaction[]> {
  const list = customerId
    ? await db.transactions.where("customerId").equals(customerId).toArray()
    : await db.transactions.toArray();
  return sortNewestFirst(list);
}

export async function getSupplierTransactions(supplierId: string): Promise<Transaction[]> {
  return sortNewestFirst(await db.transactions.where("supplierId").equals(supplierId).toArray());
}

/** This phone's 3-letter tag, so two phones of one shop never make the same bill number. */
function deviceTag(): string {
  let id = "";
  try {
    id = localStorage.getItem("bahi_device_id") ?? "";
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem("bahi_device_id", id);
    }
  } catch {
    id = "x";
  }
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return ((h >>> 0) % 46656).toString(36).toUpperCase().padStart(3, "0");
}

/**
 * The next bill number on this phone: B-K3F-000123. Counts up (easy to say
 * "bill 123"), never repeats: it continues from the highest number this phone
 * has saved, even after the app's storage is cleared, and skips any number
 * already in use.
 */
const issued = new Map<string, number>();
export async function nextReceiptNo(prefix: string): Promise<string> {
  const tag = deviceTag();
  const head = `${prefix}-${tag}-`;
  const key = `bahi:rcpt:${head}`;
  let n = 0;
  try {
    n = Number(localStorage.getItem(key)) || 0;
  } catch {
    /* private mode */
  }
  const last = await db.transactions.where("receiptNo").between(head, head + "\uffff").last();
  const fromDb = last?.receiptNo ? Number(last.receiptNo.slice(head.length)) || 0 : 0;
  n = Math.max(n, fromDb, issued.get(key) ?? 0);
  for (let tries = 0; tries < 50; tries++) {
    n += 1;
    const no = head + String(n).padStart(6, "0");
    issued.set(key, n);
    try {
      localStorage.setItem(key, String(n));
    } catch {
      /* private mode */
    }
    if (!(await db.transactions.where("receiptNo").equals(no).count())) return no;
  }
  return makeReceiptNo(prefix);
}

/** Short random receipt number, e.g. RCP-K3F9Q2 (older bills; fallback). */
export function makeReceiptNo(prefix: string): string {
  const rand = crypto.getRandomValues(new Uint32Array(1))[0].toString(36).toUpperCase();
  return `${prefix}-${Date.now().toString(36).toUpperCase().slice(-4)}${rand.slice(0, 3)}`;
}

// ── Expenses ─────────────────────────────────────────────────────────────────

export const EXPENSE_CATEGORIES = [
  "Rent",
  "Electricity",
  "Salary",
  "Transport",
  "Tea / Food",
  "Repairs",
  "Other",
];

export async function addExpense(e: Omit<Expense, "id" | "createdAt" | "updatedAt">): Promise<Expense> {
  requirePerm("cashOut");
  const now = nowIso();
  const n: Expense = {
    date: validIso(e.date),
    category: (e.category ?? "Other").trim() || "Other",
    amount: requireAmount(e.amount),
    note: (e.note ?? "").trim().slice(0, 300),
    method: e.method === "bank" || e.method === "wallet" ? e.method : undefined,
    id: crypto.randomUUID(),
    by: byStamp(),
    ...branchStamp(),
    createdAt: now,
    updatedAt: now,
  };
  if (!n.method) delete n.method;
  await writeTx(["expenses"], () => putRecord("expenses", asRec(n)));
  return n;
}

export async function updateExpense(
  id: string,
  updates: { amount?: number; note?: string; category?: string; method?: Expense["method"] },
): Promise<void> {
  requirePerm("cashOut");
  await writeTx(["expenses"], async () => {
    const e = await db.expenses.get(id);
    if (!e) throw new ValidationError("Entry not found", "err_not_found");
    const next: Expense = {
      ...e,
      amount: updates.amount !== undefined ? requireAmount(updates.amount) : e.amount,
      note: updates.note !== undefined ? updates.note.trim().slice(0, 300) : e.note,
      category: updates.category !== undefined ? updates.category.trim() || "Other" : e.category,
      updatedAt: nowIso(),
    };
    if (updates.method !== undefined) {
      if (updates.method === "bank" || updates.method === "wallet") next.method = updates.method;
      else delete next.method;
    }
    await putRecord("expenses", asRec(next));
  });
}

export async function deleteExpense(id: string): Promise<void> {
  requirePerm("delete");
  await writeTx(["expenses", "trash"], async () => {
    const e = await db.expenses.get(id);
    if (!e) return;
    await addTrash("expense", `${e.category} ${e.amount}`, [{ table: "expenses", data: asRec(e) }]);
    await deleteRecord("expenses", id);
  });
}

export async function getExpenses(): Promise<Expense[]> {
  const list = await db.expenses.toArray();
  return list.sort((a, b) => b.date.localeCompare(a.date));
}

export async function getExpensesByDate(ymd: string): Promise<Expense[]> {
  const start = startOfLocalDay(ymd);
  const end = endOfLocalDay(ymd);
  const all = await db.expenses.toArray();
  return all.filter((e) => isWithin(e.date, start, end));
}
