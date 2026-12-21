/**
 * The report on A4 paper (or "Save as PDF" in the print dialog), for the
 * shop's records or its accountant. Black on white, plain tables. Shown only
 * while <html> has the `printing-report` class (see index.css), so the
 * receipt printing elsewhere in the app is untouched.
 */
import { createPortal } from "react-dom";
import type { ReactNode } from "react";
import { useTr } from "@/lib/tr";
import { formatSignedCurrency } from "@/lib/utils";
import { expenseLabel } from "../shared";
import { unitLabel } from "@/screens/items/ItemSheet";
import { SALE_WAYS } from "./compute";
import { WAY_KEY, type ReportData } from "./ReportTabs";

const cellStyle = { padding: "4px 6px", borderBottom: "1px solid #ddd", textAlign: "start" as const };
const numStyle = { ...cellStyle, textAlign: "end" as const, whiteSpace: "nowrap" as const, fontVariantNumeric: "tabular-nums" };

function Table({ title, head, rows }: { title: string; head?: string[]; rows: (string | number)[][] }) {
  if (!rows.length) return null;
  return (
    <section style={{ breakInside: "avoid", marginTop: 14 }}>
      <h2 style={{ fontSize: 13, fontWeight: 700, margin: "0 0 4px" }}>{title}</h2>
      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11 }}>
        {head && (
          <thead>
            <tr>
              {head.map((h, i) => (
                <th key={i} style={{ ...(i ? numStyle : cellStyle), fontWeight: 600, borderBottom: "1px solid #000" }}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
        )}
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((c, j) => (
                <td key={j} style={j ? numStyle : cellStyle}>
                  {typeof c === "number" ? formatSignedCurrency(c) : c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export function ReportPrint({ d, shop, period, lang }: { d: ReportData; shop: string; period: string; lang: "en" | "ur" }) {
  const tr = useTr();
  const c = d.cur;
  const hasCost = c.costedRevenue > 0;
  const fmt = (ymd: string) => new Date(`${ymd}T12:00:00`).toLocaleDateString(lang === "ur" ? "ur-PK" : "en-PK", { day: "numeric", month: "short", year: "numeric" });
  const qty = (q: number, u: string) => `${(Math.round(q * 100) / 100).toLocaleString("en-PK")} ${unitLabel(u)}`;
  const summary: (string | number)[][] = [
    [tr("rp_sales"), c.revenue],
    ...(hasCost ? [[tr("rp_cogs"), c.cogs] as (string | number)[]] : []),
    ...(hasCost && c.uncosted > 0 ? [[tr("rp_no_cost"), c.uncosted] as (string | number)[]] : []),
    [tr("expenses"), c.expenses],
    ...(hasCost ? [[tr(c.profit >= 0 ? "rp_profit" : "rp_loss"), c.profit] as (string | number)[]] : []),
    [tr("rp_bills"), String(c.saleCount)],
    [tr("rp_avg_bill"), c.saleCount ? Math.round(c.revenue / c.saleCount) : 0],
    ...(c.returns ? [[tr("rp_returns"), c.returns] as (string | number)[]] : []),
    ...(c.discounts ? [[tr("rp_discounts"), c.discounts] as (string | number)[]] : []),
    ...(c.tax ? [[tr("rp_tax"), c.tax] as (string | number)[]] : []),
  ];
  const khata: (string | number)[][] = [
    [tr("udhar_given"), c.udharGiven],
    [tr("rp_got_back"), c.recovered],
    [`${tr("rp_to_collect_now")} (${tr("rp_right_now")})`, d.outstanding],
    ...(c.purchases || c.supplierPaid || d.toPay
      ? [
          [tr("rp_bought"), c.purchases] as (string | number)[],
          [tr("supplier_payments"), c.supplierPaid] as (string | number)[],
          [`${tr("rp_to_pay_now")} (${tr("rp_right_now")})`, d.toPay] as (string | number)[],
        ]
      : []),
  ];
  const body: ReactNode = (
    <div dir={lang === "ur" ? "rtl" : "ltr"} style={{ color: "#000", background: "#fff", fontSize: 11, fontFamily: "inherit" }}>
      <header style={{ borderBottom: "2px solid #000", paddingBottom: 6 }}>
        <div style={{ fontSize: 18, fontWeight: 700 }}>{shop}</div>
        <div style={{ fontSize: 12 }}>
          {tr("reports")} · {period} · {fmt(d.range.start)}
          {d.range.end !== d.range.start ? ` – ${fmt(d.range.end)}` : ""}
        </div>
      </header>
      <Table title={tr("rp_tab_summary")} rows={summary} />
      <Table title={tr("rp_how_paid")} rows={SALE_WAYS.filter((w) => c.byMethod[w] > 0).map((w) => [tr(WAY_KEY[w]), c.byMethod[w]])} />
      <Table title={tr("rp_money_flow")} rows={[[tr("rp_money_in"), d.flow.moneyIn], [tr("rp_money_out"), d.flow.moneyOut]]} />
      <Table title={tr("rp_tab_khata")} rows={khata} />
      <Table
        title={tr("rp_best_items")}
        head={["", tr("rp_by_qty"), tr("rp_sales"), tr("rp_profit")]}
        rows={d.items.slice(0, 30).map((i) => [i.name, qty(i.qty, i.unit), i.revenue, i.profit === null ? "—" : i.profit])}
      />
      <Table title={tr("expenses")} rows={d.exp.map((e) => [expenseLabel(e.category, tr), e.amount])} />
      <Table title={tr("rp_best_customers")} head={["", tr("rp_bills"), tr("rp_sales")]} rows={d.customers.map((x) => [x.name, String(x.bills), x.bought])} />
      {d.stock.items > 0 && (
        <Table
          title={`${tr("rp_stock_now")} (${tr("rp_right_now")})`}
          rows={[
            [tr("rp_at_cost"), d.stock.atCost],
            [tr("rp_at_price"), d.stock.atPrice],
          ]}
        />
      )}
      <footer style={{ marginTop: 16, fontSize: 9, color: "#555" }}>
        {tr("rp_printed_on", { date: new Date().toLocaleString(lang === "ur" ? "ur-PK" : "en-PK", { dateStyle: "medium", timeStyle: "short" }) })} · Bahi
      </footer>
    </div>
  );
  return createPortal(<div className="report-print-area hidden">{body}</div>, document.body);
}

/** Print the report on A4: the page size and what shows are set only for this print. */
export function printReport() {
  const html = document.documentElement;
  const style = document.createElement("style");
  style.textContent = "@page { size: A4; margin: 12mm; }";
  document.head.appendChild(style);
  html.classList.add("printing-report");
  let done = false;
  const cleanup = () => {
    if (done) return;
    done = true;
    html.classList.remove("printing-report");
    style.remove();
    window.removeEventListener("afterprint", cleanup);
  };
  window.addEventListener("afterprint", cleanup);
  try {
    window.print();
  } catch {
    cleanup();
  }
  // Phones whose print never reports back: put things back after a while.
  window.setTimeout(cleanup, 60_000);
}
