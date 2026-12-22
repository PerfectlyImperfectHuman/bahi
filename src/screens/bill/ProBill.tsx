/**
 * Pro parts of the Bill: picking which phone (IMEI) is sold, and the
 * wholesale-rate switch. Below Pro none of this is shown.
 */
import { useEffect, useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Check, ScanLine, Search } from "lucide-react";
import { cleanSerial, db, serialStates, serialsInShop } from "@/lib/db";
import { useTr } from "@/lib/tr";
import { cn } from "@/lib/utils";
import { Sheet } from "@/ui/Sheet";
import { Button } from "@/ui/Button";
import { inputClass } from "@/ui/Field";
import { Scanner } from "@/ui/Scanner";
import type { Product } from "@/types";

/** Every IMEI/serial in the shop right now, by code → product id. */
export function useSerialsInShop(on: boolean) {
  return useLiveQuery(async () => {
    if (!on) return new Map<string, string>();
    const [serials, txns] = await Promise.all([db.serials.toArray(), db.transactions.where("type").anyOf("sale", "credit", "return", "purchase").toArray()]);
    const states = serialStates(txns);
    const out = new Map<string, string>();
    for (const s of serials) if (!states.get(cleanSerial(s.code))?.sold) out.set(cleanSerial(s.code), s.productId);
    return out;
  }, [on]);
}

/** Which pieces of a serial-tracked item are being sold (scan or tick). */
export function SerialPickSheet({
  product,
  taken,
  onClose,
  onPick,
}: {
  product: Product | null;
  /** Codes already on this bill. */
  taken: string[];
  onClose: () => void;
  onPick: (codes: string[]) => void;
}) {
  const tr = useTr();
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [scanning, setScanning] = useState(false);
  useEffect(() => {
    if (product) {
      setQ("");
      setPicked([]);
    }
  }, [product]);
  const inShop = useLiveQuery(async () => {
    if (!product) return [];
    const [serials, txns] = await Promise.all([
      db.serials.where("productId").equals(product.id).toArray(),
      db.transactions.where("type").anyOf("sale", "credit", "return", "purchase").toArray(),
    ]);
    return serialsInShop(product.id, serials, serialStates(txns)).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }, [product?.id]);
  const takenSet = useMemo(() => new Set(taken.map(cleanSerial)), [taken]);
  const list = (inShop ?? []).filter((s) => !takenSet.has(cleanSerial(s.code)));
  const needle = cleanSerial(q);
  const shown = needle ? list.filter((s) => cleanSerial(s.code).includes(needle) || s.note.toLowerCase().includes(q.trim().toLowerCase())) : list;
  const toggle = (code: string) => setPicked((p) => (p.includes(code) ? p.filter((c) => c !== code) : [...p, code]));

  return (
    <>
      <Sheet
        open={!!product}
        onClose={onClose}
        title={tr("imei_pick")}
        subtitle={product?.name}
        focusField={false}
        footer={
          <Button size="lg" block disabled={!picked.length} onClick={() => onPick(picked)}>
            {picked.length ? tr("imei_add_n", { n: picked.length }) : tr("imei_pick")}
          </Button>
        }
      >
        <div className="space-y-3">
          <div className="flex gap-2">
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute start-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== "Enter") return;
                  e.preventDefault();
                  const hit = list.find((s) => cleanSerial(s.code) === needle) ?? (shown.length === 1 ? shown[0] : undefined);
                  if (hit && !picked.includes(hit.code)) setPicked((p) => [...p, hit.code]);
                  setQ("");
                }}
                placeholder={tr("imei_search")}
                aria-label={tr("imei_search")}
                dir="ltr"
                className={cn(inputClass, "num ps-10")}
              />
            </div>
            <Button variant="secondary" icon={<ScanLine className="h-5 w-5" />} onClick={() => setScanning(true)}>
              {tr("scan")}
            </Button>
          </div>
          {inShop !== undefined && list.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">{tr("imei_none_left")}</p>
          ) : (
            <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
              {shown.slice(0, 200).map((s) => {
                const on = picked.includes(s.code);
                return (
                  <li key={s.id}>
                    <button type="button" onClick={() => toggle(s.code)} className="flex w-full items-center gap-3 px-4 py-3 text-start hover:bg-muted/50">
                      <span className={cn("grid h-6 w-6 shrink-0 place-items-center rounded-md border-2", on ? "border-primary bg-primary text-primary-foreground" : "border-input")}>
                        {on && <Check className="h-4 w-4" />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="num block truncate font-medium" dir="ltr">
                          {s.code}
                        </span>
                        {s.note && <span className="block truncate text-sm text-muted-foreground">{s.note}</span>}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </Sheet>
      <Scanner
        open={scanning}
        onClose={() => setScanning(false)}
        continuous
        title={tr("imei_pick")}
        onScan={(code) => {
          const c = cleanSerial(code);
          const hit = list.find((s) => cleanSerial(s.code) === c);
          if (!hit) return { ok: false, text: tr("imei_not_here", { code: c }) };
          setPicked((p) => (p.includes(hit.code) ? p : [...p, hit.code]));
          return { ok: true, text: hit.code };
        }}
      />
    </>
  );
}
