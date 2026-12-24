import { useCan } from "@/hooks/useActor";
import { useGrowingList } from "@/hooks/useGrowingList";
import { phoneHit, searchList } from "@/lib/textMatch";
import { noteResults, rememberPick, withPicks } from "@/lib/searchMemory";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowDownUp, MoreVertical, Package, Plus, ScanLine, Search, Truck, X } from "lucide-react";
import { useFeature } from "@/contexts/ModeContext";
import { toast } from "sonner";
import { useTr } from "@/lib/tr";
import { useProducts } from "@/hooks/useData";
import { useHardwareScanner } from "@/lib/scan";
import { byName, cn, formatCurrency, roundMoney, sumMoney } from "@/lib/utils";
import { TopBar, IconButton } from "@/ui/TopBar";
import { Chips } from "@/ui/Segmented";
import { EmptyState } from "@/ui/List";
import { Button } from "@/ui/Button";
import { Money } from "@/ui/Money";
import { Scanner } from "@/ui/Scanner";
import { ItemSheet, isOutOfStock, stockText, tracksStock, unitLabel } from "./ItemSheet";
import { ProductThumb } from "./ProductLookup";
import { AddManySheet } from "./AddManySheet";
import { BulkPriceSheet, ImportSheet, PriceListSheet, SharingSheet, ToolsMenu, type Tool } from "./ItemsTools";
import { useTopSellers } from "@/screens/bill/cart";
import type { Product } from "@/types";

type Filter = "all" | "low" | "out" | "hidden";
type Sort = "name" | "low" | "price_high" | "price_low" | "new" | "selling";
const SORTS: Sort[] = ["name", "low", "price_high", "price_low", "new", "selling"];
const SORT_KEY = "bahi.items.sort";

function readSort(): Sort {
  try {
    const v = localStorage.getItem(SORT_KEY) as Sort | null;
    return v && SORTS.includes(v) ? v : "name";
  } catch {
    return "name";
  }
}

/** Maal: every item, its price and how many are left. Scan to find or add. */
export default function ItemsHome() {
  const tr = useTr();
  const products = useProducts();
  // Reports links here with ?q=<item name> or ?filter=low|out.
  const [params] = useSearchParams();
  const [query, setQuery] = useState(() => params.get("q") ?? "");
  const searchText = useDeferredValue(query);
  const [filter, setFilter] = useState<Filter>(() => {
    const f = params.get("filter");
    return f === "low" || f === "out" ? f : "all";
  });
  const [cat, setCat] = useState("");
  const [open, setOpen] = useState<Product | null>(null);
  const [adding, setAddingRaw] = useState<{ sku?: string; name?: string } | null>(null);
  const canItems = useCan("items");
  const canProfit = useCan("profit");
  // Staff who may not change items get a word instead of a form that cannot be saved.
  const setAdding = (v: { sku?: string; name?: string } | null) => (v && !canItems ? toast(tr("staff_items_view")) : setAddingRaw(v));
  const [scanning, setScanning] = useState(false);
  const [tool, setTool] = useState<Tool | null>(null);
  const [sort, setSortState] = useState<Sort>(readSort);
  const setSort = (v: Sort) => {
    setSortState(v);
    try {
      localStorage.setItem(SORT_KEY, v);
    } catch {
      /* private mode */
    }
  };
  const sellers = useTopSellers(500);

  const all = products ?? [];
  const active = all.filter((p) => p.isActive !== false);
  const isOut = (p: Product) => isOutOfStock(p);
  const isLow = (p: Product) => p.stock > 0 && p.minStock > 0 && p.stock <= p.minStock;
  const proReorder = useFeature("reorder");
  const counts = {
    low: active.filter(isLow).length,
    out: active.filter(isOut).length,
    hidden: all.length - active.length,
  };
  const worth = sumMoney(active.filter((p) => p.stock > 0).map((p) => roundMoney(p.stock * (p.costPrice || p.price))));

  const categories = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of active) if (p.category) m.set(p.category, (m.get(p.category) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c);
  }, [active]);

  const list = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    let src = filter === "hidden" ? all.filter((p) => p.isActive === false) : active;
    if (filter === "low") src = src.filter(isLow);
    if (filter === "out") src = src.filter(isOut);
    if (cat) src = src.filter((p) => p.category === cat);
    // Searching: best match first (Urdu ⇄ Roman, spelling slips, codes).
    if (q)
      return withPicks(
        searchList(src, q, (p) => p.name, (p, s) => !!p.sku && p.sku.toLowerCase().includes(s.toLowerCase())),
        q,
        src,
        (p) => p.id,
      );
    const rank = new Map((sellers ?? []).map((id, i) => [id, i]));
    const cmp: Record<Sort, (a: Product, b: Product) => number> = {
      name: (a, b) => byName(a.name, b.name),
      // Counted items running out first; uncounted ones last.
      low: (a, b) => (tracksStock(b) ? 1 : 0) - (tracksStock(a) ? 1 : 0) || a.stock - (a.minStock || 0) - (b.stock - (b.minStock || 0)) || byName(a.name, b.name),
      price_high: (a, b) => b.price - a.price || byName(a.name, b.name),
      price_low: (a, b) => a.price - b.price || byName(a.name, b.name),
      new: (a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""),
      selling: (a, b) => (rank.get(a.id) ?? 1e9) - (rank.get(b.id) ?? 1e9) || byName(a.name, b.name),
    };
    return [...src].sort(cmp[sort]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [products, searchText, filter, cat, sort, sellers]);
  useEffect(() => {
    if (filter === "all" && !cat) noteResults(searchText, list.length);
  }, [searchText, list.length, filter, cat]);
  const grow = useGrowingList(list);

  function onCode(code: string) {
    const c = code.trim();
    const hit = all.find((p) => p.sku && p.sku === c);
    setScanning(false);
    if (hit) setOpen(hit);
    else {
      toast(tr("new_barcode"), { description: c });
      setAdding({ sku: c });
    }
  }
  useHardwareScanner(onCode, !open && !adding && !scanning && !tool);

  return (
    <>
      <TopBar
        title={tr("nav_items")}
        subtitle={active.length && canProfit ? tr("items_summary", { n: active.length, worth: formatCurrency(worth) }) : undefined}
        actions={
          <>
            <IconButton label={tr("scan")} onClick={() => setScanning(true)}>
              <ScanLine className="h-5 w-5" />
            </IconButton>
            {canItems && (
              <IconButton label={tr("more_options")} onClick={() => setTool("menu")}>
                <MoreVertical className="h-5 w-5" />
              </IconButton>
            )}
            <Button size="sm" className={cn("hidden", canItems && "lg:inline-flex")} icon={<Plus className="h-4 w-4" />} onClick={() => setAdding({})}>
              {tr("new_item")}
            </Button>
          </>
        }
      />

      <div className="mx-auto w-full max-w-3xl space-y-3 px-4 pb-28 pt-4 lg:px-6 lg:pb-10">
        {all.length > 0 && (
          <>
            <div className="relative">
              <Search className="pointer-events-none absolute start-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" />
              <input
                type="search"
                data-scanner="accept"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== "Enter") return;
                  const exact = all.find((p) => p.sku && p.sku === query.trim());
                  if (exact) {
                    setOpen(exact);
                    setQuery("");
                  }
                }}
                placeholder={tr("search_items")}
                aria-label={tr("search_items")}
                className="h-12 w-full rounded-xl border border-input bg-card pe-12 ps-11 text-base placeholder:text-muted-foreground/70 focus:border-ring focus:outline-none focus:ring-2 focus:ring-ring/40"
              />
              {query && (
                <button type="button" onClick={() => setQuery("")} aria-label={tr("clear_search")} className="absolute end-1 top-1/2 grid h-10 w-10 -translate-y-1/2 place-items-center rounded-full text-muted-foreground hover:bg-muted">
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1">
            <Chips
              value={filter}
              onChange={setFilter}
              options={[
                { value: "all", label: tr("filter_all") },
                ...(counts.low ? [{ value: "low" as const, label: `${tr("filter_low")} · ${counts.low}` }] : []),
                ...(counts.out ? [{ value: "out" as const, label: `${tr("filter_out")} · ${counts.out}` }] : []),
                ...(counts.hidden ? [{ value: "hidden" as const, label: `${tr("filter_hidden")} · ${counts.hidden}` }] : []),
              ]}
            />
            </div>
            <label className="relative flex h-10 shrink-0 items-center gap-1.5 rounded-full border border-input bg-card ps-3 pe-3 text-sm text-muted-foreground focus-within:ring-2 focus-within:ring-ring/40">
              <ArrowDownUp className="h-4 w-4" />
              <span className="max-w-[6.5rem] truncate text-foreground">{tr(`sort_${sort}` as const)}</span>
              <select
                value={sort}
                onChange={(e) => setSort(e.target.value as Sort)}
                aria-label={tr("sort_by")}
                className="absolute inset-0 cursor-pointer opacity-0"
              >
                {SORTS.map((s) => (
                  <option key={s} value={s}>
                    {tr(`sort_${s}` as const)}
                  </option>
                ))}
              </select>
            </label>
            </div>
            {proReorder && counts.low + counts.out > 0 && (
              <Link to="/reorder" className="flex items-center gap-2 rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-sm font-medium">
                <Truck className="h-4 w-4 shrink-0" />
                <span className="min-w-0 flex-1">{tr("reorder_banner", { n: counts.low + counts.out })}</span>
                <span className="shrink-0 text-primary">{tr("open")}</span>
              </Link>
            )}
            {categories.length > 1 && (
              <div className="no-scrollbar -mx-4 flex gap-1.5 overflow-x-auto px-4">
                {["", ...categories].map((c) => (
                  <button
                    key={c || "_all"}
                    type="button"
                    aria-pressed={cat === c}
                    onClick={() => setCat(c)}
                    className={cn(
                      "h-10 shrink-0 rounded-full px-4 text-sm",
                      cat === c ? "bg-foreground text-background" : "bg-muted text-muted-foreground hover:bg-secondary",
                    )}
                  >
                    {c || tr("all_categories")}
                  </button>
                ))}
              </div>
            )}
          </>
        )}

        {products === undefined ? (
          <div className="h-64 animate-pulse rounded-2xl bg-muted" />
        ) : all.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border bg-card">
            <EmptyState
              icon={<Package className="h-7 w-7" />}
              title={tr("empty_items_title")}
              action={
                <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:justify-center">
                  <Button size="lg" icon={<Plus className="h-5 w-5" />} onClick={() => setAdding({})}>
                    {tr("add_first_item")}
                  </Button>
                  <Button size="lg" variant="secondary" icon={<ScanLine className="h-5 w-5" />} onClick={() => setTool("add_many")}>
                    {tr("tool_add_many")}
                  </Button>
                  <Button size="lg" variant="ghost" onClick={() => setTool("import")}>
                    {tr("tool_import")}
                  </Button>
                </div>
              }
            />
          </div>
        ) : list.length === 0 ? (
          <div className="py-10 text-center text-muted-foreground">
            <p>{query ? tr("no_match", { q: query }) : tr("nothing_here")}</p>
            {query && (
              <Button className="mt-3" variant="secondary" icon={<Plus className="h-4 w-4" />} onClick={() => setAdding(/^\d{6,}$/.test(query.trim()) ? { sku: query.trim() } : { name: query.trim() })}>
                {tr("new_item")}
              </Button>
            )}
          </div>
        ) : (
          <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
            {grow.shown.map((p) => {
              const out = isOut(p);
              const low = isLow(p);
              return (
                <li key={p.id} className="list-row">
                  <button
                    type="button"
                    onClick={() => {
                      if (searchText.trim()) rememberPick(searchText, p.id);
                      setOpen(p);
                    }}
                    className="flex min-h-[4rem] w-full items-center gap-3 px-4 py-3 text-start transition-colors hover:bg-muted/50 active:bg-muted"
                  >
                    <ProductThumb name={p.name} image={p.imageUrl} />
                    <span className="min-w-0 flex-1">
                      <span dir="auto" className="block truncate font-medium rtl:text-right">{p.name}</span>
                      <span className="mt-0.5 flex items-center gap-2 text-sm">
                        {tracksStock(p) && <span
                          className={cn(
                            "num rounded-full px-2 py-px text-xs font-medium",
                            out ? "bg-destructive/10 text-destructive" : low ? "bg-warning/15 text-warning" : "bg-muted text-muted-foreground",
                          )}
                          dir="ltr"
                        >
                          {out ? tr("out_of_stock") : stockText(p)}
                        </span>}
                        {p.category && <span className="truncate text-muted-foreground">{p.category}</span>}
                      </span>
                    </span>
                    <span className="shrink-0 text-end">
                      <Money value={p.price} className="block font-semibold" />
                      <span className="text-xs text-muted-foreground" dir="ltr">/ {unitLabel(p.unit)}</span>
                    </span>
                  </button>
                </li>
              );
            })}
            {grow.more && (
              <li ref={grow.sentinel} aria-hidden className="py-4 text-center text-sm text-muted-foreground">
                …
              </li>
            )}
          </ul>
        )}
      </div>

      {all.length > 0 && canItems && (
        <div className="fixed bottom-[calc(5rem+var(--sab))] end-4 z-20 lg:hidden">
          <Button size="lg" className="rounded-full shadow-lg shadow-primary/25" icon={<Plus className="h-5 w-5" />} onClick={() => setAdding({})}>
            {tr("new_item")}
          </Button>
        </div>
      )}

      <ItemSheet open={!!open} onClose={() => setOpen(null)} product={open} products={all} />
      <ItemSheet open={!!adding} onClose={() => setAdding(null)} initialBarcode={adding?.sku} initialName={adding?.name} products={all} />
      <Scanner open={scanning} onClose={() => setScanning(false)} onScan={onCode} title={tr("scan_find_add")} />
      <ToolsMenu open={tool === "menu"} onClose={() => setTool(null)} onPick={setTool} products={all} />
      <AddManySheet open={tool === "add_many"} onClose={() => setTool(null)} products={all} />
      <BulkPriceSheet open={tool === "prices"} onClose={() => setTool(null)} products={all} />
      <PriceListSheet open={tool === "price_list"} onClose={() => setTool(null)} products={all} />
      <ImportSheet open={tool === "import"} onClose={() => setTool(null)} products={all} />
      <SharingSheet open={tool === "sharing"} onClose={() => setTool(null)} />
    </>
  );
}
