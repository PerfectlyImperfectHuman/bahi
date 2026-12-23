import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { toast } from "sonner";
import { Plus, Trash2 } from "lucide-react";
import { addKistPlan, db, deleteKistPlan, markInstallmentPaid, undoInstallmentPaid } from "@/lib/db";
import { useTr } from "@/lib/tr";
import { amountOf } from "@/lib/calc";
import { useBusy } from "@/hooks/useBusy";
import { useToday } from "@/hooks/useToday";
import { useLanguage } from "@/contexts/LanguageContext";
import { cn, dateInputToISO, formatCurrency, toLocalDateInput } from "@/lib/utils";
import { Sheet } from "@/ui/Sheet";
import { Button } from "@/ui/Button";
import { AmountField } from "@/ui/AmountField";
import { inputClass } from "@/ui/Field";
import { Segmented } from "@/ui/Segmented";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { dayHeader } from "../shared";
import type { KistFrequency } from "@/types";

/** Installment plans (Pro): progress, the next due kist, mark paid. */
/**
 * Kist plans for one customer. Shows nothing at all while there are none; a new
 * plan starts from the "Kist" button on the party page (addOpen).
 */
export function KistSection({
  customerId,
  customerName,
  addOpen,
  onAddOpenChange,
}: {
  customerId: string;
  customerName: string;
  addOpen: boolean;
  onAddOpenChange: (open: boolean) => void;
}) {
  const tr = useTr();
  const { lang } = useLanguage();
  const today = useToday();
  const [busy, run] = useBusy();
  const adding = addOpen;
  const setAdding = onAddOpenChange;
  const [removing, setRemoving] = useState<string | null>(null);

  const data = useLiveQuery(async () => {
    const plans = await db.kists.where("customerId").equals(customerId).toArray();
    const insts = await db.kistInstallments.where("customerId").equals(customerId).toArray();
    return plans
      .filter((p) => p.status !== "cancelled")
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((p) => ({
        plan: p,
        insts: insts.filter((i) => i.kistPlanId === p.id).sort((a, b) => a.installmentNumber - b.installmentNumber),
      }));
  }, [customerId]);

  if (!data) return null;
  if (data.length === 0) {
    return <NewKistSheet open={adding} onClose={() => setAdding(false)} customerId={customerId} customerName={customerName} />;
  }

  return (
    <section className="mt-5">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-sm font-semibold text-muted-foreground">{tr("kist_plans")}</h2>
        <Button size="sm" variant="ghost" icon={<Plus className="h-4 w-4" />} onClick={() => setAdding(true)}>
          {tr("kist_new")}
        </Button>
      </div>
      {(
        <div className="space-y-3">
          {data.map(({ plan, insts }) => {
            const next = insts.find((i) => !i.isPaid);
            const nextYmd = next ? toLocalDateInput(next.dueDate) : "";
            const late = next && nextYmd < today;
            return (
              <div key={plan.id} className="rounded-2xl border border-border bg-card p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{plan.description || tr("kist_plan")}</p>
                    <p className="num text-sm text-muted-foreground" dir="ltr">
                      {plan.paidInstallments}/{plan.totalInstallments} · {formatCurrency(plan.totalAmount)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setRemoving(plan.id)}
                    aria-label={tr("delete")}
                    className="-me-2 grid h-11 w-11 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
                <div className="mt-2 flex gap-1" aria-hidden>
                  {insts.map((i) => (
                    <span key={i.id} className={cn("h-1.5 flex-1 rounded-full", i.isPaid ? "bg-success" : "bg-muted")} />
                  ))}
                </div>
                {next ? (
                  <div className="mt-3 flex items-center justify-between gap-3">
                    <p className={cn("min-w-0 text-sm", late ? "font-medium text-destructive" : "text-muted-foreground")}>
                      {tr(late ? "kist_late" : "kist_next", { n: next.installmentNumber, date: dayHeader(nextYmd, tr, lang) })}
                      <span className="num ms-1 font-semibold text-foreground" dir="ltr">
                        {formatCurrency(next.amount)}
                      </span>
                    </p>
                    <Button
                      size="sm"
                      variant="got"
                      loading={busy}
                      onClick={() =>
                        run(async () => {
                          const txnId = await markInstallmentPaid(next.id);
                          if (!txnId) return;
                          toast.success(tr("kist_paid", { amount: formatCurrency(next.amount) }), {
                            action: {
                              label: tr("undo"),
                              onClick: () =>
                                void undoInstallmentPaid(next.id, txnId).then(
                                  () => toast(tr("kist_unpaid")),
                                  () => toast.error(tr("error_generic")),
                                ),
                            },
                          });
                        })
                      }
                    >
                      {tr("kist_mark_paid")}
                    </Button>
                  </div>
                ) : (
                  <p className="mt-3 text-sm font-medium text-success">{tr("kist_complete")}</p>
                )}
              </div>
            );
          })}
        </div>
      )}

      <NewKistSheet open={adding} onClose={() => setAdding(false)} customerId={customerId} customerName={customerName} />
      <ConfirmDialog
        open={!!removing}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={tr("kist_delete_q")}
        description={tr("kist_delete_body")}
        confirmLabel={tr("delete")}
        cancelLabel={tr("cancel")}
        onConfirm={() =>
          removing &&
          run(async () => {
            await deleteKistPlan(removing);
            setRemoving(null);
            toast.success(tr("deleted_to_bin"));
          })
        }
      />
    </section>
  );
}

function NewKistSheet({ open, onClose, customerId, customerName }: { open: boolean; onClose: () => void; customerId: string; customerName: string }) {
  const tr = useTr();
  const today = useToday();
  const [busy, run] = useBusy();
  const [total, setTotal] = useState("");
  const [count, setCount] = useState("6");
  const [freq, setFreq] = useState<KistFrequency>("monthly");
  const [start, setStart] = useState(today);
  const [desc, setDesc] = useState("");
  const [asCredit, setAsCredit] = useState(true);
  const value = amountOf(total);
  const n = Math.floor(Number(count));
  const each = value && n >= 2 ? Math.round((value / n) * 100) / 100 : 0;

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={tr("kist_new")}
      subtitle={customerName}
      footer={
        <Button
          size="lg"
          block
          loading={busy}
          disabled={!value || !(n >= 2 && n <= 120)}
          onClick={() =>
            run(async () => {
              await addKistPlan({
                customerId,
                totalAmount: value!,
                totalInstallments: n,
                frequency: freq,
                startDate: dateInputToISO(start),
                description: desc.trim(),
                addAsCredit: asCredit,
              });
              toast.success(tr("saved"));
              setTotal("");
              setDesc("");
              onClose();
            })
          }
        >
          {tr("save")}
        </Button>
      }
    >
      <div className="space-y-4">
        <AmountField label={tr("kist_total")} value={total} onChange={setTotal} autoFocus />
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="kist-count" className="mb-1.5 block text-sm font-medium text-muted-foreground">
              {tr("kist_count")}
            </label>
            <input id="kist-count" inputMode="numeric" value={count} onChange={(e) => setCount(e.target.value.replace(/\D/g, "").slice(0, 3))} className={inputClass} />
          </div>
          <div>
            <label htmlFor="kist-start" className="mb-1.5 block text-sm font-medium text-muted-foreground">
              {tr("kist_first_due")}
            </label>
            <input id="kist-start" type="date" value={start} onChange={(e) => e.target.value && setStart(e.target.value)} className={inputClass} />
          </div>
        </div>
        <Segmented
          value={freq}
          onChange={setFreq}
          options={[
            { value: "weekly", label: tr("kist_weekly") },
            { value: "biweekly", label: tr("kist_biweekly") },
            { value: "monthly", label: tr("kist_monthly") },
          ]}
        />
        {each > 0 && (
          <p className="rounded-xl bg-muted px-3 py-2 text-sm">
            {tr("kist_each", { n })} <span className="num font-semibold" dir="ltr">{formatCurrency(each)}</span>
          </p>
        )}
        <div>
          <label htmlFor="kist-desc" className="mb-1.5 block text-sm font-medium text-muted-foreground">
            {tr("kist_what")} · {tr("optional")}
          </label>
          <input id="kist-desc" value={desc} onChange={(e) => setDesc(e.target.value)} placeholder={tr("kist_what_ph")} className={inputClass} />
        </div>
        <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-input px-3 py-3">
          <input type="checkbox" checked={asCredit} onChange={(e) => setAsCredit(e.target.checked)} className="mt-0.5 h-5 w-5 accent-[hsl(var(--primary))]" />
          <span className="text-sm">{tr("kist_as_credit")}</span>
        </label>
      </div>
    </Sheet>
  );
}
