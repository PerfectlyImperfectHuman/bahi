/**
 * Pro: the reorder list. What is out, low, or about to run out at the speed it
 * sells — grouped by the supplier it comes from, with a suggested amount, sent
 * to that supplier on WhatsApp in one tap.
 */
import { useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { toast } from "sonner";
import { Check, FileDown, MessageCircle, Minus, Plus, Truck } from "lucide-react";
import { db, markOrdered, orderMessage, reorderList, type ReorderLine } from "@/lib/db";
import { useTr } from "@/lib/tr";
import { useLanguage } from "@/contexts/LanguageContext";
import { useProducts, useSettings } from "@/hooks/useData";
import { useToday } from "@/hooks/useToday";
import { saveTextFile } from "@/lib/fileShare";
import { cn, formatDate, shareOnWhatsApp } from "@/lib/utils";
import { TopBar, Page, IconButton } from "@/ui/TopBar";
import { Button } from "@/ui/Button";
import { Segmented } from "@/ui/Segmented";
import { unitLabel } from "./ItemSheet";

/** "3", "1.5", "0.1": short and readable for fast and slow sellers alike. */
const fmtRate = (r: number) => (r >= 10 ? String(Math.round(r)) : r >= 1 ? String(Math.round(r * 10) / 10) : String(Math.round(r * 100) / 100));

export default function ReorderScreen() {
  const tr = useTr();
  const { lang: language } = useLanguage();
  const today = useToday();
  const products = useProducts();
  const settings = useSettings();
  const suppliers = useLiveQuery(() => db.suppliers.toArray(), []);
  const txns = useLiveQuery(() => db.transactions.where("date").aboveOrEqual(new Date(Date.now() - 400 * 86_400_000).toISOString()).toArray(), []);
  const adjustments = useLiveQuery(() => db.stockAdjustments.where("date").aboveOrEqual(new Date(Date.now() - 70 * 86_400_000).toISOString()).toArray(), []);
  const [cover, setCover] = useState<"7" | "14" | "30">("14");
  /** Amounts the shopkeeper changed (base units). */
  const [edits, setEdits] = useState<Record<string, number>>({});
  const [skip, setSkip] = useState<Record<string, boolean>>({});

  const list = useMemo(
    () => (products && txns ? reorderList(products, txns, today, { coverDays: Number(cover), adjustments: adjustments ?? [] }) : undefined),
    [products, txns, adjustments, today, cover],
  );
  const groups = useMemo(() => {
    const m = new Map<string, ReorderLine[]>();
    for (const l of list ?? []) m.set(l.supplierId, [...(m.get(l.supplierId) ?? []), l]);
    return [...m.entries()].sort((a, b) => (a[0] ? 0 : 1) - (b[0] ? 0 : 1) || b[1].length - a[1].length);
  }, [list]);
  const supplierOf = (id: string) => suppliers?.find((s) => s.id === id);

  const qtyOf = (l: ReorderLine) => edits[l.product.id] ?? l.qty;
  const packOf = (l: ReorderLine) => (l.packs ? { ...l.packs, n: Math.max(1, Math.ceil(qtyOf(l) / l.packs.per)) } : undefined);
  const step = (l: ReorderLine, dir: 1 | -1) => {
    const by = l.packs?.per ?? 1;
    setEdits((e) => ({ ...e, [l.product.id]: Math.max(by, qtyOf(l) + dir * by) }));
  };

  async function send(supplierId: string, lines: ReorderLine[]) {
    const pick = lines.filter((l) => !skip[l.product.id]);
    if (!pick.length) return;
    const text = orderMessage(
      language,
      settings?.shopName ?? "",
      pick.map((l) => ({ name: l.product.name, qty: qtyOf(l), unit: unitLabel(l.product.unit), pack: packOf(l) })),
    );
    shareOnWhatsApp(text, supplierOf(supplierId)?.phone);
    await markOrdered(pick.map((l) => l.product.id));
    toast.success(tr("reorder_marked", { n: pick.length }));
  }

  async function exportCsv() {
    const rows = [["Supplier", "Item", "Stock", "Per day", "Days left", "Order", "Unit", "Pack"]];
    for (const [sid, lines] of groups)
      for (const l of lines)
        rows.push([
          supplierOf(sid)?.name ?? "",
          l.product.name,
          String(l.stock),
          String(l.perDay),
          l.daysLeft === null ? "" : String(l.daysLeft),
          String(qtyOf(l)),
          l.product.unit,
          packOf(l) ? `${packOf(l)!.n} ${packOf(l)!.name}` : "",
        ]);
    const csv = rows.map((r) => r.map((c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(",")).join("\n");
    const r = await saveTextFile(`bahi-reorder-${today}.csv`, csv, "text/csv");
    if (r !== "cancelled") toast.success(tr("csv_saved"));
  }

  return (
    <>
      <TopBar
        title={tr("reorder_title")}
        back="/items"
        actions={list?.length ? <IconButton label={tr("chq_csv")} onClick={() => void exportCsv()}><FileDown className="h-5 w-5" /></IconButton> : null}
      />
      <Page className="space-y-4 pb-28 lg:pb-8">
        <p className="text-sm text-muted-foreground">{tr("reorder_hint")}</p>
        <div>
          <p className="mb-1.5 text-sm font-medium text-muted-foreground">{tr("reorder_cover")}</p>
          <Segmented
            value={cover}
            onChange={(v) => {
              setCover(v);
              setEdits({});
            }}
            options={[
              { value: "7", label: tr("reorder_days", { n: 7 }) },
              { value: "14", label: tr("reorder_days", { n: 14 }) },
              { value: "30", label: tr("reorder_days", { n: 30 }) },
            ]}
          />
        </div>
        {list && list.length === 0 && (
          <div className="rounded-2xl border border-dashed border-border p-8 text-center">
            <Check className="mx-auto h-8 w-8 text-primary" />
            <p className="mt-2 font-medium">{tr("reorder_none")}</p>
            <p className="mt-1 text-sm text-muted-foreground">{tr("reorder_none_hint")}</p>
          </div>
        )}
        {groups.map(([sid, lines]) => {
          const s = supplierOf(sid);
          const picked = lines.filter((l) => !skip[l.product.id]).length;
          return (
            <section key={sid || "none"} className="overflow-hidden rounded-2xl border border-border bg-card">
              <header className="flex items-center gap-3 border-b border-border px-4 py-3">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-muted">
                  <Truck className="h-5 w-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{s?.name ?? tr("reorder_no_supplier")}</span>
                  <span className="block text-sm text-muted-foreground">
                    {s?.phone ? <bdi dir="ltr">{s.phone}</bdi> : sid ? tr("reorder_no_phone") : tr("reorder_set_supplier")}
                  </span>
                </span>
              </header>
              <ul className="divide-y divide-border">
                {lines.map((l) => {
                  const off = !!skip[l.product.id];
                  const pk = packOf(l);
                  return (
                    <li key={l.product.id} className={cn("flex items-center gap-3 px-4 py-3", off && "opacity-50")}>
                      <input
                        type="checkbox"
                        checked={!off}
                        onChange={() => setSkip((x) => ({ ...x, [l.product.id]: !off }))}
                        aria-label={l.product.name}
                        className="h-5 w-5 shrink-0 accent-[hsl(var(--primary))]"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{l.product.name}</span>
                        <span className={cn("block text-sm", l.why === "out" ? "font-medium text-destructive" : l.why === "low" ? "text-warning" : "text-muted-foreground")}>
                          {l.why === "out"
                            ? tr("reorder_out")
                            : l.daysLeft !== null
                              ? tr("reorder_left_days", { n: l.stock, unit: unitLabel(l.product.unit), d: l.daysLeft })
                              : tr("reorder_left", { n: l.stock, unit: unitLabel(l.product.unit) })}
                        </span>
                        {l.perDay > 0 && (
                          <span className="block text-xs text-muted-foreground">
                            {tr(l.leadLearnt ? "reorder_speed_learnt" : "reorder_speed", { n: fmtRate(l.perDay), unit: unitLabel(l.product.unit), d: l.leadDays })}
                          </span>
                        )}
                        {l.product.orderedAt && (
                          <span className="block text-xs text-muted-foreground">{tr("reorder_ordered_on", { date: formatDate(l.product.orderedAt) })}</span>
                        )}
                      </span>
                      <span className="flex shrink-0 items-center gap-1">
                        <button type="button" onClick={() => step(l, -1)} aria-label={tr("less")} className="grid h-9 w-9 place-items-center rounded-full border border-border hover:bg-muted">
                          <Minus className="h-4 w-4" />
                        </button>
                        <span className="num min-w-[3.5rem] text-center text-sm font-semibold leading-tight" dir="ltr">
                          {pk ? (
                            <>
                              {pk.n} <span className="block text-[11px] font-normal text-muted-foreground">{pk.name}</span>
                            </>
                          ) : (
                            <>
                              {qtyOf(l)} <span className="block text-[11px] font-normal text-muted-foreground">{unitLabel(l.product.unit)}</span>
                            </>
                          )}
                        </span>
                        <button type="button" onClick={() => step(l, 1)} aria-label={tr("more_qty")} className="grid h-9 w-9 place-items-center rounded-full border border-border hover:bg-muted">
                          <Plus className="h-4 w-4" />
                        </button>
                      </span>
                    </li>
                  );
                })}
              </ul>
              <div className="border-t border-border p-3">
                <Button block variant="got" icon={<MessageCircle className="h-5 w-5" />} disabled={!picked} onClick={() => void send(sid, lines)}>
                  {tr("reorder_send", { n: picked })}
                </Button>
              </div>
            </section>
          );
        })}
      </Page>
    </>
  );
}
