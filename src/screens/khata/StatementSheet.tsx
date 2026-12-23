import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Image as ImageIcon, MessageCircle, Printer } from "lucide-react";
import { toast } from "sonner";
import { useTr } from "@/lib/tr";
import { useLanguage } from "@/contexts/LanguageContext";
import { useSettings } from "@/hooks/useData";
import { cn, formatCurrency, roundMoney, shareOnWhatsApp, sumMoney, toLocalDateInput, todayLocal } from "@/lib/utils";
import { Sheet } from "@/ui/Sheet";
import { Button } from "@/ui/Button";
import { Chips } from "@/ui/Segmented";
import { Money } from "@/ui/Money";
import { shareImage } from "@/lib/fileShare";
import { describe, type RegisterLine } from "./register";
import { balanceText } from "../shared";
import { statementPicture } from "./statementImage";
import type { PartyKind } from "./PartyFormSheet";
import type { Customer, Supplier } from "@/types";

type Period = "month" | "last" | "all" | "pick";

function periodStart(p: Period, from: string): string | null {
  if (p === "pick") return from || null;
  const t = todayLocal();
  const [y, m] = t.split("-").map(Number);
  if (p === "month") return `${y}-${String(m).padStart(2, "0")}-01`;
  if (p === "last") {
    const d = new Date(y, m - 2, 1);
    return toLocalDateInput(d);
  }
  return null;
}
function periodEnd(p: Period, to: string): string | null {
  if (p === "pick") return to || null;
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
  const [from, setFrom] = useState(() => periodStart("month", "") ?? "");
  const [to, setTo] = useState(() => todayLocal());
  const [drawing, setDrawing] = useState(false);
  const isC = kind === "c";

  const view = useMemo(() => {
    const start = periodStart(period, from);
    const end = periodEnd(period, to);
    const inRange = (l: RegisterLine) => {
      const d = toLocalDateInput(l.t.date);
      return (!start || d >= start) && (!end || d <= end);
    };
    const before = start ? lines.filter((l) => toLocalDateInput(l.t.date) < start) : [];
    const openBal = before.length ? before[before.length - 1].balance : opening;
    const rows = lines.filter((l) => inRange(l) && !l.info);
    const closing = rows.length ? rows[rows.length - 1].balance : openBal;
    return {
      start,
      end,
      openBal,
      rows,
      closing: period === "all" ? balance : closing,
      plus: sumMoney(rows.map((r) => r.plus)),
      minus: sumMoney(rows.map((r) => r.minus)),
    };
  }, [lines, period, from, to, opening, balance]);

  const fmtDate = (iso: string) => new Date(iso).toLocaleDateString(lang === "ur" ? "ur-PK" : "en-PK", { day: "numeric", month: "short" });

  const longDate = (ymd: string) => new Date(`${ymd}T12:00:00`).toLocaleDateString(lang === "ur" ? "ur-PK" : "en-PK", { day: "numeric", month: "short", year: "numeric" });
  const periodText =
    period === "all" && !view.start
      ? tr("all_time")
      : `${view.start ? longDate(view.start) : "…"} – ${longDate(view.end ?? todayLocal())}`;
  const plusLabel = tr(isC ? "col_gave" : "col_took");
  const minusLabel = tr(isC ? "col_got" : "col_paid");

  // A balance below zero is an advance, never shown as a bare amount that reads as "owed".
  const bal = (n: number) => balanceText(n, tr);

  async function sharePicture() {
    setDrawing(true);
    const cut = Math.max(0, view.rows.length - 120);
    const shown = view.rows.slice(cut);
    try {
      const blob = await statementPicture({
        rtl: lang === "ur",
        shop: settings?.shopName ?? "",
        shopPhone: settings?.phone ?? "",
        title: `${tr("statement")}: ${party.name}`,
        period: periodText,
        labels: {
          date: tr("date"),
          entry: tr("stmt_entry"),
          plus: plusLabel,
          minus: minusLabel,
          balance: tr("stmt_balance"),
          opening: tr("opening_short"),
          closing: tr("closing_short"),
          footer: tr("stmt_generated"),
          payTo: tr("msg_pay_to"),
        },
        rows: shown.map((r) => ({
          date: fmtDate(r.t.date),
          text: describe(r, tr),
          plus: r.plus ? formatCurrency(r.plus) : "",
          minus: r.minus ? formatCurrency(r.minus) : "",
          balance: bal(r.balance),
        })),
        // When older rows are left off the picture, open from the balance just before the first row drawn.
        opening: bal(cut > 0 ? view.rows[cut - 1].balance : view.openBal),
        closing: bal(view.closing),
        plusTotal: formatCurrency(view.plus),
        minusTotal: formatCurrency(view.minus),
        closingOwed: isC && view.closing > 0,
        paymentInfo: isC && view.closing > 0 ? (settings?.paymentInfo ?? "") : "",
      });
      const safe = party.name.replace(/[^\p{L}\p{N}]+/gu, "-").slice(0, 30) || "khata";
      await shareImage(blob, `${safe}-${todayLocal()}.png`);
    } catch {
      toast.error(tr("picture_failed"));
    } finally {
      setDrawing(false);
    }
  }

  function asText(): string {
    const head = settings?.shopName ? tr("statement_title", { name: party.name, shop: settings.shopName }) : `${tr("statement")}: ${party.name}`;
    const body = view.rows
      .map((r) => `${fmtDate(r.t.date)}  ${r.plus ? "+" + formatCurrency(r.plus) : "−" + formatCurrency(r.minus)}  ${describe(r, tr).slice(0, 30)}`)
      .join("\n");
    return [
      head,
      periodText,
      `${tr("opening_short")}: ${bal(view.openBal)}`,
      body,
      "———",
      `${plusLabel}: ${formatCurrency(view.plus)}`,
      `${minusLabel}: ${formatCurrency(view.minus)}`,
      `*${tr("closing_short")}: ${bal(view.closing)}*`,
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
          <div className="grid grid-cols-[3rem_1fr_1fr] gap-2 sm:grid-cols-[auto_1fr_1fr] sm:gap-3">
            <Button size="lg" variant="secondary" aria-label={tr("print")} title={tr("print")} onClick={() => window.print()} className="px-0 sm:px-5">
              <Printer className="h-5 w-5" />
              <span className="hidden sm:inline">{tr("print")}</span>
            </Button>
            <Button size="lg" variant="secondary" className="min-w-0 px-2.5 sm:px-5" icon={<ImageIcon className="h-5 w-5" />} loading={drawing} onClick={() => void sharePicture()}>
              {tr("share_picture")}
            </Button>
            <Button size="lg" variant="got" className="min-w-0 px-2.5 sm:px-5" icon={<MessageCircle className="h-5 w-5" />} onClick={() => shareOnWhatsApp(asText(), party.phone || undefined)}>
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
            { value: "pick", label: tr("period_pick") },
          ]}
        />
        {period === "pick" && (
          <div className="mt-3 grid grid-cols-2 gap-3">
            <label className="block text-sm font-medium text-muted-foreground">
              {tr("date_from")}
              <input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} className="mt-1 h-12 w-full min-w-0 rounded-xl border border-input bg-card px-3 text-base text-foreground" />
            </label>
            <label className="block text-sm font-medium text-muted-foreground">
              {tr("date_to")}
              <input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className="mt-1 h-12 w-full min-w-0 rounded-xl border border-input bg-card px-3 text-base text-foreground" />
            </label>
          </div>
        )}
        <p className="mt-3 text-sm text-muted-foreground">{periodText}</p>

        <div className="mt-4 grid grid-cols-3 overflow-hidden rounded-2xl border border-border text-center">
          <Stat label={plusLabel} value={view.plus} tone={isC ? "gave" : "plain"} />
          <Stat label={minusLabel} value={view.minus} tone="got" className="border-x border-border" />
          <Stat
            label={view.closing < 0 ? `${tr("closing_short")} · ${tr("advance")}` : tr("closing_short")}
            value={Math.abs(view.closing)}
            tone={view.closing < 0 ? "got" : "plain"}
            strong
          />
        </div>

        <ul className="mt-4 divide-y divide-border rounded-2xl border border-border text-sm">
          <li className="flex justify-between px-4 py-2.5 text-muted-foreground">
            <span>{tr("opening_short")}</span>
            <span className="num" dir="ltr">{bal(view.openBal)}</span>
          </li>
          {view.rows.length === 0 && <li className="px-4 py-6 text-center text-muted-foreground">{tr("no_entries_period")}</li>}
          {view.rows.map((r) => (
            <li key={r.t.id} className="grid grid-cols-[4.5rem_1fr_auto] items-baseline gap-2 px-4 py-2.5">
              <span className="text-muted-foreground">{fmtDate(r.t.date)}</span>
              <span className="truncate">{describe(r, tr)}</span>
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
              <div style={{ textAlign: "center" }}>{`${tr("statement")}: ${party.name}`}</div>
              <div style={{ textAlign: "center", marginBottom: 4 }}>{periodText}</div>
              <div style={{ borderTop: "1px dashed #000", margin: "4px 0" }} />
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span>{tr("opening_short")}</span>
                <span>{bal(view.openBal)}</span>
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
                <span>{bal(view.closing)}</span>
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
    <div className={cn("min-w-0 px-1.5 py-3", className)}>
      <p className="text-xs text-muted-foreground">{label}</p>
      <Money value={value} tone={tone} className={cn("mt-0.5 block text-sm sm:text-base", strong ? "font-bold" : "font-semibold")} />
    </div>
  );
}
