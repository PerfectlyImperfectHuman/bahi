import { describe, it, expect, vi } from "vitest";
import {
  db,
  addExpense,
  updateExpense,
  addTransaction,
  addCustomer,
  addSupplier,
  dayFlows,
  methodTotals,
  dayProfit,
  gallaBook,
  loadGalla,
  setDayCash,
  setDayCount,
  addCashMove,
  updateCashMove,
  deleteCashMove,
  listTrash,
  restoreFromTrash,
  notesTotal,
  notesText,
  parseNotes,
  frequentExpenses,
  exportData,
  parseBackup,
  applyImport,
  summarizeDay,
} from "@/lib/db";
import { sanitizeRecord } from "@/data/sanitize";
import { addDaysLocal, todayLocal } from "@/lib/utils";
import type { CashMove, DayCash, Expense, Transaction } from "@/types";

const last = <T,>(a: T[]): T => a[a.length - 1];
const at = (ymd: string, h = 12) => new Date(`${ymd}T${String(h).padStart(2, "0")}:00:00`).toISOString();
const tx = (type: Transaction["type"], amount: number, ymd: string, extra: Partial<Transaction> = {}) =>
  ({ id: crypto.randomUUID(), type, amount, date: at(ymd), description: "", customerId: "", createdAt: at(ymd), updatedAt: at(ymd), ...extra }) as Transaction;
const ex = (amount: number, ymd: string, extra: Partial<Expense> = {}) =>
  ({ id: crypto.randomUUID(), amount, date: at(ymd), category: "Other", note: "", createdAt: at(ymd), ...extra }) as Expense;
const mv = (direction: "in" | "out", amount: number, ymd: string) =>
  ({ id: crypto.randomUUID(), direction, amount, date: at(ymd), note: "", createdAt: at(ymd) }) as CashMove;
const dc = (id: string, v: Partial<DayCash>) => ({ id, createdAt: at(id), ...v }) as DayCash;

const D1 = "2026-11-01";
const D2 = "2026-11-02";
const D3 = "2026-11-03";

describe("a day's galla", () => {
  it("counts only cash, and cash put in or taken out", () => {
    const txns = [
      tx("sale", 1000, D1),
      tx("sale", 500, D1, { method: "wallet" }),
      tx("payment", 300, D1, { customerId: "c" }),
      tx("payment", 200, D1, { customerId: "c", method: "bank" }),
      tx("payment", 900, D1, { customerId: "c", opening: true }),
      tx("credit", 700, D1, { customerId: "c" }),
      tx("supplier_payment", 400, D1, { supplierId: "s" }),
      tx("supplier_payment", 250, D1, { supplierId: "s", method: "cheque" }),
      tx("return", 30, D1, { customerId: "c" }),
      tx("return", 40, D1, { customerId: "c", toKhata: true }),
      tx("sale", 999, D2),
    ];
    const exps = [ex(100, D1), ex(50, D1, { method: "wallet" })];
    const moves = [mv("in", 200, D1), mv("out", 1000, D1)];
    const f = dayFlows(D1, txns, exps, moves);
    expect(f).toMatchObject({ sales: 1000, received: 300, added: 200, expenses: 100, suppliers: 400, returns: 30, takenOut: 1000 });
    expect(f.cashIn).toBe(1500);
    expect(f.cashOut).toBe(1530);
    expect(summarizeDay(D1, txns, exps).nonCashExpenses).toBe(50);

    const m = methodTotals(D1, txns, exps);
    expect(m.wallet).toEqual({ in: 500, out: 50 });
    expect(m.bank).toEqual({ in: 200, out: 0 });
    expect(m.cheque).toEqual({ in: 0, out: 250 });
  });

  it("works out the day's profit from items with a purchase price", () => {
    const item = (qty: number, unitPrice: number, costPrice: number) => ({ productId: "p", name: "x", qty, unitPrice, costPrice });
    const txns = [
      tx("sale", 300, D1, { items: [item(3, 100, 70)] }),
      tx("credit", 200, D1, { customerId: "c", items: [item(2, 100, 80)] }),
      tx("sale", 150, D1),
      tx("return", 100, D1, { items: [item(1, 100, 70)] }),
      tx("credit", 5000, D1, { customerId: "c", opening: true }),
    ];
    expect(dayProfit(D1, txns)).toEqual({ profit: 90 + 40 - 30, revenue: 400, unknown: 1 });
  });
});

describe("the galla carried day to day", () => {
  it("starts at 0 until an opening or a count is written", () => {
    const book = gallaBook(D1, D2, [tx("sale", 500, D1), tx("sale", 200, D2)], [], [], []);
    expect(book.map((d) => [d.opening, d.openingFrom])).toEqual([
      [0, "none"],
      [0, "none"],
    ]);
  });

  it("carries the close, corrects it with the count, and a typed opening wins", () => {
    const txns = [tx("sale", 1000, D1), tx("sale", 200, D2), tx("sale", 50, D3)];
    const cash = [dc(D1, { opening: 500 }), dc(D2, { counted: 1400, countedExpected: 1500 })];
    const book = gallaBook(D1, D3, txns, [], [], cash);
    expect(book[0]).toMatchObject({ opening: 500, openingFrom: "set", expected: 1500, close: 1500 });
    // Counted 100 short at 1500; a sale of 200 came after the count.
    expect(book[1]).toMatchObject({ opening: 1500, openingFrom: "carried", expected: 1700, diff: -100, close: 1600 });
    expect(book[2]).toMatchObject({ opening: 1600, openingFrom: "carried", expected: 1650 });

    const typed = gallaBook(D1, D3, txns, [], [], [...cash, dc(D3, { opening: 300 })]);
    expect(typed[2]).toMatchObject({ opening: 300, openingFrom: "set", expected: 350 });
  });

  it("a count alone starts the carry; an old count without its expected keeps the counted cash", () => {
    const book = gallaBook(D1, D2, [tx("sale", 800, D1)], [], [], [dc(D1, { counted: 750 })]);
    expect(book[0]).toMatchObject({ opening: 0, openingFrom: "none", diff: -50, close: 750 });
    expect(book[1]).toMatchObject({ opening: 750, openingFrom: "carried" });
  });

  it("cash taken home lowers tomorrow's start", () => {
    const book = gallaBook(D1, D2, [tx("sale", 3000, D1)], [], [mv("out", 2500, D1)], [dc(D1, { opening: 1000 })]);
    expect(book[0].close).toBe(1500);
    expect(book[1].opening).toBe(1500);
  });
});

describe("galla writes", () => {
  it("saves a count with what was expected, and clears it", async () => {
    await setDayCount(D1, 1450, 1500, "1000x1,100x4,coins=50");
    let c = await db.dayCash.get(D1);
    expect(c).toMatchObject({ counted: 1450, countedExpected: 1500, countNotes: "1000x1,100x4,coins=50" });
    expect(c?.countedAt).toBeTruthy();
    expect(sanitizeRecord("dayCash", { ...c } as never)).toMatchObject({ counted: 1450, countedExpected: 1500, countNotes: "1000x1,100x4,coins=50" });
    await setDayCash(D1, "opening", 300);
    await setDayCount(D1, null, 0);
    c = await db.dayCash.get(D1);
    expect(c?.counted).toBeUndefined();
    expect(c?.countedExpected).toBeUndefined();
    expect(c?.opening).toBe(300);
  });

  it("adds, changes, deletes and restores cash moves", async () => {
    const m = await addCashMove({ direction: "out", amount: 2000, note: "Took home", date: at(D1, 21) });
    expect(sanitizeRecord("cashMoves", { ...m } as never)).toMatchObject({ direction: "out", amount: 2000 });
    expect(sanitizeRecord("cashMoves", { ...m, direction: "sideways" } as never)).toBeNull();
    await updateCashMove(m.id, { amount: 1500 });
    expect((await db.cashMoves.get(m.id))?.amount).toBe(1500);
    await expect(addCashMove({ direction: "in", amount: 0, note: "", date: at(D1) })).rejects.toThrow();
    await deleteCashMove(m.id);
    expect(await db.cashMoves.count()).toBe(0);
    const bin = await listTrash();
    expect(bin[0].kind).toBe("cash");
    await restoreFromTrash(bin[0].id);
    expect((await db.cashMoves.get(m.id))?.amount).toBe(1500);
  });

  it("reads the days around a date, carrying the galla", async () => {
    const today = todayLocal();
    const y = addDaysLocal(today, -1);
    await setDayCash(y, "opening", 1000);
    await addTransaction({ type: "sale", amount: 400, date: at(y) });
    await addCashMove({ direction: "out", amount: 300, note: "", date: at(y, 20) });
    await addTransaction({ type: "sale", amount: 100, date: at(today, 9) });
    const g = await loadGalla(today, 5);
    const last = g.book[g.book.length - 1];
    expect(last).toMatchObject({ date: today, opening: 1100, openingFrom: "carried", expected: 1200 });
    expect(g.book).toHaveLength(6);
  });

  it("carries a typed opening from long ago (no count for months)", async () => {
    const today = todayLocal();
    await setDayCash(addDaysLocal(today, -70), "opening", 5000);
    await addTransaction({ type: "sale", amount: 1000, date: at(addDaysLocal(today, -65)) });
    const g = await loadGalla(today);
    const last = g.book[g.book.length - 1];
    expect(last).toMatchObject({ opening: 6000, openingFrom: "carried" });
    expect(g.book).toHaveLength(63);
    expect(g.txns).toHaveLength(0); // only the shown days go back to the screen
  });

  it("a forgotten expense written after the count fixes the difference instead of doubling it", async () => {
    // "3 hours ago" must still be today, whatever time the tests run: pretend it is midday.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(`${todayLocal()}T12:00:00+05:00`));
    try {
      await forgottenExpenseCase();
    } finally {
      vi.useRealTimers();
    }
  });
  async function forgottenExpenseCase() {
    const today = todayLocal();
    await setDayCash(today, "opening", 1000);
    await addTransaction({ type: "sale", amount: 500, date: new Date(Date.now() - 3 * 3600_000).toISOString() });
    // Counted 1200 against 1500 expected: 300 short.
    await setDayCount(today, 1200, 1500);
    let day = last((await loadGalla(today, 1)).book);
    expect(day.diff).toBe(-300);
    expect(day.close).toBe(1200);
    // Remembered a 300 expense from earlier in the day.
    await addExpense({ amount: 300, note: "", category: "Other", date: new Date(Date.now() - 2 * 3600_000).toISOString() });
    day = last((await loadGalla(today, 1)).book);
    expect(day.diff).toBe(0);
    expect(day.close).toBe(1200);
    // A sale after the count still adds to the cash.
    await addTransaction({ type: "sale", amount: 100, date: new Date(Date.now() + 60_000).toISOString() });
    day = last((await loadGalla(today, 1)).book);
    expect(day.diff).toBe(0);
    expect(day.close).toBe(1300);
  }

  it("keeps how an expense was paid; wallet expenses don't leave the galla", async () => {
    const e = await addExpense({ amount: 120, note: "chai", category: "Tea / Food", date: at(D1), method: "wallet" });
    expect(e.method).toBe("wallet");
    const cashOne = await addExpense({ amount: 80, note: "", category: "Other", date: at(D1), method: "cash" });
    expect(cashOne.method).toBeUndefined();
    await updateExpense(e.id, { method: "cash" });
    expect((await db.expenses.get(e.id))?.method).toBeUndefined();
    expect(sanitizeRecord("expenses", { ...e, method: "bank" } as never)?.method).toBe("bank");
  });

  it("suggests expenses written again and again", async () => {
    const now = new Date().toISOString();
    for (let i = 0; i < 3; i++) await addExpense({ amount: 200, note: "Chai", category: "Tea / Food", date: now });
    await addExpense({ amount: 5000, note: "Rent", category: "Rent", date: now });
    const f = await frequentExpenses();
    expect(f).toEqual([{ note: "Chai", category: "Tea / Food", amount: 200, method: undefined }]);
  });

  it("goes into backups and comes back", async () => {
    await addCustomer({ name: "A", phone: "", address: "", notes: "", isActive: true, creditLimit: 0, cnic: "", email: "" });
    await addSupplier({ name: "S", phone: "", address: "", notes: "", isActive: true, openingBalance: 0 } as never);
    await addCashMove({ direction: "in", amount: 500, note: "change", date: at(D1) });
    const json = await exportData();
    expect(JSON.parse(json).data?.cashMoves ?? JSON.parse(json).cashMoves).toHaveLength(1);
    await db.cashMoves.clear();
    const preview = await parseBackup(json);
    await applyImport(preview, "merge");
    expect(await db.cashMoves.count()).toBe(1);
  });
});

describe("counting notes", () => {
  it("adds up notes and coins and reads them back", () => {
    const counts = { 5000: 1, 1000: 2, 100: 3, 10: 4 };
    expect(notesTotal(counts, 35)).toBe(7375);
    const text = notesText(counts, 35);
    expect(text).toBe("5000x1,1000x2,100x3,10x4,coins=35");
    expect(parseNotes(text)).toEqual({ counts, coins: 35 });
    expect(parseNotes("junk,7x3")).toEqual({ counts: {}, coins: 0 });
  });
});
