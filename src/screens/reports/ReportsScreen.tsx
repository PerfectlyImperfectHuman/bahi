import { useBranchId, useBranches } from "@/hooks/useBranch";
import { dayKey, inBranch, splitDayKey } from "@/data/branchState";
import { loadGalla } from "@/data/galla";
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useLiveQuery } from "dexie-react-hooks";
import { ChartColumn, FileSpreadsheet, Package, Printer, ReceiptText, Share2, Wallet } from "lucide-react";
import { toast } from "sonner";
import { db } from "@/lib/db";
import { useCustomersWithBalance, useProducts, useSettings, useSuppliersWithBalance } from "@/hooks/useData";
import { useLanguage } from "@/contexts/LanguageContext";
import { useTr, type TrKey } from "@/lib/tr";
import { cn, formatCurrency, parseLocalDate, shareOnWhatsApp, sumMoney } from "@/lib/utils";
import { isKept, saveTextFile } from "@/lib/fileShare";
import { useToday } from "@/hooks/useToday";
import { TopBar, Page, IconButton } from "@/ui/TopBar";
import { Chips } from "@/ui/Segmented";
import { EmptyState, Row } from "@/ui/List";
import { Sheet } from "@/ui/Sheet";
import { Button } from "@/ui/Button";
import { expenseLabel } from "../shared";
import {
  SALE_WAYS,
  biggestExpenses,
  categorySales,
  daysBetween,
  deadStock,
  earliestDay,
  expenseBreakdown,
  expenseByMethod,
  gallaCounts,
  itemStats,
  moneyFlow,
  monthPace,
  periodRanges,
  runningOut,
  salesBuckets,
  salesByHour,
  salesByWeekday,
  slowPayers,
  stockWorth,
  supplierTotals,
  topCustomers,
  costFillFrom,
  totals,
  udharAges,
  type Period,
  type Range,
} from "./compute";
import { expensesCsv, itemsCsv, salesCsv } from "./reportFile";
import { ExpensesTab, ItemsTab, KhataTab, SalesTab, SummaryTab, WAY_KEY, type ReportData } from "./ReportTabs";
import { ReportPrint, printReport } from "./ReportPrint";

const PERIODS: Period[] = ["today", "week", "month", "lastmonth", "year", "all", "custom"];
const PERIOD_KEY: Record<Period, TrKey> = {
  today: "today",
  week: "rp_week",
  month: "this_month",
  lastmonth: "last_month",
  year: "this_year",
  all: "all_time",
  custom: "period_pick",
};
const PREV_KEY: Partial<Record<Period, TrKey>> = {
  week: "rp_prev_week",
  month: "rp_prev_month",
  lastmonth: "rp_prev_lastmonth",
  year: "rp_prev_year",
  custom: "rp_prev_custom",
};
type Tab = "summary" | "sales" | "items" | "khata" | "expenses";
const TABS: Tab[] = ["summary", "sales", "items", "khata", "expenses"];
const TAB_KEY: Record<Tab, TrKey> = {
  summary: "rp_tab_summary",
  sales: "rp_sales",
  items: "rp_tab_items",
  khata: "rp_tab_khata",
  expenses: "expenses",
};
const YMD = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Reports: the questions a shopkeeper asks at month end, one tab each. The
 * period, the picked dates and the tab live in the address, so going into a
 * customer and coming back lands on the same report.
 */
export default function ReportsScreen() {
  const tr = useTr();
  const { lang } = useLanguage();
  const today = useToday();
  const settings = useSettings();
  const [params, setParams] = useSearchParams();
  const rawPeriod = params.get("p") as Period | null;
  const from = params.get("from") ?? "";
  const to = params.get("to") ?? "";
  const custom: Range | undefined = YMD.test(from) && YMD.test(to) ? { start: from, end: to > today ? today : to } : undefined;
  const period: Period = rawPeriod && PERIODS.includes(rawPeriod) && (rawPeriod !== "custom" || custom) ? rawPeriod : "month";
  const rawTab = params.get("tab") as Tab | null;
  const tab: Tab = rawTab && TABS.includes(rawTab) ? rawTab : "summary";
  const [picking, setPicking] = useState(false);
  const [downloading, setDownloading] = useState(false);

  const set = (next: Record<string, string | null>) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) {
      if (v === null) p.delete(k);
      else p.set(k, v);
    }
    setParams(p, { replace: true });
  };

  // Pro branches: the whole shop, or one branch ("b" in the address).
  const branchOn = useBranchId() !== null;
  const branches = useBranches();
  const rawB = params.get("b");
  const rb = branchOn && rawB && branches?.some((x) => x.id === rawB) ? rawB : null;
  const txns = useLiveQuery(async () => {
    const all = await db.transactions.toArray();
    return rb ? all.filter(inBranch(rb)) : all;
  }, [rb]);
  const expenses = useLiveQuery(async () => {
    const all = await db.expenses.toArray();
    return rb ? all.filter(inBranch(rb)) : all;
  }, [rb]);
  const dayCash = useLiveQuery(async () => {
    const all = await db.dayCash.toArray();
    return rb ? all.filter((c) => splitDayKey(c.id).branch === rb) : all;
  }, [rb]);
  // Each counted day's difference worked out the way the Roznamcha does, per branch.
  const liveDiff = useLiveQuery(async () => {
    const rows = (dayCash ?? []).filter((c) => typeof c.counted === "number");
    const out = new Map<string, number>();
    if (!rows.length) return out;
    const byBranch = new Map<string, string[]>();
    for (const c of rows) {
      const { day, branch } = splitDayKey(c.id);
      byBranch.set(branch, [...(byBranch.get(branch) ?? []), day]);
    }
    for (const [branch, days] of byBranch) {
      days.sort();
      const first = days[0];
      const last = days[days.length - 1];
      const g = await loadGalla(last, daysBetween(first, last), branch);
      for (const day of g.book) if (day.diff !== null) out.set(dayKey(day.date, branch), day.diff);
    }
    return out;
  }, [dayCash]);
  const customers = useCustomersWithBalance();
  const suppliers = useSuppliersWithBalance();
  const products = useProducts(branchOn ? rb : undefined);

  const d: ReportData | null = useMemo(() => {
    if (!txns || !expenses || !customers || !suppliers || !products || !dayCash) return null;
    const { cur, prev } = periodRanges(period, today, earliestDay(txns, expenses), custom);
    const days = daysBetween(cur.start, cur.end) + 1;
    // Old bill lines without a purchase price borrow today's (shown as an estimate).
    const fill = costFillFrom(products);
    const c = totals(txns, expenses, cur, fill);
    const items = itemStats(txns, cur, fill);
    const custNames = new Map(customers.map((x) => [x.id, x.name]));
    const prevKey = PREV_KEY[period];
    return {
      range: cur,
      prevName: prevKey ? tr(prevKey, { n: days }) : "",
      cur: c,
      prev: prev ? totals(txns, expenses, prev, fill) : null,
      chart: salesBuckets(txns, cur),
      hours: salesByHour(txns, cur),
      weekdays: salesByWeekday(txns, cur),
      flow: moneyFlow(txns, expenses, cur),
      pace: period === "month" ? monthPace(c.revenue, today) : null,
      galla: gallaCounts(dayCash, cur, liveDiff),
      items,
      cats: categorySales(items, products),
      stock: stockWorth(products),
      running: runningOut(products, txns, today),
      stuck: deadStock(products, txns, today),
      ages: udharAges(customers, txns, today),
      slow: slowPayers(customers.filter((x) => x.isActive !== false), txns, today),
      outstanding: sumMoney(customers.filter((x) => x.balance > 0).map((x) => x.balance)),
      toPay: sumMoney(suppliers.filter((x) => x.balance > 0).map((x) => x.balance)),
      customers: topCustomers(txns, cur, custNames),
      suppliers: supplierTotals(txns, cur, new Map(suppliers.map((x) => [x.id, x.name]))),
      exp: expenseBreakdown(expenses, cur),
      prevExp: prev ? expenseBreakdown(expenses, prev) : null,
      expMethod: expenseByMethod(expenses, cur),
      bigExp: biggestExpenses(expenses, cur),
      days,
    };
    // `custom` is rebuilt from from/to each render; its parts are the real inputs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [txns, expenses, dayCash, liveDiff, customers, suppliers, products, period, today, from, to, tr]);

  const locale = lang === "ur" ? "ur-PK" : "en-PK";
  const day = (ymd: string, year = false) => parseLocalDate(ymd).toLocaleDateString(locale, { day: "numeric", month: "short", ...(year ? { year: "numeric" } : {}) });
  const rangeText = d ? (d.range.start === d.range.end ? day(d.range.start, true) : `${day(d.range.start)} – ${day(d.range.end, true)}`) : "";
  const periodName = period === "custom" ? rangeText : tr(PERIOD_KEY[period]);
  const shop = settings?.shopName || tr("app_name");

  function share() {
    if (!d) return;
    const c = d.cur;
    const lines = [`*${shop} — ${tr("reports")}*`, `${periodName}${period === "custom" ? "" : ` (${rangeText})`}`, ""];
    lines.push(`${tr("rp_sales")}: ${formatCurrency(c.revenue)} · ${tr("rp_bills")}: ${c.saleCount}`);
    for (const w of SALE_WAYS) if (c.byMethod[w] > 0) lines.push(`  ${tr(WAY_KEY[w])}: ${formatCurrency(c.byMethod[w])}`);
    if (c.returns) lines.push(`${tr("rp_returns")}: ${formatCurrency(c.returns)}`);
    lines.push(`${tr("expenses")}: ${formatCurrency(c.expenses)}`);
    if (c.costedRevenue > 0) lines.push(`*${tr(c.profit >= 0 ? "rp_profit" : "rp_loss")}: ${formatCurrency(c.profit)}*`);
    lines.push("", `${tr("udhar_given")}: ${formatCurrency(c.udharGiven)} · ${tr("rp_got_back")}: ${formatCurrency(c.recovered)}`);
    lines.push(`${tr("rp_to_collect_now")}: ${formatCurrency(d.outstanding)}`);
    if (d.items.length) {
      lines.push("", `${tr("rp_best_items")}:`);
      d.items.slice(0, 5).forEach((i, n) => lines.push(`${n + 1}. ${i.name} — ${formatCurrency(i.revenue)}`));
    }
    if (d.exp.length) {
      lines.push("", `${tr("expenses")}:`);
      d.exp.slice(0, 5).forEach((e) => lines.push(`• ${expenseLabel(e.category, tr)}: ${formatCurrency(e.amount)}`));
    }
    shareOnWhatsApp(lines.join("\n"));
  }

  async function download(kind: "sales" | "items" | "expenses") {
    if (!d || !txns || !expenses || !customers) return;
    const r = d.range;
    const text =
      kind === "sales"
        ? salesCsv(txns, r, new Map(customers.map((x) => [x.id, x.name])))
        : kind === "items"
          ? itemsCsv(d.items)
          : expensesCsv(expenses, r);
    try {
      const res = await saveTextFile(`bahi-${kind}-${r.start}-to-${r.end}.csv`, text, "text/csv");
      if (isKept(res)) toast.success(tr("rp_file_saved"));
    } catch {
      toast.error(tr("error_generic"));
    }
  }

  const nothing = d && d.cur.revenue === 0 && d.cur.expenses === 0 && d.cur.udharGiven === 0 && d.cur.recovered === 0 && d.cur.purchases === 0;

  return (
    <>
      <TopBar
        title={tr("reports")}
        back="/more"
        actions={
          d && (
            <>
              <IconButton label={tr("rp_print")} onClick={printReport}>
                <Printer className="h-5 w-5" />
              </IconButton>
              <IconButton label={tr("rp_download")} onClick={() => setDownloading(true)}>
                <FileSpreadsheet className="h-5 w-5" />
              </IconButton>
              <IconButton label={tr("rp_share")} onClick={share}>
                <Share2 className="h-5 w-5" />
              </IconButton>
            </>
          )
        }
      />
      <Page className="space-y-4 pb-24 lg:pb-8">
        <div className="space-y-2">
          {/* Edge to edge, with room after the last chip, so the row never looks cut mid-word. */}
          <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 after:w-2 after:shrink-0 lg:-mx-6 lg:px-6">
            {PERIODS.map((p) => (
              <button
                key={p}
                type="button"
                aria-pressed={p === period}
                onClick={() => (p === "custom" ? setPicking(true) : set({ p, from: null, to: null }))}
                className={cn(
                  "h-10 shrink-0 whitespace-nowrap rounded-full border px-4 text-sm font-medium transition-colors",
                  p === period ? "border-foreground bg-foreground text-background" : "border-border bg-card text-muted-foreground hover:text-foreground",
                )}
              >
                {p === "custom" && period === "custom" ? rangeText : tr(PERIOD_KEY[p])}
              </button>
            ))}
          </div>
          {d && period !== "custom" && <p className="px-1 text-sm text-muted-foreground">{rangeText}</p>}
          {branchOn && branches && (
            <Chips
              value={rb ?? "all"}
              onChange={(b) => set({ b: b === "all" ? null : b })}
              options={[{ value: "all", label: tr("branch_all") }, ...branches.map((b) => ({ value: b.id, label: b.name }))]}
            />
          )}
        </div>

        <div
          role="tablist"
          aria-label={tr("rp_tabs")}
          className="no-scrollbar sticky top-14 z-10 -mx-4 flex overflow-x-auto border-b border-border bg-background/95 px-2 backdrop-blur lg:-mx-6 lg:px-4"
        >
          {TABS.map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={tab === t}
              onClick={(e) => {
                set({ tab: t === "summary" ? null : t });
                e.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest" });
              }}
              className={cn(
                "relative h-11 shrink-0 whitespace-nowrap px-3 text-sm font-medium transition-colors sm:flex-1",
                tab === t ? "text-foreground after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:rounded-full after:bg-primary" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {tr(TAB_KEY[t])}
            </button>
          ))}
        </div>

        {!d ? (
          <ReportSkeleton />
        ) : nothing && d.outstanding === 0 && (tab === "summary" || tab === "sales" || tab === "expenses") ? (
          <div className="rounded-2xl border border-dashed border-border">
            <EmptyState icon={<ChartColumn className="h-6 w-6" />} title={tr("rp_empty_title")} />
          </div>
        ) : (
          <div role="tabpanel" aria-label={tr(TAB_KEY[tab])} className="space-y-4">
            {tab === "summary" && <SummaryTab d={d} onKhata={() => set({ tab: "khata" })} />}
            {tab === "sales" && <SalesTab d={d} lang={lang} />}
            {tab === "items" && <ItemsTab d={d} />}
            {tab === "khata" && <KhataTab d={d} />}
            {tab === "expenses" && <ExpensesTab d={d} lang={lang} />}
          </div>
        )}
      </Page>

      <PickDatesSheet
        open={picking}
        onClose={() => setPicking(false)}
        today={today}
        initial={custom ?? (d ? d.range : { start: today, end: today })}
        onPick={(r) => {
          setPicking(false);
          set({ p: "custom", from: r.start, to: r.end });
        }}
      />

      <Sheet open={downloading} onClose={() => setDownloading(false)} title={tr("rp_download")} subtitle={rangeText} focusField={false}>
        <div className="-mx-5 divide-y divide-border">
          <Row icon={<DlIcon><ReceiptText className="h-5 w-5" /></DlIcon>} title={tr("rp_dl_sales")} onClick={() => download("sales")} />
          <Row icon={<DlIcon><Package className="h-5 w-5" /></DlIcon>} title={tr("rp_dl_items")} onClick={() => download("items")} />
          <Row icon={<DlIcon><Wallet className="h-5 w-5" /></DlIcon>} title={tr("expenses")} onClick={() => download("expenses")} />
        </div>
      </Sheet>

      {d && <ReportPrint d={d} shop={shop} period={periodName} lang={lang} />}
    </>
  );
}

function DlIcon({ children }: { children: React.ReactNode }) {
  return <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">{children}</span>;
}

function PickDatesSheet({ open, onClose, today, initial, onPick }: { open: boolean; onClose: () => void; today: string; initial: Range; onPick: (r: Range) => void }) {
  const tr = useTr();
  const [from, setFrom] = useState(initial.start);
  const [to, setTo] = useState(initial.end);
  const [seen, setSeen] = useState(open);
  // Start from the period on screen each time the sheet opens.
  if (open !== seen) {
    setSeen(open);
    if (open) {
      setFrom(initial.start);
      setTo(initial.end);
    }
  }
  const ok = YMD.test(from) && YMD.test(to);
  const input = "mt-1 h-12 w-full min-w-0 rounded-xl border border-input bg-card px-3 text-base text-foreground";
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={tr("period_pick")}
      focusField={false}
      footer={
        <Button size="lg" block disabled={!ok} onClick={() => onPick(from <= to ? { start: from, end: to } : { start: to, end: from })}>
          {tr("rp_show")}
        </Button>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <label className="min-w-0 text-sm text-muted-foreground">
          {tr("date_from")}
          <input id="rp-from" type="date" value={from} max={today} onChange={(e) => setFrom(e.target.value)} className={input} />
        </label>
        <label className="min-w-0 text-sm text-muted-foreground">
          {tr("date_to")}
          <input id="rp-to" type="date" value={to} max={today} onChange={(e) => setTo(e.target.value)} className={input} />
        </label>
      </div>
    </Sheet>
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
