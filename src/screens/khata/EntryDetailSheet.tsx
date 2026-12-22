import { unitLabel } from "@/screens/items/ItemSheet";
import { useCan, useStaffName } from "@/hooks/useActor";
import { useState } from "react";
import { toast } from "sonner";
import { MessageCircle, Pencil, Trash2 } from "lucide-react";
import { deleteTransaction } from "@/lib/db";
import { useTr } from "@/lib/tr";
import { useBusy } from "@/hooks/useBusy";
import { useSettings } from "@/hooks/useData";
import { useLanguage } from "@/contexts/LanguageContext";
import { formatCurrency, roundMoney, shareOnWhatsApp, toLocalDateInput } from "@/lib/utils";
import { Sheet } from "@/ui/Sheet";
import { Button } from "@/ui/Button";
import { Money } from "@/ui/Money";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { balanceText, dayHeader, timeOf } from "../shared";
import { entryText, savedMsgLang } from "./messages";
import type { RegisterLine } from "./PartyPage";
import type { PartyKind } from "./PartyFormSheet";
import type { Transaction } from "@/types";

/** One entry, read in full: when, how much, what for, items — then edit, delete, share. */
export function EntryDetailSheet({
  line,
  kind,
  partyName,
  phone,
  onClose,
  onEdit,
}: {
  line: RegisterLine | null;
  kind: PartyKind;
  partyName: string;
  phone: string;
  onClose: () => void;
  onEdit: (t: Transaction) => void;
}) {
  const tr = useTr();
  const canDelete = useCan("delete");
  const canEdit = useCan("edit");
  const { lang } = useLanguage();
  const settings = useSettings();
  const [busy, run] = useBusy();
  const [confirm, setConfirm] = useState(false);
  const t = line?.t;
  const byName = useStaffName(t?.by);
  const isC = kind === "c";

  const title = !t
    ? ""
    : t.type === "credit"
      ? tr("udhar")
      : t.type === "payment"
        ? tr("payment_received")
        : t.type === "purchase"
          ? tr("goods_taken")
          : t.type === "supplier_payment"
            ? tr("payment_made")
            : t.type === "return"
              ? tr("txn_return")
              : tr("cash_bill");
  const tone = !line ? "plain" : line.plus ? (isC ? "gave" : "plain") : line.minus ? "got" : "muted";
  const methodKey = t?.method === "bank" ? "method_bank" : t?.method === "wallet" ? "method_wallet" : t?.method === "cheque" ? "method_cheque" : "method_cash";

  async function remove() {
    if (!t) return;
    await run(async () => {
      await deleteTransaction(t.id);
      toast.success(tr("entry_deleted"));
      setConfirm(false);
      onClose();
    });
  }

  return (
    <>
      <Sheet
        open={!!line}
        onClose={onClose}
        title={title}
        subtitle={partyName}
        footer={
          t && (
            <div className="flex gap-2">
              {canDelete && <Button variant="danger-ghost" size="lg" icon={<Trash2 className="h-5 w-5" />} onClick={() => setConfirm(true)} aria-label={tr("delete")} />}
              {isC && (t.type === "credit" || t.type === "payment") && (
                <Button
                  variant="secondary"
                  size="lg"
                  icon={<MessageCircle className="h-5 w-5" />}
                  onClick={() => shareOnWhatsApp(entryText(savedMsgLang(lang), settings, t, line!.balance), phone || undefined)}
                >
                  {tr("share")}
                </Button>
              )}
              {canEdit && !t.items?.length && !line!.info && (
                <Button size="lg" className="flex-1" icon={<Pencil className="h-5 w-5" />} onClick={() => onEdit(t)}>
                  {tr("edit")}
                </Button>
              )}
            </div>
          )
        }
      >
        {t && line && (
          <div className="space-y-4">
            <div>
              <Money value={t.amount} tone={tone} className="block text-4xl font-bold" />
              <p className="mt-1 text-sm text-muted-foreground">
                {dayHeader(toLocalDateInput(t.date), tr, lang)} · {timeOf(t.date, lang)}
              </p>
            </div>

            <dl className="divide-y divide-border rounded-2xl border border-border">
              {t.description && <Item label={tr("note")} value={t.description} />}
              {(t.type === "payment" || t.type === "supplier_payment") && <Item label={tr("paid_by")} value={tr(methodKey)} />}
              {t.receiptNo && <Item label={tr("receipt_no")} value={t.receiptNo} />}
              {!line.info && <Item label={tr("balance_after")} value={balanceText(line.balance, tr)} num />}
              {byName && <Item label={tr("written_by")} value={byName} />}
              {t.editedAt && (
                <Item label={tr("changed_on")} value={`${dayHeader(toLocalDateInput(t.editedAt), tr, lang)} · ${timeOf(t.editedAt, lang)}`} />
              )}
            </dl>

            {!!t.items?.length && (
              <div>
                <p className="mb-2 text-sm font-medium text-muted-foreground">{tr("bill_items")}</p>
                <ul className="divide-y divide-border rounded-2xl border border-border">
                  {t.items.map((it, i) => (
                    <li key={i} className="flex items-baseline justify-between gap-3 px-4 py-2.5">
                      <span className="min-w-0">
                        <span className="block truncate">{it.name}</span>
                        <span className="num text-xs text-muted-foreground" dir="ltr">
                          {it.qty} {it.pack ?? (it.unit ? unitLabel(it.unit) : "")} × {formatCurrency(it.unitPrice)}
                        </span>
                      </span>
                      <Money value={roundMoney(it.qty * it.unitPrice)} className="shrink-0 font-medium" />
                    </li>
                  ))}
                  {!!t.discount && (
                    <li className="flex justify-between px-4 py-2.5 text-sm text-muted-foreground">
                      <span>{tr("discount")}</span>
                      <span className="num" dir="ltr">− {formatCurrency(t.discount)}</span>
                    </li>
                  )}
                  {!!t.tax && (
                    <li className="flex justify-between px-4 py-2.5 text-sm text-muted-foreground">
                      <span>{tr("tax")}</span>
                      <span className="num" dir="ltr">{formatCurrency(t.tax)}</span>
                    </li>
                  )}
                </ul>
                <p className="mt-2 text-xs text-muted-foreground">{tr("bill_no_edit")}</p>
              </div>
            )}
          </div>
        )}
      </Sheet>

      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={tr("delete_entry_q")}
        description={tr("delete_entry_body")}
        confirmLabel={busy ? tr("deleting") : tr("delete")}
        cancelLabel={tr("cancel")}
        confirmVariant="destructive"
        onConfirm={remove}
      />
    </>
  );
}

function Item({ label, value, num }: { label: string; value: string; num?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4 px-4 py-3">
      <dt className="shrink-0 text-sm text-muted-foreground">{label}</dt>
      <dd className={num ? "num text-end font-medium" : "min-w-0 break-words text-end"} dir={num ? "ltr" : undefined}>
        {value}
      </dd>
    </div>
  );
}
