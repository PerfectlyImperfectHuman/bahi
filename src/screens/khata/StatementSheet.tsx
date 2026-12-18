import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { MessageCircle, Printer } from "lucide-react";
import { useTr } from "@/lib/tr";
import { useLanguage } from "@/contexts/LanguageContext";
import { useSettings } from "@/hooks/useData";
import { cn, formatCurrency, roundMoney, shareOnWhatsApp, sumMoney, toLocalDateInput, todayLocal } from "@/lib/utils";
import { Sheet } from "@/ui/Sheet";
import { Button } from "@/ui/Button";
import { Chips } from "@/ui/Segmented";
import { Money } from "@/ui/Money";
import type { RegisterLine } from "./PartyPage";
import type { PartyKind } from "./PartyFormSheet";
import type { Customer, Supplier } from "@/types";

type Period = "month" | "last" | "all";

function periodStart(p: Period): string | null {
  const t = todayLocal();
  const [y, m] = t.split("-").map(Number);
  if (p === "month") return `${y}-${String(m).padStart(2, "0")}-01`;
  if (p === "last") {
    const d = new Date(y, m - 2, 1);
    return toLocalDateInput(d);
  }
  return null;
}
function periodEnd(p: Period): string | null {
  if (p !== "last") return null;
  const [y, m] = todayLocal().split("-").map(Number);
  return toLocalDateInput(new Date(y, m - 1, 0));
}

/** A clean statement for a period: opening, every entry, closing. Share on WhatsApp or print. */
export function StatementSheet({
  open,
  onClose,
  kind,
  party,
  lines,
  balance,
  opening,
}: {
  open: boolean;
  onClose: () => void;
  kind: PartyKind;
  party: Customer | Supplier;
  lines: RegisterLine[];
  balance: number;
  opening: number;
}) {
  const tr = useTr();
  const { lang } = useLanguage();
  const settings = useSettings();
  const [period, setPeriod] = useState<Period>("month");
  const isC = kind === "c";

  const view = useMemo(() => {
    const start = periodStart(period);
    const end = periodEnd(period);
    const inRange = (l: RegisterLine) => {
      const d = toLocalDateInput(l.t.date);
      return (!start || d >= start) && (!end || d <= end);
    };
    const before = start ? lines.filter((l) => toLocalDateInput(l.t.date) < start) : [];
    const openBal = before.length ? before[before.length - 1].balance : opening;
    const rows = lines.filter((l) => inRange(l) && !l.info);
    const closing = rows.length ? rows[rows.length - 1].balance : openBal;
    return {
      openBal,
      rows,
      closing: period === "all" ? balance : closing,
      plus: sumMoney(rows.map((r) => r.plus)),
      minus: sumMoney(rows.map((r) => r.minus)),
    };
  }, [lines, period, opening, balance]);

  const fmtDate = (iso: string) => new Date(iso).toLocaleDateString(lang === "ur" ? "ur-PK" : "en-PK", { day: "numeric", month: "short" });

  function asText(): string {
    const head = `${settings?.shopName ? settings.shopName + "\n" : ""}${tr("statement_title", { name: party.name })}`;
    const body = view.rows
      .map((r) => `${fmtDate(r.t.date)}  ${r.plus ? "+" + formatCurrency(r.plus) : "−" + formatCurrency(r.minus)}${r.t.description ? "  " + r.t.description.slice(0, 30) : ""}`)
      .join("\n");
    return [
      head,
      `${tr("opening_short")}: ${formatCurrency(view.openBal)}`,
      body,
      "———",
      `${tr(isC ? "col_gave" : "col_took")}: ${formatCurrency(view.plus)}`,
      `${tr(isC ? "col_got" : "col_paid")}: ${formatCurrency(view.minus)}`,
      `*${tr("closing_short")}: ${formatCurrency(view.closing)}*`,
      settings?.paymentInfo && view.closing > 0 ? `\n${tr("msg_pay_to")}\n${settings.paymentInfo}` : "",
    ]
      .filter(Boolean)
      .join("\n");
  }

  return (
    <>
      <Sheet
        open={open}
        onClose={onClose}
        title={tr("statement")}
        subtitle={party.name}
        wide
        footer={
          <div className="grid grid-cols-2 gap-3">
            <Button size="lg" variant="secondary" icon={<Printer className="h-5 w-5" />} onClick={() => window.print()}>
              {tr("print")}
            </Button>
            <Button size="lg" variant="got" icon={<MessageCircle className="h-5 w-5" />} onClick={() => shareOnWhatsApp(asText(), party.phone || undefined)}>
              {tr("whatsapp")}
            </Button>
          </div>
        }
      >
        <Chips
          value={period}
          onChange={setPeriod}
          options={[
            { value: "month", label: tr("this_month") },
            { value: "last", label: tr("last_month") },
            { value: "all", label: tr("all_time") },
          ]}
        />

        <div className="mt-4 grid grid-cols-3 overflow-hidden rounded-2xl border border-border text-center">
          <Stat label={tr(isC ? "col_gave" : "col_took")} value={view.plus} tone={isC ? "gave" : "plain"} />
          <Stat label={tr(isC ? "col_got" : "col_paid")} value={view.minus} tone="got" className="border-x border-border" />
          <Stat label={tr("closing_short")} value={view.closing} tone="plain" strong />
        </div>

        <ul className="mt-4 divide-y divide-border rounded-2xl border border-border text-sm">
          <li className="flex justify-between px-4 py-2.5 text-muted-foreground">
            <span>{tr("opening_short")}</span>
            <span className="num" dir="ltr">{formatCurrency(view.openBal)}</span>
          </li>
          {view.rows.length === 0 && <li className="px-4 py-6 text-center text-muted-foreground">{tr("no_entries_period")}</li>}
          {view.rows.map((r) => (
            <li key={r.t.id} className="grid grid-cols-[4.5rem_1fr_auto] items-baseline gap-2 px-4 py-2.5">
              <span className="text-muted-foreground">{fmtDate(r.t.date)}</span>
              <span className="truncate">{r.t.description || (r.plus ? tr(isC ? "udhar" : "goods_taken") : tr(isC ? "payment_received" : "payment_made"))}</span>
              <span className={cn("num font-medium", r.plus ? (isC ? "text-destructive" : "") : "text-success")} dir="ltr">
                {r.plus ? "+" : "−"}
                {formatCurrency(r.plus || r.minus)}
              </span>
            </li>
          ))}
        </ul>
      </Sheet>

      {open &&
        createPortal(
          <div className="receipt-print-area hidden print:block">
            <div className="receipt-58" style={{ fontFamily: "monospace", fontSize: 10, padding: "2mm" }}>
              <div style={{ textAlign: "center", fontWeight: 700, fontSize: 13 }}>{settings?.shopName}</div>
              <div style={{ textAlign: "center", marginBottom: 4 }}>{tr("statement_title", { name: party.name })}</div>
              <div style={{ borderTop: "1px dashed #000", margin: "4px 0" }} />
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span>{tr("opening_short")}</span>
                <span>{formatCurrency(view.openBal)}</span>
              </div>
              {view.rows.map((r) => (
                <div key={r.t.id} style={{ display: "flex", justifyContent: "space-between", gap: 4 }}>
                  <span>{fmtDate(r.t.date)}</span>
                  <span>
                    {r.plus ? "+" : "-"}
                    {roundMoney(r.plus || r.minus).toLocaleString()}
                  </span>
                </div>
              ))}
              <div style={{ borderTop: "1px solid #000", margin: "4px 0" }} />
              <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700 }}>
                <span>{tr("closing_short")}</span>
                <span>{formatCurrency(view.closing)}</span>
              </div>
              {settings?.paymentInfo && <div style={{ marginTop: 6, whiteSpace: "pre-wrap" }}>{settings.paymentInfo}</div>}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

function Stat({ label, value, tone, className, strong }: { label: string; value: number; tone: "gave" | "got" | "plain"; className?: string; strong?: boolean }) {
  return (
    <div className={cn("px-2 py-3", className)}>
      <p className="text-xs text-muted-foreground">{label}</p>
      <Money value={value} tone={tone} className={cn("mt-0.5 block", strong ? "font-bold" : "font-semibold")} />
    </div>
  );
}
