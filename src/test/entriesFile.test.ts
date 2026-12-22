import { describe, expect, it } from "vitest";
import { entriesCsv } from "@/lib/entriesFile";
import type { Expense, Transaction } from "@/types";

describe("entries spreadsheet", () => {
  it("lists entries and expenses oldest first, with names and safe cells", () => {
    const txns = [
      { id: "1", type: "credit", customerId: "c1", amount: 500, date: "2026-12-20T07:00:00.000Z", description: "=HYPERLINK(\"x\")", createdAt: "" },
      { id: "2", type: "sale", amount: 1200.5, date: "2026-12-19T05:30:00.000Z", receiptNo: "B-1", method: "wallet", createdAt: "" },
    ] as unknown as Transaction[];
    const exp = [{ id: "e", category: "Tea", amount: 50, note: "chai", date: "2026-12-21T10:00:00.000Z", createdAt: "" }] as unknown as Expense[];
    const csv = entriesCsv(txns, exp, new Map([["c1", "Ali, Khan"]]));
    const lines = csv.replace("\uFEFF", "").trim().split("\r\n");
    expect(lines[0]).toBe("date,time,type,customer_or_supplier,amount,paid_by,bill_no,note");
    expect(lines[1]).toBe("2026-12-19,10:30,Cash sale,,1200.5,wallet,B-1,");
    expect(lines[2]).toContain('Udhar given,"Ali, Khan",500,cash');
    expect(lines[2]).not.toContain(",=HYPERLINK"); // formula cells are neutralised
    expect(lines[3]).toBe("2026-12-21,15:00,Expense — Tea,,50,cash,,chai");
  });
});
