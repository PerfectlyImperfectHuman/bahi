import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, ChevronRight, UserRound } from "lucide-react";
import { addTransaction, addTransactions, makeReceiptNo } from "@/lib/db";
import { notifyIfNewlyLowStock } from "@/lib/notifications";
import { useTr } from "@/lib/tr";
import { balanceText } from "@/screens/shared";
import { useBusy } from "@/hooks/useBusy";
import type { CustomerWithBalance } from "@/hooks/useData";
import { useSettings } from "@/hooks/useData";
import { cn, formatCurrency, parseNonNegative, roundMoney } from "@/lib/utils";
import { Sheet } from "@/ui/Sheet";
import { Button } from "@/ui/Button";
import { Segmented } from "@/ui/Segmented";
import { Avatar } from "@/ui/Avatar";
import { MoneyInput } from "@/ui/MoneyInput";
import { cashSuggestions, isCustom, toTxnItems, type CartLine, type Totals } from "./cart";
import type { ReceiptData } from "./Receipt";
import type { Product } from "@/types";

/**
 * Last step of a bill: how is it paid? Cash (with change to return) or
 * udhar on a customer's khata (optionally part paid now).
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
}) {
  const tr = useTr();
  const settings = useSettings();
  const [busy, run] = useBusy();
  const [mode, setMode] = useState<"cash" | "udhar">("cash");
  const [given, setGiven] = useState("");
  const [paidNow, setPaidNow] = useState("");
  const [showDiscount, setShowDiscount] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (startUdhar) setMode("udhar");
    setGiven("");
    setPaidNow("");
    setShowDiscount(!!discount);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const cash = parseNonNegative(given) ?? 0;
  const change = roundMoney(cash - t.total);
  const paid = Math.min(parseNonNegative(paidNow) ?? 0, t.total);
  const udharAmount = roundMoney(t.total - paid);
  const balanceAfter = roundMoney((customer?.balance ?? 0) + udharAmount);
  const overLimit = mode === "udhar" && customer && customer.creditLimit > 0 && balanceAfter > customer.creditLimit;
  const suggestions = useMemo(() => cashSuggestions(t.total), [t.total]);
  const roundOff = t.subtotal >= 100 ? roundMoney(t.subtotal - Math.floor(t.subtotal / 10) * 10) : 0;

  const canSave = t.total > 0 && (mode === "cash" ? cash === 0 || cash >= t.total : !!customer);

  async function save() {
    if (!canSave) return;
    await run(async () => {
      const at = new Date().toISOString();
      const receiptNo = makeReceiptNo("B");
      const items = toTxnItems(cart);
      const description = cart
        .map((l) => `${l.name} ×${Math.round(l.qty * 1000) / 1000}`)
        .join(", ")
        .slice(0, 200);
      if (mode === "cash") {
        await addTransaction({
          type: "sale",
          customerId: customer?.id,
          amount: t.total,
          items,
          discount: t.discount || undefined,
          tax: t.tax || undefined,
          receiptNo,
          description,
          date: at,
        });
      } else {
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
            ? [{ type: "payment" as const, customerId: customer!.id, amount: paid, description: `${tr("paid_on_bill")} ${receiptNo}`, date: at }]
            : []),
        ]);
      }
      for (const l of cart) {
        if (isCustom(l)) continue;
        const p = products.find((x) => x.id === l.productId);
        if (p) notifyIfNewlyLowStock(p.name, roundMoney(p.stock - l.qty), p.minStock, p.unit);
      }
      onSaved({
        receiptNo,
        at,
        lines: cart.map((l) => ({ ...l })),
        totals: t,
        mode,
        cashGiven: mode === "cash" ? cash : 0,
        change: mode === "cash" ? Math.max(0, change) : 0,
        paidNow: mode === "udhar" ? paid : 0,
        customerName: customer?.name ?? "",
        customerPhone: customer?.phone ?? "",
        balanceAfter: mode === "udhar" ? balanceAfter : customer?.balance ?? 0,
        shopName: settings?.shopName ?? "",
        shopPhone: settings?.phone ?? "",
        shopAddress: settings?.address ?? "",
        footer: settings?.receiptFooter ?? "",
        paymentInfo: settings?.paymentInfo ?? "",
        taxRate: t.tax > 0 ? Number(settings?.taxRate) || 0 : 0,
      });
    });
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={tr("payment")}
      focusField={false}
      footer={
        <Button size="lg" block loading={busy} disabled={!canSave} variant={mode === "udhar" ? "gave" : "primary"} onClick={save}>
          {mode === "cash" ? tr("save_bill", { amount: formatCurrency(t.total) }) : tr("save_udhar_bill", { amount: formatCurrency(udharAmount) })}
        </Button>
      }
    >
      <div className="space-y-5">
        {/* Total */}
        <div className="rounded-2xl bg-muted/60 p-4">
          <div className="flex items-baseline justify-between">
            <span className="text-sm text-muted-foreground">{tr("total")}</span>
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
          {!showDiscount ? (
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" onClick={() => setShowDiscount(true)} className="text-sm font-medium text-primary hover:underline">
                {tr("add_discount")}
              </button>
              {roundOff > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setDiscount(String(roundOff));
                    setShowDiscount(true);
                  }}
                  className="text-sm font-medium text-primary hover:underline"
                >
                  · {tr("round_off", { amount: formatCurrency(roundOff) })}
                </button>
              )}
            </div>
          ) : (
            <div className="mt-3">
              <MoneyInput id="bill-discount" label={tr("discount")} value={discount} onChange={setDiscount} />
            </div>
          )}
        </div>

        <Segmented
          value={mode}
          onChange={setMode}
          options={[
            { value: "cash", label: tr("pay_cash") },
            { value: "udhar", label: tr("pay_udhar") },
          ]}
        />

        {/* Customer */}
        <button
          type="button"
          onClick={onChooseCustomer}
          className={cn(
            "flex w-full items-center gap-3 rounded-xl border px-4 py-3 text-start",
            mode === "udhar" && !customer ? "border-destructive/50 bg-destructive/5" : "border-input bg-card hover:bg-muted",
          )}
        >
          {customer ? <Avatar name={customer.name} size="sm" /> : <UserRound className="h-6 w-6 text-muted-foreground" />}
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium">{customer ? customer.name : mode === "udhar" ? tr("choose_customer_req") : tr("choose_customer_opt")}</span>
            {customer && customer.balance !== 0 && (
              <span className="text-sm text-muted-foreground">
                {tr("current_balance")} <bdi className="num">{balanceText(customer.balance, tr)}</bdi>
              </span>
            )}
          </span>
          <ChevronRight className="h-5 w-5 text-muted-foreground rtl:rotate-180" />
        </button>

        {mode === "cash" ? (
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
                <div className="mt-3 flex items-baseline justify-between rounded-xl bg-success/10 px-4 py-3 text-success">
                  <span className="font-medium">{tr("change_return")}</span>
                  <span className="num text-2xl font-bold" dir="ltr">
                    {formatCurrency(change)}
                  </span>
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
                      setMode("udhar");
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
        ) : (
          <div className="space-y-3">
            <MoneyInput id="bill-paid" label={`${tr("paid_now")} · ${tr("optional")}`} value={paidNow} onChange={setPaidNow} />
            {customer && (
              <div className="rounded-xl bg-muted px-4 py-3 text-sm">
                <div className="flex justify-between">
                  <span>{tr("goes_on_khata")}</span>
                  <span className="num font-semibold text-destructive" dir="ltr">
                    {formatCurrency(udharAmount)}
                  </span>
                </div>
                <div className="mt-1 flex justify-between">
                  <span>{tr("new_balance")}</span>
                  <span className="num font-semibold" dir="ltr">
                    {formatCurrency(balanceAfter)}
                  </span>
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
