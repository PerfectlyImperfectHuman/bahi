/**
 * The five report tabs. Each answers one question a shopkeeper asks:
 * Summary — did I earn? Sales — when and how do I sell? Items — what sells,
 * what is stuck, what will run out? Khata — who owes, who buys? Expenses —
 * where did the money go?
 */
import { Link } from "react-router-dom";
import { AlertTriangle, ChevronRight, TrendingDown, TrendingUp } from "lucide-react";
import { useState } from "react";
import { useTr, type TrKey } from "@/lib/tr";
import { cn, formatCurrency } from "@/lib/utils";
import { Money } from "@/ui/Money";
import { Segmented } from "@/ui/Segmented";
import { unitLabel } from "@/screens/items/ItemSheet";
import { expenseLabel } from "../shared";
import { BarList, Card, Columns, Figure, Line, NowBadge, SalesChart, pct } from "./ReportKit";
import {
  SALE_WAYS,
  type Bucket,
  type ItemStat,
  type Range,
  type RunningOut,
  type SaleWay,
  type SlowPayer,
  type StockWorth,
  type StuckItem,
  type Totals,
  type moneyFlow,
  type monthPace,
  type gallaCounts,
  type salesByHour,
  type salesByWeekday,
  type categorySales,
  type topCustomers,
  type supplierTotals,
  type udharAges,
  type expenseBreakdown,
  type expenseByMethod,
} from "./compute";
import type { Expense } from "@/types";

export interface ReportData {
  range: Range;
  /** "last month by this date" etc.; "" when there is no comparison. */
  prevName: string;
  cur: Totals;
  prev: Totals | null;
  chart: { unit: "day" | "month"; buckets: Bucket[] };
  hours: ReturnType<typeof salesByHour>;
  weekdays: ReturnType<typeof salesByWeekday>;
  flow: ReturnType<typeof moneyFlow>;
  pace: ReturnType<typeof monthPace>;
  galla: ReturnType<typeof gallaCounts>;
  items: ItemStat[];
  cats: ReturnType<typeof categorySales>;
  stock: StockWorth;
  running: RunningOut[];
  stuck: StuckItem[];
  ages: ReturnType<typeof udharAges>;
  slow: SlowPayer[];
  outstanding: number;
  toPay: number;
  customers: ReturnType<typeof topCustomers>;
  suppliers: ReturnType<typeof supplierTotals>;
  exp: ReturnType<typeof expenseBreakdown>;
  prevExp: ReturnType<typeof expenseBreakdown> | null;
  expMethod: ReturnType<typeof expenseByMethod>;
  bigExp: Expense[];
  days: number;
}

type Lang = "en" | "ur";
const locale = (lang: Lang) => (lang === "ur" ? "ur-PK" : "en-PK");

export const WAY_KEY: Record<SaleWay, TrKey> = {
  cash: "method_cash",
  wallet: "method_wallet",
  bank: "method_bank",
  cheque: "method_cheque",
  udhar: "udhar",
};

function Empty({ text }: { text: string }) {
  return <p className="rounded-2xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">{text}</p>;
}

// ── Summary ─────────────────────────────────────────────────────────────────

export function SummaryTab({ d, onKhata }: { d: ReportData; onKhata: () => void }) {
  const tr = useTr();
  const c = d.cur;
  const f = d.flow;
  return (
    <>
      <ProfitCard d={d} />

      <section className="grid grid-cols-2 gap-3 rounded-2xl border border-border bg-card p-4" aria-label={tr("rp_bills")}>
        <Figure label={tr("rp_bills")} value={c.saleCount} money={false} />
        <Figure label={tr("rp_avg_bill")} value={c.saleCount ? Math.round(c.revenue / c.saleCount) : 0} />
        <Figure label={tr("udhar_given")} value={c.udharGiven} tone="gave" />
        <Figure label={tr("rp_got_back")} value={c.recovered} tone="got" />
      </section>

      {(f.moneyIn > 0 || f.moneyOut > 0) && (
        <Card title={tr("rp_money_flow")} note={tr("rp_flow_note")} label={tr("rp_money_flow")}>
          <dl className="space-y-2 text-sm">
            <Line label={tr("rp_in_sales")} value={f.sales} sign="+" />
            <Line label={tr("rp_in_received")} value={f.received} sign="+" />
            <Line label={tr("expenses")} value={f.expenses} sign="−" />
            <Line label={tr("supplier_payments")} value={f.supplierPaid} sign="−" />
            {f.returnsPaid > 0 && <Line label={tr("returns_paid")} value={f.returnsPaid} sign="−" />}
            <Line label={tr(f.net >= 0 ? "rp_net_left" : "rp_net_short")} value={Math.abs(f.net)} sign="=" strong tone={f.net >= 0 ? "got" : "gave"} />
          </dl>
        </Card>
      )}

      {d.galla.days > 0 && (
        <Card title={tr("rp_galla_counts")} right={<span className="text-sm text-muted-foreground">{tr("rp_galla_days", { n: d.galla.days })}</span>}>
          <div className="grid grid-cols-2 gap-3">
            <Figure label={tr("rp_galla_short")} value={d.galla.short} tone="gave" />
            <Figure label={tr("rp_galla_over")} value={d.galla.over} tone="got" />
          </div>
        </Card>
      )}

      <button
        type="button"
        onClick={onKhata}
        className="flex w-full items-center justify-between gap-3 rounded-2xl border border-border bg-card p-4 text-start hover:bg-muted/40"
      >
        <span className="text-sm text-muted-foreground">{tr("rp_to_collect_now")}</span>
        <span className="flex items-center gap-1">
          <Money value={d.outstanding} tone={d.outstanding > 0 ? "gave" : "muted"} className="font-semibold" />
          <ChevronRight className="h-4 w-4 text-muted-foreground rtl:rotate-180" />
        </span>
      </button>
    </>
  );
}

/**
 * The hero: profit (or sales, when no item has a cost price yet) and the plain
 * sum that produces it, so the number can be trusted.
 */
function ProfitCard({ d }: { d: ReportData }) {
  const tr = useTr();
  const c = d.cur;
  const prev = d.prev;
  const hasCost = c.costedRevenue > 0;
  const big = hasCost ? c.profit : c.revenue;
  const before = prev ? (hasCost ? (prev.costedRevenue > 0 ? prev.profit : null) : prev.revenue) : null;
  const delta = before === null ? null : big - before;
  const margin = hasCost ? pct(c.costedRevenue - c.cogs, c.costedRevenue) : null;

  return (
    <section className="rounded-2xl border border-border bg-card p-4" aria-label={tr(hasCost ? (c.profit >= 0 ? "rp_profit" : "rp_loss") : "rp_sales")}>
      <p className="text-sm text-muted-foreground">{tr(hasCost ? (c.profit >= 0 ? "rp_profit" : "rp_loss") : "rp_sales")}</p>
      <Money value={big} tone={hasCost ? (c.profit >= 0 ? "got" : "gave") : "plain"} className="mt-0.5 block text-4xl font-bold tracking-tight" />
      {delta !== null && delta !== 0 && d.prevName && (
        <p className={cn("mt-1 flex items-center gap-1.5 text-sm", delta > 0 ? "text-success" : "text-muted-foreground")}>
          {delta > 0 ? <TrendingUp className="h-4 w-4 shrink-0" aria-hidden /> : <TrendingDown className="h-4 w-4 shrink-0" aria-hidden />}
          {tr(delta > 0 ? "rp_more_than" : "rp_less_than", { amount: formatCurrency(Math.abs(delta)), prev: d.prevName })}
        </p>
      )}
      {margin !== null && <p className="mt-1 text-sm text-muted-foreground">{tr("rp_margin", { n: margin })}</p>}

      <dl className="mt-4 space-y-2 border-t border-border pt-3 text-sm">
        <Line label={tr("rp_sales")} value={c.revenue} />
        {hasCost && c.uncosted > 0 && <Line label={tr("rp_no_cost")} value={c.uncosted} sign="−" muted />}
        {hasCost && <Line label={tr("rp_cogs")} value={c.cogs} sign="−" />}
        <Line label={tr("expenses")} value={c.expenses} sign="−" />
        {hasCost && <Line label={tr(c.profit >= 0 ? "rp_profit" : "rp_loss")} value={c.profit} sign="=" strong tone={c.profit >= 0 ? "got" : "gave"} />}
      </dl>

      {hasCost && c.estimatedCost > 0 && (
        <p className="mt-2 text-xs text-muted-foreground">{tr("rp_cost_estimated", { amount: formatCurrency(c.estimatedCost) })}</p>
      )}
      {d.pace && <p className="mt-3 rounded-xl bg-muted/60 px-3 py-2 text-sm">{tr("rp_pace", { amount: formatCurrency(d.pace.projected) })}</p>}

      {(!hasCost || c.uncosted > 0) && c.revenue > 0 && (
        <div className="mt-3 rounded-xl bg-muted/60 p-3 text-sm">
          <p className="text-muted-foreground">{tr("rp_no_cost_note")}</p>
          <Link to="/items" className="mt-1 inline-flex items-center gap-1 font-medium text-primary">
            {tr("rp_no_cost_cta")}
            <ChevronRight className="h-4 w-4 rtl:rotate-180" />
          </Link>
        </div>
      )}
    </section>
  );
}

// ── Sales ───────────────────────────────────────────────────────────────────

export function SalesTab({ d, lang }: { d: ReportData; lang: Lang }) {
  const tr = useTr();
  const c = d.cur;
  if (c.revenue === 0 && c.saleCount === 0) return <Empty text={tr("rp_empty_body")} />;
  const gross = SALE_WAYS.reduce((s, w) => s + c.byMethod[w], 0);
  const timed = d.hours.filter((h) => h.count > 0);
  const timedCount = timed.reduce((s, h) => s + h.count, 0);
  return (
    <>
      <Card title={tr(d.chart.unit === "day" ? "rp_sales_by_day" : "rp_sales_by_month")} right={<Money value={c.revenue} className="font-semibold" />}>
        <SalesChart unit={d.chart.unit} buckets={d.chart.buckets} lang={lang} />
        {d.days > 1 && <p className="mt-3 text-sm text-muted-foreground">{tr("rp_avg_day", { amount: formatCurrency(Math.round(c.revenue / d.days)) })}</p>}
      </Card>

      <Card title={tr("rp_how_paid")} label={tr("rp_how_paid")}>
        <BarList
          rows={SALE_WAYS.filter((w) => c.byMethod[w] > 0).map((w) => ({
            key: w,
            name: tr(WAY_KEY[w]),
            value: c.byMethod[w],
            sub: `${pct(c.byMethod[w], gross)}%`,
          }))}
        />
      </Card>

      <Card title={tr("rp_bills")}>
        <div className="grid grid-cols-2 gap-3">
          <Figure label={tr("rp_bills")} value={c.saleCount} money={false} />
          <Figure label={tr("rp_avg_bill")} value={c.saleCount ? Math.round(c.revenue / c.saleCount) : 0} />
          <Figure label={tr("rp_biggest_bill")} value={c.biggestBill} />
          <Figure label={tr("rp_returns")} value={c.returns} tone="gave" sub={c.returnCount ? (c.returnCount === 1 ? tr("rp_return_one") : tr("rp_returns_n", { n: c.returnCount })) : undefined} />
          {c.discounts > 0 && <Figure label={tr("rp_discounts")} value={c.discounts} />}
          {c.tax > 0 && <Figure label={tr("rp_tax")} value={c.tax} />}
        </div>
      </Card>

      {timedCount >= 5 && <HoursCard hours={d.hours} lang={lang} />}
      {d.days >= 7 && <WeekdayCard weekdays={d.weekdays} lang={lang} />}
    </>
  );
}

function hourName(h: number, lang: Lang) {
  return new Date(2026, 0, 1, h).toLocaleTimeString(locale(lang), { hour: "numeric" });
}

function HoursCard({ hours, lang }: { hours: ReportData["hours"]; lang: Lang }) {
  const tr = useTr();
  const used = hours.filter((h) => h.count > 0).map((h) => h.hour);
  const from = Math.min(...used);
  const to = Math.max(...used);
  const cols = hours.slice(from, to + 1);
  const best = cols.reduce((a, b) => (b.value > a.value ? b : a));
  const label = (h: number) => `${hourName(h, lang)} – ${hourName((h + 1) % 24, lang)}`;
  return (
    <Card title={tr("rp_busy_hours")} note={tr("rp_hours_note")} label={tr("rp_busy_hours")}>
      <Columns
        cols={cols.map((h) => ({ key: String(h.hour), label: hourName(h.hour, lang).replace(/\s/g, ""), long: label(h.hour), value: h.value }))}
        ticks={cols.length > 8 ? cols.filter((_, i) => i % 3 === 0).map((h) => String(h.hour)) : undefined}
        best={
          <>
            {tr("rp_busiest", { time: label(best.hour) })} · <Money value={best.value} className="font-semibold text-foreground" />
          </>
        }
      />
    </Card>
  );
}

function WeekdayCard({ weekdays, lang }: { weekdays: ReportData["weekdays"]; lang: Lang }) {
  const tr = useTr();
  // 4 Jan 2026 was a Sunday: day-of-week n is the (4 + n)th.
  const name = (dow: number, long = false) => new Date(2026, 0, 4 + dow).toLocaleDateString(locale(lang), { weekday: long ? "long" : "short" });
  const best = weekdays.reduce((a, b) => (b.avg > a.avg ? b : a));
  if (best.avg <= 0) return null;
  return (
    <Card title={tr("rp_weekdays")} label={tr("rp_weekdays")}>
      <Columns
        cols={weekdays.map((w) => ({ key: String(w.dow), label: name(w.dow), long: name(w.dow, true), value: w.avg }))}
        best={
          <>
            {tr("rp_best_weekday", { day: name(best.dow, true) })} · <Money value={best.avg} className="font-semibold text-foreground" />
          </>
        }
      />
    </Card>
  );
}

// ── Items and stock ─────────────────────────────────────────────────────────

type ItemSort = "money" | "profit" | "qty";
const qtyText = (q: number, unit: string) => `${(Math.round(q * 100) / 100).toLocaleString("en-PK")} ${unitLabel(unit)}`;
const itemLink = (name: string) => `/items?q=${encodeURIComponent(name)}`;

/** "profit Rs. 40" or "loss Rs. 20": money words never carry a minus sign. */
function useProfitWord() {
  const tr = useTr();
  return (v: number) => tr(v < 0 ? "rp_item_loss" : "rp_item_profit", { amount: formatCurrency(Math.abs(v)) });
}

export function ItemsTab({ d }: { d: ReportData }) {
  const tr = useTr();
  const profitWord = useProfitWord();
  const [sort, setSort] = useState<ItemSort>("money");
  const below = d.items.filter((i) => i.belowCost > 0).sort((a, b) => b.belowCost - a.belowCost);
  const list =
    sort === "money"
      ? d.items
      : sort === "qty"
        ? [...d.items].sort((a, b) => b.qty - a.qty)
        : d.items.filter((i) => i.profit !== null).sort((a, b) => b.profit! - a.profit!);
  const stuckTotal = d.stuck.reduce((s, x) => s + x.value, 0);
  const s = d.stock;

  return (
    <>
      <Card title={tr("rp_best_items")} label={tr("rp_best_items")}>
        {d.items.length === 0 ? (
          <p className="text-sm text-muted-foreground">{tr("rp_no_items")}</p>
        ) : (
          <>
            <Segmented
              className="mb-4"
              value={sort}
              onChange={setSort}
              options={[
                { value: "money", label: tr("rp_by_money") },
                { value: "profit", label: tr("rp_profit") },
                { value: "qty", label: tr("rp_by_qty") },
              ]}
            />
            {list.length === 0 ? (
              <p className="text-sm text-muted-foreground">{tr("rp_no_cost_note")}</p>
            ) : (
              <BarList
                key={sort}
                limit={8}
                rows={list.map((i) => ({
                  key: i.key,
                  name: i.name,
                  value: sort === "money" ? i.revenue : sort === "qty" ? i.qty : i.profit!,
                  shown:
                    sort === "qty" ? (
                      <span className="num font-semibold">{qtyText(i.qty, i.unit)}</span>
                    ) : sort === "profit" && i.profit! < 0 ? (
                      <Money value={i.profit!} signed tone="gave" className="font-semibold" />
                    ) : undefined,
                  sub: [
                    sort !== "qty" ? tr("rp_sold_qty", { qty: qtyText(i.qty, i.unit) }) : formatCurrency(i.revenue),
                    sort !== "profit" && i.profit !== null ? profitWord(i.profit) : "",
                  ]
                    .filter(Boolean)
                    .join(" · "),
                }))}
              />
            )}
          </>
        )}
      </Card>

      {below.length > 0 && (
        <section className="rounded-2xl border border-destructive/30 bg-destructive/5 p-4" aria-label={tr("rp_below_cost")}>
          <h2 className="flex items-center gap-2 font-semibold text-destructive">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
            {tr("rp_below_cost")}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">{tr("rp_below_cost_note")}</p>
          <ul className="-mx-4 mt-2 divide-y divide-border">
            {below.slice(0, 8).map((i) => (
              <li key={i.key}>
                <Link to={itemLink(i.name)} className="flex items-center gap-3 px-4 py-2.5 hover:bg-muted/50">
                  <span dir="auto" className="min-w-0 flex-1 truncate font-medium rtl:text-right">
                    {i.name}
                  </span>
                  <span className="shrink-0 text-sm text-destructive">{tr("rp_below_by", { amount: formatCurrency(i.belowCost) })}</span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground rtl:rotate-180" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {d.cats.length > 1 && (
        <Card title={tr("rp_by_category")}>
          <BarList
            limit={8}
            rows={d.cats.map((c) => ({
              key: c.category || "-",
              name: c.category || tr("rp_no_category"),
              value: c.revenue,
              sub: c.profit !== null ? profitWord(c.profit) : undefined,
            }))}
          />
        </Card>
      )}

      {s.items > 0 && (
        <Card title={tr("rp_stock_now")} right={<NowBadge />} label={tr("rp_stock_now")}>
          <div className="grid grid-cols-2 gap-3">
            <Figure label={tr("rp_at_cost")} value={s.atCost} />
            <Figure label={tr("rp_at_price")} value={s.atPrice} />
          </div>
          {s.noCost > 0 && s.atCost > 0 && <p className="mt-2 text-xs text-muted-foreground">{tr("rp_no_cost_items", { n: s.noCost })}</p>}
          <div className="mt-3 flex flex-wrap gap-2 border-t border-border pt-3 text-sm">
            <span className="rounded-full bg-muted px-3 py-1">{tr("rp_items_in_stock", { n: s.inStock })}</span>
            {s.low > 0 && (
              <Link to="/items?filter=low" className="rounded-full bg-warning/15 px-3 py-1 font-medium text-warning hover:bg-warning/25">
                {tr("rp_low_n", { n: s.low })}
              </Link>
            )}
            {s.out > 0 && (
              <Link to="/items?filter=out" className="rounded-full bg-destructive/10 px-3 py-1 font-medium text-destructive hover:bg-destructive/20">
                {tr("rp_out_n", { n: s.out })}
              </Link>
            )}
          </div>
        </Card>
      )}

      {d.running.length > 0 && (
        <Card title={tr("rp_running_out")} right={<NowBadge />} note={tr("rp_running_out_note")} label={tr("rp_running_out")}>
          <ul className="-mx-4 divide-y divide-border">
            {d.running.slice(0, 10).map((r) => (
              <li key={r.id}>
                <Link to={itemLink(r.name)} className="flex items-center gap-3 px-4 py-2.5 hover:bg-muted/50">
                  <span className="min-w-0 flex-1">
                    <span dir="auto" className="block truncate font-medium rtl:text-right">
                      {r.name}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {tr("rp_sold_in", { qty: qtyText(r.sold, r.unit), n: r.days })}
                      {r.stock > 0 && ` · ${tr("rp_left_qty", { qty: qtyText(r.stock, r.unit) })}`}
                    </span>
                  </span>
                  <span className={cn("shrink-0 text-sm font-medium", r.daysLeft === 0 ? "text-destructive" : "text-warning")}>
                    {r.daysLeft === 0 ? tr("rp_finished") : tr("rp_days_left", { n: r.daysLeft })}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {d.stuck.length > 0 && (
        <Card title={tr("rp_stuck")} right={<NowBadge />} label={tr("rp_stuck")}>
          <p className="mb-3 text-sm">{tr("rp_stuck_total", { amount: formatCurrency(stuckTotal) })}</p>
          <BarList
            limit={5}
            rows={d.stuck.map((x) => ({
              key: x.id,
              name: x.name,
              value: x.value,
              to: itemLink(x.name),
              sub: `${tr("rp_left_qty", { qty: qtyText(x.stock, x.unit) })} · ${x.lastSold ? tr("rp_last_sold", { n: x.days }) : tr("rp_never_sold")}`,
            }))}
          />
        </Card>
      )}
    </>
  );
}

// ── Khata ───────────────────────────────────────────────────────────────────

export function KhataTab({ d }: { d: ReportData }) {
  const tr = useTr();
  const c = d.cur;
  const net = c.udharGiven - c.recovered;
  const recovery = pct(c.recovered, c.udharGiven);
  const sup = d.suppliers;
  return (
    <>
      <Card title={tr("udhar")} label={tr("udhar")}>
        <div className="grid grid-cols-2 gap-3">
          <Figure label={tr("udhar_given")} value={c.udharGiven} tone="gave" />
          <Figure label={tr("rp_got_back")} value={c.recovered} tone="got" />
        </div>
        {(c.udharGiven > 0 || c.recovered > 0) && (
          <div className="mt-3 space-y-1 border-t border-border pt-3 text-sm">
            {net !== 0 && (
              <p className={net > 0 ? "text-destructive" : "text-success"}>{tr(net > 0 ? "rp_udhar_up" : "rp_udhar_down", { amount: formatCurrency(Math.abs(net)) })}</p>
            )}
            {recovery !== null && <p className="text-muted-foreground">{tr("rp_recovery", { n: recovery })}</p>}
          </div>
        )}
      </Card>

      <Card title={tr("rp_to_collect_now")} right={<NowBadge />} label={tr("rp_to_collect_now")}>
        <Money value={d.outstanding} tone={d.outstanding > 0 ? "gave" : "muted"} className="block text-3xl font-bold" />
        {d.outstanding > 0 && (
          <>
            <p className="mb-2 mt-4 text-sm font-medium">{tr("rp_ages")}</p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {d.ages.map((a, i) => (
                <div key={i} className={cn("rounded-xl border border-border p-2.5", a.amount === 0 && "opacity-60")}>
                  <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <span className={cn("h-2 w-2 shrink-0 rounded-full", ["bg-success", "bg-warning", "bg-orange-500", "bg-destructive"][i])} aria-hidden />
                    <span className="truncate">{tr(`age_${i}` as "age_0")}</span>
                  </p>
                  <Money value={a.amount} className="mt-0.5 block font-semibold" />
                  <p className="text-xs text-muted-foreground">{a.people === 1 ? tr("one_person") : tr("n_people", { n: a.people })}</p>
                </div>
              ))}
            </div>
            <Link to="/?collect=1" className="mt-3 flex h-11 items-center justify-center gap-1 rounded-xl bg-primary/10 font-medium text-primary hover:bg-primary/15">
              {tr("collect_dues")}
              <ChevronRight className="h-4 w-4 rtl:rotate-180" />
            </Link>
            <div className="mt-4">
              <p className="mb-1 text-sm font-medium">{tr("rp_slow")}</p>
              {d.slow.length === 0 ? (
                <p className="text-sm text-muted-foreground">{tr("rp_all_paying")}</p>
              ) : (
                <ul className="-mx-4 divide-y divide-border">
                  {d.slow.slice(0, 5).map((s) => (
                    <li key={s.id}>
                      <Link to={`/khata/c/${s.id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-muted/50">
                        <span className="min-w-0 flex-1">
                          <span dir="auto" className="block truncate font-medium rtl:text-right">
                            {s.name}
                          </span>
                          <span className="block text-xs text-muted-foreground">{tr(s.neverPaid ? "rp_never_paid" : "rp_slow_days", { n: s.days })}</span>
                        </span>
                        <Money value={s.balance} tone="gave" className="font-semibold" />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
              {d.slow.length > 5 && <p className="mt-1 text-sm text-muted-foreground">{tr("rp_n_more", { n: d.slow.length - 5 })}</p>}
            </div>
          </>
        )}
      </Card>

      {d.customers.length > 0 && (
        <Card title={tr("rp_best_customers")} label={tr("rp_best_customers")}>
          <BarList
            limit={5}
            rows={d.customers.map((x) => ({
              key: x.id,
              name: x.name,
              value: x.bought,
              to: `/khata/c/${x.id}`,
              sub: [x.bills === 1 ? tr("rp_bill_one") : tr("rp_bills_n", { n: x.bills }), x.paid ? tr("rp_paid_amount", { amount: formatCurrency(x.paid) }) : ""].filter(Boolean).join(" · "),
            }))}
          />
        </Card>
      )}

      {(c.purchases > 0 || c.supplierPaid > 0 || d.toPay > 0) && (
        <Card title={tr("suppliers")} label={tr("suppliers")}>
          <div className="grid grid-cols-2 gap-3">
            <Figure label={tr("rp_bought")} value={c.purchases} />
            <Figure label={tr("col_paid")} value={c.supplierPaid} />
          </div>
          <Link to="/?tab=suppliers" className="-mx-4 mt-4 flex items-center justify-between gap-3 border-t border-border px-4 pt-3 hover:text-foreground">
            <span className="text-sm text-muted-foreground">{tr("rp_to_pay_now")}</span>
            <span className="flex items-center gap-1">
              <Money value={d.toPay} tone={d.toPay > 0 ? "gave" : "muted"} className="font-semibold" />
              <ChevronRight className="h-4 w-4 text-muted-foreground rtl:rotate-180" />
            </span>
          </Link>
          {sup.length > 0 && (
            <div className="mt-4">
              <BarList
                limit={5}
                rows={sup.map((x) => ({
                  key: x.id,
                  name: x.name,
                  value: x.bought,
                  to: `/khata/s/${x.id}`,
                  sub: x.paid ? tr("rp_paid_amount", { amount: formatCurrency(x.paid) }) : undefined,
                }))}
              />
            </div>
          )}
        </Card>
      )}
    </>
  );
}

// ── Expenses ────────────────────────────────────────────────────────────────

export function ExpensesTab({ d, lang }: { d: ReportData; lang: Lang }) {
  const tr = useTr();
  const c = d.cur;
  if (c.expenses === 0) return <Empty text={tr("rp_empty_body")} />;
  const prevMap = new Map((d.prevExp ?? []).map((e) => [e.category, e.amount]));
  const share = pct(c.expenses, c.revenue);
  const delta = d.prev ? c.expenses - d.prev.expenses : null;
  const m = d.expMethod;
  return (
    <>
      <section className="rounded-2xl border border-border bg-card p-4" aria-label={tr("expenses")}>
        <p className="text-sm text-muted-foreground">{tr("expenses")}</p>
        <Money value={c.expenses} tone="gave" className="mt-0.5 block text-4xl font-bold tracking-tight" />
        {share !== null && <p className="mt-1 text-sm text-muted-foreground">{tr("rp_exp_of_sales", { n: share })}</p>}
        {delta !== null && delta !== 0 && d.prevName && (
          <p className={cn("mt-1 flex items-center gap-1.5 text-sm", delta > 0 ? "text-destructive" : "text-success")}>
            {delta > 0 ? <TrendingUp className="h-4 w-4 shrink-0" aria-hidden /> : <TrendingDown className="h-4 w-4 shrink-0" aria-hidden />}
            {tr(delta > 0 ? "rp_more_than" : "rp_less_than", { amount: formatCurrency(Math.abs(delta)), prev: d.prevName })}
          </p>
        )}
      </section>

      <Card title={tr("rp_exp_by_cat")} label={tr("rp_exp_by_cat")}>
        <BarList
          rows={d.exp.map((e) => {
            const before = prevMap.get(e.category) ?? 0;
            const diff = e.amount - before;
            return {
              key: e.category,
              name: expenseLabel(e.category, tr),
              value: e.amount,
              sub: d.prevExp && diff !== 0 && before > 0 ? tr(diff > 0 ? "rp_more_amount" : "rp_less_amount", { amount: formatCurrency(Math.abs(diff)) }) : undefined,
            };
          })}
        />
      </Card>

      {(m.wallet > 0 || m.bank > 0) && (
        <Card title={tr("paid_from")}>
          <div className="grid grid-cols-3 gap-3">
            <Figure label={tr("method_galla")} value={m.cash} />
            <Figure label={tr("method_wallet")} value={m.wallet} />
            <Figure label={tr("method_bank")} value={m.bank} />
          </div>
        </Card>
      )}

      <Card title={tr("rp_biggest_exp")}>
        <ul className="-mx-4 divide-y divide-border">
          {d.bigExp.map((e) => (
            <li key={e.id} className="flex items-center gap-3 px-4 py-2.5">
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{expenseLabel(e.category, tr)}</span>
                <span dir="auto" className="block truncate text-xs text-muted-foreground rtl:text-right">
                  {new Date(e.date).toLocaleDateString(locale(lang), { day: "numeric", month: "short" })}
                  {e.note ? ` · ${e.note}` : ""}
                </span>
              </span>
              <Money value={e.amount} tone="gave" className="shrink-0 font-semibold" />
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}
