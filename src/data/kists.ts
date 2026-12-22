/**
 * kists.ts — installment (kist) plans.
 */
import { settlePromises } from "./promises";
import { requirePerm } from "./actor";
import type { KistFrequency, KistInstallment, KistPlan } from "@/types";
import { addMonthsClamped } from "@/lib/utils";
import { db } from "./schema";
import {
  writeTx,
  putRecord,
  deleteRecord,
  asRec,
  nowIso,
  requireAmount,
  validIso,
  ValidationError,
  addTrash,
  stripUndefined,
} from "./core";
import { buildTransaction } from "./transactions";

// ── Kist / installment plans ─────────────────────────────────────────────────

/**
 * Split `total` into `count` installments. All but the last are equal; the last
 * absorbs the remainder, so the sum is always exactly `total` and no
 * installment is ever zero or negative.
 */
export function splitInstallments(total: number, count: number): number[] {
  const totalCents = Math.round(total * 100);
  if (count < 1 || totalCents < count) throw new ValidationError("Amount too small for that many installments", "err_kist_small");
  const wholeRupees = totalCents % 100 === 0 && totalCents / 100 >= count;
  const unit = wholeRupees ? 100 : 1;
  const base = Math.floor(totalCents / unit / count) * unit;
  const amounts = Array.from({ length: count }, () => base);
  amounts[count - 1] = totalCents - base * (count - 1);
  return amounts.map((c) => c / 100);
}

export function kistDueDates(startIso: string, frequency: KistFrequency, count: number): string[] {
  const start = new Date(startIso);
  return Array.from({ length: count }, (_, i) => {
    let due: Date;
    if (frequency === "monthly") due = addMonthsClamped(start, i);
    else {
      due = new Date(start.getTime());
      due.setDate(due.getDate() + i * (frequency === "weekly" ? 7 : 14));
    }
    return due.toISOString();
  });
}

export interface NewKistInput {
  customerId: string;
  totalAmount: number;
  totalInstallments: number;
  frequency: KistFrequency;
  startDate: string;
  description: string;
  /** Also record the total as new udhar (item sold on installments). */
  addAsCredit?: boolean;
}

export async function addKistPlan(input: NewKistInput): Promise<KistPlan> {
  const total = requireAmount(input.totalAmount, "Total amount");
  const count = Math.floor(Number(input.totalInstallments));
  if (!Number.isFinite(count) || count < 2 || count > 120)
    throw new ValidationError("Installments must be between 2 and 120", "err_kist_count");
  const amounts = splitInstallments(total, count);
  const dues = kistDueDates(validIso(input.startDate), input.frequency, count);
  const now = nowIso();
  const planId = crypto.randomUUID();
  const plan: KistPlan = {
    id: planId,
    customerId: input.customerId,
    totalAmount: total,
    installmentAmount: amounts[0],
    totalInstallments: count,
    paidInstallments: 0,
    frequency: input.frequency,
    startDate: validIso(input.startDate),
    description: (input.description ?? "").trim(),
    status: "active",
    createdAt: now,
    updatedAt: now,
  };
  await writeTx(["kists", "kistInstallments", "transactions", "customers"], async () => {
    if (!(await db.customers.get(input.customerId))) throw new ValidationError("Customer not found", "err_not_found");
    await putRecord("kists", asRec(plan));
    for (let i = 0; i < count; i++) {
      await putRecord(
        "kistInstallments",
        asRec({
          id: crypto.randomUUID(),
          kistPlanId: planId,
          customerId: input.customerId,
          installmentNumber: i + 1,
          dueDate: dues[i],
          amount: amounts[i],
          isPaid: false,
          createdAt: now,
          updatedAt: now,
        } satisfies KistInstallment),
      );
    }
    if (input.addAsCredit) {
      const credit = buildTransaction({
        type: "credit",
        customerId: input.customerId,
        amount: total,
        description: `Kist: ${plan.description || "installment plan"}`,
        // The goods were given today; the first due date may be weeks ahead.
      });
      await putRecord("transactions", asRec(credit));
    }
  });
  return plan;
}

export async function recomputeKistProgress(planId: string): Promise<void> {
  const plan = await db.kists.get(planId);
  if (!plan) return;
  const insts = await db.kistInstallments.where("kistPlanId").equals(planId).toArray();
  const paid = insts.filter((i) => i.isPaid).length;
  const status = plan.status === "cancelled" ? "cancelled" : paid >= plan.totalInstallments ? "completed" : "active";
  if (paid !== plan.paidInstallments || status !== plan.status) {
    await putRecord("kists", asRec({ ...plan, paidInstallments: paid, status, updatedAt: nowIso() }));
  }
}

/**
 * Mark an installment paid: records a payment in the customer's ledger.
 * Returns the payment's id (so the screen can offer Undo), or null if it was already paid.
 */
export async function markInstallmentPaid(installmentId: string): Promise<string | null> {
  return writeTx(["kistInstallments", "kists", "transactions", "customers", "suppliers"], async () => {
    const inst = await db.kistInstallments.get(installmentId);
    if (!inst || inst.isPaid) return null;
    const payment = buildTransaction({
      type: "payment",
      customerId: inst.customerId,
      amount: inst.amount,
      description: `Kist payment #${inst.installmentNumber}`,
    });
    await putRecord("transactions", asRec(payment));
    await settlePromises([payment]);
    await putRecord(
      "kistInstallments",
      asRec({ ...inst, isPaid: true, paidDate: payment.date, transactionId: payment.id, updatedAt: nowIso() }),
    );
    await recomputeKistProgress(inst.kistPlanId);
    return payment.id;
  });
}

/**
 * Undo a "mark paid" tapped by mistake: removes that payment and marks the
 * installment unpaid again. Does nothing if the installment changed since.
 */
export async function undoInstallmentPaid(installmentId: string, transactionId: string): Promise<void> {
  await writeTx(["kistInstallments", "kists", "transactions", "customers"], async () => {
    const inst = await db.kistInstallments.get(installmentId);
    if (!inst || !inst.isPaid || inst.transactionId !== transactionId) return;
    await deleteRecord("transactions", transactionId);
    await putRecord(
      "kistInstallments",
      asRec(stripUndefined({ ...inst, isPaid: false, paidDate: undefined, transactionId: undefined, updatedAt: nowIso() })),
    );
    await recomputeKistProgress(inst.kistPlanId);
  });
}

/** Delete a plan and its schedule (to Recycle Bin). Recorded payments stay. */
export async function deleteKistPlan(planId: string): Promise<void> {
  requirePerm("delete");
  await writeTx(["kists", "kistInstallments", "trash"], async () => {
    const plan = await db.kists.get(planId);
    if (!plan) return;
    const insts = await db.kistInstallments.where("kistPlanId").equals(planId).toArray();
    await addTrash("kist", plan.description || "Kist plan", [
      { table: "kists", data: asRec(plan) },
      ...insts.map((i) => ({ table: "kistInstallments", data: asRec(i) })),
    ]);
    for (const i of insts) await deleteRecord("kistInstallments", i.id);
    await deleteRecord("kists", planId);
  });
}

export async function getOverdueInstallments(): Promise<KistInstallment[]> {
  const todayEnd = new Date();
  todayEnd.setHours(23, 59, 59, 999);
  const all = await db.kistInstallments.toArray();
  return all.filter((i) => !i.isPaid && new Date(i.dueDate) <= todayEnd);
}

