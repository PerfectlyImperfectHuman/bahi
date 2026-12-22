/**
 * Add many items by scanning pack after pack. Each barcode is looked up in
 * the background (two at a time, so the free databases aren't flooded) and
 * its row fills in by itself; the shopkeeper only checks names and prices,
 * then saves them all in one go.
 */
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Loader2, Plus, ScanLine, X } from "lucide-react";
import { useTr } from "@/lib/tr";
import { useBusy } from "@/hooks/useBusy";
import { useSettings } from "@/hooks/useData";
import { useLanguage } from "@/contexts/LanguageContext";
import { useHardwareScanner } from "@/lib/scan";
import { addProducts } from "@/lib/db";
import { categoryOf, lookupProduct, normalizeCode } from "@/lib/lookup";
import { shareProduct } from "@/lib/lookup/share";
import { cn, digitsOnly, getDefaultCurrency, parseNonNegative } from "@/lib/utils";
import { Sheet } from "@/ui/Sheet";
import { Button } from "@/ui/Button";
import { Scanner, type ScanFeedback } from "@/ui/Scanner";
import { inputClass } from "@/ui/Field";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { ProductThumb, codeNote } from "./ProductLookup";
import type { Product } from "@/types";

interface Draft {
  code: string;
  name: string;
  price: string;
  cost: string;
  category: string;
  image?: string;
  brand?: string;
  size?: string;
  looking: boolean;
  /** Fields the shopkeeper typed: a late lookup result must not overwrite them. */
  touched: { name?: boolean; price?: boolean; cost?: boolean };
}

const PARALLEL = 2;

export function AddManySheet({ open, onClose, products }: { open: boolean; onClose: () => void; products: Product[] }) {
  const tr = useTr();
  const { lang } = useLanguage();
  const settings = useSettings();
  const [busy, run] = useBusy();
  const [rows, setRows] = useState<Draft[]>([]);
  const [scanning, setScanning] = useState(false);
  const [typed, setTyped] = useState("");
  const [askLeave, setAskLeave] = useState(false);
  const [tried, setTried] = useState(false);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const queue = useRef<string[]>([]);
  const active = useRef(0);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = open;
    if (!open) queue.current = [];
  }, [open]);

  const patch = (code: string, fn: (d: Draft) => Draft) => setRows((rs) => rs.map((r) => (r.code === code ? fn(r) : r)));

  function pump() {
    while (active.current < PARALLEL && queue.current.length) {
      const code = queue.current.shift()!;
      active.current++;
      // Shorter waits than a single item: the shopkeeper is waiting on the whole list.
      void lookupProduct(code, { timeoutMs: 4000 })
        .then(({ info }) => {
          if (!alive.current) return;
          patch(code, (d) => ({
            ...d,
            looking: false,
            name: !d.touched.name && info ? info.name : d.name,
            price: !d.touched.price && !d.price && (info?.sell ?? info?.seen) ? String((info.sell ?? info.seen)!.value) : d.price,
            cost: !d.touched.cost && !d.cost && info?.buy ? String(info.buy.value) : d.cost,
            category: d.category || (info ? categoryOf(info, lang) : ""),
            image: d.image ?? info?.image,
            brand: info?.brand,
            size: info?.size,
          }));
        })
        .catch(() => patch(code, (d) => ({ ...d, looking: false })))
        .finally(() => {
          active.current--;
          pump();
        });
    }
  }

  function addCode(raw: string): ScanFeedback {
    const code = raw.trim();
    if (!code) return { ok: false, text: "" };
    const norm = normalizeCode(code);
    const inShop = products.find((p) => p.sku && (p.sku === code || normalizeCode(p.sku) === norm));
    if (inShop) return { ok: false, text: tr("add_many_in_shop", { name: inShop.name }) };
    if (rowsRef.current.some((r) => r.code === code || normalizeCode(r.code) === norm)) return { ok: false, text: tr("add_many_in_list") };
    const lookable = !codeNote(code) && /^\d{8,14}$/.test(code);
    setRows((rs) => [{ code, name: "", price: "", cost: "", category: "", looking: lookable, touched: {} }, ...rs]);
    if (lookable) {
      queue.current.push(code);
      pump();
    }
    return { ok: true, text: lookable ? tr("add_many_looking") : tr("add_many_added", { name: code }) };
  }

  useHardwareScanner((c) => {
    const r = addCode(c);
    if (r.ok) toast.success(r.text);
    else if (r.text) toast(r.text);
  }, open && !scanning && !askLeave);

  const missingName = rows.filter((r) => !r.name.trim() && !r.looking).length;
  const noPrice = rows.filter((r) => !(Number(r.price) > 0)).length;
  const stillLooking = rows.some((r) => r.looking);

  function reset() {
    setRows([]);
    setTyped("");
    setTried(false);
    queue.current = [];
  }
  function requestClose() {
    if (rows.length) setAskLeave(true);
    else onClose();
  }

  async function saveAll() {
    setTried(true);
    if (missingName || stillLooking) return;
    await run(async () => {
      const made = await addProducts(
        [...rows].reverse().map((r) => ({
          name: r.name.trim(),
          sku: r.code,
          price: parseNonNegative(r.price) ?? 0,
          costPrice: parseNonNegative(r.cost) ?? 0,
          category: r.category,
          unit: "pcs",
          stock: 0,
          minStock: 0,
          isActive: true,
          imageUrl: r.image,
        })),
      );
      const extra = new Map(rows.map((r) => [r.code, { brand: r.brand, size: r.size }]));
      for (const p of made) void shareProduct(p, settings, extra.get(p.sku));
      toast.success(tr("add_many_saved", { n: made.length }));
      reset();
      onClose();
    });
  }

  return (
    <>
      <Sheet
        open={open}
        onClose={requestClose}
        title={tr("add_many_title")}
        subtitle={rows.length ? String(rows.length) : undefined}
        focusField={false}
        footer={
          <div className="space-y-2">
            {tried && missingName > 0 && (
              <p className="text-sm font-medium text-destructive" role="alert">
                {tr("add_many_need_name", { n: missingName })}
              </p>
            )}
            {!missingName && noPrice > 0 && rows.length > 0 && <p className="text-sm text-warning">{tr("add_many_no_price", { n: noPrice })}</p>}
            <div className="flex gap-2">
              <Button variant="secondary" size="lg" icon={<ScanLine className="h-5 w-5" />} onClick={() => setScanning(true)} className={rows.length ? "" : "flex-1"}>
                {tr("add_many_scan")}
              </Button>
              {rows.length > 0 && (
                <Button size="lg" className="flex-1" loading={busy} disabled={stillLooking} onClick={() => void saveAll()}>
                  {stillLooking ? <Loader2 className="h-5 w-5 animate-spin" /> : tr("add_many_save", { n: rows.length })}
                </Button>
              )}
            </div>
          </div>
        }
      >
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const r = addCode(typed);
            if (r.ok) setTyped("");
            else if (r.text) toast(r.text);
          }}
        >
          <input
            value={typed}
            onChange={(e) => setTyped(e.target.value.trim())}
            placeholder={tr("add_many_type")}
            aria-label={tr("add_many_type")}
            inputMode="numeric"
            dir="ltr"
            className={cn(inputClass, "num min-w-0 flex-1")}
          />
          <Button type="submit" variant="secondary" size="md" icon={<Plus className="h-4 w-4" />} disabled={!typed}>
            {tr("add_many_add")}
          </Button>
        </form>

        {rows.length === 0 ? (
          <div className="py-10 text-center">
            <ScanLine className="mx-auto h-10 w-10 text-muted-foreground" />
            <p className="mx-auto mt-3 max-w-xs text-sm text-muted-foreground">{tr("add_many_empty")}</p>
          </div>
        ) : (
          <ul className="mt-3 space-y-2">
            {rows.map((r) => {
              const bad = tried && !r.name.trim() && !r.looking;
              return (
                <li key={r.code} className={cn("rounded-2xl border bg-card p-3", bad ? "border-destructive" : "border-border")}>
                  <div className="flex items-start gap-2">
                    {r.looking ? (
                      <span className="grid h-11 w-11 shrink-0 place-items-center rounded-lg bg-muted">
                        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
                      </span>
                    ) : (
                      <ProductThumb name={r.name || "?"} image={r.image} />
                    )}
                    <div className="min-w-0 flex-1">
                      <input
                        value={r.name}
                        onChange={(e) => patch(r.code, (d) => ({ ...d, name: e.target.value, touched: { ...d.touched, name: true } }))}
                        placeholder={r.looking ? tr("add_many_finding") : tr("item_name")}
                        aria-label={tr("item_name")}
                        dir="auto"
                        className={cn(inputClass, "h-11 w-full", bad && "border-destructive")}
                      />
                      <p className="num mt-1 truncate text-xs text-muted-foreground" dir="ltr">
                        {r.code}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setRows((rs) => rs.filter((x) => x.code !== r.code))}
                      aria-label={tr("add_many_remove")}
                      className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted"
                    >
                      <X className="h-5 w-5" />
                    </button>
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    <SmallMoney
                      label={tr("sale_price")}
                      value={r.price}
                      onChange={(v) => patch(r.code, (d) => ({ ...d, price: v, touched: { ...d.touched, price: true } }))}
                      strong
                    />
                    <SmallMoney
                      label={tr("cost_price")}
                      value={r.cost}
                      onChange={(v) => patch(r.code, (d) => ({ ...d, cost: v, touched: { ...d.touched, cost: true } }))}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Sheet>

      <Scanner
        open={scanning}
        continuous
        title={tr("add_many_title")}
        onClose={() => setScanning(false)}
        onScan={(code) => addCode(code)}
      />

      <ConfirmDialog
        open={askLeave}
        onOpenChange={setAskLeave}
        title={tr("add_many_leave_q", { n: rows.length })}
        description={tr("add_many_leave_body")}
        confirmLabel={tr("leave")}
        cancelLabel={tr("cancel")}
        onConfirm={() => {
          setAskLeave(false);
          reset();
          onClose();
        }}
      />
    </>
  );
}

function SmallMoney({ label, value, onChange, strong }: { label: string; value: string; onChange: (v: string) => void; strong?: boolean }) {
  return (
    <label className="flex h-11 min-w-0 items-center gap-1.5 rounded-lg border border-input bg-background px-2.5 focus-within:border-ring" dir="ltr">
      <span className="text-xs text-muted-foreground">{getDefaultCurrency()}</span>
      <input
        inputMode="decimal"
        value={value}
        aria-label={label}
        placeholder={label}
        onChange={(e) => onChange(digitsOnly(e.target.value).slice(0, 10))}
        className={cn("num min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-xs placeholder:text-muted-foreground/60", strong && "font-semibold")}
      />
    </label>
  );
}
