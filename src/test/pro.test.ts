import { describe, expect, it } from "vitest";
import {
  db,
  addCustomer,
  addTransaction,
  addCheque,
  bounceCheque,
  clearCheque,
  deleteTransaction,
  getCustomerBalance,
  nextChequeNo,
  presentAgain,
  updateCheque,
  ValidationError,
} from "@/lib/db";
import { chequesNeedingAction, planChequeNotices } from "@/lib/reminders";
import { hasFeature, PRO_FEATURES, navFor } from "@/lib/modeConfig";
import type { Cheque } from "@/types";

const at = (ymd: string) => {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(y, m - 1, d, 12).toISOString();
};
const chq = (id: string, ymd: string, extra: Partial<Cheque> = {}): Cheque => ({
  id,
  type: "received",
  partyName: "Ali",
  amount: 1000,
  chequeNo: "100",
  bankName: "HBL",
  chequeDate: at(ymd),
  status: "pending",
  notes: "",
  createdAt: at("2026-01-01"),
  updatedAt: at("2026-01-01"),
  ...extra,
});

describe("Pro gating", () => {
  it("every new tool is Pro only; Simple and Advanced see none", () => {
    for (const f of PRO_FEATURES) {
      expect(hasFeature("pro", f)).toBe(true);
      expect(hasFeature("advanced", f)).toBe(false);
      expect(hasFeature("simple", f)).toBe(false);
    }
  });
  it("Simple keeps its three places", () => {
    expect(navFor("simple").map((n) => n.key)).toEqual(["khata", "day", "more"]);
  });
});

describe("cheque tools", () => {
  const base = async () => {
    const c = await addCustomer({ name: "Bilal", phone: "", address: "", notes: "", isActive: true, creditLimit: 0, cnic: "", email: "" });
    await addTransaction({ type: "credit", customerId: c.id, amount: 5000 });
    const ch = await addCheque({
      type: "received", partyName: c.name, partyId: c.id, partyType: "customer", amount: 5000,
      chequeNo: "0042", bankName: "MCB", chequeDate: new Date().toISOString(), status: "pending", notes: "",
    });
    return { c, ch };
  };

  it("a bounce charge goes on the customer's khata; giving it again reopens it", async () => {
    const { c, ch } = await base();
    await bounceCheque(ch.id, 500);
    expect(await getCustomerBalance(c.id)).toBe(5500);
    const b = (await db.cheques.get(ch.id))!;
    expect(b.status).toBe("bounced");
    expect(b.bounces).toBe(1);
    await presentAgain(ch.id, at("2026-12-30"));
    expect((await db.cheques.get(ch.id))!.status).toBe("pending");
    await bounceCheque(ch.id);
    expect((await db.cheques.get(ch.id))!.bounces).toBe(2);
    expect(await getCustomerBalance(c.id)).toBe(5500);
  });

  it("edits only while not cleared; undoing a clearing puts the balance back", async () => {
    const { c, ch } = await base();
    await updateCheque(ch.id, { amount: 4000, bankName: "UBL" });
    expect((await db.cheques.get(ch.id))!.amount).toBe(4000);
    const txn = await clearCheque(ch.id);
    expect(await getCustomerBalance(c.id)).toBe(1000);
    await expect(updateCheque(ch.id, { amount: 1 })).rejects.toThrow(ValidationError);
    await deleteTransaction(txn!);
    expect(await getCustomerBalance(c.id)).toBe(5000);
    expect((await db.cheques.get(ch.id))!.status).toBe("deposited");
  });

  it("suggests the next number of the shop's own cheque book", () => {
    const list = [
      chq("a", "2026-01-02", { type: "issued", chequeNo: "000123", bankName: "HBL", createdAt: at("2026-01-02") }),
      chq("b", "2026-01-03", { type: "issued", chequeNo: "5550", bankName: "MCB", createdAt: at("2026-01-03") }),
      chq("c", "2026-01-04", { type: "received", chequeNo: "9999", createdAt: at("2026-01-04") }),
    ];
    expect(nextChequeNo(list, "HBL")).toBe("000124");
    expect(nextChequeNo(list)).toBe("5551");
    expect(nextChequeNo(list, "Meezan")).toBe("");
  });
});

describe("cheque reminders", () => {
  it("lists open cheques due within the days asked, late ones first", () => {
    const list = [
      chq("late", "2026-12-20"),
      chq("today", "2026-12-22"),
      chq("soon", "2026-12-23"),
      chq("later", "2026-12-30"),
      chq("done", "2026-12-21", { status: "cleared" }),
    ];
    const due = chequesNeedingAction(list, "2026-12-22", 1);
    expect(due.map((d) => [d.cheque.id, d.days])).toEqual([["late", -2], ["today", 0], ["soon", 1]]);
  });

  it("plans a reminder N days before and on the day, only in the future", () => {
    const now = new Date(2026, 11, 22, 10); // 22 Dec, 10 AM
    const plan = planChequeNotices([chq("x", "2026-12-25"), chq("y", "2026-12-22"), chq("z", "2026-12-23", { type: "issued" })], now, 2, 9, "en");
    const when = plan.map((p) => [p.chequeId, p.at.getDate(), p.at.getHours()]).sort();
    // y: today 9 AM already passed → nothing. z: 21st already passed → only on the day.
    expect(when).toEqual([["x", 23, 9], ["x", 25, 9], ["z", 23, 9]]);
    expect(new Set(plan.map((p) => p.id)).size).toBe(plan.length);
    expect(plan.find((p) => p.chequeId === "z")!.body).toContain("Keep");
  });
});

describe("promise and kist reminders", () => {
  it("rings on the morning of each promise and kist ahead, not for settled or past ones", async () => {
    const { planDueNotices } = await import("@/lib/reminders");
    const now = new Date(2026, 11, 22, 10, 0);
    const plan = planDueNotices(
      [
        { kind: "c", id: "a", name: "Ali", date: "2026-12-24", owed: 1500 },
        { kind: "c", id: "b", name: "Bilal", date: "2026-12-24", owed: 0 },
        { kind: "c", id: "c", name: "Chacha", date: "2026-12-22", owed: 500 },
        { kind: "s", id: "s", name: "Agency", date: "2026-12-23", owed: 9000 },
      ],
      [{ id: "k1", customerId: "a", name: "Ali", dueDate: "2026-12-25", amount: 2000, no: 3 }],
      now,
      9,
      "en",
    );
    expect(plan.map((p) => p.route).sort()).toEqual(["/khata/c/a", "/khata/c/a", "/khata/s/s"]);
    expect(plan.every((p) => p.at.getHours() === 9)).toBe(true);
    expect(plan.find((p) => p.route === "/khata/s/s")!.title).toBe("Pay Agency today");
    expect(new Set(plan.map((p) => p.id)).size).toBe(3);
  });
});
