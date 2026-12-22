import { useBranchId, useBranches } from "@/hooks/useBranch";
import { stockByBranch } from "@/data/inventory";
import { useCan } from "@/hooks/useActor";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useLiveQuery } from "dexie-react-hooks";
import { ChevronDown, PackageCheck, PackageMinus, PackagePlus, ScanLine, Trash2 } from "lucide-react";
import { addProduct, adjustStock, db, deleteProduct, setPrices, setProductStock, updateProduct } from "@/lib/db";
import { translate, useTr, type TrKey } from "@/lib/tr";
import { useBusy } from "@/hooks/useBusy";
import { useSettings } from "@/hooks/useData";
import { useLanguage } from "@/contexts/LanguageContext";
import { normalizeCode } from "@/lib/lookup";
import { fillFromLookup, type AutoField } from "@/lib/lookup/fill";
import { canShare, sharingOf, shareProduct } from "@/lib/lookup/share";
import { digitsOnly, formatDate } from "@/lib/utils";
import { LookupCard, NameSuggestions, ProductThumb, useLookup, useNameSuggestions } from "./ProductLookup";
import { cn, formatCurrency, parseNonNegative, roundMoney } from "@/lib/utils";
import { MoneyInput } from "@/ui/MoneyInput";
import { Sheet } from "@/ui/Sheet";
import { Button } from "@/ui/Button";
import { inputClass } from "@/ui/Field";
import { Scanner } from "@/ui/Scanner";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import type { Product } from "@/types";
import { useFeature } from "@/contexts/ModeContext";
import { AddSerialsSheet, BatchSheet, BatchesCard, ProItemFields, SerialsCard, emptyPro, proFromProduct, proToFields, type ProDraft } from "./ProItem";

export const UNITS = ["pcs", "kg", "g", "litre", "ml", "dozen", "pack", "box", "meter"] as const;

/** A unit in the app's language ("kg" → "کلو"). Units the shop typed itself stay as they are. */
export function unitLabel(unit: string | undefined): string {
  const u = unit || "pcs";
  if (!(UNITS as readonly string[]).includes(u)) return u;
  const lang = typeof document !== "undefined" && document.documentElement.lang === "ur" ? "ur" : "en";
  return translate(lang, `unit_${u}` as TrKey);
}

/** Stock as people say it: "12 pcs", "2.5 kg". */
export function stockText(p: Pick<Product, "stock" | "unit">): string {
  const n = Math.round(p.stock * 1000) / 1000;
  return `${n.toLocaleString("en-PK")} ${unitLabel(p.unit)}`;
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
  initialName,
  products,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  product?: Product | null;
  initialBarcode?: string;
  /** What the shopkeeper searched for, so they don't type it twice. */
  initialName?: string;
  products: Product[];
  /** Called with the new item (Bill uses this to add it to the cart). */
  onSaved?: (p: Product) => void;
}) {
  const canItems = useCan("items");
  const canProfit = useCan("profit");
  const canDelete = useCan("delete");
  const tr = useTr();
  const { lang } = useLanguage();
  const settings = useSettings();
  const [busy, run] = useBusy();
  const [f, setF] = useState(blank);
  const [auto, setAuto] = useState<Partial<Record<AutoField, string>>>({});
  const [image, setImage] = useState<string | undefined>();
  const [nameFocus, setNameFocus] = useState(false);
  const [showMore, setShowMore] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [nameErr, setNameErr] = useState("");
  const [stockMode, setStockMode] = useState<"in" | "out" | "count" | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [zeroOk, setZeroOk] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const isPro = useFeature("packs");
  const [pro, setPro] = useState<ProDraft>(emptyPro);
  const [showPro, setShowPro] = useState(false);
  const [proStock, setProStock] = useState(false);
  const editing = !!product;
  const live = product ? products.find((p) => p.id === product.id) ?? product : null;

  useEffect(() => {
    if (!open) return;
    setNameErr("");
    setAuto({});
    setStockMode(null);
    setZeroOk(false);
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
      setImage(product.imageUrl);
      setShowMore(false);
      setPro(proFromProduct(product));
      setShowPro(!!(product.wholesalePrice || product.packs?.length || product.track || product.supplierId));
    } else {
      setPro(emptyPro);
      setShowPro(false);
      setF({ ...blank, sku: initialBarcode ?? "", name: initialName ?? "" });
      setImage(undefined);
      setShowMore(false);
    }
  }, [open, product, initialBarcode, initialName]);

  const allCategories = useMemo(() => {
    const set = new Set<string>();
    for (const p of products) if (p.category && p.category !== "General") set.add(p.category);
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [products]);
  const categories = allCategories.slice(0, 12);

  // Ask every product database about the barcode. New items fill themselves
  // in; for items already saved only the market prices are shown.
  const look = useLookup(f.sku, open);
  const info = look?.info ?? null;
  useEffect(() => {
    if (!info) return;
    if (editing) {
      if (!image && info.image) setImage(info.image);
      return;
    }
    const r = fillFromLookup(f, auto, info, lang, allCategories);
    setF(r.f);
    setAuto(r.auto);
    if (info.image) setImage(info.image);
    setNameErr("");
    // only when a new result arrives
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [info]);
  const filled = Object.keys(auto).length;
  function undoFill() {
    setF((cur) => {
      const n = { ...cur };
      for (const [k, v] of Object.entries(auto) as [AutoField, string][]) if (n[k] === v) n[k] = "";
      return n;
    });
    setAuto({});
    setImage(undefined);
  }

  const names = useNameSuggestions(f.name, open && !editing && !f.sku && nameFocus && !auto.name);

  // What this shop itself last paid for the item (from purchase entries).
  const lastBuy = useLiveQuery(async () => {
    if (!open || !product) return null;
    const rows = await db.transactions.where("type").equals("purchase").toArray();
    let best: { price: number; date: string } | null = null;
    for (const t of rows) {
      const it = t.items?.find((i) => i.productId === product.id && i.unitPrice > 0);
      if (it && (!best || t.date > best.date)) best = { price: it.unitPrice, date: t.date };
    }
    return best;
  }, [open, product?.id]);

  const share = sharingOf(settings);

  const price = parseNonNegative(f.price) ?? 0;
  const cost = parseNonNegative(f.cost) ?? 0;
  const profit = roundMoney(price - cost);
  const nameKey = f.name.trim().toLocaleLowerCase();
  const sameName = nameKey ? products.find((p) => p.id !== product?.id && p.name.trim().toLocaleLowerCase() === nameKey) : undefined;
  const skuOwner = f.sku.trim() ? products.find((p) => p.sku === f.sku.trim() && p.id !== product?.id) : undefined;

  const set = <K extends keyof typeof blank>(k: K, v: (typeof blank)[K]) => {
    setF((s) => ({ ...s, [k]: v }));
    // A field the shopkeeper changes is theirs now; a lookup won't overwrite it.
    if (k in auto) setAuto(({ [k as AutoField]: _gone, ...rest }) => rest);
  };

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
    // A price of 0 is almost always a slip; ask once, then allow it (free items exist).
    if (price === 0 && !zeroOk) {
      setZeroOk(true);
      document.getElementById("item-price")?.focus();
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
      imageUrl: image,
      ...(isPro ? proToFields(pro) : {}),
    };
    const giveBack = (saved: Pick<Product, "sku" | "name" | "category" | "price" | "costPrice">) =>
      void shareProduct(saved, settings, { brand: info?.brand, size: info?.size });
    await run(async () => {
      if (product) {
        await updateProduct(product.id, fields);
        giveBack(fields);
        toast.success(tr("saved"));
        onClose();
        return;
      }
      const created = await addProduct({ ...fields, stock: Number(f.stock) || 0 });
      giveBack(created);
      toast.success(tr("item_added", { name: created.name }));
      onSaved?.(created);
      if (next) {
        // Keep unit and category: items added in a row are usually alike.
        // A category the lookup chose belonged to that product only.
        setF((s) => ({ ...blank, unit: s.unit, category: auto.category === s.category ? "" : s.category }));
        setAuto({});
        setImage(undefined);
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
          !canItems ? (
            <p className="py-2 text-center text-sm text-muted-foreground">{tr("staff_items_view")}</p>
          ) : (
          <div className="flex gap-2">
            {editing ? (
              <Button variant="danger-ghost" size="lg" disabled={!canDelete} onClick={() => setConfirmDelete(true)} aria-label={tr("delete_item")}>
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
          )
        }
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (canItems) void save(!editing);
          }}
        >
          <fieldset disabled={!canItems} className="min-w-0 space-y-4">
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
              <OtherBranches productId={live.id} unit={live.unit} />
              {canItems && <div className="mt-3 grid grid-cols-3 gap-2">
                <StockBtn
                  icon={<PackagePlus className="h-5 w-5" />}
                  label={tr("stock_in")}
                  onClick={() => (isPro && (live.track === "expiry" || live.track === "serial") ? setProStock(true) : setStockMode("in"))}
                />
                <StockBtn icon={<PackageMinus className="h-5 w-5" />} label={tr("stock_out")} onClick={() => setStockMode("out")} />
                <StockBtn icon={<PackageCheck className="h-5 w-5" />} label={tr("stock_count")} onClick={() => setStockMode("count")} />
              </div>}
            </div>
          )}

          {isPro && live?.track === "expiry" && <BatchesCard product={live} />}
          {isPro && live?.track === "serial" && <SerialsCard product={live} />}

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
              {!skuOwner && f.sku && (
                <LookupCard
                  code={f.sku}
                  state={look}
                  filled={editing ? 0 : filled}
                  onUndo={undoFill}
                  willShare={share.names && canShare()}
                />
              )}
            </div>
          )}

          <div>
            <label htmlFor="item-name" className="mb-1.5 block text-sm font-medium text-muted-foreground">
              {tr("item_name")}
            </label>
            <div className="flex items-center gap-2">
            {image && <ProductThumb name={f.name} image={image} />}
            <input
              id="item-name"
              ref={nameRef}
              data-autofocus=""
              value={f.name}
              onChange={(e) => {
                set("name", e.target.value);
                setNameErr("");
              }}
              onFocus={() => setNameFocus(true)}
              onBlur={() => setTimeout(() => setNameFocus(false), 200)}
              placeholder={tr("item_name_ph")}
              autoComplete="off"
              autoCapitalize="words"
              aria-invalid={!!nameErr}
              className={cn(inputClass, "min-w-0 flex-1", nameErr && "border-destructive")}
            />
            </div>
            {nameFocus && (
              <NameSuggestions
                items={names.items}
                loading={names.loading}
                onPick={(sug) => {
                  const taken = products.some((p) => p.sku && normalizeCode(p.sku) === normalizeCode(sug.code));
                  setF((cur) => ({ ...cur, name: sug.name, sku: cur.sku || (taken ? "" : sug.code) }));
                  setAuto((a) => ({ ...a, name: sug.name }));
                  if (sug.image) setImage(sug.image);
                  setNameFocus(false);
                  setNameErr("");
                }}
              />
            )}
            {nameErr && <p className="mt-1 text-sm text-destructive">{nameErr}</p>}
            {!nameErr && sameName && (
              <p className="mt-1 text-sm text-warning" role="status">
                {tr("same_item_name", { name: sameName.name })}
              </p>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <MoneyInput
              id="item-price"
              label={tr("sale_price")}
              value={f.price}
              onChange={(v) => {
                set("price", v);
                setZeroOk(false);
              }}
              strong
            />
            {canProfit && <MoneyInput id="item-cost" label={`${tr("cost_price")} · ${tr("optional")}`} value={f.cost} onChange={(v) => set("cost", v)} />}
          </div>
          {canProfit && lastBuy && (
            <p className="-mt-2 text-sm text-muted-foreground">
              {tr("last_bought_at", { amount: formatCurrency(lastBuy.price), date: formatDate(lastBuy.date) })}
            </p>
          )}
          {zeroOk && price === 0 && (
            <p className="-mt-2 text-sm font-medium text-warning" role="alert">
              {tr("price_zero_q")}
            </p>
          )}
          {canProfit && price > 0 && cost > 0 && (
            <p className={cn("-mt-2 text-sm", profit >= 0 ? "text-success" : "text-destructive")}>
              {profit >= 0
                ? tr("profit_each", { amount: formatCurrency(profit), pct: Math.round((profit / price) * 100), unit: unitLabel(f.unit) })
                : tr("loss_each", { amount: formatCurrency(-profit), unit: unitLabel(f.unit) })}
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
                onChange={(e) => set("stock", digitsOnly(e.target.value).slice(0, 10))}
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
                    "h-10 shrink-0 rounded-full border px-4 text-sm font-medium",
                    f.unit === u ? "border-primary bg-accent text-accent-foreground" : "border-input bg-card hover:bg-muted",
                  )}
                >
                  {unitLabel(u)}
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
                        className={cn("h-10 rounded-full px-4 text-sm", f.category === c ? "bg-accent text-accent-foreground" : "bg-muted hover:bg-secondary")}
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
                  onChange={(e) => set("minStock", digitsOnly(e.target.value).slice(0, 8))}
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
          {isPro && (
            <>
              <button
                type="button"
                onClick={() => setShowPro((v) => !v)}
                aria-expanded={showPro}
                className="flex items-center gap-1 text-sm font-medium text-primary"
              >
                {tr("pro_item_more")}
                <ChevronDown className={cn("h-4 w-4 transition-transform", showPro && "rotate-180")} />
              </button>
              {showPro && <ProItemFields d={pro} set={setPro} unit={unitLabel(f.unit)} price={price} cost={cost} editing={editing} />}
            </>
          )}
          <button type="submit" hidden />
          </fieldset>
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

      {live && (
        <StockSheet
          mode={stockMode}
          onClose={() => setStockMode(null)}
          product={live}
          // Keep the open form in step, so pressing Save here doesn't put the old cost back.
          onCost={(c) => setF((x) => ({ ...x, cost: String(c) }))}
        />
      )}
      {live && isPro && live.track === "expiry" && <BatchSheet open={proStock} onClose={() => setProStock(false)} product={live} />}
      {live && isPro && live.track === "serial" && <AddSerialsSheet open={proStock} onClose={() => setProStock(false)} product={live} />}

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

/** Stock in (goods arrived), stock out (damaged / used) or count (set the exact number). */
function StockSheet({
  mode,
  onClose,
  product,
  onCost,
}: {
  mode: "in" | "out" | "count" | null;
  onClose: () => void;
  product: Product;
  onCost: (cost: number) => void;
}) {
  const tr = useTr();
  const [busy, run] = useBusy();
  const [qty, setQty] = useState("");
  const [buy, setBuy] = useState("");
  useEffect(() => {
    if (mode) setQty(mode === "count" ? String(Math.max(0, Math.round(product.stock * 1000) / 1000)) : "");
    setBuy("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);
  const n = Number(qty);
  // Stock in at a new purchase price: the cost becomes the average over old and new stock,
  // so profit on what is already on the shelf stays right.
  const bought = parseNonNegative(buy);
  const newCost =
    mode === "in" && bought !== null && bought > 0 && n > 0 && bought !== product.costPrice
      ? product.costPrice > 0 && product.stock > 0
        ? roundMoney((product.stock * product.costPrice + n * bought) / (product.stock + n))
        : bought
      : null;
  const after = mode === "in" ? product.stock + n : mode === "out" ? product.stock - n : n;
  // Taking out more than is on the shelf would make stock negative: block it.
  const tooMany = mode === "out" && Number.isFinite(n) && n > 0 && after < -0.0005;
  const valid = qty !== "" && Number.isFinite(n) && (mode === "count" ? n >= 0 : n > 0) && !tooMany;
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
              if (mode === "in") {
                await adjustStock(product.id, n, "Stock received");
                if (newCost !== null) {
                  await setPrices([{ id: product.id, costPrice: newCost }]);
                  onCost(newCost);
                }
              }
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
        {mode === "count" ? tr("stock_counted") : tr("quantity")} ({unitLabel(product.unit)})
      </label>
      <input
        id="stock-qty"
        data-autofocus=""
        inputMode="decimal"
        value={qty}
        onChange={(e) => setQty(digitsOnly(e.target.value).slice(0, 10))}
        className="num h-16 w-full rounded-2xl border-2 border-input bg-background px-4 text-3xl font-bold outline-none focus:border-ring"
        dir="ltr"
      />
      {mode === "in" && (
        <div className="mt-4">
          <MoneyInput
            id="stock-buy"
            label={`${tr("bought_at_each")} · ${tr("optional")}`}
            value={buy}
            onChange={setBuy}
            placeholder={product.costPrice > 0 ? String(product.costPrice) : undefined}
          />
          {newCost !== null && (
            <p className="mt-2 text-sm text-muted-foreground">
              {tr(product.costPrice > 0 && product.stock > 0 ? "cost_becomes_avg" : "cost_becomes", { amount: formatCurrency(newCost) })}
            </p>
          )}
        </div>
      )}
      {tooMany && (
        <p className="mt-3 text-sm font-medium text-destructive" role="alert">
          {tr("stock_not_enough", { n: stockText(product) })}
        </p>
      )}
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

/** Pro branches: this item's stock at the shop's other branches. */
function OtherBranches({ productId, unit }: { productId: string; unit: string }) {
  const tr = useTr();
  const here = useBranchId();
  const branches = useBranches();
  const stock = useLiveQuery(async () => {
    if (!here) return null;
    const [p, txns, adjustments, list] = await Promise.all([
      db.products.get(productId),
      db.transactions.toArray(),
      db.stockAdjustments.toArray(),
      db.branches.toArray(),
    ]);
    return p ? stockByBranch([p], txns, adjustments, list.map((b) => b.id)) : null;
  }, [here, productId]);
  if (!here || !stock || !branches) return null;
  const others = branches.filter((b) => b.id !== here && (b.branch?.isActive !== false || (stock.get(b.id)?.get(productId) ?? 0) !== 0));
  if (!others.length) return null;
  return (
    <p className="mt-1 text-sm text-muted-foreground">
      {tr("branch_others")}{" "}
      {others.map((b, i) => (
        <span key={b.id}>
          {i > 0 && " · "}
          {b.name} <span className="num font-medium text-foreground">{stock.get(b.id)?.get(productId) ?? 0}</span> {unitLabel(unit)}
        </span>
      ))}
    </p>
  );
}
