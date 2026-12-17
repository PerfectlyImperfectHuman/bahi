import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { ChevronDown, Loader2, PackageCheck, PackageMinus, PackagePlus, ScanLine, Sparkles, Trash2 } from "lucide-react";
import { addProduct, adjustStock, deleteProduct, setProductStock, updateProduct } from "@/lib/db";
import { useTr } from "@/lib/tr";
import { useBusy } from "@/hooks/useBusy";
import { lookupBarcode, type LookupResult } from "@/lib/productLookup";
import { cn, formatCurrency, getDefaultCurrency, parseNonNegative, roundMoney } from "@/lib/utils";
import { Sheet } from "@/ui/Sheet";
import { Button } from "@/ui/Button";
import { inputClass } from "@/ui/Field";
import { Scanner } from "@/ui/Scanner";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import type { Product } from "@/types";

export const UNITS = ["pcs", "kg", "g", "litre", "ml", "dozen", "pack", "box", "meter"] as const;

/** Stock as people say it: "12 pcs", "2.5 kg". */
export function stockText(p: Pick<Product, "stock" | "unit">): string {
  const n = Math.round(p.stock * 1000) / 1000;
  return `${n.toLocaleString("en-PK")} ${p.unit || "pcs"}`;
}

/**
 * Whether the shop counts this item's stock. Many shops only keep a price list;
 * for those a stock of 0 is "not counted", not "finished", so no red warning.
 */
export function tracksStock(p: Pick<Product, "stock" | "minStock" | "openingStock">): boolean {
  return p.stock > 0 || p.minStock > 0 || (p.openingStock ?? 0) > 0;
}

/** Counted stock has run out (only for items whose stock is counted). */
export function isOutOfStock(p: Pick<Product, "stock" | "minStock" | "openingStock">): boolean {
  return tracksStock(p) && p.stock <= 0;
}

const blank = { name: "", price: "", cost: "", stock: "", unit: "pcs", category: "", minStock: "", sku: "", active: true };

/**
 * Add or edit one item. Adding needs only a name and a price; scanning a
 * barcode fills the name from the internet when the product is known.
 * "Save & next" keeps the sheet open for adding many items in a row.
 */
export function ItemSheet({
  open,
  onClose,
  product,
  initialBarcode,
  products,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  product?: Product | null;
  initialBarcode?: string;
  products: Product[];
  /** Called with the new item (Bill uses this to add it to the cart). */
  onSaved?: (p: Product) => void;
}) {
  const tr = useTr();
  const [busy, run] = useBusy();
  const [f, setF] = useState(blank);
  const [showMore, setShowMore] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [suggest, setSuggest] = useState<LookupResult | null>(null);
  const [looking, setLooking] = useState(false);
  const [nameErr, setNameErr] = useState("");
  const [stockMode, setStockMode] = useState<"in" | "out" | "count" | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const editing = !!product;
  const live = product ? products.find((p) => p.id === product.id) ?? product : null;

  useEffect(() => {
    if (!open) return;
    setNameErr("");
    setSuggest(null);
    setStockMode(null);
    if (product) {
      setF({
        name: product.name,
        price: product.price ? String(product.price) : "",
        cost: product.costPrice ? String(product.costPrice) : "",
        stock: "",
        unit: product.unit || "pcs",
        category: product.category || "",
        minStock: product.minStock ? String(product.minStock) : "",
        sku: product.sku || "",
        active: product.isActive !== false,
      });
      setShowMore(false);
    } else {
      setF({ ...blank, sku: initialBarcode ?? "" });
      setShowMore(false);
    }
  }, [open, product, initialBarcode]);

  // Look the barcode up online (new items only).
  useEffect(() => {
    if (!open || editing || !f.sku || f.name) return;
    let cancelled = false;
    setLooking(true);
    void lookupBarcode(f.sku).then((r) => {
      if (cancelled) return;
      setLooking(false);
      setSuggest(r);
    });
    return () => {
      cancelled = true;
      setLooking(false);
    };
    // only when the code changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editing, f.sku]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const p of products) if (p.category && p.category !== "General") set.add(p.category);
    return [...set].sort((a, b) => a.localeCompare(b)).slice(0, 12);
  }, [products]);

  const price = parseNonNegative(f.price) ?? 0;
  const cost = parseNonNegative(f.cost) ?? 0;
  const profit = roundMoney(price - cost);
  const skuOwner = f.sku.trim() ? products.find((p) => p.sku === f.sku.trim() && p.id !== product?.id) : undefined;

  const set = <K extends keyof typeof blank>(k: K, v: (typeof blank)[K]) => setF((s) => ({ ...s, [k]: v }));

  async function save(next: boolean) {
    if (!f.name.trim()) {
      setNameErr(tr("name_required"));
      nameRef.current?.focus();
      return;
    }
    if (skuOwner) {
      toast.error(tr("barcode_taken", { name: skuOwner.name }));
      return;
    }
    const fields = {
      name: f.name.trim(),
      price,
      costPrice: cost,
      unit: f.unit,
      category: f.category.trim(),
      minStock: parseNonNegative(f.minStock) ?? 0,
      sku: f.sku.trim(),
      isActive: f.active,
    };
    await run(async () => {
      if (product) {
        await updateProduct(product.id, fields);
        toast.success(tr("saved"));
        onClose();
        return;
      }
      const created = await addProduct({ ...fields, stock: Number(f.stock) || 0 });
      toast.success(tr("item_added", { name: created.name }));
      onSaved?.(created);
      if (next) {
        // Keep unit and category: items added in a row are usually alike.
        setF((s) => ({ ...blank, unit: s.unit, category: s.category }));
        setSuggest(null);
        setTimeout(() => nameRef.current?.focus(), 50);
      } else onClose();
    });
  }

  return (
    <>
      <Sheet
        open={open}
        onClose={onClose}
        title={editing ? tr("edit_item") : tr("new_item")}
        subtitle={editing ? product?.name : undefined}
        focusField={!editing}
        footer={
          <div className="flex gap-2">
            {editing ? (
              <Button variant="danger-ghost" size="lg" onClick={() => setConfirmDelete(true)} aria-label={tr("delete_item")}>
                <Trash2 className="h-5 w-5" />
              </Button>
            ) : (
              <Button variant="secondary" size="lg" className="flex-1" onClick={() => save(true)} disabled={busy}>
                {tr("save_next")}
              </Button>
            )}
            <Button size="lg" className="flex-1" loading={busy} onClick={() => save(false)}>
              {tr("save")}
            </Button>
          </div>
        }
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void save(!editing);
          }}
        >
          {/* Stock card (editing) */}
          {live && (
            <div className="rounded-2xl border border-border bg-muted/40 p-4">
              <p className="text-sm text-muted-foreground">{tr("in_stock")}</p>
              <p
                className={cn(
                  "num text-3xl font-bold",
                  isOutOfStock(live) ? "text-destructive" : live.minStock > 0 && live.stock <= live.minStock ? "text-warning" : "",
                )}
                dir="ltr"
              >
                {stockText(live)}
              </p>
              <div className="mt-3 grid grid-cols-3 gap-2">
                <StockBtn icon={<PackagePlus className="h-5 w-5" />} label={tr("stock_in")} onClick={() => setStockMode("in")} />
                <StockBtn icon={<PackageMinus className="h-5 w-5" />} label={tr("stock_out")} onClick={() => setStockMode("out")} />
                <StockBtn icon={<PackageCheck className="h-5 w-5" />} label={tr("stock_count")} onClick={() => setStockMode("count")} />
              </div>
            </div>
          )}

          {/* Barcode first when there is one — it may fill the name */}
          {(f.sku || !editing) && (
            <div>
              <div className="flex items-center gap-2">
                <div className="relative min-w-0 flex-1">
                  <ScanLine className="pointer-events-none absolute start-3 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" />
                  <input
                    value={f.sku}
                    onChange={(e) => set("sku", e.target.value.trim())}
                    placeholder={tr("barcode_ph")}
                    aria-label={tr("barcode")}
                    inputMode="numeric"
                    dir="ltr"
                    className={cn(inputClass, "num ps-10")}
                  />
                </div>
                <Button variant="secondary" size="md" onClick={() => setScanning(true)} icon={<ScanLine className="h-5 w-5" />}>
                  {tr("scan")}
                </Button>
              </div>
              {skuOwner && <p className="mt-1 text-sm text-destructive">{tr("barcode_taken", { name: skuOwner.name })}</p>}
              {looking && (
                <p className="mt-2 flex items-center gap-2 text-sm text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" /> {tr("looking_up")}
                </p>
              )}
              {suggest && !f.name && (
                <button
                  type="button"
                  onClick={() => {
                    set("name", suggest.name);
                    setSuggest(null);
                    setNameErr("");
                  }}
                  className="mt-2 flex w-full items-center gap-2 rounded-xl border border-primary/40 bg-accent px-3 py-2.5 text-start text-sm text-accent-foreground"
                >
                  <Sparkles className="h-4 w-4 shrink-0" />
                  <span className="min-w-0 flex-1">
                    {tr("use_name")} <strong className="font-semibold">{suggest.name}</strong>
                  </span>
                </button>
              )}
            </div>
          )}

          <div>
            <label htmlFor="item-name" className="mb-1.5 block text-sm font-medium text-muted-foreground">
              {tr("item_name")}
            </label>
            <input
              id="item-name"
              ref={nameRef}
              data-autofocus=""
              value={f.name}
              onChange={(e) => {
                set("name", e.target.value);
                setNameErr("");
              }}
              placeholder={tr("item_name_ph")}
              autoComplete="off"
              autoCapitalize="words"
              aria-invalid={!!nameErr}
              className={cn(inputClass, nameErr && "border-destructive")}
            />
            {nameErr && <p className="mt-1 text-sm text-destructive">{nameErr}</p>}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <MoneyInput id="item-price" label={tr("sale_price")} value={f.price} onChange={(v) => set("price", v)} strong />
            <MoneyInput id="item-cost" label={`${tr("cost_price")} · ${tr("optional")}`} value={f.cost} onChange={(v) => set("cost", v)} />
          </div>
          {price > 0 && cost > 0 && (
            <p className={cn("-mt-2 text-sm", profit >= 0 ? "text-success" : "text-destructive")}>
              {profit >= 0
                ? tr("profit_each", { amount: formatCurrency(profit), pct: Math.round((profit / price) * 100), unit: f.unit })
                : tr("loss_each", { amount: formatCurrency(-profit), unit: f.unit })}
            </p>
          )}

          {!editing && (
            <div>
              <label htmlFor="item-stock" className="mb-1.5 block text-sm font-medium text-muted-foreground">
                {tr("stock_now")} · {tr("optional")}
              </label>
              <input
                id="item-stock"
                inputMode="decimal"
                value={f.stock}
                onChange={(e) => set("stock", e.target.value.replace(/[^\d.]/g, "").slice(0, 10))}
                placeholder="0"
                className={cn(inputClass, "num")}
                dir="ltr"
              />
            </div>
          )}

          <div>
            <p className="mb-1.5 text-sm font-medium text-muted-foreground">{tr("sold_by")}</p>
            <div className="flex flex-wrap gap-1.5">
              {UNITS.map((u) => (
                <button
                  key={u}
                  type="button"
                  aria-pressed={f.unit === u}
                  onClick={() => set("unit", u)}
                  className={cn(
                    "h-9 shrink-0 rounded-full border px-3.5 text-sm font-medium",
                    f.unit === u ? "border-primary bg-accent text-accent-foreground" : "border-input bg-card hover:bg-muted",
                  )}
                >
                  {u}
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowMore((v) => !v)}
            aria-expanded={showMore}
            className="flex items-center gap-1 text-sm font-medium text-primary"
          >
            {tr("more_details")}
            <ChevronDown className={cn("h-4 w-4 transition-transform", showMore && "rotate-180")} />
          </button>

          {showMore && (
            <div className="space-y-4">
              <div>
                <label htmlFor="item-cat" className="mb-1.5 block text-sm font-medium text-muted-foreground">
                  {tr("category")} · {tr("optional")}
                </label>
                <input id="item-cat" value={f.category} onChange={(e) => set("category", e.target.value)} placeholder={tr("category_ph")} className={inputClass} />
                {categories.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {categories.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => set("category", c)}
                        className={cn("rounded-full px-3 py-1.5 text-sm", f.category === c ? "bg-accent text-accent-foreground" : "bg-muted hover:bg-secondary")}
                      >
                        {c}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div>
                <label htmlFor="item-min" className="mb-1.5 block text-sm font-medium text-muted-foreground">
                  {tr("low_alert")}
                </label>
                <input
                  id="item-min"
                  inputMode="decimal"
                  value={f.minStock}
                  onChange={(e) => set("minStock", e.target.value.replace(/[^\d.]/g, "").slice(0, 8))}
                  placeholder="0"
                  className={cn(inputClass, "num")}
                  dir="ltr"
                />
                <p className="mt-1 text-xs text-muted-foreground">{tr("low_alert_hint")}</p>
              </div>
              {editing && (
                <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-input px-3 py-3">
                  <input type="checkbox" checked={!f.active} onChange={(e) => set("active", !e.target.checked)} className="h-5 w-5 accent-[hsl(var(--primary))]" />
                  <span className="text-sm">{tr("hide_item")}</span>
                </label>
              )}
            </div>
          )}
          <button type="submit" hidden />
        </form>
      </Sheet>

      <Scanner
        open={scanning}
        onClose={() => setScanning(false)}
        onScan={(code) => {
          set("sku", code);
          setScanning(false);
        }}
      />

      {live && <StockSheet mode={stockMode} onClose={() => setStockMode(null)} product={live} />}

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={tr("delete_item_q", { name: product?.name ?? "" })}
        description={tr("delete_item_body")}
        confirmLabel={tr("delete")}
        cancelLabel={tr("cancel")}
        onConfirm={() =>
          product &&
          run(async () => {
            await deleteProduct(product.id);
            setConfirmDelete(false);
            onClose();
            toast.success(tr("deleted_to_bin"));
          })
        }
      />
    </>
  );
}

function StockBtn({ icon, label, onClick }: { icon: React.ReactNode; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex flex-col items-center gap-1 rounded-xl border border-border bg-card py-2.5 text-xs font-medium hover:bg-muted active:bg-secondary sm:text-sm"
    >
      {icon}
      {label}
    </button>
  );
}

export function MoneyInput({
  id,
  label,
  value,
  onChange,
  strong,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  strong?: boolean;
}) {
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-1.5 block truncate text-sm font-medium text-muted-foreground">
        {label}
      </label>
      <div dir="ltr" className="flex h-12 items-center gap-1.5 rounded-xl border border-input bg-background px-3 focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/30">
        <span className="text-sm text-muted-foreground">{getDefaultCurrency()}</span>
        <input
          id={id}
          inputMode="decimal"
          value={value}
          onChange={(e) => {
            const c = e.target.value.replace(/[^\d.]/g, "");
            const [i, ...d] = c.split(".");
            onChange((i.slice(0, 10) || (d.length ? "0" : "")) + (c.includes(".") ? "." + d.join("").slice(0, 2) : ""));
          }}
          placeholder="0"
          className={cn("num min-w-0 flex-1 bg-transparent text-lg outline-none placeholder:text-muted-foreground/50", strong && "font-semibold")}
        />
      </div>
    </div>
  );
}

/** Stock in (goods arrived), stock out (damaged / used) or count (set the exact number). */
function StockSheet({ mode, onClose, product }: { mode: "in" | "out" | "count" | null; onClose: () => void; product: Product }) {
  const tr = useTr();
  const [busy, run] = useBusy();
  const [qty, setQty] = useState("");
  useEffect(() => {
    if (mode) setQty(mode === "count" ? String(Math.max(0, Math.round(product.stock * 1000) / 1000)) : "");
  }, [mode, product.stock]);
  const n = Number(qty);
  const valid = qty !== "" && Number.isFinite(n) && (mode === "count" ? n >= 0 : n > 0);
  const after = mode === "in" ? product.stock + n : mode === "out" ? product.stock - n : n;
  const title = mode === "in" ? tr("stock_in_title") : mode === "out" ? tr("stock_out_title") : tr("stock_count_title");

  return (
    <Sheet
      open={!!mode}
      onClose={onClose}
      title={title}
      subtitle={product.name}
      footer={
        <Button
          size="lg"
          block
          loading={busy}
          disabled={!valid}
          onClick={() =>
            run(async () => {
              if (mode === "in") await adjustStock(product.id, n, "Stock received");
              else if (mode === "out") await adjustStock(product.id, -n, "Stock removed");
              else await setProductStock(product.id, n, "Stock count");
              toast.success(tr("saved"));
              onClose();
            })
          }
        >
          {tr("save")}
        </Button>
      }
    >
      <label htmlFor="stock-qty" className="mb-1.5 block text-sm font-medium text-muted-foreground">
        {mode === "count" ? tr("stock_counted") : tr("quantity")} ({product.unit || "pcs"})
      </label>
      <input
        id="stock-qty"
        data-autofocus=""
        inputMode="decimal"
        value={qty}
        onChange={(e) => setQty(e.target.value.replace(/[^\d.]/g, "").slice(0, 10))}
        className="num h-16 w-full rounded-2xl border-2 border-input bg-background px-4 text-3xl font-bold outline-none focus:border-ring"
        dir="ltr"
      />
      {valid && (
        <p className="mt-3 text-sm text-muted-foreground">
          {tr("stock_will_be")}{" "}
          <span className={cn("num font-semibold", after < 0 ? "text-destructive" : "text-foreground")} dir="ltr">
            {stockText({ stock: Math.round(after * 1000) / 1000, unit: product.unit })}
          </span>
        </p>
      )}
    </Sheet>
  );
}
