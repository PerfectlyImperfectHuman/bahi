import { useDeferredValue, useMemo, useState } from "react";
import { useGrowingList } from "@/hooks/useGrowingList";
import { phoneHit, searchList } from "@/lib/textMatch";
import { Link, useSearchParams } from "react-router-dom";
import { ChevronRight, HandCoins, Mic, MoreVertical, Plus, Search, Users, Truck, X } from "lucide-react";
import { useLanguage } from "@/contexts/LanguageContext";
import { useTr } from "@/lib/tr";
import { byName, cn, sumMoney } from "@/lib/utils";
import { useCustomersWithBalance, useSettings, useSuppliersWithBalance } from "@/hooks/useData";
import { Avatar } from "@/ui/Avatar";
import { Money } from "@/ui/Money";
import { Chips, Segmented } from "@/ui/Segmented";
import { EmptyState } from "@/ui/List";
import { Button } from "@/ui/Button";
import { DataSafetyNudge } from "@/components/DataSafetyNudge";
import { SafetyAsk } from "@/components/SafetyAsk";
import { useToday } from "@/hooks/useToday";
import { daysSince } from "@/lib/db";
import { formatCurrency } from "@/lib/utils";
import { IconButton } from "@/ui/TopBar";
import { relativeDay } from "../shared";
import { PartyFormSheet, type PartyKind } from "./PartyFormSheet";
import { CollectSheet } from "./CollectSheet";
import { KhataToolsMenu, PeopleImportSheet } from "./KhataTools";
import { ChequeAlert } from "../cheques/ChequeAlert";
import { VoiceSheet } from "./VoiceSheet";
import { useFeature } from "@/contexts/ModeContext";

type Sort = "balance" | "name" | "recent" | "due" | "oldest";

interface Person {
  id: string;
  name: string;
  phone: string;
  balance: number;
  lastActivity: string | null;
  overLimit: boolean;
  /** Promised payback day (customer) or our pay-by day (supplier), only while owed. */
  promise: string;
  /** Days the oldest unpaid udhar has been open (0 when nothing is owed). */
  age: number;
}

/**
 * Home. The people list is the khata: who owes you, whom you owe. One
 * summary band, a Customers / Suppliers switch, search, and the list.
 */
export default function KhataHome() {
  const tr = useTr();
  const { lang } = useLanguage();
  const settings = useSettings();
  const [params, setParams] = useSearchParams();
  const kind: PartyKind = params.get("tab") === "suppliers" ? "s" : "c";
  const [query, setQuery] = useState("");
  // Typing stays instant even with thousands of names: the list follows a beat later.
  const searchText = useDeferredValue(query);
  const [sort, setSort] = useState<Sort>("balance");
  const [adding, setAdding] = useState(false);
  const [tools, setTools] = useState(false);
  const voiceOn = useFeature("voice");
  const [voice, setVoice] = useState(false);
  // Reports links here with ?collect=1 to open the collection list.
  const [collect, setCollect] = useState(() => params.get("collect") === "1");
  const [importing, setImporting] = useState(false);
  const today = useToday();

  const customers = useCustomersWithBalance();
  const suppliers = useSuppliersWithBalance();
  const loading = customers === undefined || suppliers === undefined;

  const toCollect = sumMoney((customers ?? []).filter((c) => c.balance > 0).map((c) => c.balance));
  const toPay = sumMoney((suppliers ?? []).filter((s) => s.balance > 0).map((s) => s.balance));

  const people: Person[] = useMemo(() => {
    const src =
      kind === "c"
        ? (customers ?? []).map((c) => ({
            id: c.id,
            name: c.name,
            phone: c.phone,
            balance: c.balance,
            lastActivity: c.lastActivity,
            overLimit: c.creditLimit > 0 && c.balance > c.creditLimit,
            promise: c.balance > 0 ? c.promiseDate ?? "" : "",
            age: c.balance > 0 ? daysSince(c.owedSince, today) : 0,
          }))
        : (suppliers ?? []).map((s) => ({
            id: s.id,
            name: s.name,
            phone: s.phone,
            balance: s.balance,
            lastActivity: s.lastActivity,
            overLimit: false,
            promise: s.balance > 0 ? s.promiseDate ?? "" : "",
            age: s.balance > 0 ? daysSince(s.owedSince, today) : 0,
          }));
    const q = searchText.trim();
    // Searching: best match first (Urdu ⇄ Roman, spelling slips, phone digits).
    const filtered = q ? searchList(src, q, (p) => p.name, (p, s) => phoneHit(p.phone, s)) : src;
    const sorted = sort === "due" ? filtered.filter((p) => p.promise && p.promise <= today) : [...filtered];
    if (q && sort !== "due") return sorted;
    if (sort === "due") sorted.sort((a, b) => a.promise.localeCompare(b.promise));
    else if (sort === "name") sorted.sort((a, b) => byName(a.name, b.name));
    else if (sort === "oldest") sorted.sort((a, b) => b.age - a.age || b.balance - a.balance);
    else if (sort === "recent") sorted.sort((a, b) => (b.lastActivity ?? "").localeCompare(a.lastActivity ?? ""));
    else sorted.sort((a, b) => b.balance - a.balance || byName(a.name, b.name));
    return sorted;
  }, [kind, customers, suppliers, searchText, sort, today]);
  const grow = useGrowingList(people);

  const dueCount = useMemo(
    () => ((kind === "c" ? customers : suppliers) ?? []).filter((c) => c.balance > 0 && c.promiseDate && c.promiseDate <= today).length,
    [kind, customers, suppliers, today],
  );
  const owingCount = useMemo(() => (customers ?? []).filter((c) => c.balance > 0).length, [customers]);
  const promisedToday = useMemo(
    () => (customers ?? []).filter((c) => c.balance > 0 && c.promiseDate && c.promiseDate <= today).length,
    [customers, today],
  );
  const todayTotals = useMemo(() => {
    const list = (kind === "c" ? customers : suppliers) ?? [];
    return { plus: sumMoney(list.map((p) => p.todayPlus)), minus: sumMoney(list.map((p) => p.todayMinus)) };
  }, [kind, customers, suppliers]);

  const total = kind === "c" ? customers?.length ?? 0 : suppliers?.length ?? 0;
  const setKind = (k: PartyKind) => {
    setParams(k === "s" ? { tab: "suppliers" } : {}, { replace: true });
    setQuery("");
    if (sort === "due" || (k === "s" && sort === "oldest")) setSort("balance");
  };

  return (
    <>
      <header className="sticky top-0 z-20 border-b border-border/70 bg-background/95 supports-[backdrop-filter]:bg-background/85 supports-[backdrop-filter]:backdrop-blur">
        <div className="mx-auto flex h-14 max-w-3xl items-center gap-3 px-4 lg:px-6">
          <img src="/favicon.svg" alt="" className="w-7 h-7 rounded-lg lg:hidden" />
          <h1 className="ur-title min-w-0 flex-1 truncate text-[1.0625rem] font-semibold">{settings?.shopName || tr("app_name")}</h1>
          <Button size="sm" variant="secondary" className="hidden lg:inline-flex" icon={<Plus className="w-4 h-4" />} onClick={() => setAdding(true)}>
            {tr(kind === "c" ? "new_customer" : "new_supplier")}
          </Button>
          {voiceOn && (
            <IconButton label={tr("voice_title")} onClick={() => setVoice(true)}>
              <Mic className="h-5 w-5" />
            </IconButton>
          )}
          <IconButton label={tr("khata_tools")} onClick={() => setTools(true)}>
            <MoreVertical className="h-5 w-5" />
          </IconButton>
        </div>
      </header>

      <div className="mx-auto w-full max-w-3xl px-4 lg:px-6 pt-4 pb-28 lg:pb-10 space-y-4">
        <DataSafetyNudge />
        <SafetyAsk />

        {/* Summary band: the two numbers a shopkeeper asks about every evening. */}
        <div className="grid grid-cols-2 overflow-hidden rounded-2xl border border-border bg-card">
          <button
            type="button"
            onClick={() => setKind("c")}
            className={cn("p-4 text-start transition-colors", kind === "c" ? "bg-card" : "bg-muted/40 hover:bg-muted/60")}
          >
            <p className="text-sm text-muted-foreground">{tr("to_collect")}</p>
            <Money value={toCollect} tone={toCollect > 0 ? "gave" : "muted"} className="mt-1 block text-2xl font-bold" />
          </button>
          <button
            type="button"
            onClick={() => setKind("s")}
            className={cn("border-s border-border p-4 text-start transition-colors", kind === "s" ? "bg-card" : "bg-muted/40 hover:bg-muted/60")}
          >
            <p className="text-sm text-muted-foreground">{tr("to_pay")}</p>
            <Money value={toPay} tone={toPay > 0 ? "plain" : "muted"} className="mt-1 block text-2xl font-bold" />
          </button>
        </div>

        {(todayTotals.plus > 0 || todayTotals.minus > 0) && (
          <p className="-mt-1 px-1 text-sm text-muted-foreground">
            {kind === "c"
              ? tr("today_line_c", { gave: formatCurrency(todayTotals.plus), got: formatCurrency(todayTotals.minus) })
              : tr("today_line_s", { took: formatCurrency(todayTotals.plus), paid: formatCurrency(todayTotals.minus) })}
          </p>
        )}

        <ChequeAlert />

        {kind === "c" && owingCount > 0 && (
          <button
            type="button"
            onClick={() => setCollect(true)}
            className="flex w-full items-center gap-3 rounded-2xl border border-border bg-card px-4 py-3 text-start transition-colors hover:bg-muted/50 active:bg-muted"
          >
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-success/10 text-success">
              <HandCoins className="h-5 w-5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-medium">{tr("collect_dues")}</span>
              <span className="block truncate text-sm text-muted-foreground">
                {tr("collect_sub", { n: owingCount, amount: formatCurrency(toCollect) })}
                {promisedToday > 0 && <span className="font-medium text-destructive"> · {tr("collect_promised", { n: promisedToday })}</span>}
              </span>
            </span>
            <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground rtl:rotate-180" />
          </button>
        )}

        <Segmented
          value={kind}
          onChange={setKind}
          options={[
            { value: "c", label: `${tr("customers")}${customers ? ` · ${customers.length}` : ""}` },
            { value: "s", label: `${tr("suppliers")}${suppliers ? ` · ${suppliers.length}` : ""}` },
          ]}
        />

        {total > 0 && (
          <div className="space-y-3">
            <div className="relative">
              <Search className="pointer-events-none absolute start-3.5 top-1/2 w-5 h-5 -translate-y-1/2 text-muted-foreground" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={tr("search_people")}
                aria-label={tr("search_people")}
                className="h-12 w-full rounded-xl border border-input bg-card ps-11 pe-12 text-base placeholder:text-muted-foreground/70 focus:border-ring focus:outline-none focus:ring-2 focus:ring-ring/40"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  aria-label={tr("clear_search")}
                  className="absolute end-1 top-1/2 grid h-10 w-10 -translate-y-1/2 place-items-center rounded-full text-muted-foreground hover:bg-muted"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
            {(total > 3 || dueCount > 0) && (
              <Chips
                value={sort}
                onChange={setSort}
                options={[
                  { value: "balance", label: tr("sort_balance") },
                  ...(dueCount > 0 ? [{ value: "due" as const, label: `${tr("sort_due")} · ${dueCount}` }] : []),
                  ...(kind === "c" ? [{ value: "oldest" as const, label: tr("sort_oldest") }] : []),
                  { value: "recent", label: tr("sort_recent") },
                  { value: "name", label: tr("sort_name") },
                ]}
              />
            )}
          </div>
        )}

        {loading ? (
          <ListSkeleton />
        ) : total === 0 ? (
          <div className="rounded-2xl border border-dashed border-border bg-card">
            <EmptyState
              icon={kind === "c" ? <Users className="w-7 h-7" /> : <Truck className="w-7 h-7" />}
              title={tr(kind === "c" ? "empty_customers_title" : "empty_suppliers_title")}
              body={tr(kind === "c" ? "empty_customers_body" : "empty_suppliers_body")}
              action={
                <Button size="lg" icon={<Plus className="w-5 h-5" />} onClick={() => setAdding(true)}>
                  {tr(kind === "c" ? "add_first_customer" : "add_first_supplier")}
                </Button>
              }
            />
          </div>
        ) : people.length === 0 ? (
          <p className="py-10 text-center text-muted-foreground">{tr("no_match", { q: query })}</p>
        ) : (
          <ul className="overflow-hidden rounded-2xl border border-border bg-card divide-y divide-border">
            {grow.shown.map((p) => (
              <li key={p.id} className="list-row">
                <Link
                  to={`/khata/${kind}/${p.id}`}
                  className="flex min-h-[4.25rem] items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/50 active:bg-muted"
                >
                  <Avatar name={p.name} />
                  <div className="min-w-0 flex-1">
                    <p dir="auto" className="truncate font-medium rtl:text-right">{p.name}</p>
                    <p className="flex items-center gap-2 truncate text-sm text-muted-foreground">
                      {p.promise && p.promise <= today && (
                        <span className="rounded-full bg-destructive/10 px-2 py-px text-xs font-medium text-destructive">
                          {p.promise === today ? tr("due_today") : tr("overdue")}
                        </span>
                      )}
                      {kind === "c" && p.age > 30 && !(p.promise && p.promise <= today) && (
                        <span className={cn("rounded-full px-2 py-px text-xs font-medium", p.age > 60 ? "bg-destructive/10 text-destructive" : "bg-warning/15 text-warning-foreground")}>
                          {tr("owes_for_days", { n: p.age })}
                        </span>
                      )}
                      {p.overLimit && (
                        <span className="rounded-full bg-destructive/10 px-2 py-px text-xs font-medium text-destructive">
                          {tr("over_limit")}
                        </span>
                      )}
                      <span className="truncate">{relativeDay(p.lastActivity, tr, lang) || p.phone}</span>
                    </p>
                  </div>
                  <BalanceTag kind={kind} balance={p.balance} />
                </Link>
              </li>
            ))}
            {grow.more && (
              <li ref={grow.sentinel} aria-hidden className="py-4 text-center text-sm text-muted-foreground">
                …
              </li>
            )}
          </ul>
        )}
      </div>

      {/* Primary action, thumb-reachable above the bottom bar (phones). */}
      {total > 0 && (
        <div className="lg:hidden fixed end-4 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-20">
          <Button size="lg" className="rounded-full shadow-lg shadow-primary/25" icon={<Plus className="w-5 h-5" />} onClick={() => setAdding(true)}>
            {tr(kind === "c" ? "new_customer" : "new_supplier")}
          </Button>
        </div>
      )}

      <PartyFormSheet open={adding} onClose={() => setAdding(false)} kind={kind} />

      <KhataToolsMenu
        open={tools}
        onClose={() => setTools(false)}
        kind={kind}
        people={(kind === "c" ? customers : suppliers) ?? []}
        onCollect={() => {
          setTools(false);
          setCollect(true);
        }}
        onImport={() => {
          setTools(false);
          setImporting(true);
        }}
      />
      <CollectSheet
        open={collect}
        onClose={() => {
          setCollect(false);
          if (params.has("collect")) {
            const p = new URLSearchParams(params);
            p.delete("collect");
            setParams(p, { replace: true });
          }
        }} customers={customers ?? []} today={today} />
      {voiceOn && <VoiceSheet open={voice} onClose={() => setVoice(false)} />}
      <PeopleImportSheet open={importing} onClose={() => setImporting(false)} kind={kind} existing={(kind === "c" ? customers : suppliers) ?? []} />
    </>
  );
}

function BalanceTag({ kind, balance }: { kind: PartyKind; balance: number }) {
  const tr = useTr();
  const label =
    balance === 0 ? tr("settled") : kind === "c" ? (balance > 0 ? tr("owes_you") : tr("advance")) : balance > 0 ? tr("you_owe") : tr("advance");
  const tone = balance === 0 ? "muted" : kind === "c" ? (balance > 0 ? "gave" : "got") : balance > 0 ? "plain" : "got";
  return (
    <div className="shrink-0 text-end">
      {balance !== 0 && <Money value={balance} tone={tone} className="block font-semibold" />}
      <span className="text-xs text-muted-foreground">{label}</span>
    </div>
  );
}

function ListSkeleton() {
  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-card divide-y divide-border" aria-hidden>
      {Array.from({ length: 5 }, (_, i) => (
        <div key={i} className="flex items-center gap-3 px-4 py-3">
          <div className="h-10 w-10 rounded-full bg-muted animate-pulse" />
          <div className="flex-1 space-y-2">
            <div className="h-3.5 w-32 rounded bg-muted animate-pulse" />
            <div className="h-3 w-20 rounded bg-muted animate-pulse" />
          </div>
          <div className="h-4 w-16 rounded bg-muted animate-pulse" />
        </div>
      ))}
    </div>
  );
}
