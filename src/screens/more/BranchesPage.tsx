import { useMemo, useState } from "react";
import { searchList } from "@/lib/textMatch";
import { Navigate } from "react-router-dom";
import { useLiveQuery } from "dexie-react-hooks";
import { toast } from "sonner";
import { ArrowRight, Check, MapPin, Plus, Search, Store, Truck, Undo2 } from "lucide-react";
import type { Branch } from "@/types";
import {
  db,
  addBranch,
  updateBranch,
  deleteBranch,
  branchInUse,
  transferStock,
  listTransfers,
  undoTransfer,
  stockByBranch,
  updateSettings,
  MAIN_BRANCH,
  ValidationError,
} from "@/lib/db";
import { useTr } from "@/lib/tr";
import { useLanguage } from "@/contexts/LanguageContext";
import { useFeature } from "@/contexts/ModeContext";
import { useSettings } from "@/hooks/useData";
import { useToday } from "@/hooks/useToday";
import { useBranchId, useBranches } from "@/hooks/useBranch";
import { useActor } from "@/hooks/useActor";
import { can } from "@/data/actor";
import { inBranch } from "@/data/branchState";
import { totals } from "@/screens/reports/compute";
import { TopBar } from "@/ui/TopBar";
import { Group, Row } from "@/ui/List";
import { Button } from "@/ui/Button";
import { Field, inputClass } from "@/ui/Field";
import { Sheet } from "@/ui/Sheet";
import { Switch } from "@/ui/Switch";
import { Money } from "@/ui/Money";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { cn, digitsOnly, formatDate, roundMoney } from "@/lib/utils";

const showErr = (tr: ReturnType<typeof useTr>, e: unknown) =>
  toast.error(e instanceof ValidationError && e.key ? tr(e.key, e.vars) : e instanceof Error ? e.message : String(e));

export function BranchesPage() {
  const tr = useTr();
  const on = useFeature("branches");
  const settings = useSettings();
  const today = useToday();
  const actor = useActor();
  const mine = useBranchId();
  const branches = useBranches();
  const [edit, setEdit] = useState<Branch | "new" | null>(null);
  const [moving, setMoving] = useState(false);

  // Today's sales and stock worth at each branch.
  const per = useLiveQuery(async () => {
    const [products, txns, adjustments, expenses, list] = await Promise.all([
      db.products.toArray(),
      db.transactions.toArray(),
      db.stockAdjustments.toArray(),
      db.expenses.toArray(),
      db.branches.toArray(),
    ]);
    const stock = stockByBranch(products, txns, adjustments, list.map((b) => b.id));
    const out = new Map<string, { sales: number; worth: number; items: number }>();
    for (const [b, m] of stock) {
      let worth = 0;
      let items = 0;
      for (const p of products) {
        const q = m.get(p.id) ?? 0;
        if (q > 0) {
          items += 1;
          worth += q * (p.costPrice || 0);
        }
      }
      const t = totals(txns.filter(inBranch(b)), expenses.filter(inBranch(b)), { start: today, end: today });
      out.set(b, { sales: t.revenue, worth: roundMoney(worth), items });
    }
    return out;
  }, [today]);

  const transfers = useLiveQuery(() => listTransfers(50), []);
  const productNames = useLiveQuery(async () => new Map((await db.products.toArray()).map((p) => [p.id, { name: p.name, unit: p.unit }])), []);

  if (!on) return <Navigate to="/more" replace />;
  const owner = can("settings", actor);
  const seeMoney = can("profit", actor);
  const nameOf = (id: string) => branches?.find((b) => b.id === id)?.name ?? "?";
  const open = (branches ?? []).filter((b) => !b.branch || b.branch.isActive);
  const here = mine ?? MAIN_BRANCH;

  async function pickHere(id: string) {
    await updateSettings({ branchId: id === MAIN_BRANCH ? undefined : id });
    toast.success(tr("branch_now_at", { name: nameOf(id) }));
  }

  return (
    <>
      <TopBar title={tr("branches")} back="/more" />
      <div className="mx-auto w-full max-w-md space-y-6 px-4 pb-28 pt-4 lg:pb-10">
        <p className="text-sm text-muted-foreground">{tr("branch_page_body")}</p>

        {(branches?.length ?? 0) > 1 && (
          <Group title={tr("branch_this_phone")}>
            {open.map((b) => (
              <Row
                key={b.id}
                onClick={owner && b.id !== here ? () => void pickHere(b.id) : undefined}
                icon={<MapPin className={cn("h-5 w-5", b.id === here ? "text-primary" : "text-muted-foreground")} />}
                title={b.name}
                subtitle={b.branch?.address}
                right={b.id === here ? <Check className="h-5 w-5 text-primary" aria-label={tr("branch_here")} /> : undefined}
              />
            ))}
          </Group>
        )}

        <Group title={tr("branch_list")}>
          {(branches ?? []).map((b) => {
            const p = per?.get(b.id);
            const closed = b.branch && !b.branch.isActive;
            return (
              <Row
                key={b.id}
                onClick={owner && b.branch ? () => setEdit(b.branch!) : undefined}
                icon={<Store className="h-5 w-5 text-muted-foreground" />}
                title={<span className={closed ? "text-muted-foreground line-through" : ""}>{b.name}</span>}
                subtitle={
                  <span className="whitespace-normal">
                    {closed ? `${tr("branch_closed")} · ` : ""}
                    {tr("branch_today_sales")} <Money value={p?.sales ?? 0} className="font-medium text-foreground" />
                    {seeMoney && (
                      <>
                        {" · "}
                        {tr("branch_stock_worth")} <Money value={p?.worth ?? 0} />
                      </>
                    )}
                  </span>
                }
                chevron={owner && !!b.branch}
              />
            );
          })}
        </Group>

        <div className="grid gap-2">
          {owner && (
            <Button block size="lg" icon={<Plus className="h-5 w-5" />} onClick={() => setEdit("new")}>
              {tr("branch_add")}
            </Button>
          )}
          {(branches?.length ?? 0) > 1 && can("items", actor) && (
            <Button block size="lg" variant="secondary" icon={<Truck className="h-5 w-5" />} onClick={() => setMoving(true)}>
              {tr("branch_move_stock")}
            </Button>
          )}
        </div>

        {(transfers?.length ?? 0) > 0 && (
          <Group title={tr("branch_transfers")}>
            {transfers!.map((x) => {
              const p = productNames?.get(x.productId);
              return (
                <Row
                  key={x.id}
                  icon={<Truck className="h-5 w-5 text-muted-foreground" />}
                  title={
                    <span>
                      <span className="num font-semibold">{x.qty}</span> {p?.unit ?? ""} · {p?.name ?? "?"}
                    </span>
                  }
                  subtitle={
                    <span className="flex flex-wrap items-center gap-1">
                      {nameOf(x.from)} <ArrowRight className="h-3.5 w-3.5 rtl:rotate-180" /> {nameOf(x.to)} · {formatDate(x.date)}
                      {x.note ? ` · ${x.note}` : ""}
                    </span>
                  }
                  right={
                    can("delete", actor) ? (
                      <UndoTransfer id={x.id} />
                    ) : undefined
                  }
                />
              );
            })}
          </Group>
        )}

        <p className="px-1 text-xs text-muted-foreground">{tr("branch_honest")}</p>
      </div>

      {edit && <BranchForm key={edit === "new" ? "new" : edit.id} cur={edit === "new" ? null : edit} onClose={() => setEdit(null)} />}
      {moving && branches && <MoveStock branches={open} here={here} onClose={() => setMoving(false)} />}
      {settings === undefined && null}
    </>
  );
}

function UndoTransfer({ id }: { id: string }) {
  const tr = useTr();
  const [ask, setAsk] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setAsk(true)} className="grid h-10 w-10 place-items-center rounded-full text-muted-foreground hover:bg-muted" aria-label={tr("branch_undo")}>
        <Undo2 className="h-4 w-4" />
      </button>
      <ConfirmDialog
        open={ask}
        onOpenChange={setAsk}
        title={tr("branch_undo_q")}
        description={tr("branch_undo_body")}
        confirmLabel={tr("branch_undo")}
        cancelLabel={tr("cancel")}
        onConfirm={async () => {
          await undoTransfer(id);
          toast.success(tr("branch_undone"));
        }}
      />
    </>
  );
}

function BranchForm({ cur, onClose }: { cur: Branch | null; onClose: () => void }) {
  const tr = useTr();
  const [name, setName] = useState(cur?.name ?? "");
  const [address, setAddress] = useState(cur?.address ?? "");
  const [phone, setPhone] = useState(cur?.phone ?? "");
  const [active, setActive] = useState(cur?.isActive ?? true);
  const [busy, setBusy] = useState(false);
  const [askDelete, setAskDelete] = useState(false);
  const used = useLiveQuery(async () => (cur ? branchInUse(cur.id) : false), [cur?.id]);

  async function save() {
    setBusy(true);
    try {
      if (cur) await updateBranch(cur.id, { name, address, phone, isActive: active });
      else await addBranch({ name, address, phone });
      toast.success(tr("saved"));
      onClose();
    } catch (e) {
      showErr(tr, e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      open
      onClose={onClose}
      title={cur ? tr("branch_edit") : tr("branch_add")}
      footer={
        <Button block size="lg" loading={busy} disabled={!name.trim()} onClick={() => void save()}>
          {tr("save")}
        </Button>
      }
    >
      <div className="space-y-4">
        <Field label={tr("branch_name")} value={name} onChange={(e) => setName(e.target.value.slice(0, 80))} placeholder={tr("branch_name_ph")} />
        <Field label={`${tr("address")} · ${tr("optional")}`} value={address} onChange={(e) => setAddress(e.target.value.slice(0, 200))} hint={tr("branch_address_hint")} />
        <Field label={`${tr("phone")} · ${tr("optional")}`} value={phone} onChange={(e) => setPhone(e.target.value.slice(0, 30))} inputMode="tel" dir="ltr" />
        {cur && (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-border p-3">
            <div className="min-w-0">
              <p className="font-medium">{tr("branch_open")}</p>
              <p className="text-sm text-muted-foreground">{tr("branch_open_sub")}</p>
            </div>
            <Switch on={active} onChange={() => setActive(!active)} label={tr("branch_open")} />
          </div>
        )}
        {cur && used === false && (
          <Button variant="ghost" className="text-destructive" onClick={() => setAskDelete(true)}>
            {tr("delete")}
          </Button>
        )}
        {cur && used && <p className="text-sm text-muted-foreground">{tr("branch_used_note")}</p>}
      </div>
      <ConfirmDialog
        open={askDelete}
        onOpenChange={setAskDelete}
        title={tr("branch_delete_q", { name: cur?.name ?? "" })}
        description={tr("bin_note")}
        confirmLabel={tr("delete")}
        cancelLabel={tr("cancel")}
        onConfirm={async () => {
          try {
            await deleteBranch(cur!.id);
            onClose();
          } catch (e) {
            showErr(tr, e);
          }
        }}
      />
    </Sheet>
  );
}

function MoveStock({ branches, here, onClose }: { branches: { id: string; name: string }[]; here: string; onClose: () => void }) {
  const tr = useTr();
  const { lang } = useLanguage();
  const [q, setQ] = useState("");
  const [pid, setPid] = useState<string | null>(null);
  const [from, setFrom] = useState(here);
  const [to, setTo] = useState(branches.find((b) => b.id !== here)?.id ?? MAIN_BRANCH);
  const [qty, setQty] = useState("");
  const [per, setPer] = useState(1);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const data = useLiveQuery(async () => {
    const [products, txns, adjustments, list] = await Promise.all([
      db.products.filter((p) => p.isActive !== false).toArray(),
      db.transactions.toArray(),
      db.stockAdjustments.toArray(),
      db.branches.toArray(),
    ]);
    return { products, stock: stockByBranch(products, txns, adjustments, list.map((b) => b.id)) };
  }, []);

  const found = useMemo(() => {
    if (!data) return [];
    const s = q.trim().toLowerCase();
    const list = s ? searchList(data.products, s, (p) => p.name, (p, x) => !!p.sku && p.sku.includes(x)) : data.products;
    const at = data.stock.get(from);
    return list
      .slice()
      .sort((a, b) => (at?.get(b.id) ?? 0) - (at?.get(a.id) ?? 0) || a.name.localeCompare(b.name))
      .slice(0, 30);
  }, [data, q, from]);

  const p = data?.products.find((x) => x.id === pid) ?? null;
  const left = p ? (data?.stock.get(from)?.get(p.id) ?? 0) : 0;
  const n = Math.round((Number(qty) || 0) * per * 1000) / 1000;
  const fmt = (x: number) => x.toLocaleString(lang === "ur" ? "ur-PK" : "en-PK", { maximumFractionDigits: 3 });

  async function go() {
    if (!p) return;
    setBusy(true);
    try {
      await transferStock({ productId: p.id, qty: n, from, to, note });
      toast.success(tr("branch_moved", { n: fmt(n), unit: p.unit, from: branches.find((b) => b.id === from)?.name ?? "", to: branches.find((b) => b.id === to)?.name ?? "" }));
      onClose();
    } catch (e) {
      showErr(tr, e);
    } finally {
      setBusy(false);
    }
  }

  const select = (value: string, set: (v: string) => void, label: string, id: string) => (
    <div className="min-w-0 flex-1">
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-muted-foreground">
        {label}
      </label>
      <select id={id} value={value} onChange={(e) => set(e.target.value)} className={inputClass}>
        {branches.map((b) => (
          <option key={b.id} value={b.id}>
            {b.name}
          </option>
        ))}
      </select>
    </div>
  );

  return (
    <Sheet
      open
      onClose={onClose}
      title={tr("branch_move_stock")}
      footer={
        p ? (
          <Button block size="lg" loading={busy} disabled={!(n > 0) || from === to} onClick={() => void go()} icon={<Truck className="h-5 w-5" />}>
            {tr("branch_move_btn", { n: n > 0 ? fmt(n) : "", unit: p.unit })}
          </Button>
        ) : undefined
      }
    >
      <div className="space-y-4">
        <div className="flex items-end gap-2">
          {select(from, (v) => {
            setFrom(v);
            if (v === to) setTo(branches.find((b) => b.id !== v)?.id ?? to);
          }, tr("branch_from"), "mv-from")}
          <ArrowRight className="mb-3.5 h-5 w-5 shrink-0 text-muted-foreground rtl:rotate-180" />
          {select(to, setTo, tr("branch_to"), "mv-to")}
        </div>
        {from === to && <p className="text-sm text-destructive">{tr("err_branch_same")}</p>}

        {!p ? (
          <>
            <div className="relative">
              <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("branch_find_item")} aria-label={tr("branch_find_item")} className={cn(inputClass, "ps-9")} />
            </div>
            <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border">
              {found.map((x) => (
                <button key={x.id} type="button" onClick={() => setPid(x.id)} className="flex w-full items-center justify-between gap-3 px-4 py-3 text-start hover:bg-muted">
                  <span className="min-w-0 truncate font-medium">{x.name}</span>
                  <span className="num shrink-0 text-sm text-muted-foreground">
                    {fmt(data?.stock.get(from)?.get(x.id) ?? 0)} {x.unit}
                  </span>
                </button>
              ))}
              {found.length === 0 && <p className="px-4 py-6 text-center text-sm text-muted-foreground">{tr("no_results")}</p>}
            </div>
          </>
        ) : (
          <>
            <div className="flex items-center justify-between gap-3 rounded-2xl border border-border bg-card p-3">
              <div className="min-w-0">
                <p className="truncate font-semibold">{p.name}</p>
                <p className="text-sm text-muted-foreground">
                  {branches.map((b) => `${b.name}: ${fmt(data?.stock.get(b.id)?.get(p.id) ?? 0)}`).join(" · ")}
                </p>
              </div>
              <Button size="sm" variant="ghost" onClick={() => setPid(null)}>
                {tr("change")}
              </Button>
            </div>
            {(p.packs?.length ?? 0) > 0 && (
              <div className="flex flex-wrap gap-2">
                {[{ name: p.unit, qty: 1 }, ...(p.packs ?? [])].map((pk) => (
                  <button
                    key={pk.name}
                    type="button"
                    onClick={() => setPer(pk.qty)}
                    className={cn("h-10 rounded-full border px-4 text-sm font-medium", per === pk.qty ? "border-primary bg-primary text-primary-foreground" : "border-border")}
                  >
                    {pk.qty === 1 ? pk.name : `${pk.name} (${pk.qty})`}
                  </button>
                ))}
              </div>
            )}
            <Field
              label={tr("branch_how_many")}
              value={qty}
              onChange={(e) => setQty(digitsOnly(e.target.value).slice(0, 9))}
              inputMode="decimal"
              dir="ltr"
              className="num text-lg"
              autoFocus
              hint={per > 1 && n > 0 ? tr("branch_is_pieces", { n: fmt(n), unit: p.unit }) : undefined}
              error={n > left ? tr("branch_more_than", { n: fmt(left), unit: p.unit }) : undefined}
            />
            <Field label={`${tr("note")} · ${tr("optional")}`} value={note} onChange={(e) => setNote(e.target.value.slice(0, 60))} placeholder={tr("branch_note_ph")} />
          </>
        )}
      </div>
    </Sheet>
  );
}
