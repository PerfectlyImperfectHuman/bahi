/**
 * Pro parts of an item: wholesale rate, packs (carton = 12), the supplier it
 * is bought from, and following batches with expiry (medicines) or one code
 * per piece (IMEI). Shown only at the Pro level.
 */
import { useSettings } from "@/hooks/useData";
import { useEffect, useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { toast } from "sonner";
import { CalendarClock, PackagePlus, Plus, ScanLine, Smartphone, Trash2, X } from "lucide-react";
import {
  addBatch,
  addSerials,
  batchesLeft,
  cleanSerial,
  db,
  daysToExpiry,
  deleteBatch,
  deleteSerial,
  serialStates,
  writeOffBatch,
} from "@/lib/db";
import { useTr } from "@/lib/tr";
import { useBusy } from "@/hooks/useBusy";
import { useToday } from "@/hooks/useToday";
import { addDaysLocal, cn, formatCurrency, formatDate, parseNonNegative, roundMoney } from "@/lib/utils";
import { MoneyInput } from "@/ui/MoneyInput";
import { Segmented } from "@/ui/Segmented";
import { Sheet } from "@/ui/Sheet";
import { Button } from "@/ui/Button";
import { inputClass } from "@/ui/Field";
import { Scanner } from "@/ui/Scanner";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import type { Product } from "@/types";

export interface PackDraft {
  name: string;
  qty: string;
  price: string;
  sku: string;
}

export interface ProDraft {
  wholesale: string;
  packs: PackDraft[];
  track: "" | "expiry" | "serial";
  supplierId: string;
  pct: string;
}

export const emptyPro: ProDraft = { wholesale: "", packs: [], track: "", supplierId: "", pct: "" };

export function proFromProduct(p: Product): ProDraft {
  return {
    wholesale: p.wholesalePrice ? String(p.wholesalePrice) : "",
    packs: (p.packs ?? []).map((pk) => ({ name: pk.name, qty: String(pk.qty), price: pk.price ? String(pk.price) : "", sku: pk.sku ?? "" })),
    track: p.track ?? "",
    supplierId: p.supplierId ?? "",
    pct: p.pct ?? "",
  };
}

/** The draft as product fields (cleaned again in the data layer). */
export function proToFields(d: ProDraft): Pick<Product, "wholesalePrice" | "packs" | "track" | "supplierId" | "pct"> {
  return {
    wholesalePrice: parseNonNegative(d.wholesale) || undefined,
    packs: d.packs
      .map((pk) => ({ name: pk.name.trim(), qty: Number(pk.qty), price: parseNonNegative(pk.price) ?? 0, sku: pk.sku.trim() || undefined }))
      .filter((pk) => pk.name && pk.qty > 0),
    track: d.track || undefined,
    supplierId: d.supplierId || undefined,
    pct: d.pct.trim() || undefined,
  };
}

const PACK_NAMES = ["Carton", "Box", "Dozen", "Pack", "Bag", "Strip", "Patti"];

/** Wholesale rate, packs, supplier and tracking — the Pro section of the item form. */
export function ProItemFields({
  d,
  set,
  unit,
  price,
  cost,
  editing,
}: {
  d: ProDraft;
  set: (next: ProDraft) => void;
  unit: string;
  price: number;
  cost: number;
  editing: boolean;
}) {
  const tr = useTr();
  const suppliers = useLiveQuery(() => db.suppliers.filter((s) => s.isActive !== false).toArray(), []) ?? [];
  const fbrOn = !!useSettings()?.fbr?.enabled;
  const [scanFor, setScanFor] = useState<number | null>(null);
  const ws = parseNonNegative(d.wholesale) ?? 0;
  const setPack = (i: number, patch: Partial<PackDraft>) => set({ ...d, packs: d.packs.map((p, n) => (n === i ? { ...p, ...patch } : p)) });

  return (
    <div className="space-y-4 rounded-2xl border border-primary/30 bg-accent/30 p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-primary">Pro</p>

      <div>
        <MoneyInput id="item-wholesale" label={`${tr("wholesale_price")} · ${tr("optional")}`} value={d.wholesale} onChange={(v) => set({ ...d, wholesale: v })} />
        <p className={cn("mt-1 text-sm", ws > 0 && cost > 0 && ws < cost ? "font-medium text-destructive" : "text-muted-foreground")}>
          {ws > 0 && cost > 0 && ws < cost
            ? tr("below_cost", { amount: formatCurrency(cost) })
            : ws > 0 && price > 0
              ? tr("wholesale_saves", { amount: formatCurrency(roundMoney(price - ws)) })
              : tr("wholesale_hint")}
        </p>
      </div>

      <div>
        <p className="mb-1.5 text-sm font-medium text-muted-foreground">{tr("packs_title")}</p>
        {d.packs.length === 0 && <p className="mb-2 text-sm text-muted-foreground">{tr("packs_hint", { unit })}</p>}
        <div className="space-y-3">
          {d.packs.map((pk, i) => {
            const q = Number(pk.qty);
            const each = q > 0 && (parseNonNegative(pk.price) ?? 0) > 0 ? roundMoney((parseNonNegative(pk.price) ?? 0) / q) : 0;
            return (
              <div key={i} className="space-y-2 rounded-xl border border-border bg-card p-3">
                <div className="flex items-center gap-2">
                  <input
                    value={pk.name}
                    onChange={(e) => setPack(i, { name: e.target.value })}
                    placeholder={tr("pack_name")}
                    aria-label={tr("pack_name")}
                    list="bahi-pack-names"
                    className={cn(inputClass, "min-w-0 flex-1")}
                  />
                  <span className="shrink-0 text-sm text-muted-foreground">=</span>
                  <input
                    value={pk.qty}
                    inputMode="decimal"
                    onChange={(e) => setPack(i, { qty: e.target.value.replace(/[^\d.]/g, "").slice(0, 7) })}
                    placeholder="12"
                    aria-label={tr("pack_qty")}
                    dir="ltr"
                    className={cn(inputClass, "num w-20 shrink-0 text-center")}
                  />
                  <span className="shrink-0 text-sm text-muted-foreground">{unit}</span>
                  <button
                    type="button"
                    onClick={() => set({ ...d, packs: d.packs.filter((_, n) => n !== i) })}
                    aria-label={tr("remove")}
                    className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <MoneyInput
                    id={`pack-price-${i}`}
                    label={tr("pack_price")}
                    value={pk.price}
                    onChange={(v) => setPack(i, { price: v })}
                    placeholder={q > 0 && price > 0 ? String(roundMoney(price * q)) : "0"}
                  />
                  <div>
                    <label className="mb-1.5 block text-sm font-medium text-muted-foreground" htmlFor={`pack-sku-${i}`}>
                      {tr("barcode")} · {tr("optional")}
                    </label>
                    <div className="flex gap-1">
                      <input
                        id={`pack-sku-${i}`}
                        value={pk.sku}
                        onChange={(e) => setPack(i, { sku: e.target.value.trim() })}
                        inputMode="numeric"
                        dir="ltr"
                        className={cn(inputClass, "num min-w-0 flex-1")}
                      />
                      <button type="button" onClick={() => setScanFor(i)} aria-label={tr("scan")} className="grid h-12 w-12 shrink-0 place-items-center rounded-xl border border-input hover:bg-muted">
                        <ScanLine className="h-5 w-5" />
                      </button>
                    </div>
                  </div>
                </div>
                {each > 0 && (
                  <p className={cn("text-sm", price > 0 && each > price ? "text-warning" : "text-muted-foreground")}>
                    {tr("pack_each", { amount: formatCurrency(each), unit })}
                  </p>
                )}
              </div>
            );
          })}
        </div>
        {d.packs.length < 6 && (
          <button
            type="button"
            onClick={() => set({ ...d, packs: [...d.packs, { name: d.packs.length ? "" : "Carton", qty: "", price: "", sku: "" }] })}
            className="mt-2 inline-flex h-10 items-center gap-1.5 rounded-full border border-border bg-card px-4 text-sm font-medium hover:bg-muted"
          >
            <Plus className="h-4 w-4" /> {tr("pack_add")}
          </button>
        )}
        <datalist id="bahi-pack-names">
          {PACK_NAMES.map((n) => (
            <option key={n} value={n} />
          ))}
        </datalist>
      </div>

      <div>
        <label htmlFor="item-supplier" className="mb-1.5 block text-sm font-medium text-muted-foreground">
          {tr("usual_supplier")} · {tr("optional")}
        </label>
        <select id="item-supplier" value={d.supplierId} onChange={(e) => set({ ...d, supplierId: e.target.value })} className={inputClass}>
          <option value="">—</option>
          {suppliers
            .sort((a, b) => a.name.localeCompare(b.name))
            .map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
        </select>
      </div>

      {fbrOn && (
        <div>
          <label htmlFor="item-pct" className="mb-1.5 block text-sm font-medium text-muted-foreground">
            {tr("fbr_item_pct")} · {tr("optional")}
          </label>
          <input
            id="item-pct"
            value={d.pct}
            onChange={(e) => set({ ...d, pct: e.target.value.replace(/[^\d.]/g, "").slice(0, 9) })}
            placeholder="0000.0000"
            inputMode="decimal"
            dir="ltr"
            className={cn(inputClass, "num")}
          />
          <p className="mt-1 text-sm text-muted-foreground">{tr("fbr_item_pct_hint")}</p>
        </div>
      )}

      <div>
        <p className="mb-1.5 text-sm font-medium text-muted-foreground">{tr("track_title")}</p>
        <Segmented
          value={d.track}
          onChange={(v) => set({ ...d, track: v })}
          options={[
            { value: "", label: tr("track_none") },
            { value: "expiry", label: tr("track_expiry") },
            { value: "serial", label: tr("track_serial") },
          ]}
        />
        <p className="mt-1 text-sm text-muted-foreground">
          {d.track === "expiry" ? tr("track_expiry_hint") : d.track === "serial" ? tr("track_serial_hint") : tr("track_none_hint")}
          {d.track && !editing ? ` ${tr("track_after_save")}` : ""}
        </p>
      </div>

      <Scanner
        open={scanFor !== null}
        onClose={() => setScanFor(null)}
        onScan={(code) => {
          if (scanFor !== null) setPack(scanFor, { sku: code });
          setScanFor(null);
        }}
      />
    </div>
  );
}

// ── Batches (expiry) ─────────────────────────────────────────────────────────

export function BatchesCard({ product }: { product: Product }) {
  const tr = useTr();
  const today = useToday();
  const [adding, setAdding] = useState(false);
  const [off, setOff] = useState<{ id: string; left: number; label: string } | null>(null);
  const [del, setDel] = useState<string | null>(null);
  const [busy, run] = useBusy();
  const batches = useLiveQuery(() => db.batches.where("productId").equals(product.id).toArray(), [product.id]);
  const view = useMemo(() => batchesLeft(product.stock, batches ?? []), [product.stock, batches]);
  const live = view.list.filter((b) => !b.writtenOff && b.left > 0);
  const old = view.list.filter((b) => b.writtenOff || b.left <= 0);

  return (
    <div className="rounded-2xl border border-border bg-card p-4">
      <div className="flex items-center justify-between gap-2">
        <p className="flex items-center gap-2 font-medium">
          <CalendarClock className="h-5 w-5 text-primary" /> {tr("batches_title")}
        </p>
        <Button size="sm" icon={<PackagePlus className="h-4 w-4" />} onClick={() => setAdding(true)}>
          {tr("batch_new")}
        </Button>
      </div>
      {live.length === 0 && <p className="mt-2 text-sm text-muted-foreground">{tr("batches_empty")}</p>}
      <ul className="mt-2 divide-y divide-border">
        {live.map((b) => {
          const days = daysToExpiry(b.expiry, today);
          return (
            <li key={b.id} className="flex items-center gap-3 py-2.5">
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{b.batchNo || "—"}</span>
                <span className={cn("block text-sm", days < 0 ? "font-medium text-destructive" : days <= 30 ? "font-medium text-warning" : "text-muted-foreground")}>
                  {days < 0 ? tr("expired_on", { date: formatDate(b.expiry) }) : tr("expires_on", { date: formatDate(b.expiry) })}
                </span>
              </span>
              <span className="num shrink-0 text-sm font-semibold" dir="ltr">
                {b.left} / {b.qty}
              </span>
              {days <= 30 && (
                <Button size="sm" variant="secondary" onClick={() => setOff({ id: b.id, left: b.left, label: b.batchNo || b.expiry })}>
                  {tr("batch_remove")}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {view.unknown > 0 && live.length > 0 && <p className="mt-1 text-xs text-muted-foreground">{tr("batches_unknown", { n: view.unknown })}</p>}
      {old.length > 0 && (
        <details className="mt-2 text-sm">
          <summary className="cursor-pointer text-muted-foreground">{tr("batches_old", { n: old.length })}</summary>
          <ul className="mt-1 divide-y divide-border">
            {old.map((b) => (
              <li key={b.id} className="flex items-center gap-2 py-2 text-muted-foreground">
                <span className="min-w-0 flex-1 truncate">
                  {b.batchNo || "—"} · {formatDate(b.expiry)} · {b.writtenOff ? tr("batch_removed") : tr("batch_sold")}
                </span>
                <button type="button" onClick={() => setDel(b.id)} aria-label={tr("delete")} className="grid h-9 w-9 place-items-center rounded-full hover:bg-muted">
                  <Trash2 className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
      <BatchSheet open={adding} onClose={() => setAdding(false)} product={product} />
      <ConfirmDialog
        open={!!off}
        onOpenChange={(o) => !o && setOff(null)}
        title={tr("batch_remove_q", { batch: off?.label ?? "" })}
        description={tr("batch_remove_body", { n: off?.left ?? 0 })}
        confirmLabel={tr("batch_remove")}
        cancelLabel={tr("cancel")}
        onConfirm={() =>
          void run(async () => {
            if (off) await writeOffBatch(off.id, off.left);
            toast.success(tr("saved"));
            setOff(null);
          })
        }
      />
      <ConfirmDialog
        open={!!del}
        onOpenChange={(o) => !o && setDel(null)}
        title={tr("delete")}
        description={tr("chq_delete_body")}
        confirmLabel={tr("delete")}
        cancelLabel={tr("cancel")}
        onConfirm={() =>
          void run(async () => {
            if (del) await deleteBatch(del);
            setDel(null);
          })
        }
      />
      {busy && null}
    </div>
  );
}

/** A delivery of a dated item: batch number, expiry, how many came (added to stock). */
export function BatchSheet({ open, onClose, product }: { open: boolean; onClose: () => void; product: Product }) {
  const tr = useTr();
  const today = useToday();
  const [busy, run] = useBusy();
  const [no, setNo] = useState("");
  const [exp, setExp] = useState("");
  const [qty, setQty] = useState("");
  useEffect(() => {
    if (open) {
      setNo("");
      setExp("");
      setQty("");
    }
  }, [open]);
  const n = Number(qty);
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(exp) && n > 0;
  const soon = valid && daysToExpiry(exp, today) < 90;
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={tr("batch_new")}
      subtitle={product.name}
      footer={
        <Button
          size="lg"
          block
          loading={busy}
          disabled={!valid}
          onClick={() =>
            void run(async () => {
              await addBatch(product.id, { batchNo: no, expiry: exp, qty: n });
              toast.success(tr("batch_saved", { n, unit: product.unit }));
              onClose();
            })
          }
        >
          {tr("save")}
        </Button>
      }
    >
      <div className="space-y-4">
        <div>
          <label htmlFor="batch-no" className="mb-1.5 block text-sm font-medium text-muted-foreground">
            {tr("batch_no")} · {tr("optional")}
          </label>
          <input id="batch-no" data-autofocus="" value={no} onChange={(e) => setNo(e.target.value.slice(0, 40))} dir="ltr" className={cn(inputClass, "num")} />
        </div>
        <div>
          <label htmlFor="batch-exp" className="mb-1.5 block text-sm font-medium text-muted-foreground">
            {tr("expiry_date")}
          </label>
          <input id="batch-exp" type="date" min={addDaysLocal(today, -365)} value={exp} onChange={(e) => setExp(e.target.value)} className={cn(inputClass, "w-auto")} />
          {soon && <p className="mt-1 text-sm font-medium text-warning">{tr("batch_soon")}</p>}
        </div>
        <div>
          <label htmlFor="batch-qty" className="mb-1.5 block text-sm font-medium text-muted-foreground">
            {tr("batch_qty")} ({product.unit})
          </label>
          <input
            id="batch-qty"
            inputMode="decimal"
            value={qty}
            onChange={(e) => setQty(e.target.value.replace(/[^\d.]/g, "").slice(0, 9))}
            dir="ltr"
            className="num h-14 w-full rounded-2xl border-2 border-input bg-background px-4 text-2xl font-bold outline-none focus:border-ring"
          />
          <p className="mt-1 text-sm text-muted-foreground">{tr("batch_adds_stock")}</p>
        </div>
      </div>
    </Sheet>
  );
}

// ── IMEI / serials ──────────────────────────────────────────────────────────

export function SerialsCard({ product }: { product: Product }) {
  const tr = useTr();
  const [adding, setAdding] = useState(false);
  const [del, setDel] = useState<string | null>(null);
  const [, run] = useBusy();
  const data = useLiveQuery(async () => {
    const [serials, txns] = await Promise.all([
      db.serials.where("productId").equals(product.id).toArray(),
      db.transactions.where("type").anyOf("sale", "credit", "return", "purchase").toArray(),
    ]);
    const states = serialStates(txns);
    const rows = serials.map((s) => ({ s, st: states.get(cleanSerial(s.code)) })).sort((a, b) => b.s.createdAt.localeCompare(a.s.createdAt));
    return { inShop: rows.filter((r) => !r.st?.sold), sold: rows.filter((r) => r.st?.sold) };
  }, [product.id]);
  const mismatch = data && data.inShop.length !== Math.round(product.stock);

  return (
    <div className="rounded-2xl border border-border bg-card p-4">
      <div className="flex items-center justify-between gap-2">
        <p className="flex items-center gap-2 font-medium">
          <Smartphone className="h-5 w-5 text-primary" /> {tr("imei_in_shop", { n: data?.inShop.length ?? 0 })}
        </p>
        <Button size="sm" icon={<ScanLine className="h-4 w-4" />} onClick={() => setAdding(true)}>
          {tr("imei_add")}
        </Button>
      </div>
      {mismatch && <p className="mt-1 text-sm text-warning">{tr("imei_mismatch", { n: Math.round(product.stock) })}</p>}
      <ul className="mt-2 max-h-64 divide-y divide-border overflow-y-auto">
        {(data?.inShop ?? []).map(({ s }) => (
          <li key={s.id} className="flex items-center gap-2 py-2">
            <span className="min-w-0 flex-1">
              <span className="num block truncate font-medium" dir="ltr">
                {s.code}
              </span>
              {s.note && <span className="block truncate text-sm text-muted-foreground">{s.note}</span>}
            </span>
            <button type="button" onClick={() => setDel(s.id)} aria-label={tr("delete")} className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted">
              <Trash2 className="h-4 w-4" />
            </button>
          </li>
        ))}
      </ul>
      {(data?.sold.length ?? 0) > 0 && (
        <details className="mt-2 text-sm">
          <summary className="cursor-pointer text-muted-foreground">{tr("imei_sold_n", { n: data!.sold.length })}</summary>
          <ul className="mt-1 divide-y divide-border">
            {data!.sold.slice(0, 100).map(({ s, st }) => (
              <li key={s.id} className="py-2 text-muted-foreground">
                <span className="num" dir="ltr">
                  {s.code}
                </span>
                {st?.soldIn && (
                  <span>
                    {" "}
                    · {formatDate(st.soldIn.date)} · {st.soldIn.receiptNo ?? ""}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
      <AddSerialsSheet open={adding} onClose={() => setAdding(false)} product={product} />
      <ConfirmDialog
        open={!!del}
        onOpenChange={(o) => !o && setDel(null)}
        title={tr("imei_delete_q")}
        description={tr("imei_delete_body")}
        confirmLabel={tr("delete")}
        cancelLabel={tr("cancel")}
        onConfirm={() =>
          void run(async () => {
            if (del) await deleteSerial(del);
            setDel(null);
          })
        }
      />
    </div>
  );
}

/** New phones arrived: scan each IMEI (or paste a list). Each adds one to stock. */
export function AddSerialsSheet({ open, onClose, product }: { open: boolean; onClose: () => void; product: Product }) {
  const tr = useTr();
  const [busy, run] = useBusy();
  const [text, setText] = useState("");
  const [note, setNote] = useState("");
  const [scanning, setScanning] = useState(false);
  useEffect(() => {
    if (open) {
      setText("");
      setNote("");
    }
  }, [open]);
  const codes = [...new Set(text.split(/[\s,;]+/).map(cleanSerial).filter((c) => c.length >= 4))];
  return (
    <>
      <Sheet
        open={open}
        onClose={onClose}
        title={tr("imei_add")}
        subtitle={product.name}
        footer={
          <Button
            size="lg"
            block
            loading={busy}
            disabled={!codes.length}
            onClick={() =>
              void run(async () => {
                const n = await addSerials(product.id, codes, note);
                toast.success(tr("imei_added", { n }));
                onClose();
              })
            }
          >
            {codes.length ? tr("imei_save_n", { n: codes.length }) : tr("save")}
          </Button>
        }
      >
        <div className="space-y-4">
          <Button block variant="secondary" size="lg" icon={<ScanLine className="h-5 w-5" />} onClick={() => setScanning(true)}>
            {tr("imei_scan_many")}
          </Button>
          <div>
            <label htmlFor="imei-list" className="mb-1.5 block text-sm font-medium text-muted-foreground">
              {tr("imei_list")}
            </label>
            <textarea
              id="imei-list"
              rows={5}
              value={text}
              onChange={(e) => setText(e.target.value)}
              dir="ltr"
              placeholder="356938035643809"
              className={cn(inputClass, "num h-auto py-3")}
            />
            <p className="mt-1 text-sm text-muted-foreground">{tr("imei_list_hint", { n: codes.length })}</p>
          </div>
          <div>
            <label htmlFor="imei-note" className="mb-1.5 block text-sm font-medium text-muted-foreground">
              {tr("note")} · {tr("optional")}
            </label>
            <input id="imei-note" value={note} onChange={(e) => setNote(e.target.value.slice(0, 200))} placeholder={tr("imei_note_ph")} className={inputClass} />
          </div>
        </div>
      </Sheet>
      <Scanner
        open={scanning}
        onClose={() => setScanning(false)}
        continuous
        title={tr("imei_add")}
        onScan={(code) => {
          const c = cleanSerial(code);
          if (c.length < 4) return { ok: false, text: c };
          if (codes.includes(c)) return { ok: false, text: tr("imei_twice", { code: c }) };
          setText((t) => (t.trim() ? `${t.trim()}\n${c}` : c));
          return { ok: true, text: c };
        }}
      />
    </>
  );
}
