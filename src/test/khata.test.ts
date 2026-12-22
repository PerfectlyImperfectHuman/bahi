import { describe, it, expect } from "vitest";
import {
  db,
  addCustomer,
  addSupplier,
  addTransaction,
  getCustomerBalance,
  getSupplierBalance,
  khataStats,
  daysSince,
  ageBucket,
  mergeParties,
  importParties,
  planPartyImport,
  markReminded,
  remindedToday,
  listTrash,
  restoreFromTrash,
  updateSupplier,
} from "@/lib/db";
import { sanitizeRecord } from "@/data/sanitize";
import { csvToParties, partiesToCsv, udharListText } from "@/lib/partiesFile";
import { parseCsv } from "@/lib/itemsFile";
import { msg, reminderText, reminderTone, entryText } from "@/screens/khata/messages";
import type { Transaction } from "@/types";

const person = (name = "Ali", phone = "") => addCustomer({ name, phone, address: "", notes: "", isActive: true, creditLimit: 0, cnic: "", email: "" });
const tx = (type: Transaction["type"], amount: number, date: string, extra: Partial<Transaction> = {}) =>
  ({ id: crypto.randomUUID(), type, amount, date, description: "", customerId: "c", createdAt: date, updatedAt: date, ...extra }) as Transaction;

describe("how long dues are owed", () => {
  it("pays the oldest udhar first", () => {
    const list = [
      tx("credit", 500, "2026-10-01T10:00:00.000Z"),
      tx("credit", 300, "2026-11-01T10:00:00.000Z"),
      tx("payment", 600, "2026-11-20T10:00:00.000Z"),
      tx("credit", 100, "2026-12-10T10:00:00.000Z"),
    ];
    const s = khataStats("c", list, 0, "", "2026-12-21");
    expect(s.balance).toBe(300);
    // 500 is paid, 100 of the November 300 is paid: 200 of it is still owed.
    expect(s.owedSince).toBe("2026-11-01T10:00:00.000Z");
    expect(s.plus).toBe(900);
    expect(s.minus).toBe(600);
    expect(s.monthPlus).toBe(100);
    expect(s.lastPayment).toBe("2026-11-20T10:00:00.000Z");
    expect(s.lastPaymentAmount).toBe(600);
  });

  it("owes nothing once paid up or in advance", () => {
    const paid = khataStats("c", [tx("credit", 500, "2026-10-01T10:00:00Z"), tx("payment", 500, "2026-10-02T10:00:00Z")], 0, "", "2026-12-21");
    expect(paid.owedSince).toBeNull();
    const advance = khataStats("c", [tx("payment", 200, "2026-10-01T10:00:00Z"), tx("credit", 100, "2026-10-05T10:00:00Z")], 0, "", "2026-12-21");
    expect(advance.balance).toBe(-100);
    expect(advance.owedSince).toBeNull();
  });

  it("counts a khata refund but not a cash sale, and not a return as a payment", () => {
    const s = khataStats(
      "c",
      [
        tx("credit", 400, "2026-12-01T10:00:00Z"),
        tx("sale", 999, "2026-12-02T10:00:00Z"),
        tx("return", 100, "2026-12-03T10:00:00Z", { toKhata: true }),
        tx("return", 50, "2026-12-04T10:00:00Z"),
      ],
      0,
      "",
      "2026-12-21",
    );
    expect(s.balance).toBe(300);
    expect(s.lastPayment).toBeNull();
  });

  it("supplier opening balance is the oldest due", () => {
    const s = khataStats("s", [tx("purchase", 1000, "2026-12-01T10:00:00Z"), tx("supplier_payment", 600, "2026-12-05T10:00:00Z")], 500, "2026-09-01T00:00:00Z", "2026-12-21");
    expect(s.balance).toBe(900);
    expect(s.owedSince).toBe("2026-12-01T10:00:00Z");
    const s2 = khataStats("s", [tx("purchase", 1000, "2026-12-01T10:00:00Z")], 500, "2026-09-01T00:00:00Z", "2026-12-21");
    expect(s2.owedSince).toBe("2026-09-01T00:00:00Z");
  });

  it("counts calendar days and puts them in age groups", () => {
    expect(daysSince("2026-12-21", "2026-12-21")).toBe(0);
    expect(daysSince("2026-11-21", "2026-12-21")).toBe(30);
    expect(daysSince(null, "2026-12-21")).toBe(0);
    expect([0, 30, 31, 60, 61, 90, 91].map(ageBucket)).toEqual([0, 0, 1, 1, 2, 2, 3]);
  });
});

describe("merging two khatas", () => {
  it("moves every entry, then the Recycle bin undoes it", async () => {
    const a = await person("Ali", "03001234567");
    const b = await person("Ali Khan");
    await addTransaction({ type: "credit", customerId: a.id, amount: 300 });
    await addTransaction({ type: "credit", customerId: b.id, amount: 200 });
    await addTransaction({ type: "payment", customerId: a.id, amount: 100 });
    expect(await mergeParties("c", a.id, b.id)).toBe(2);
    expect(await db.customers.get(a.id)).toBeUndefined();
    expect(await getCustomerBalance(b.id)).toBe(400);
    expect((await db.customers.get(b.id))!.phone).toBe("03001234567");
    const bin = (await listTrash()).find((e) => e.label.includes("→"))!;
    await restoreFromTrash(bin.id);
    expect(await getCustomerBalance(a.id)).toBe(200);
    expect(await getCustomerBalance(b.id)).toBe(200);
    expect((await db.customers.get(b.id))!.phone).toBe("");
  });

  it("adds supplier opening balances together", async () => {
    const x = await addSupplier({ name: "Metro", phone: "", address: "", notes: "", isActive: true, openingBalance: 1000 });
    const y = await addSupplier({ name: "Metro Cash", phone: "", address: "", notes: "", isActive: true, openingBalance: 500 });
    await addTransaction({ type: "purchase", supplierId: x.id, amount: 250 });
    await mergeParties("s", x.id, y.id);
    expect(await getSupplierBalance(y.id)).toBe(1750);
  });

  it("refuses to merge someone into themselves", async () => {
    const a = await person();
    await expect(mergeParties("c", a.id, a.id)).rejects.toMatchObject({ key: "err_merge_same" });
  });
});

describe("reminders and pay-by dates", () => {
  it("remembers the last reminder and keeps it through sync", async () => {
    const a = await person();
    await markReminded(a.id);
    const c = (await db.customers.get(a.id))!;
    expect(remindedToday(c)).toBe(true);
    expect(sanitizeRecord("customers", c as never)?.remindedAt).toBe(c.remindedAt);
  });

  it("keeps a supplier's pay-by date", async () => {
    const s = await addSupplier({ name: "Metro", phone: "", address: "", notes: "", isActive: true, openingBalance: 0 });
    await updateSupplier(s.id, { promiseDate: "2026-12-30" });
    const got = (await db.suppliers.get(s.id))!;
    expect(got.promiseDate).toBe("2026-12-30");
    expect(sanitizeRecord("suppliers", got as never)?.promiseDate).toBe("2026-12-30");
  });
});

describe("people from a spreadsheet", () => {
  it("reads common headers, money with commas, and Excel-safe phones", () => {
    const rows = csvToParties(parseCsv('Customer Name,Mobile No,Baqaya,Area\nAli,="03001234567","1,500",Saddar\nBilal,0311 2223334,(200),\n,0300,50,\n'))!;
    expect(rows).toEqual([
      { name: "Ali", phone: "03001234567", balance: 1500, address: "Saddar", notes: "", creditLimit: 0 },
      { name: "Bilal", phone: "0311 2223334", balance: -200, address: "", notes: "", creditLimit: 0 },
    ]);
    expect(csvToParties(parseCsv("Phone\n0300"))).toBeNull();
  });

  it("writes a file it can read back", () => {
    const back = csvToParties(parseCsv(partiesToCsv([{ name: "=Ali", phone: "03001234567", balance: 250.5, address: "A, B", notes: "", creditLimit: 1000 }], true)))!;
    expect(back[0]).toMatchObject({ name: "=Ali", phone: "03001234567", balance: 250.5, address: "A, B", creditLimit: 1000 });
  });

  it("leaves out people already in the khata, and adds the rest with their balances in one go", async () => {
    await person("Ali", "0300-1234567");
    const plan = planPartyImport(
      [
        { name: "Ali K", phone: "+92 300 1234567", balance: 10, address: "", notes: "" },
        { name: "Bilal", phone: "", balance: 500, address: "", notes: "" },
        { name: "bilal", phone: "", balance: 1, address: "", notes: "" },
        { name: "Chand", phone: "", balance: -100, address: "", notes: "" },
      ],
      await db.customers.toArray(),
    );
    expect(plan.add.map((r) => r.name)).toEqual(["Bilal", "Chand"]);
    expect(plan.same).toHaveLength(2);
    await importParties("c", plan.add, "Old balance");
    const all = await db.customers.toArray();
    const bal = async (n: string) => getCustomerBalance(all.find((c) => c.name === n)!.id);
    expect(await bal("Bilal")).toBe(500);
    expect(await bal("Chand")).toBe(-100);
    const opening = await db.transactions.filter((t) => !!t.opening).toArray();
    expect(opening).toHaveLength(2);
    // Old balances are not today's cash.
    const { summarizeDay } = await import("@/lib/db");
    const { todayLocal } = await import("@/lib/utils");
    const day = summarizeDay(todayLocal(), await db.transactions.toArray(), []);
    expect(day.paymentsReceived).toBe(0);
    expect(day.creditGiven).toBe(0);
  });

  it("adds suppliers with an opening balance", async () => {
    await importParties("s", [{ name: "Metro", phone: "", balance: 900, address: "", notes: "" }], "x");
    const s = (await db.suppliers.toArray())[0];
    expect(await getSupplierBalance(s.id)).toBe(900);
  });

  it("makes the udhar list biggest first, without those who owe nothing", () => {
    const text = udharListText("Udhar list", "Total", [
      { name: "A", balance: 100 },
      { name: "B", balance: 0 },
      { name: "C", balance: 300 },
      { name: "D", balance: -50 },
    ]);
    expect(text.split("\n")).toEqual(["*Udhar list*", "", "1. C — Rs. 300", "2. A — Rs. 100", "———", "*Total: Rs. 400*"]);
  });
});

describe("messages", () => {
  it("can be sent in Roman Urdu", () => {
    expect(msg("roman", "msg_total_due", { amount: "Rs. 500" })).toBe("Kul baqaya: Rs. 500");
    const r = reminderText("roman", { shopName: "Madina Store", paymentInfo: "JazzCash 0300" } as never, "Ali", 500, {
      owedSince: "2026-11-01T10:00:00Z",
      lastPayment: { date: "2026-12-01T10:00:00Z", amount: 200 },
    });
    expect(r).toContain("Madina Store par aap ka baqaya Rs. 500 hai");
    expect(r).toContain("se baqaya hai");
    expect(r).toContain("Aakhri adaigi");
    expect(r).toContain("Aap yahan ada kar sakte hain:\nJazzCash 0300");
    expect(entryText("roman", undefined, { type: "payment", amount: 100, date: "2026-12-01T10:00:00Z" }, 0)).toContain("Aap ka khata saaf hai.");
  });
  it("gets firmer, still politely, as dues get old or a promise is broken", () => {
    expect(reminderTone(10, false)).toBe(0);
    expect(reminderTone(10, true)).toBe(1);
    expect(reminderTone(45, false)).toBe(1);
    expect(reminderTone(120, false)).toBe(2);
    expect(reminderText("roman", undefined, "Ali", 500, undefined, 1)).toContain("is hafte");
    expect(reminderText("en", undefined, "Ali", 500, undefined, 2)).toContain("fix a date");
  });
});

describe("changed entries", () => {
  it("marks an entry as changed only when something real changed", async () => {
    const { updateTransaction } = await import("@/lib/db");
    const c = await person("Edit");
    const t = await addTransaction({ type: "credit", amount: 500, customerId: c.id, description: "sugar" });
    expect(t.editedAt).toBeUndefined();
    await updateTransaction(t.id, { description: "sugar" });
    expect((await db.transactions.get(t.id))?.editedAt).toBeUndefined();
    await updateTransaction(t.id, { amount: 600 });
    const after = await db.transactions.get(t.id);
    expect(after?.editedAt).toBeTruthy();
    expect(sanitizeRecord("transactions", { ...after } as never)?.editedAt).toBe(after?.editedAt);
  });
});

import { addCustomer as addC2, addTransaction as addT2, addCheque as addCq, clearCheque as clearCq, db as db2, khataStats as ks2 } from "@/lib/db";
import { addDaysLocal as add2, dateInputToISO as d2iso, todayLocal as today2 } from "@/lib/utils";

describe("promises, ageing, old dues", () => {
  it("a cleared cheque that pays the dues clears the promise date", async () => {
    const c = await addC2({ name: "Promise Pakka", phone: "", address: "", notes: "", cnic: "", email: "", isActive: true, creditLimit: 0 });
    await addT2({ type: "credit", customerId: c.id, amount: 1000 });
    await db2.customers.update(c.id, { promiseDate: add2(today2(), -1) });
    const q = await addCq({ type: "received", chequeNo: "1", bankName: "", amount: 1000, dueDate: today2(), partyId: c.id, partyType: "customer", partyName: c.name, notes: "" } as never);
    await clearCq(q.id);
    expect((await db2.customers.get(c.id))?.promiseDate).toBe("");
  });
  it("a small part-payment long before the day keeps the promise", async () => {
    const c = await addC2({ name: "Promise Later", phone: "", address: "", notes: "", cnic: "", email: "", isActive: true, creditLimit: 0 });
    await addT2({ type: "credit", customerId: c.id, amount: 1000 });
    await db2.customers.update(c.id, { promiseDate: add2(today2(), 20) });
    await addT2({ type: "payment", customerId: c.id, amount: 100 });
    expect((await db2.customers.get(c.id))?.promiseDate).toBe(add2(today2(), 20));
  });
  it("splits what is owed by the age of each udhar", () => {
    const t = (amount: number, daysAgo: number) => ({ id: String(Math.random()), type: "credit", amount, customerId: "x", date: d2iso(add2(today2(), -daysAgo)), createdAt: "" }) as never;
    const st = ks2("c", [t(500, 95), t(20000, 7)]);
    expect(st.lots.map((l) => l.amount)).toEqual([500, 20000]);
  });
  it("old dues from the paper register keep their date", async () => {
    const since = add2(today2(), -120);
    const c = await addC2({ name: "Purana Khata", phone: "", address: "", notes: "", cnic: "", email: "", isActive: true, creditLimit: 0 }, { amount: 5000, description: "Opening", date: d2iso(since) });
    const list = await db2.transactions.where("customerId").equals(c.id).toArray();
    expect(list[0].date.slice(0, 10) <= since).toBe(true);
    expect(ks2("c", list).owedSince).toBe(list[0].date);
  });
});
