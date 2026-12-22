/**
 * Tools for the whole item list: add many by scanning, change many prices,
 * send a price list, save / add items as a spreadsheet file, and what the
 * shop shares with other Bahi shops.
 */
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { CalendarClock, Copy, FileDown, FileUp, Globe2, ListOrdered, Percent, ScanLine, Send, Truck } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useFeature } from "@/contexts/ModeContext";
import { useTr } from "@/lib/tr";
import { useBusy } from "@/hooks/useBusy";
import { useSettings, useSyncStatus } from "@/hooks/useData";
import { addProducts, setPrices, updateSettings } from "@/lib/db";
import { saveTextFile } from "@/lib/fileShare";
import { cn, digitsOnly, formatCurrency, formatDate, shareOnWhatsApp } from "@/lib/utils";
import { csvToItems, parseCsv, planImport, planPrices, priceListText, productsToCsv, type ImportPlan, type PriceRule } from "@/lib/itemsFile";
import { sharingOf } from "@/lib/lookup/share";
import { Sheet } from "@/ui/Sheet";
import { Button } from "@/ui/Button";
import { Group, Row } from "@/ui/List";
import { Segmented } from "@/ui/Segmented";
import { Switch } from "@/ui/Switch";
import { inputClass } from "@/ui/Field";
import { unitLabel } from "./ItemSheet";
import type { Product } from "@/types";

export type Tool = "menu" | "add_many" | "prices" | "price_list" | "import" | "sharing";

function ToolIcon({ children }: { children: React.ReactNode }) {
  return <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-muted text-foreground">{children}</span>;
}

export function ToolsMenu({ open, onClose, onPick, products }: { open: boolean; onClose: () => void; onPick: (t: Tool) => void; products: Product[] }) {
  const tr = useTr();
  const has = products.length > 0;
  const pro = useFeature("reorder");
  const navigate = useNavigate();
  async function exportFile() {
    const name = `bahi-items-${new Date().toISOString().slice(0, 10)}.csv`;
    const r = await saveTextFile(name, productsToCsv(products), "text/csv");
    if (r !== "cancelled") toast.success(tr("csv_saved"));
    onClose();
  }
  return (
    <Sheet open={open} onClose={onClose} title={tr("items_tools")} focusField={false}>
      <Group>
        <Row icon={<ToolIcon><ScanLine className="h-5 w-5" /></ToolIcon>} title={tr("tool_add_many")} subtitle={tr("tool_add_many_hint")} onClick={() => onPick("add_many")} chevron />
        {has && <Row icon={<ToolIcon><Percent className="h-5 w-5" /></ToolIcon>} title={tr("tool_prices")} subtitle={tr("tool_prices_hint")} onClick={() => onPick("prices")} chevron />}
        {has && <Row icon={<ToolIcon><Send className="h-5 w-5" /></ToolIcon>} title={tr("tool_price_list")} subtitle={tr("tool_price_list_hint")} onClick={() => onPick("price_list")} chevron />}
      </Group>
      {pro && has && (
        <Group className="mt-4">
          <Row icon={<ToolIcon><Truck className="h-5 w-5" /></ToolIcon>} title={tr("reorder_title")} subtitle={tr("tool_reorder_hint")} onClick={() => { onClose(); navigate("/reorder"); }} chevron />
          <Row icon={<ToolIcon><CalendarClock className="h-5 w-5" /></ToolIcon>} title={tr("watch_title")} subtitle={tr("tool_watch_hint")} onClick={() => { onClose(); navigate("/stock-watch"); }} chevron />
        </Group>
      )}
      <Group className="mt-4">
        {has && <Row icon={<ToolIcon><FileDown className="h-5 w-5" /></ToolIcon>} title={tr("tool_export")} subtitle={tr("tool_export_hint")} onClick={() => void exportFile()} />}
        <Row icon={<ToolIcon><FileUp className="h-5 w-5" /></ToolIcon>} title={tr("tool_import")} subtitle={tr("tool_import_hint")} onClick={() => onPick("import")} chevron />
        <Row icon={<ToolIcon><Globe2 className="h-5 w-5" /></ToolIcon>} title={tr("tool_sharing")} subtitle={tr("tool_sharing_hint")} onClick={() => onPick("sharing")} chevron />
      </Group>
    </Sheet>
  );
}

// ── Sharing ──────────────────────────────────────────────────────────────────

export function SharingSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const tr = useTr();
  const settings = useSettings();
  const sync = useSyncStatus();
  const share = sharingOf(settings);
  const signedIn = !!sync.uid;
  return (
    <Sheet open={open} onClose={onClose} title={tr("share_title")} focusField={false}>
      <p className="text-sm leading-relaxed text-muted-foreground">{tr("share_body")}</p>
      {!signedIn && <p className="mt-3 rounded-xl bg-muted px-3 py-2.5 text-sm">{tr("share_signed_out")}</p>}
      <Group className="mt-4">
        <Row
          title={tr("share_names")}
          subtitle={tr("share_names_hint")}
          right={<Switch on={share.names} onChange={() => void updateSettings({ shareNames: !share.names })} label={tr("share_names")} />}
        />
        <Row
          title={tr("share_prices")}
          subtitle={tr("share_prices_hint")}
          className={cn(!share.names && "opacity-50")}
          right={<Switch on={share.prices} onChange={() => share.names && void updateSettings({ sharePrices: !share.prices })} label={tr("share_prices")} />}
        />
        <Row
          title={tr("share_costs")}
          subtitle={tr("share_costs_hint")}
          className={cn(!share.names && "opacity-50")}
          right={<Switch on={share.costs} onChange={() => share.names && void updateSettings({ shareCosts: !share.costs })} label={tr("share_costs")} />}
        />
      </Group>
      <p className="mt-4 text-xs leading-relaxed text-muted-foreground">{tr("share_sources")}</p>
    </Sheet>
  );
}

// ── Many prices at once ──────────────────────────────────────────────────────

export function BulkPriceSheet({ open, onClose, products }: { open: boolean; onClose: () => void; products: Product[] }) {
  const tr = useTr();
  const [busy, run] = useBusy();
  const [cat, setCat] = useState("");
  const [field, setField] = useState<PriceRule["field"]>("price");
  const [direction, setDirection] = useState<PriceRule["direction"]>("up");
  const [mode, setMode] = useState<PriceRule["mode"]>("pct");
  const [amount, setAmount] = useState("");
  const [roundTo, setRoundTo] = useState<PriceRule["roundTo"]>(0);

  const active = products.filter((p) => p.isActive !== false);
  const cats = useMemo(() => [...new Set(active.map((p) => p.category).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [active]);
  const scope = cat ? active.filter((p) => p.category === cat) : active;
  const rule: PriceRule = { field, direction, mode, amount: Number(amount) || 0, roundTo };
  const plan = planPrices(scope, rule);

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={tr("tool_prices")}
      footer={
        <Button
          size="lg"
          block
          loading={busy}
          disabled={!plan.length}
          onClick={() =>
            run(async () => {
              const n = await setPrices(plan.map((c) => ({ id: c.id, [field]: c.to })));
              const undo = plan.map((c) => ({ id: c.id, [field]: c.from }));
              toast.success(tr("bp_done", { n }), {
                action: { label: tr("undo"), onClick: () => void setPrices(undo) },
                duration: 8000,
              });
              setAmount("");
              onClose();
            })
          }
        >
          {plan.length ? tr("bp_apply", { n: plan.length }) : tr("bp_nothing")}
        </Button>
      }
    >
      <div className="space-y-4">
        <div>
          <p className="mb-1.5 text-sm font-medium text-muted-foreground">{tr("bp_which")}</p>
          <select value={cat} onChange={(e) => setCat(e.target.value)} className={inputClass} aria-label={tr("bp_which")}>
            <option value="">{tr("bp_all_items")} ({active.length})</option>
            {cats.map((c) => (
              <option key={c} value={c}>
                {c} ({active.filter((p) => p.category === c).length})
              </option>
            ))}
          </select>
        </div>
        <div>
          <p className="mb-1.5 text-sm font-medium text-muted-foreground">{tr("bp_what")}</p>
          <Segmented value={field} onChange={setField} options={[{ value: "price", label: tr("bp_sale") }, { value: "costPrice", label: tr("bp_cost") }]} />
        </div>
        <Segmented value={direction} onChange={setDirection} options={[{ value: "up", label: tr("bp_up") }, { value: "down", label: tr("bp_down") }]} />
        <div>
          <label htmlFor="bp-amount" className="mb-1.5 block text-sm font-medium text-muted-foreground">
            {tr("bp_by")}
          </label>
          <div className="flex gap-2">
            <input
              id="bp-amount"
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(digitsOnly(e.target.value).slice(0, 8))}
              placeholder="0"
              dir="ltr"
              className={cn(inputClass, "num min-w-0 flex-1 text-lg")}
            />
            <Segmented className="w-36 shrink-0" value={mode} onChange={setMode} options={[{ value: "pct", label: "%" }, { value: "rs", label: "Rs" }]} />
          </div>
        </div>
        <div>
          <p className="mb-1.5 text-sm font-medium text-muted-foreground">{tr("bp_round")}</p>
          <Segmented
            value={String(roundTo) as "0" | "1" | "5" | "10"}
            onChange={(v) => setRoundTo(Number(v) as PriceRule["roundTo"])}
            options={[
              { value: "0", label: tr("bp_round_none") },
              { value: "1", label: "1" },
              { value: "5", label: "5" },
              { value: "10", label: "10" },
            ]}
          />
        </div>
        {plan.length > 0 && (
          <div>
            <p className="mb-1.5 text-sm font-medium">{tr("bp_preview", { n: plan.length })}</p>
            <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border text-sm">
              {plan.slice(0, 6).map((c) => (
                <li key={c.id} className="flex items-center gap-3 px-3 py-2">
                  <span dir="auto" className="min-w-0 flex-1 truncate">
                    {c.name}
                  </span>
                  <span className="num shrink-0 text-muted-foreground line-through" dir="ltr">
                    {formatCurrency(c.from)}
                  </span>
                  <span className="num shrink-0 font-semibold" dir="ltr">
                    {formatCurrency(c.to)}
                  </span>
                </li>
              ))}
              {plan.length > 6 && <li className="px-3 py-2 text-muted-foreground">{tr("bp_more", { n: plan.length - 6 })}</li>}
            </ul>
          </div>
        )}
      </div>
    </Sheet>
  );
}

// ── Price list ───────────────────────────────────────────────────────────────

export function PriceListSheet({ open, onClose, products }: { open: boolean; onClose: () => void; products: Product[] }) {
  const tr = useTr();
  const settings = useSettings();
  const [inStock, setInStock] = useState(false);
  const list = products.filter((p) => p.isActive !== false && (!inStock || p.stock > 0));
  const text = priceListText(list, {
    shopName: settings?.shopName || "Bahi",
    title: tr("pl_title"),
    date: formatDate(new Date()),
    other: tr("pl_other"),
    money: (n) => formatCurrency(n),
    unit: (u) => unitLabel(u),
  });
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={tr("pl_title")}
      focusField={false}
      footer={
        <div className="flex gap-2">
          <Button
            variant="secondary"
            size="lg"
            icon={<Copy className="h-5 w-5" />}
            onClick={() =>
              void navigator.clipboard?.writeText(text).then(
                () => toast.success(tr("pl_copied")),
                () => {},
              )
            }
          >
            {tr("pl_copy")}
          </Button>
          <Button size="lg" className="flex-1" icon={<Send className="h-5 w-5" />} onClick={() => shareOnWhatsApp(text)}>
            {tr("pl_send")}
          </Button>
        </div>
      }
    >
      <label className="mb-3 flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-input px-3 py-3">
        <span className="text-sm">{tr("pl_include_stock")}</span>
        <Switch on={inStock} onChange={() => setInStock((v) => !v)} label={tr("pl_include_stock")} />
      </label>
      <pre dir="auto" className="max-h-[50vh] overflow-auto whitespace-pre-wrap break-words rounded-xl bg-muted p-3 font-sans text-sm leading-relaxed">
        {text}
      </pre>
    </Sheet>
  );
}

// ── Items from a file ────────────────────────────────────────────────────────

export function ImportSheet({ open, onClose, products }: { open: boolean; onClose: () => void; products: Product[] }) {
  const tr = useTr();
  const [busy, run] = useBusy();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState("");
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [updatePrices, setUpdatePrices] = useState(false);

  async function read(f: File) {
    const text = await f.text();
    const items = csvToItems(parseCsv(text));
    if (!items || !items.some((i) => i.name)) {
      toast.error(tr("csv_bad"));
      return;
    }
    setFile(f.name);
    setPlan(planImport(items, products));
  }
  const changes = plan && updatePrices ? plan.update.filter((u) => u.price !== u.oldPrice || u.costPrice !== u.oldCost) : [];
  const total = (plan?.add.length ?? 0) + changes.length;

  function close() {
    setPlan(null);
    setFile("");
    setUpdatePrices(false);
    onClose();
  }

  return (
    <Sheet
      open={open}
      onClose={close}
      title={tr("tool_import")}
      focusField={false}
      footer={
        plan ? (
          <Button
            size="lg"
            block
            loading={busy}
            disabled={!total}
            onClick={() =>
              run(async () => {
                const added = await addProducts(plan.add.map((i) => ({ ...i, isActive: true })));
                const updated = changes.length ? await setPrices(changes.map((c) => ({ id: c.id, price: c.price, costPrice: c.costPrice }))) : 0;
                toast.success(tr("csv_done", { added: added.length, updated }));
                close();
              })
            }
          >
            {plan.add.length ? tr("csv_import", { n: plan.add.length }) : tr("save")}
          </Button>
        ) : (
          <Button size="lg" block icon={<FileUp className="h-5 w-5" />} onClick={() => input.current?.click()}>
            {tr("tool_import")}
          </Button>
        )
      }
    >
      <input
        ref={input}
        type="file"
        accept=".csv,text/csv,text/plain"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void read(f);
        }}
      />
      {!plan ? (
        <div className="space-y-3 text-sm text-muted-foreground">
          <p>{tr("tool_import_hint")}</p>
          <pre className="overflow-x-auto rounded-xl bg-muted p-3 text-xs" dir="ltr">
            name,barcode,category,price,cost,unit,stock{"\n"}Tapal Danedar 190g,8964000140073,Tea,520,470,pcs,12
          </pre>
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">{tr("csv_preview", { file })}</p>
          <ul className="space-y-2 text-sm">
            <li className="flex items-center gap-2 font-medium">
              <ListOrdered className="h-4 w-4" /> {tr("csv_new", { n: plan.add.length })}
            </li>
            {plan.update.length > 0 && <li>{tr("csv_update", { n: plan.update.length })}</li>}
            {plan.skipped > 0 && <li className="text-warning">{tr("csv_skipped", { n: plan.skipped })}</li>}
          </ul>
          {plan.update.length > 0 && (
            <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-input px-3 py-3">
              <span className="text-sm">{tr("csv_update_prices")}</span>
              <Switch on={updatePrices} onChange={() => setUpdatePrices((v) => !v)} label={tr("csv_update_prices")} />
            </label>
          )}
          {plan.add.length > 0 && (
            <ul className="max-h-60 divide-y divide-border overflow-y-auto rounded-xl border border-border text-sm">
              {plan.add.slice(0, 50).map((i, n) => (
                <li key={n} className="flex items-center gap-3 px-3 py-2">
                  <span dir="auto" className="min-w-0 flex-1 truncate">
                    {i.name}
                  </span>
                  <span className="num shrink-0" dir="ltr">
                    {formatCurrency(i.price)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Sheet>
  );
}
