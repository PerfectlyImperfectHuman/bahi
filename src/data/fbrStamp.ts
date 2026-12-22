/**
 * Puts FBR's fiscal invoice number on a bill's entries. A system action (no
 * staff permission needed): it changes no money, only records FBR's answer.
 */
import { db } from "./schema";
import { asRec, nowIso, putRecord, writeTx } from "./core";

export async function stampFbrNumber(receiptNo: string, fbrNo: string): Promise<void> {
  await writeTx(["transactions"], async () => {
    const rows = await db.transactions.where("receiptNo").equals(receiptNo).toArray();
    for (const t of rows) {
      if (t.type !== "sale" && t.type !== "credit" && t.type !== "return") continue;
      if (t.fbrNo === fbrNo) continue;
      await putRecord("transactions", asRec({ ...t, fbrNo, updatedAt: nowIso() }));
    }
  });
}
