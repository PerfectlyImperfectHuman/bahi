/**
 * Pro: stock that needs a look — medicine batches expiring (or expired) on the
 * shelf, and a finder for a phone by its IMEI (in the shop, or sold on which
 * bill to whom).
 */
import { useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { toast } from "sonner";
import { CalendarClock, ScanLine, Search, Smartphone } from "lucide-react";
import { db, expiringSoon, findSerial, writeOffBatch, type SerialState } from "@/lib/db";
import { useTr } from "@/lib/tr";
import { useProducts } from "@/hooks/useData";
import { useToday } from "@/hooks/useToday";
import { useBusy } from "@/hooks/useBusy";
import { cn, formatDate } from "@/lib/utils";
import { TopBar, Page } from "@/ui/TopBar";
import { Button } from "@/ui/Button";
import { Segmented } from "@/ui/Segmented";
import { Scanner } from "@/ui/Scanner";
import { inputClass } from "@/ui/Field";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import type { Product, Serial } from "@/types";

export default function StockWatch() {
  const tr = useTr();
  const today = useToday();
  const products = useProducts();
  const batches = useLiveQuery(() => db.batches.toArray(), []);
  const [within, setWithin] = useState<"30" | "90" | "180">("90");
  const [off, setOff] = useState<{ id: string; left: number; label: string } | null>(null);
  const [busy, run] = useBusy();
  const rows = useMemo(() => (products && batches ? expiringSoon(products, batches, today, Number(within)) : undefined), [products, batches, today, within]);
  const expired = rows?.filter((r) => r.days < 0) ?? [];
  const soon = rows?.filter((r) => r.days >= 0) ?? [];
  const hasSerial = products?.some((p) => p.track === "serial");
  const hasExpiry = products?.some((p) => p.track === "expiry");

  return (
    <>
      <TopBar title={tr("watch_title")} back="/items" />
      <Page className="space-y-5 pb-28 lg:pb-8">
        {(hasSerial || !hasExpiry) && <ImeiFinder />}

        <section className="space-y-3">
          <h2 className="flex items-center gap-2 font-semibold">
            <CalendarClock className="h-5 w-5 text-primary" /> {tr("watch_expiry")}
          </h2>
          {!hasExpiry ? (
            <p className="text-sm text-muted-foreground">{tr("watch_expiry_none")}</p>
          ) : (
            <>
              <Segmented
                value={within}
                onChange={setWithin}
                options={[
                  { value: "30", label: tr("reorder_days", { n: 30 }) },
                  { value: "90", label: tr("reorder_days", { n: 90 }) },
                  { value: "180", label: tr("reorder_days", { n: 180 }) },
                ]}
              />
              {rows && rows.length === 0 && <p className="rounded-2xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">{tr("watch_all_good")}</p>}
              {[
                { title: tr("watch_expired", { n: expired.length }), list: expired },
                { title: tr("watch_soon", { n: soon.length }), list: soon },
              ]
                .filter((g) => g.list.length)
                .map((g) => (
                  <div key={g.title} className="overflow-hidden rounded-2xl border border-border bg-card">
                    <p className="border-b border-border px-4 py-2 text-sm font-medium text-muted-foreground">{g.title}</p>
                    <ul className="divide-y divide-border">
                      {g.list.map((r) => (
                        <li key={r.batch.id} className="flex items-center gap-3 px-4 py-3">
                          <span className="min-w-0 flex-1">
                            <span dir="auto" className="block truncate font-medium">{r.product.name}</span>
                            <span className={cn("block text-sm", r.days < 0 ? "font-medium text-destructive" : r.days <= 30 ? "text-warning" : "text-muted-foreground")}>
                              {r.batch.batchNo ? `${r.batch.batchNo} · ` : ""}
                              {r.days < 0
                                ? tr("expired_on", { date: formatDate(r.batch.expiry) })
                                : r.days <= 1
                                  ? tr("expires_on", { date: formatDate(r.batch.expiry) })
                                  : tr("expires_in", { n: r.days })}
                            </span>
                          </span>
                          <span className="num shrink-0 text-sm font-semibold" dir="ltr">
                            {r.batch.left}
                          </span>
                          <Button size="sm" variant="secondary" className="shrink-0" onClick={() => setOff({ id: r.batch.id, left: r.batch.left, label: r.batch.batchNo || r.product.name })}>
                            {tr("batch_remove")}
                          </Button>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
            </>
          )}
        </section>
      </Page>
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
      {busy && null}
    </>
  );
}

function ImeiFinder() {
  const tr = useTr();
  const [code, setCode] = useState("");
  const [scanning, setScanning] = useState(false);
  const [res, setRes] = useState<{ serial: Serial; product?: Product; state?: SerialState } | null | "none">(null);
  const customers = useLiveQuery(() => db.customers.toArray(), []);
  async function find(c = code) {
    if (!c.trim()) return;
    setRes((await findSerial(c)) ?? "none");
  }
  const sold = res && res !== "none" ? res.state?.soldIn : undefined;
  const buyer = sold?.customerId ? customers?.find((c) => c.id === sold.customerId) : undefined;
  return (
    <section className="space-y-3">
      <h2 className="flex items-center gap-2 font-semibold">
        <Smartphone className="h-5 w-5 text-primary" /> {tr("imei_find")}
      </h2>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void find();
        }}
      >
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute start-3 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" />
          <input value={code} onChange={(e) => setCode(e.target.value)} placeholder={tr("imei_search")} dir="ltr" className={cn(inputClass, "num ps-10")} aria-label={tr("imei_find")} />
        </div>
        <button type="button" onClick={() => setScanning(true)} aria-label={tr("scan")} className="grid h-12 w-12 shrink-0 place-items-center rounded-xl border border-input hover:bg-muted">
          <ScanLine className="h-5 w-5" />
        </button>
        <Button type="submit" className="h-12 shrink-0">
          {tr("search")}
        </Button>
      </form>
      {res === "none" && <p className="text-sm text-muted-foreground">{tr("imei_unknown")}</p>}
      {res && res !== "none" && (
        <div className="rounded-2xl border border-border bg-card p-4">
          <p className="num font-semibold" dir="ltr">
            {res.serial.code}
          </p>
          <p className="text-sm">{res.product?.name ?? "—"}</p>
          {res.serial.note && <p className="text-sm text-muted-foreground">{res.serial.note}</p>}
          <p className={cn("mt-2 text-sm font-medium", res.state?.sold ? "text-destructive" : "text-success")}>
            {res.state?.sold ? tr("imei_is_sold") : tr("imei_is_here")}
          </p>
          {sold && (
            <p className="text-sm text-muted-foreground">
              {formatDate(sold.date)} · <bdi dir="ltr">{sold.receiptNo ?? ""}</bdi>
              {buyer ? ` · ${buyer.name}` : ""}
            </p>
          )}
          <p className="mt-1 text-xs text-muted-foreground">{tr("imei_added_on", { date: formatDate(res.serial.createdAt) })}</p>
        </div>
      )}
      <Scanner
        open={scanning}
        onClose={() => setScanning(false)}
        onScan={(c) => {
          setCode(c);
          setScanning(false);
          void find(c);
        }}
      />
    </section>
  );
}
