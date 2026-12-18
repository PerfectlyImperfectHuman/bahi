import { useDeferredValue, useMemo, useState } from "react";
import { Package, Plus, ScanLine, Search, X } from "lucide-react";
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
import type { Product } from "@/types";

type Filter = "all" | "low" | "out" | "hidden";

/** Maal: every item, its price and how many are left. Scan to find or add. */
export default function ItemsHome() {
  const tr = useTr();
  const products = useProducts();
  const [query, setQuery] = useState("");
  const searchText = useDeferredValue(query);
  const [filter, setFilter] = useState<Filter>("all");
  const [cat, setCat] = useState("");
  const [open, setOpen] = useState<Product | null>(null);
  const [adding, setAdding] = useState<{ sku?: string; name?: string } | null>(null);
  const [scanning, setScanning] = useState(false);

  const all = products ?? [];
  const active = all.filter((p) => p.isActive !== false);
  const isOut = (p: Product) => isOutOfStock(p);
  const isLow = (p: Product) => p.stock > 0 && p.minStock > 0 && p.stock <= p.minStock;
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
    if (q) src = src.filter((p) => p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q));
    return [...src].sort((a, b) => byName(a.name, b.name));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [products, searchText, filter, cat]);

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
  useHardwareScanner(onCode, !open && !adding && !scanning);

  return (
    <>
      <TopBar
        title={tr("nav_items")}
        subtitle={active.length ? tr("items_summary", { n: active.length, worth: formatCurrency(worth) }) : undefined}
        actions={
          <>
            <IconButton label={tr("scan")} onClick={() => setScanning(true)}>
              <ScanLine className="h-5 w-5" />
            </IconButton>
            <Button size="sm" className="hidden lg:inline-flex" icon={<Plus className="h-4 w-4" />} onClick={() => setAdding({})}>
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
              body={tr("empty_items_body")}
              action={
                <div className="flex flex-col gap-2 sm:flex-row">
                  <Button size="lg" icon={<Plus className="h-5 w-5" />} onClick={() => setAdding({})}>
                    {tr("add_first_item")}
                  </Button>
                  <Button size="lg" variant="secondary" icon={<ScanLine className="h-5 w-5" />} onClick={() => setScanning(true)}>
                    {tr("scan_barcode")}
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
            {list.map((p) => {
              const out = isOut(p);
              const low = isLow(p);
              return (
                <li key={p.id} className="list-row">
                  <button
                    type="button"
                    onClick={() => setOpen(p)}
                    className="flex min-h-[4rem] w-full items-center gap-3 px-4 py-3 text-start transition-colors hover:bg-muted/50 active:bg-muted"
                  >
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
          </ul>
        )}
      </div>

      {all.length > 0 && (
        <div className="fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] end-4 z-20 lg:hidden">
          <Button size="lg" className="rounded-full shadow-lg shadow-primary/25" icon={<Plus className="h-5 w-5" />} onClick={() => setAdding({})}>
            {tr("new_item")}
          </Button>
        </div>
      )}

      <ItemSheet open={!!open} onClose={() => setOpen(null)} product={open} products={all} />
      <ItemSheet open={!!adding} onClose={() => setAdding(null)} initialBarcode={adding?.sku} initialName={adding?.name} products={all} />
      <Scanner open={scanning} onClose={() => setScanning(false)} onScan={onCode} title={tr("scan_find_add")} />
    </>
  );
}
