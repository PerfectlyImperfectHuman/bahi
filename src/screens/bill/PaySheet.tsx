import { taxIdsOf } from "./Receipt";
import { useLiveQuery } from "dexie-react-hooks";
import { useBranchId } from "@/hooks/useBranch";
import { useEffect, useMemo, useState } from "react";
import { useCan } from "@/hooks/useActor";
import { AlertTriangle, ChevronRight, Eye, UserRound } from "lucide-react";
import { db, addTransaction, addTransactions, baseQty, checkReturn, nextReceiptNo } from "@/lib/db";
import { notifyIfNewlyLowStock } from "@/lib/notifications";
import { useTr } from "@/lib/tr";
import { balanceText } from "@/screens/shared";
import { useBusy } from "@/hooks/useBusy";
import type { CustomerWithBalance } from "@/hooks/useData";
import { useSettings } from "@/hooks/useData";
import { cn, digitsOnly, formatCurrency, getDefaultCurrency, parseNonNegative, roundMoney } from "@/lib/utils";
import { Sheet } from "@/ui/Sheet";
import { Button } from "@/ui/Button";
import { Chips, Segmented } from "@/ui/Segmented";
import { Avatar } from "@/ui/Avatar";
import { MoneyInput } from "@/ui/MoneyInput";
import { cashSuggestions, isCustom, roundOffDiscount, toTxnItems, type CartLine, type Totals } from "./cart";
import type { ReceiptData } from "./Receipt";
import type { Product } from "@/types";

type Pay = "cash" | "online" | "udhar";
type Via = "wallet" | "bank";

/** Profit on the lines whose purchase price is known, after the bill discount. */
export function billProfit(cart: CartLine[], discount: number): { amount: number; complete: boolean } {
  let p = 0;
  let complete = true;
  for (const l of cart) {
    if (isCustom(l) || !(l.costPrice > 0)) {
      complete = false;
      continue;
    }
    p += (l.unitPrice - l.costPrice) * l.qty;
  }
  return { amount: roundMoney(p - discount), complete };
}

/**
 * Last step of a bill: how is it paid? Cash (with change to return), online
 * (JazzCash / Easypaisa / bank), or udhar on a customer's khata (optionally
 * part paid now). In return mode: how the money goes back instead.
 */
export function PaySheet({
  open,
  onClose,
  cart,
  t,
  discount,
  setDiscount,
  customer,
  onChooseCustomer,
  startUdhar,
  products,
  onSaved,
  returning,
  returnOf,
  canSeeProfit,
}: {
  startUdhar?: boolean;
  open: boolean;
  onClose: () => void;
  cart: CartLine[];
  t: Totals;
  discount: string;
  setDiscount: (v: string) => void;
  customer: CustomerWithBalance | null;
  onChooseCustomer: () => void;
  products: Product[];
  onSaved: (r: ReceiptData) => void;
  returning?: boolean;
  returnOf?: string;
  canSeeProfit?: boolean;
}) {
  const tr = useTr();
  const settings = useSettings();
  // Pro branches: this branch's address and phone go on the bill.
  const branchId = useBranchId();
  const branch = useLiveQuery(async () => (branchId ? ((await db.branches.get(branchId)) ?? null) : null), [branchId]);
  const [busy, run] = useBusy();
  const [pay, setPay] = useState<Pay>("cash");
  const [via, setVia] = useState<Via>("wallet");
  const [given, setGiven] = useState("");
  const [paidNow, setPaidNow] = useState("");
  const [showDiscount, setShowDiscount] = useState(false);
  const [profitShown, setProfitShown] = useState(false);

  useEffect(() => {
    if (!open) return;
    setPay(startUdhar ? "udhar" : "cash");
    setGiven("");
    setPaidNow("");
    setShowDiscount(!!discount);
    setProfitShown(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const pct = discount.trim().endsWith("%");
  const discountNum = discount.replace(/%/g, "");
  const cash = parseNonNegative(given) ?? 0;
  const change = roundMoney(cash - t.total);
  // Paying more than the bill on a customer's khata clears old udhar (or leaves an advance).
  const paid = parseNonNegative(paidNow) ?? 0;
  const udharAmount = returning ? t.total : roundMoney(t.total - paid);
  const balanceAfter = roundMoney((customer?.balance ?? 0) + (returning ? -t.total : udharAmount));
  const overLimit = !returning && pay === "udhar" && customer && customer.creditLimit > 0 && balanceAfter > customer.creditLimit;
  const suggestions = useMemo(() => cashSuggestions(t.total), [t.total]);
  const taxRate = t.tax > 0 ? Number(settings?.taxRate) || 0 : 0;
  // A discount that brings the bill (tax included) down to a round ten.
  const roundOff = useMemo(() => (returning ? null : roundOffDiscount(cart, discount, taxRate)), [cart, discount, taxRate, returning]);
  const roundOffBy = roundOff === null ? 0 : roundMoney(t.total - Math.floor(t.total / 10) * 10);
  const profit = useMemo(() => billProfit(cart, t.discount), [cart, t.discount]);
  const canPrice = useCan("billPrice");
  const canProfit = useCan("profit");

  const canSave = t.total > 0 && (pay === "udhar" ? !!customer : pay === "online" || returning || cash === 0 || cash >= t.total);

  async function save() {
    if (!canSave) return;
    await run(async () => {
      const at = new Date().toISOString();
      const items = toTxnItems(cart);
      const description = cart
        .map((l) => `${l.name} ×${Math.round(l.qty * 1000) / 1000}`)
        .join(", ")
        .slice(0, 200);
      const method = pay === "online" ? via : undefined;
      let receiptNo: string;
      if (returning) {
        if (returnOf) await checkReturn(returnOf, items);
        receiptNo = await nextReceiptNo("R");
        await addTransaction({
          type: "return",
          customerId: customer?.id,
          amount: t.total,
          items,
          // The tax in the refund comes off the tax collected, not off the shop's income.
          tax: t.tax || undefined,
          receiptNo,
          returnOf,
          toKhata: pay === "udhar",
          method,
          description,
          date: at,
        });
      } else if (pay !== "udhar") {
        receiptNo = await nextReceiptNo("B");
        await addTransaction({
          type: "sale",
          customerId: customer?.id,
          amount: t.total,
          items,
          discount: t.discount || undefined,
          tax: t.tax || undefined,
          receiptNo,
          method,
          description,
          date: at,
        });
      } else {
        receiptNo = await nextReceiptNo("B");
        await addTransactions([
          {
            type: "credit",
            customerId: customer!.id,
            amount: t.total,
            items,
            discount: t.discount || undefined,
            tax: t.tax || undefined,
            receiptNo,
            description,
            date: at,
          },
          ...(paid > 0
            ? [{ type: "payment" as const, customerId: customer!.id, amount: paid, receiptNo, description: `${tr("paid_on_bill")} ${receiptNo}`, date: at }]
            : []),
        ]);
      }
      if (!returning) {
        // All lines of one item together (pieces and a carton of the same thing).
        const sold = new Map<string, number>();
        for (const l of cart) if (!isCustom(l)) sold.set(l.productId, (sold.get(l.productId) ?? 0) + baseQty(l));
        for (const [id, q] of sold) {
          const p = products.find((x) => x.id === id);
          if (p) notifyIfNewlyLowStock(p.name, roundMoney(p.stock - q), p.minStock, p.unit);
        }
      }
      onSaved({
        receiptNo,
        at,
        lines: cart.map((l) => ({ ...l })),
        totals: t,
        mode: pay,
        method,
        returning: returning || undefined,
        returnOf: returning ? returnOf : undefined,
        customerId: customer?.id,
        cashGiven: !returning && pay === "cash" ? cash : 0,
        change: !returning && pay === "cash" ? Math.max(0, change) : 0,
        paidNow: !returning && pay === "udhar" ? paid : 0,
        customerName: customer?.name ?? "",
        customerPhone: customer?.phone ?? "",
        balanceAfter: pay === "udhar" ? balanceAfter : customer?.balance ?? 0,
        shopName: settings?.shopName ?? "",
        shopPhone: branch?.phone || settings?.phone || "",
        shopAddress: branch?.address || settings?.address || "",
        footer: settings?.receiptFooter ?? "",
        paymentInfo: settings?.paymentInfo ?? "",
        taxRate,
        logo: settings?.logo,
        taxIds: taxIdsOf(settings) || undefined,
      });
    });
  }

  const saveLabel = returning
    ? tr("save_refund", { amount: formatCurrency(t.total) })
    : pay === "cash"
      ? tr("save_bill", { amount: formatCurrency(t.total) })
      : pay === "online"
        ? tr("save_online_bill", { amount: formatCurrency(t.total) })
        : udharAmount > 0
          ? tr("save_udhar_bill", { amount: formatCurrency(udharAmount) })
          : tr("save_bill", { amount: formatCurrency(t.total) });

  const viaChips = (
    <Chips
      value={via}
      onChange={setVia}
      options={[
        { value: "wallet", label: tr("method_wallet") },
        { value: "bank", label: tr("online_bank") },
      ]}
    />
  );

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={returning ? tr("refund_total") : tr("payment")}
      focusField={false}
      footer={
        <Button size="lg" block loading={busy} disabled={!canSave} variant={returning || (pay === "udhar" && udharAmount > 0) ? "gave" : "primary"} onClick={save}>
          {saveLabel}
        </Button>
      }
    >
      <div className="space-y-5">
        {/* Total */}
        <div className="rounded-2xl bg-muted/60 p-4">
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-sm text-muted-foreground">{returning ? tr("refund_total") : tr("total")}</span>
            <span className="num text-4xl font-bold" dir="ltr">
              {formatCurrency(t.total)}
            </span>
          </div>
          {(t.discount > 0 || t.tax > 0) && (
            <p className="num mt-1 text-end text-sm text-muted-foreground" dir="ltr">
              {formatCurrency(t.subtotal)}
              {t.discount > 0 && ` − ${formatCurrency(t.discount)}`}
              {t.tax > 0 && ` + ${tr("tax")} ${formatCurrency(t.tax)}`}
            </p>
          )}
          {!returning && canPrice &&
            (!showDiscount ? (
              <div className="mt-2 flex flex-wrap gap-x-2 gap-y-1">
                <button type="button" onClick={() => setShowDiscount(true)} className="text-sm font-medium text-primary hover:underline">
                  {tr("add_discount")}
                </button>
                {roundOff !== null && roundOffBy > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setDiscount(String(roundOff));
                      setShowDiscount(true);
                    }}
                    className="text-sm font-medium text-primary hover:underline"
                  >
                    · {tr("round_off", { amount: formatCurrency(roundOffBy) })}
                  </button>
                )}
              </div>
            ) : (
              <div className="mt-3">
                <label htmlFor="bill-discount" className="mb-1.5 block text-sm font-medium text-muted-foreground">
                  {tr("discount")}
                </label>
                <div className="flex gap-2">
                  <div dir="ltr" className="flex h-12 min-w-0 flex-1 items-center gap-1.5 rounded-xl border border-input bg-background px-3 focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/30">
                    {!pct && <span className="text-sm text-muted-foreground">{getDefaultCurrency()}</span>}
                    <input
                      id="bill-discount"
                      inputMode="decimal"
                      value={discountNum}
                      onChange={(e) => {
                        const v = digitsOnly(e.target.value).slice(0, 10);
                        setDiscount(pct && v ? v + "%" : v);
                      }}
                      placeholder="0"
                      className="num h-full min-w-0 flex-1 bg-transparent text-lg font-semibold outline-none"
                    />
                    {pct && <span className="text-sm text-muted-foreground">%</span>}
                  </div>
                  <div role="group" aria-label={tr("discount")} className="flex shrink-0 rounded-xl bg-secondary p-1" dir="ltr">
                    {(["rs", "pct"] as const).map((k) => {
                      const on = k === "pct" ? pct : !pct;
                      return (
                        <button
                          key={k}
                          type="button"
                          aria-pressed={on}
                          aria-label={k === "pct" ? tr("discount_pct") : getDefaultCurrency()}
                          onClick={() => setDiscount(k === "pct" ? (discountNum ? discountNum + "%" : "%") : discountNum)}
                          className={cn("h-10 min-w-[2.75rem] rounded-lg px-2 text-sm font-semibold", on ? "bg-card text-foreground shadow-sm" : "text-muted-foreground")}
                        >
                          {k === "pct" ? "%" : getDefaultCurrency()}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            ))}
          {!returning && canSeeProfit && canProfit && cart.length > 0 && (
            <div className="mt-3 border-t border-border/70 pt-2 text-sm">
              {!profitShown ? (
                <button type="button" onClick={() => setProfitShown(true)} className="inline-flex items-center gap-1.5 font-medium text-muted-foreground hover:text-foreground">
                  <Eye className="h-4 w-4" /> {tr("show_profit")}
                </button>
              ) : (
                <div>
                  <div className="flex items-baseline justify-between">
                    <span className="text-muted-foreground">{tr("bill_profit")}</span>
                    <span className={cn("num font-semibold", profit.amount < 0 ? "text-destructive" : "text-success")} dir="ltr">
                      {formatCurrency(profit.amount)}
                    </span>
                  </div>
                  {!profit.complete && <p className="mt-0.5 text-xs text-muted-foreground">{tr("profit_partial")}</p>}
                </div>
              )}
            </div>
          )}
        </div>

        {returning && <p className="-mb-2 text-sm font-medium text-muted-foreground">{tr("refund_how")}</p>}
        <Segmented
          value={pay}
          onChange={setPay}
          options={[
            { value: "cash", label: returning ? tr("refund_cash") : tr("pay_cash") },
            { value: "online", label: tr("pay_online") },
            { value: "udhar", label: returning ? tr("refund_khata") : tr("tag_udhar") },
          ]}
        />

        {/* Customer */}
        <button
          type="button"
          onClick={onChooseCustomer}
          className={cn(
            "flex w-full items-center gap-3 rounded-xl border px-4 py-3 text-start",
            pay === "udhar" && !customer ? "border-destructive/50 bg-destructive/5" : "border-input bg-card hover:bg-muted",
          )}
        >
          {customer ? <Avatar name={customer.name} size="sm" /> : <UserRound className="h-6 w-6 text-muted-foreground" />}
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium">{customer ? customer.name : pay === "udhar" ? tr("choose_customer_req") : tr("choose_customer_opt")}</span>
            {customer && customer.balance !== 0 && (
              <span className="text-sm text-muted-foreground">
                {tr("current_balance")} <bdi className="num">{balanceText(customer.balance, tr)}</bdi>
              </span>
            )}
          </span>
          <ChevronRight className="h-5 w-5 text-muted-foreground rtl:rotate-180" />
        </button>

        {pay === "online" && (
          <div className="space-y-3">
            {viaChips}
            {!returning &&
              (settings?.paymentInfo ? (
                <div className="rounded-xl border border-border bg-card px-4 py-3">
                  <p className="text-xs font-medium text-muted-foreground">{tr("online_pay_to")}</p>
                  <p dir="auto" className="num mt-1 whitespace-pre-wrap text-base font-semibold">
                    {settings.paymentInfo}
                  </p>
                </div>
              ) : (
                <p className="rounded-xl bg-muted px-4 py-3 text-sm text-muted-foreground">{tr("online_no_info")}</p>
              ))}
            {!returning && <p className="text-sm text-muted-foreground">{tr("online_check")}</p>}
          </div>
        )}

        {pay === "cash" && !returning && (
          <div>
            <MoneyInput id="bill-given" label={tr("cash_given")} value={given} onChange={setGiven} strong />
            <div className="mt-2 flex flex-wrap gap-2">
              {suggestions.map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setGiven(String(n))}
                  className={cn("num h-10 rounded-full border px-4 text-sm font-medium", cash === n ? "border-primary bg-accent text-accent-foreground" : "border-input bg-card hover:bg-muted")}
                  dir="ltr"
                >
                  {n.toLocaleString("en-PK")}
                </button>
              ))}
            </div>
            {cash > 0 &&
              (change >= 0 ? (
                <div className="mt-3 rounded-xl bg-success/10 px-4 py-3 text-success">
                  <div className="flex items-baseline justify-between">
                    <span className="font-medium">{tr("change_return")}</span>
                    <span className="num text-2xl font-bold" dir="ltr">
                      {formatCurrency(change)}
                    </span>
                  </div>
                  {change > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        // The change stays with the shop: it pays old udhar, or is kept as advance.
                        setPay("udhar");
                        setPaidNow(String(cash));
                        if (!customer) onChooseCustomer();
                      }}
                      className="mt-1 text-start text-sm font-semibold underline"
                    >
                      {customer && customer.balance > 0
                        ? tr("change_to_old_due", { amount: formatCurrency(Math.min(change, customer.balance)) })
                        : tr("change_to_khata", { amount: formatCurrency(change) })}
                    </button>
                  )}
                </div>
              ) : (
                <div className="mt-3 rounded-xl bg-destructive/10 px-4 py-3 text-destructive">
                  <div className="flex items-baseline justify-between">
                    <span className="font-medium">{tr("short_by")}</span>
                    <span className="num text-2xl font-bold" dir="ltr">
                      {formatCurrency(-change)}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setPay("udhar");
                      setPaidNow(String(cash));
                      if (!customer) onChooseCustomer();
                    }}
                    className="mt-2 text-sm font-semibold underline"
                  >
                    {tr("rest_on_udhar")}
                  </button>
                </div>
              ))}
          </div>
        )}

        {pay === "udhar" && (
          <div className="space-y-3">
            {!returning && <MoneyInput id="bill-paid" label={`${tr("paid_now")} · ${tr("optional")}`} value={paidNow} onChange={setPaidNow} />}
            {returning && customer && <p className="text-sm text-muted-foreground">{tr("refund_khata_help", { name: customer.name })}</p>}
            {customer && (
              <div className="rounded-xl bg-muted px-4 py-3 text-sm">
                {!returning &&
                  (udharAmount >= 0 ? (
                    <div className="flex justify-between">
                      <span>{tr("goes_on_khata")}</span>
                      <span className="num font-semibold text-destructive" dir="ltr">
                        {formatCurrency(udharAmount)}
                      </span>
                    </div>
                  ) : (
                    <div className="flex justify-between">
                      <span>{customer.balance > 0 ? tr("pays_old_due") : tr("kept_as_advance")}</span>
                      <span className="num font-semibold text-success" dir="ltr">
                        {formatCurrency(-udharAmount)}
                      </span>
                    </div>
                  ))}
                <div className={cn("flex justify-between", !returning && "mt-1")}>
                  <span>{tr("new_balance")}</span>
                  <bdi className="num font-semibold">{balanceText(balanceAfter, tr)}</bdi>
                </div>
              </div>
            )}
            {overLimit && (
              <p className="flex items-start gap-2 rounded-xl bg-warning/15 px-3 py-2 text-sm text-warning">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                {tr("over_limit_warn", { limit: formatCurrency(customer!.creditLimit) })}
              </p>
            )}
          </div>
        )}
      </div>
    </Sheet>
  );
}
