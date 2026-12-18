import { unitLabel } from "@/screens/items/ItemSheet";
import { useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useLiveQuery } from "dexie-react-hooks";
import { ChartColumn, ChevronRight, Share2, TrendingDown, TrendingUp } from "lucide-react";
import { db } from "@/lib/db";
import { useCustomersWithBalance, useSettings } from "@/hooks/useData";
import { useLanguage } from "@/contexts/LanguageContext";
import { useTr, type TrKey } from "@/lib/tr";
import { cn, formatCurrency, parseLocalDate, shareOnWhatsApp, sumMoney } from "@/lib/utils";
import { useToday } from "@/hooks/useToday";
import { TopBar, Page, IconButton } from "@/ui/TopBar";
import { Chips } from "@/ui/Segmented";
import { Money } from "@/ui/Money";
import { EmptyState } from "@/ui/List";
import { expenseLabel } from "../shared";
import {
  earliestDay,
  expenseBreakdown,
  periodRanges,
  salesBuckets,
  slowPayers,
  topItems,
  totals,
  type Bucket,
  type Period,
  type Totals,
} from "./compute";

const PERIOD_KEY: Record<Period, TrKey> = {
  month: "this_month",
  lastmonth: "last_month",
  year: "this_year",
  all: "all_time",
};
const PREV_KEY: Partial<Record<Period, TrKey>> = {
  month: "rp_prev_month",
  lastmonth: "rp_prev_lastmonth",
  year: "rp_prev_year",
};

/**
 * Reports: the questions a shopkeeper asks at month end, top to bottom —
 * how much did I earn, how much did I sell, who still owes me, what sells,
 * where did the money go. One screen, one period switch.
 */
export default function ReportsScreen() {
  const tr = useTr();
  const { lang } = useLanguage();
  const today = useToday();
  const settings = useSettings();
  const [period, setPeriod] = useState<Period>("month");

  const txns = useLiveQuery(() => db.transactions.toArray(), []);
  const expenses = useLiveQuery(() => db.expenses.toArray(), []);
  const customers = useCustomersWithBalance();

  const r = useMemo(() => {
    if (!txns || !expenses || !customers) return null;
    const { cur, prev } = periodRanges(period, today, earliestDay(txns, expenses));
    return {
      cur: totals(txns, expenses, cur),
      prev: prev ? totals(txns, expenses, prev) : null,
      chart: salesBuckets(txns, cur),
      items: topItems(txns, cur),
      exp: expenseBreakdown(expenses, cur),
      slow: slowPayers(customers.filter((c) => c.isActive !== false), txns, today),
      outstanding: sumMoney(customers.filter((c) => c.balance > 0).map((c) => c.balance)),
    };
  }, [txns, expenses, customers, period, today]);

  const periodName = tr(PERIOD_KEY[period]);

  function share() {
    if (!r) return;
    const c = r.cur;
    const lines = [
      `${settings?.shopName || tr("app_name")} — ${periodName}`,
      `${tr("rp_sales")}: ${formatCurrency(c.revenue)} (${tr("rp_cash")} ${formatCurrency(c.cashSales)}, ${tr("rp_on_udhar")} ${formatCurrency(c.udharSales)})`,
      `${tr("expenses")}: ${formatCurrency(c.expenses)}`,
    ];
    if (c.costedRevenue > 0) lines.push(`${tr(c.profit >= 0 ? "rp_profit" : "rp_loss")}: ${formatCurrency(c.profit)}`);
    lines.push(`${tr("udhar_given")}: ${formatCurrency(c.udharGiven)} · ${tr("rp_got_back")}: ${formatCurrency(c.recovered)}`);
    lines.push(`${tr("rp_to_collect_now")}: ${formatCurrency(r.outstanding)}`);
    shareOnWhatsApp(lines.join("\n"));
  }

  return (
    <>
      <TopBar
        title={tr("reports")}
        back="/more"
        actions={
          r && (
            <IconButton label={tr("rp_share")} onClick={share}>
              <Share2 className="h-5 w-5" />
            </IconButton>
          )
        }
      />
      <Page className="space-y-4 pb-24 lg:pb-8">
        <Chips
          value={period}
          onChange={setPeriod}
          options={(Object.keys(PERIOD_KEY) as Period[]).map((p) => ({ value: p, label: tr(PERIOD_KEY[p]) }))}
        />

        {!r ? (
          <ReportSkeleton />
        ) : r.cur.revenue === 0 && r.cur.expenses === 0 && r.cur.udharGiven === 0 && r.cur.recovered === 0 && r.outstanding === 0 ? (
          <div className="rounded-2xl border border-dashed border-border">
            <EmptyState icon={<ChartColumn className="h-6 w-6" />} title={tr("rp_empty_title")} body={tr("rp_empty_body")} />
          </div>
        ) : (
          <>
            <ProfitCard c={r.cur} prev={r.prev} prevName={PREV_KEY[period] ? tr(PREV_KEY[period]!) : ""} />

            {r.cur.revenue > 0 && (
              <Card title={tr(r.chart.unit === "day" ? "rp_sales_by_day" : "rp_sales_by_month")}>
                <SalesChart unit={r.chart.unit} buckets={r.chart.buckets} lang={lang} />
                <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
                  <span>
                    {tr("rp_cash")} <Money value={r.cur.cashSales} className="font-medium text-foreground" />
                  </span>
                  <span>
                    {tr("rp_on_udhar")} <Money value={r.cur.udharSales} className="font-medium text-foreground" />
                  </span>
                </div>
              </Card>
            )}

            <Card title={tr("udhar")}>
              <div className="grid grid-cols-2 gap-3">
                <Figure label={tr("udhar_given")} value={r.cur.udharGiven} tone="gave" />
                <Figure label={tr("rp_got_back")} value={r.cur.recovered} tone="got" />
              </div>
              <Link
                to="/"
                className="-mx-4 mt-4 flex items-center justify-between gap-3 border-t border-border px-4 pt-3 hover:text-foreground"
              >
                <span className="text-sm text-muted-foreground">{tr("rp_to_collect_now")}</span>
                <span className="flex items-center gap-1">
                  <Money value={r.outstanding} tone={r.outstanding > 0 ? "gave" : "muted"} className="font-semibold" />
                  <ChevronRight className="h-4 w-4 text-muted-foreground rtl:rotate-180" />
                </span>
              </Link>
              {r.outstanding > 0 && (
                <div className="mt-4">
                  <p className="mb-1 text-sm font-medium">{tr("rp_slow")}</p>
                  {r.slow.length === 0 ? (
                    <p className="text-sm text-muted-foreground">{tr("rp_all_paying")}</p>
                  ) : (
                    <ul className="-mx-4 divide-y divide-border">
                      {r.slow.slice(0, 5).map((s) => (
                        <li key={s.id}>
                          <Link to={`/khata/c/${s.id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-muted/50">
                            <span className="min-w-0 flex-1">
                              <span dir="auto" className="block truncate font-medium rtl:text-right">
                                {s.name}
                              </span>
                              <span className="block text-xs text-muted-foreground">
                                {tr(s.neverPaid ? "rp_never_paid" : "rp_slow_days", { n: s.days })}
                              </span>
                            </span>
                            <Money value={s.balance} tone="gave" className="font-semibold" />
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                  {r.slow.length > 5 && <p className="mt-1 text-sm text-muted-foreground">{tr("rp_n_more", { n: r.slow.length - 5 })}</p>}
                </div>
              )}
            </Card>

            <Card title={tr("rp_best_items")}>
              {r.items.length === 0 ? (
                <p className="text-sm text-muted-foreground">{tr("rp_no_items")}</p>
              ) : (
                <BarList
                  rows={r.items.map((i) => ({
                    key: i.key,
                    name: i.name,
                    value: i.revenue,
                    sub: [
                      tr("rp_sold_qty", { qty: `${i.qty.toLocaleString("en-PK")} ${unitLabel(i.unit)}` }),
                      i.profit !== null ? tr("rp_item_profit", { amount: formatCurrency(i.profit) }) : "",
                    ]
                      .filter(Boolean)
                      .join(" · "),
                  }))}
                />
              )}
            </Card>

            {r.exp.length > 0 && (
              <Card title={tr("expenses")} right={<Money value={r.cur.expenses} className="font-semibold" />}>
                <BarList rows={r.exp.map((e) => ({ key: e.category, name: expenseLabel(e.category, tr), value: e.amount }))} />
              </Card>
            )}

            {(r.cur.purchases > 0 || r.cur.supplierPaid > 0) && (
              <Card title={tr("suppliers")}>
                <div className="grid grid-cols-2 gap-3">
                  <Figure label={tr("rp_bought")} value={r.cur.purchases} tone="plain" />
                  <Figure label={tr("col_paid")} value={r.cur.supplierPaid} tone="plain" />
                </div>
              </Card>
            )}
          </>
        )}
      </Page>
    </>
  );
}

function Card({ title, right, children }: { title: ReactNode; right?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-border bg-card p-4">
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h2 className="font-semibold">{title}</h2>
        {right}
      </div>
      {children}
    </section>
  );
}

function Figure({ label, value, tone }: { label: string; value: number; tone: "gave" | "got" | "plain" }) {
  return (
    <div className="min-w-0">
      <p className="text-sm text-muted-foreground">{label}</p>
      <Money value={value} tone={value ? tone : "muted"} className="mt-0.5 block text-xl font-bold" />
    </div>
  );
}

/**
 * The hero: profit (or sales, when no item has a cost price yet) and the plain
 * sum that produces it, so the number can be trusted.
 */
function ProfitCard({ c, prev, prevName }: { c: Totals; prev: Totals | null; prevName: string }) {
  const tr = useTr();
  const hasCost = c.costedRevenue > 0;
  const big = hasCost ? c.profit : c.revenue;
  const before = prev ? (hasCost ? (prev.costedRevenue > 0 ? prev.profit : null) : prev.revenue) : null;
  const delta = before === null ? null : big - before;

  return (
    <section className="rounded-2xl border border-border bg-card p-4">
      <p className="text-sm text-muted-foreground">{tr(hasCost ? (c.profit >= 0 ? "rp_profit" : "rp_loss") : "rp_sales")}</p>
      <Money
        value={big}
        tone={hasCost ? (c.profit >= 0 ? "got" : "gave") : "plain"}
        className="mt-0.5 block text-4xl font-bold tracking-tight"
      />
      {delta !== null && delta !== 0 && prevName && (
        <p className={cn("mt-1 flex items-center gap-1.5 text-sm", delta > 0 ? "text-success" : "text-muted-foreground")}>
          {delta > 0 ? <TrendingUp className="h-4 w-4" aria-hidden /> : <TrendingDown className="h-4 w-4" aria-hidden />}
          {tr(delta > 0 ? "rp_more_than" : "rp_less_than", { amount: formatCurrency(delta), prev: prevName })}
        </p>
      )}

      <dl className="mt-4 space-y-2 border-t border-border pt-3 text-sm">
        <Line label={tr("rp_sales")} value={c.revenue} />
        {hasCost && c.uncosted > 0 && <Line label={tr("rp_no_cost")} value={c.uncosted} minus muted />}
        {hasCost && <Line label={tr("rp_cogs")} value={c.cogs} minus />}
        <Line label={tr("expenses")} value={c.expenses} minus />
        {hasCost && (
          <div className="flex items-center justify-between gap-3 border-t border-border pt-2 font-semibold">
            <dt>= {tr(c.profit >= 0 ? "rp_profit" : "rp_loss")}</dt>
            <dd>
              <Money value={c.profit} tone={c.profit >= 0 ? "got" : "gave"} />
            </dd>
          </div>
        )}
      </dl>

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

function Line({ label, value, minus, muted }: { label: string; value: number; minus?: boolean; muted?: boolean }) {
  return (
    <div className={cn("flex items-center justify-between gap-3", muted && "text-muted-foreground")}>
      <dt className="min-w-0">
        {minus ? "− " : ""}
        {label}
      </dt>
      <dd>
        <Money value={value} />
      </dd>
    </div>
  );
}

/**
 * Sales columns: one series in the brand colour, so no legend. Tap a column to
 * read its day; the caption otherwise names the best one. Time runs left to
 * right in both languages, as on every calendar.
 */
function SalesChart({ unit, buckets, lang }: { unit: "day" | "month"; buckets: Bucket[]; lang: "en" | "ur" }) {
  const tr = useTr();
  const [sel, setSel] = useState<string | null>(null);
  const max = Math.max(...buckets.map((b) => b.value), 0);
  const best = buckets.reduce<Bucket | null>((a, b) => (b.value > (a?.value ?? 0) ? b : a), null);
  const locale = lang === "ur" ? "ur-PK" : "en-PK";
  const name = (key: string, long = false) => {
    const d = parseLocalDate(unit === "day" ? key : `${key}-01`);
    return unit === "day"
      ? d.toLocaleDateString(locale, long ? { weekday: "short", day: "numeric", month: "short" } : { day: "numeric", month: "short" })
      : d.toLocaleDateString(locale, long ? { month: "long", year: "numeric" } : { month: "short" });
  };
  const shown = buckets.find((b) => b.key === sel) ?? null;
  const ticks = buckets.length > 2 ? [buckets[0], buckets[Math.floor((buckets.length - 1) / 2)], buckets[buckets.length - 1]] : buckets;

  return (
    <div>
      <p className="mb-2 min-h-5 text-sm text-muted-foreground" aria-live="polite">
        {shown ? (
          <>
            {name(shown.key, true)} · <Money value={shown.value} className="font-semibold text-foreground" />
          </>
        ) : best ? (
          <>
            {tr(unit === "day" ? "rp_best_day" : "rp_best_month", { date: name(best.key, true) })} ·{" "}
            <Money value={best.value} className="font-semibold text-foreground" />
          </>
        ) : null}
      </p>
      <div dir="ltr">
        <p className="num mb-0.5 text-right text-[0.6875rem] text-muted-foreground" aria-hidden>
          {formatCurrency(max)}
        </p>
        <div className="relative flex h-36 items-end gap-0.5 border-b border-border" onMouseLeave={() => setSel(null)}>
          <span className="pointer-events-none absolute inset-x-0 top-0 border-t border-dashed border-border" aria-hidden />
          {buckets.map((b) => {
            const h = max > 0 ? Math.max((b.value / max) * 100, b.value > 0 ? 3 : 0) : 0;
            const active = sel === b.key;
            return (
              <button
                key={b.key}
                type="button"
                onClick={() => setSel(active ? null : b.key)}
                onMouseEnter={() => setSel(b.key)}
                aria-label={`${name(b.key, true)}: ${formatCurrency(b.value)}`}
                aria-pressed={active}
                className="flex h-full min-w-0 flex-1 items-end justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
              >
                <span
                  className={cn(
                    "block w-full max-w-6 rounded-t transition-colors",
                    b.value === 0 ? "h-0.5 bg-border" : sel && !active ? "bg-primary/35" : "bg-primary",
                  )}
                  style={b.value === 0 ? undefined : { height: `${h}%` }}
                />
              </button>
            );
          })}
        </div>
        <div className="mt-1.5 flex justify-between text-[0.6875rem] text-muted-foreground">
          {ticks.map((b) => (
            <span key={b.key}>{name(b.key)}</span>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Ranked rows with a thin bar for size; the number is always written out. */
function BarList({ rows }: { rows: { key: string; name: string; value: number; sub?: string }[] }) {
  const max = Math.max(...rows.map((r) => r.value), 0);
  return (
    <ul className="space-y-3">
      {rows.map((r) => (
        <li key={r.key}>
          <div className="flex items-baseline justify-between gap-3">
            <span dir="auto" className="min-w-0 truncate font-medium rtl:text-right">
              {r.name}
            </span>
            <Money value={r.value} className="font-semibold" />
          </div>
          {r.sub && <p className="text-xs text-muted-foreground">{r.sub}</p>}
          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
            <div className="h-full rounded-full bg-primary" style={{ width: `${max > 0 ? Math.max(2, (r.value / max) * 100) : 0}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

function ReportSkeleton() {
  return (
    <div className="space-y-4" aria-hidden>
      {[176, 220, 160].map((h) => (
        <div key={h} className="animate-pulse rounded-2xl border border-border bg-card" style={{ height: h }} />
      ))}
    </div>
  );
}
