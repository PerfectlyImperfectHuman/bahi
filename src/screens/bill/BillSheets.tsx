/**
 * The Bill screen's side sheets: recent bills (reprint, share, repeat,
 * return, undo), picking what came back, bills on hold, and bill options.
 */
import { searchScore } from "@/lib/textMatch";
import { useEffect, useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { toast } from "sonner";
import { Minus, MessageCircle, PauseCircle, Plus, Printer, Repeat2, RotateCcw, Search, Trash2, Undo2, X } from "lucide-react";
import { balanceAt, billEntries, db, deleteBill, isBill, lineKey, returnedQty } from "@/lib/db";
import { useTr } from "@/lib/tr";
import { useLanguage } from "@/contexts/LanguageContext";
import { useBusy } from "@/hooks/useBusy";
import type { CustomerWithBalance } from "@/hooks/useData";
import { useSettings } from "@/hooks/useData";
import { cn, formatCurrency, formatDate, roundMoney, shareOnWhatsApp, sumMoney } from "@/lib/utils";
import { Sheet } from "@/ui/Sheet";
import { Button } from "@/ui/Button";
import { Money } from "@/ui/Money";
import { Group, Row } from "@/ui/List";
import { Segmented } from "@/ui/Segmented";
import { Switch } from "@/ui/Switch";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { receiptFromEntries, receiptText, type ReceiptData } from "./Receipt";
import { lineFromItem, lineQtyLabel, refundOf, roundQty, splitBill, type CartLine, type HeldBill, type ScaleMode } from "./cart";
import { unitLabel } from "../items/ItemSheet";
import type { Transaction, TxnItem } from "@/types";

const time = (iso: string) => new Date(iso).toLocaleTimeString("en-PK", { hour: "numeric", minute: "2-digit" });
const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();
const qtyText = (n: number) => String(Math.round(n * 1000) / 1000);

function useKindTag() {
  const tr = useTr();
  return (t: Transaction): { text: string; tone: string } | null => {
    if (t.type === "return") return { text: tr("txn_return"), tone: "bg-warning/15 text-warning" };
    if (t.type === "credit") return { text: tr("tag_udhar"), tone: "bg-destructive/10 text-destructive" };
    if (t.method === "wallet" || t.method === "bank") return { text: tr("pay_online"), tone: "bg-accent text-accent-foreground" };
    return null;
  };
}

// ── Recent bills ────────────────────────────────────────────────────────────

export function RecentBillsSheet({
  open,
  onClose,
  customers,
  onOpen,
}: {
  open: boolean;
  onClose: () => void;
  customers: CustomerWithBalance[];
  onOpen: (t: Transaction) => void;
}) {
  const tr = useTr();
  const tag = useKindTag();
  const [q, setQ] = useState("");
  useEffect(() => {
    if (open) setQ("");
  }, [open]);
  const bills = useLiveQuery(
    () => (open ? db.transactions.orderBy("date").reverse().filter(isBill).limit(300).toArray() : Promise.resolve([] as Transaction[])),
    [open],
  );
  const names = useMemo(() => new Map(customers.map((c) => [c.id, c.name])), [customers]);
  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    const all = bills ?? [];
    if (!s) return all;
    return all.filter(
      (t) =>
        (t.receiptNo ?? "").toLowerCase().includes(s) ||
        (t.customerId && searchScore(s, names.get(t.customerId) ?? "") > 0) ||
        (t.items ?? []).some((i) => searchScore(s, i.name) > 0),
    );
  }, [bills, q, names]);
  const today = new Date();

  return (
    <Sheet open={open} onClose={onClose} title={tr("recent_bills")} focusField={false}>
      <div className="space-y-3">
        <div className="relative">
          <Search className="pointer-events-none absolute start-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={tr("search_bills")}
            aria-label={tr("search_bills")}
            className="h-12 w-full rounded-xl border border-input bg-card pe-3 ps-11 text-base placeholder:text-muted-foreground/70 focus:border-ring focus:outline-none focus:ring-2 focus:ring-ring/40"
          />
        </div>
        {bills !== undefined && list.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-border px-4 py-8 text-center text-muted-foreground">{tr(q ? "no_bills_match" : "no_bills_yet")}</p>
        ) : (
          <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
            {list.map((t) => {
              const k = tag(t);
              const d = new Date(t.date);
              const who = t.customerId ? names.get(t.customerId) : undefined;
              return (
                <li key={t.id}>
                  <button type="button" onClick={() => onOpen(t)} className="flex w-full items-center gap-3 px-4 py-3 text-start hover:bg-muted/50 active:bg-muted">
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className="truncate font-medium">{who || t.receiptNo}</span>
                        {k && <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold", k.tone)}>{k.text}</span>}
                      </span>
                      <span className="num block truncate text-sm text-muted-foreground" dir="ltr">
                        {sameDay(d, today) ? time(t.date) : `${formatDate(d)} · ${time(t.date)}`} · {tr("n_items", { n: t.items?.length ?? 0 })}
                        {who ? ` · ${t.receiptNo}` : ""}
                      </span>
                    </span>
                    <Money value={t.type === "return" ? -t.amount : t.amount} className="shrink-0 font-semibold" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Sheet>
  );
}

// ── One saved bill ──────────────────────────────────────────────────────────

export function BillDetailSheet({
  bill,
  onClose,
  customers,
  onPrint,
  onRepeat,
  onReturn,
}: {
  bill: Transaction | null;
  onClose: () => void;
  customers: CustomerWithBalance[];
  onPrint: (r: ReceiptData) => void;
  onRepeat: (lines: CartLine[], customerId: string) => void;
  onReturn: (bill: Transaction) => void;
}) {
  const tr = useTr();
  const { lang } = useLanguage();
  const settings = useSettings();
  const tag = useKindTag();
  const [, run] = useBusy();
  const [confirm, setConfirm] = useState(false);
  const no = bill?.receiptNo ?? "";
  const data = useLiveQuery(async () => {
    if (!no) return null;
    const entries = await billEntries(no);
    const back = bill?.type === "return" ? new Map<string, number>() : await returnedQty(no);
    const returns = bill?.type === "return" ? [] : await db.transactions.filter((t) => t.type === "return" && t.returnOf === no).toArray();
    const main = entries.find((t) => t.items?.length);
    const balance = main?.customerId ? await balanceAt(main.customerId, main.date) : 0;
    // Pro branches: the bill shows the address of the branch it was made at.
    const branch = main?.branchId ? await db.branches.get(main.branchId) : undefined;
    return { entries, back, returns, balance, branch };
  }, [no]);
  const customer = customers.find((c) => c.id === bill?.customerId);
  const r = data?.entries.length
    ? receiptFromEntries(data.entries, { customerName: customer?.name, customerPhone: customer?.phone, balanceAfter: data.balance, settings, branch: data.branch })
    : null;
  const isReturn = bill?.type === "return";
  const backTotal = sumMoney((data?.returns ?? []).map((t) => t.amount));
  const anyLeft = !!bill?.items?.some((i) => i.qty - (data?.back.get(lineKey(i)) ?? 0) > 1e-9);
  const k = bill ? tag(bill) : null;

  return (
    <>
      <Sheet
        open={!!bill}
        onClose={onClose}
        title={isReturn ? tr("receipt_return") : tr("bill_word")}
        subtitle={bill ? `${no} · ${formatDate(bill.date)} ${time(bill.date)}` : undefined}
        focusField={false}
        footer={
          r ? (
            <div className="grid grid-cols-2 gap-2">
              <Button variant="secondary" icon={<Printer className="h-5 w-5" />} onClick={() => onPrint(r)}>
                {tr("print")}
              </Button>
              <Button variant="secondary" icon={<MessageCircle className="h-5 w-5" />} onClick={() => shareOnWhatsApp(receiptText(r, lang), r.customerPhone || undefined)}>
                {tr("whatsapp")}
              </Button>
            </div>
          ) : undefined
        }
      >
        {bill && (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3 rounded-2xl bg-muted/60 p-4">
              <div className="min-w-0">
                <p className="truncate font-medium">{customer?.name ?? tr("walk_in")}</p>
                {k && <span className={cn("mt-1 inline-block rounded-full px-2 py-0.5 text-xs font-semibold", k.tone)}>{k.text}</span>}
              </div>
              <Money value={bill.amount} className="shrink-0 text-2xl font-bold" />
            </div>

            <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
              {(bill.items ?? []).map((i, n) => {
                const b = data?.back.get(lineKey(i)) ?? 0;
                return (
                  <li key={n} className="px-4 py-2.5">
                    <div className="flex items-baseline justify-between gap-3">
                      <span dir="auto" className="min-w-0 truncate font-medium">
                        {i.name}
                      </span>
                      <span className="num shrink-0 font-semibold" dir="ltr">
                        {formatCurrency(roundMoney(i.qty * i.unitPrice))}
                      </span>
                    </div>
                    <div className="num text-sm text-muted-foreground" dir="ltr">
                      {formatCurrency(i.unitPrice)} × {lineQtyLabel(i, unitLabel)}
                    </div>
                    {i.serials?.length ? <p className="num text-xs text-muted-foreground" dir="ltr">IMEI {i.serials.join(", ")}</p> : null}
                    {i.batch || i.exp ? <p className="text-xs text-muted-foreground">{[i.batch && `B ${i.batch}`, i.exp && `Exp ${i.exp}`].filter(Boolean).join(" · ")}</p> : null}
                    {b > 0 && <p className="text-xs font-medium text-warning">{tr("returned_already", { n: qtyText(b) })}</p>}
                  </li>
                );
              })}
            </ul>

            {(bill.discount || bill.tax || (r && r.paidNow > 0)) && r ? (
              <div className="space-y-1 rounded-2xl border border-border px-4 py-3 text-sm">
                {r.totals.discount > 0 && (
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">{tr("discount")}</span>
                    <span className="num" dir="ltr">−{formatCurrency(r.totals.discount)}</span>
                  </div>
                )}
                {r.totals.tax > 0 && (
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">{tr("tax")}</span>
                    <span className="num" dir="ltr">{formatCurrency(r.totals.tax)}</span>
                  </div>
                )}
                {r.paidNow > 0 && (
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">{tr("paid_now")}</span>
                    <span className="num" dir="ltr">{formatCurrency(r.paidNow)}</span>
                  </div>
                )}
              </div>
            ) : null}

            {backTotal > 0 && (
              <p className="rounded-xl bg-warning/10 px-4 py-2.5 text-sm text-warning">
                {tr("returns_paid")}: <span className="num font-semibold" dir="ltr">{formatCurrency(backTotal)}</span>
              </p>
            )}

            <Group>
              {!isReturn && (
                <Row
                  icon={<Repeat2 className="h-5 w-5 text-muted-foreground" />}
                  title={tr("repeat_bill")}
                  onClick={() =>
                    onRepeat(
                      // The same pieces (IMEIs) and batches can't be sold twice: only the item repeats.
                      (bill.items ?? []).map((i, n) => {
                        const l = lineFromItem(i, n);
                        if (l.serials?.length) return { ...l, serials: undefined, qty: 0 };
                        return { ...l, batch: undefined, exp: undefined };
                      }).filter((l) => l.qty > 0),
                      bill.customerId ?? "",
                    )
                  }
                />
              )}
              {!isReturn && anyLeft && <Row icon={<RotateCcw className="h-5 w-5 text-muted-foreground" />} title={tr("return_mode")} onClick={() => onReturn(bill)} />}
              <Row icon={<Undo2 className="h-5 w-5 text-destructive" />} title={<span className="text-destructive">{tr("undo_bill")}</span>} onClick={() => setConfirm(true)} />
            </Group>
          </div>
        )}
      </Sheet>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={tr("undo_bill_q")}
        description={tr("undo_bill_body")}
        confirmLabel={tr("undo_bill")}
        cancelLabel={tr("cancel")}
        onConfirm={async () => {
          const ok = await run(() => deleteBill(no));
          setConfirm(false);
          if (ok) {
            onClose();
            toast.success(tr("bill_undone_short"));
          }
        }}
      />
    </>
  );
}

// ── What came back ──────────────────────────────────────────────────────────

interface PickRow {
  key: string;
  item: TxnItem;
  productId: string;
  name: string;
  unit: string;
  costPrice: number;
  price: number;
  left: number;
  back: number;
  /** What the bill's line(s) were really paid, and the tax in it, for `of` units. */
  net: number;
  tax: number;
  of: number;
}

export function ReturnPickSheet({ bill, onClose, onPick }: { bill: Transaction | null; onClose: () => void; onPick: (lines: CartLine[]) => void }) {
  const tr = useTr();
  const no = bill?.receiptNo ?? "";
  const back = useLiveQuery(() => (no ? returnedQty(no) : Promise.resolve(new Map<string, number>())), [no]);
  const [qty, setQty] = useState<Record<string, number>>({});
  useEffect(() => setQty({}), [no]);

  const rows = useMemo<PickRow[]>(() => {
    if (!bill?.items) return [];
    // The bill's discount, tax and round-off are shared over its lines exactly (to the paisa),
    // so bringing everything back refunds exactly what was paid.
    const shares = splitBill(
      bill.items.map((i) => roundMoney(i.qty * i.unitPrice)),
      bill.amount,
      bill.tax ?? 0,
    );
    const by = new Map<string, PickRow>();
    bill.items.forEach((i, n) => {
      const k = lineKey(i);
      const r = by.get(k);
      if (r) {
        r.left = roundQty(r.left + i.qty);
        r.of = roundQty(r.of + i.qty);
        r.net = roundMoney(r.net + shares[n].net);
        r.tax = roundMoney(r.tax + shares[n].tax);
        if (i.serials?.length) r.item = { ...r.item, serials: [...(r.item.serials ?? []), ...i.serials] };
      } else
        by.set(k, {
          key: k,
          item: i,
          productId: i.productId,
          name: i.name,
          unit: i.unit ?? "",
          costPrice: i.costPrice ?? 0,
          price: 0,
          left: i.qty,
          back: 0,
          net: shares[n].net,
          tax: shares[n].tax,
          of: i.qty,
        });
    });
    for (const r of by.values()) {
      r.back = back?.get(r.key) ?? 0;
      r.left = Math.max(0, roundQty(r.left - r.back));
      r.price = r.of > 0 ? roundMoney((r.net - r.tax) / r.of) : 0;
    }
    return [...by.values()];
  }, [bill, back]);
  // IMEIs already brought back can't come back twice.
  const backSerials = useLiveQuery(async () => {
    if (!no) return new Set<string>();
    const rets = await db.transactions.filter((t) => t.type === "return" && t.returnOf === no).toArray();
    return new Set(rets.flatMap((t) => (t.items ?? []).flatMap((i) => i.serials ?? [])));
  }, [no]);
  const [pickedSerials, setPickedSerials] = useState<Record<string, string[]>>({});
  useEffect(() => setPickedSerials({}), [no]);

  const qtyOf = (r: PickRow) => (r.item.serials?.length ? (pickedSerials[r.key]?.length ?? 0) : qty[r.key] ?? 0);
  const chosen = rows.filter((r) => qtyOf(r) > 0);
  const retOf = (r: PickRow) => ({ net: r.net, tax: r.tax, of: r.of, back: r.back });
  const total = sumMoney(chosen.map((r) => refundOf({ qty: qtyOf(r), ret: retOf(r) }).amount));
  const step = (r: PickRow, d: number) =>
    setQty((q) => ({ ...q, [r.key]: Math.min(r.left, Math.max(0, roundQty((q[r.key] ?? 0) + d))) }));
  const nothingLeft = rows.length > 0 && rows.every((r) => r.left <= 0);

  return (
    <Sheet
      open={!!bill}
      onClose={onClose}
      title={tr("return_pick")}
      subtitle={tr("return_of_bill", { no })}
      focusField={false}
      footer={
        <Button
          size="lg"
          block
          variant="gave"
          disabled={!chosen.length}
          onClick={() =>
            onPick(
              chosen.map((r) => ({
                ...lineFromItem(r.item, 0),
                key: r.key,
                qty: qtyOf(r),
                unitPrice: r.price,
                costPrice: r.costPrice,
                ret: retOf(r),
                serials: r.item.serials?.length ? pickedSerials[r.key] : undefined,
              })),
            )
          }
        >
          {chosen.length ? `${tr("return_mode")} · ${formatCurrency(total)}` : tr("return_pick")}
        </Button>
      }
    >
      {nothingLeft ? (
        <p className="rounded-2xl border border-dashed border-border px-4 py-8 text-center text-muted-foreground">{tr("nothing_to_return")}</p>
      ) : (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm text-muted-foreground">{tr("return_pick_help")}</p>
            <button
              type="button"
              onClick={() => {
                setQty(Object.fromEntries(rows.map((r) => [r.key, r.left])));
                setPickedSerials(
                  Object.fromEntries(rows.filter((r) => r.item.serials?.length).map((r) => [r.key, (r.item.serials ?? []).filter((c) => !backSerials?.has(c))])),
                );
              }}
              className="shrink-0 text-sm font-medium text-primary hover:underline"
            >
              {tr("return_all")}
            </button>
          </div>
          <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
            {rows.map((r) => {
              const n = qty[r.key] ?? 0;
              const whole = r.left >= 1 ? 1 : r.left;
              if (r.item.serials?.length) {
                const picked = pickedSerials[r.key] ?? [];
                return (
                  <li key={r.key} className="px-4 py-2.5">
                    <span dir="auto" className="block truncate font-medium">
                      {r.name}
                    </span>
                    <div className="mt-1.5 space-y-1">
                      {r.item.serials.map((code) => {
                        const gone = !!backSerials?.has(code);
                        const on = picked.includes(code);
                        return (
                          <label key={code} className={cn("flex items-center gap-3 rounded-lg px-1 py-1.5", gone && "opacity-50")}>
                            <input
                              type="checkbox"
                              disabled={gone}
                              checked={on}
                              onChange={() =>
                                setPickedSerials((m) => ({ ...m, [r.key]: on ? picked.filter((c) => c !== code) : [...picked, code] }))
                              }
                              className="h-5 w-5 accent-[hsl(var(--primary))]"
                            />
                            <span className="num text-sm" dir="ltr">
                              {code}
                            </span>
                            {gone && <span className="text-xs text-warning">{tr("returned_already", { n: 1 })}</span>}
                          </label>
                        );
                      })}
                    </div>
                  </li>
                );
              }
              return (
                <li key={r.key} className={cn("flex items-center gap-2 px-3 py-2.5", r.left <= 0 && "opacity-50")}>
                  <div className="min-w-0 flex-1 px-1">
                    <span dir="auto" className="block truncate font-medium">
                      {r.name}
                    </span>
                    <span className="num block text-sm text-muted-foreground" dir="ltr">
                      {formatCurrency(r.of > 0 ? roundMoney(r.net / r.of) : 0)} · {lineQtyLabel({ qty: r.left, unit: r.unit, pack: r.item.pack }, unitLabel)} ↩
                    </span>
                    {r.back > 0 && <span className="text-xs text-warning">{tr("returned_already", { n: qtyText(r.back) })}</span>}
                  </div>
                  <div className="flex shrink-0 items-center rounded-full border border-input" dir="ltr">
                    <button type="button" disabled={n <= 0} onClick={() => step(r, -whole)} aria-label={tr("less")} className="grid h-10 w-10 place-items-center rounded-full hover:bg-muted disabled:opacity-40">
                      <Minus className="h-4 w-4" />
                    </button>
                    <span className="num min-w-[2.25rem] text-center font-semibold">{qtyText(n)}</span>
                    <button type="button" disabled={n >= r.left} onClick={() => step(r, n + whole > r.left ? r.left - n : whole)} aria-label={tr("more_qty")} className="grid h-10 w-10 place-items-center rounded-full hover:bg-muted disabled:opacity-40">
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </Sheet>
  );
}

// ── Bills on hold ───────────────────────────────────────────────────────────

export function HeldSheet({
  open,
  onClose,
  held,
  customers,
  onResume,
  onDrop,
}: {
  open: boolean;
  onClose: () => void;
  held: HeldBill[];
  customers: CustomerWithBalance[];
  onResume: (id: string) => void;
  onDrop: (id: string) => void;
}) {
  const tr = useTr();
  return (
    <Sheet open={open} onClose={onClose} title={tr("held_bills")} focusField={false}>
      {held.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-border px-4 py-8 text-center text-muted-foreground">{tr("held_empty")}</p>
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
          {held.map((h) => {
            const who = customers.find((c) => c.id === h.customerId)?.name;
            const total = sumMoney(h.cart.map((l) => roundMoney(l.qty * l.unitPrice)));
            return (
              <li key={h.id} className="flex items-center gap-2 px-3 py-2.5">
                <button type="button" onClick={() => onResume(h.id)} className="min-w-0 flex-1 rounded-lg px-1 py-1 text-start hover:bg-muted/50">
                  <span className="flex items-center gap-2">
                    <span className="truncate font-medium">{who ?? h.cart.map((l) => l.name).join(", ")}</span>
                    {h.returning && <span className="shrink-0 rounded-full bg-warning/15 px-2 py-0.5 text-xs font-semibold text-warning">{tr("txn_return")}</span>}
                  </span>
                  <span className="num block text-sm text-muted-foreground" dir="ltr">
                    {time(h.at)} · {tr("n_items", { n: h.cart.length })} · {formatCurrency(total)}
                  </span>
                </button>
                <Button size="sm" onClick={() => onResume(h.id)}>
                  {tr("resume")}
                </Button>
                <button type="button" onClick={() => onDrop(h.id)} aria-label={tr("delete")} className="-me-1 grid h-10 w-10 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted">
                  <X className="h-4 w-4" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Sheet>
  );
}

// ── Options ─────────────────────────────────────────────────────────────────

export function BillOptionsSheet({
  open,
  onClose,
  returning,
  onReturning,
  canHold,
  onHold,
  heldCount,
  onHeld,
  onRecent,
  scale,
  onScale,
  showScale,
  canClear,
  onClear,
  wholesale,
  onWholesale,
}: {
  /** Pro only: the wholesale-rate switch (undefined = not shown). */
  wholesale?: boolean;
  onWholesale?: () => void;
  open: boolean;
  onClose: () => void;
  returning: boolean;
  onReturning: () => void;
  canHold: boolean;
  onHold: () => void;
  heldCount: number;
  onHeld: () => void;
  onRecent: () => void;
  scale: ScaleMode;
  onScale: (m: ScaleMode) => void;
  showScale: boolean;
  canClear: boolean;
  onClear: () => void;
}) {
  const tr = useTr();
  const close = (f: () => void) => () => {
    onClose();
    f();
  };
  return (
    <Sheet open={open} onClose={onClose} title={tr("bill_options")} focusField={false}>
      <div className="space-y-5">
        <Group>
          <Row icon={<RotateCcw className="h-5 w-5 text-muted-foreground" />} title={tr("return_mode")} subtitle={tr("return_mode_on")} right={<Switch on={returning} onChange={close(onReturning)} label={tr("return_mode")} />} />
          {wholesale !== undefined && onWholesale && (
            <Row title={tr("wholesale_rates")} subtitle={tr("wholesale_rates_sub")} right={<Switch on={wholesale} onChange={close(onWholesale)} label={tr("wholesale_rates")} />} />
          )}
          {canHold && <Row icon={<PauseCircle className="h-5 w-5 text-muted-foreground" />} title={tr("hold_bill")} onClick={close(onHold)} chevron />}
          <Row title={tr("held_n", { n: heldCount })} onClick={close(onHeld)} chevron />
          <Row title={tr("recent_bills")} onClick={close(onRecent)} chevron />
        </Group>
        {showScale && (
          <Group title={tr("scale_labels")}>
            <div className="space-y-2 px-4 py-3">
              <Segmented
                value={scale}
                onChange={onScale}
                options={[
                  { value: "off", label: tr("scale_off") },
                  { value: "weight", label: tr("scale_weight") },
                  { value: "price", label: tr("scale_price") },
                  { value: "price2", label: tr("scale_price2") },
                ]}
              />
              <p className="text-sm text-muted-foreground">{tr("scale_help")}</p>
            </div>
          </Group>
        )}
        <p className="hidden text-sm text-muted-foreground lg:block">{tr("shortcuts_hint")}</p>
        {canClear && (
          <Button variant="danger-ghost" block icon={<Trash2 className="h-5 w-5" />} onClick={close(onClear)}>
            {tr("clear_bill")}
          </Button>
        )}
      </div>
    </Sheet>
  );
}
