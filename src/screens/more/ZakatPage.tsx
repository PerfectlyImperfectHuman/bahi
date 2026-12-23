import { useId, useMemo, useState, type ReactNode } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { MessageCircle, RotateCcw } from "lucide-react";
import { db, loadGalla, CARRY_DAYS, MAIN_BRANCH } from "@/lib/db";
import { useTr } from "@/lib/tr";
import { useMode } from "@/contexts/ModeContext";
import { modeIncludes } from "@/lib/modeConfig";
import { useCustomersWithBalance, useProducts, useSettings, useSuppliersWithBalance } from "@/hooks/useData";
import { useToday } from "@/hooks/useToday";
import { typedShort } from "@/lib/calc";
import { formatCurrency, getDefaultCurrency, latinDigits, roundMoney, shareOnWhatsApp, sumMoney } from "@/lib/utils";
import { zakatOf, GOLD_NISAB_TOLA, SILVER_NISAB_TOLA, type NisabBy } from "@/lib/zakat";
import { TopBar } from "@/ui/TopBar";
import { Group } from "@/ui/List";
import { Button } from "@/ui/Button";
import { Segmented } from "@/ui/Segmented";
import { MoneyInput } from "@/ui/MoneyInput";

const RATE_KEY = "munshi.zakat.rate";
const BY_KEY = "munshi.zakat.by";

type ShopKey = "cash" | "stock" | "receivable" | "payables";
type ExtraKey = "bank" | "gold" | "other";

const readRate = (by: NisabBy): string => {
  try {
    const v = JSON.parse(localStorage.getItem(RATE_KEY) || "{}") as Partial<Record<NisabBy, string>>;
    return typeof v[by] === "string" ? v[by]! : "";
  } catch {
    return "";
  }
};
const saveRate = (by: NisabBy, v: string) => {
  try {
    const cur = JSON.parse(localStorage.getItem(RATE_KEY) || "{}") as Record<string, string>;
    localStorage.setItem(RATE_KEY, JSON.stringify({ ...cur, [by]: v }));
  } catch {
    /* private mode: just don't remember */
  }
};

/** Keep digits and one dot (Urdu digits count; "5k" / "2l" mean thousand / lakh). */
const cleanAmount = (raw: string) => {
  const c = typedShort(latinDigits(raw)).replace(/[^\d.]/g, "");
  const [i, ...d] = c.split(".");
  return (i.slice(0, 12) || (d.length ? "0" : "")) + (c.includes(".") ? "." + d.join("").slice(0, 2) : "");
};
/** 187200.5 → "187,200.5" while typing. */
const grouped = (s: string) => {
  const [i, d] = s.split(".");
  return (i ? Number(i).toLocaleString("en-PK") : "") + (d !== undefined ? "." + d : "");
};
const num = (s: string) => (Number.isFinite(Number(s)) ? Number(s) : 0);
const plain = (n: number) => String(roundMoney(Math.max(0, n)));

/** One line: what it is, and its amount (editable). */
function AmountRow({
  label,
  value,
  onChange,
  edited,
  onReset,
  minus,
}: {
  label: ReactNode;
  value: string;
  onChange: (v: string) => void;
  edited?: boolean;
  onReset?: () => void;
  minus?: boolean;
}) {
  const id = useId();
  const tr = useTr();
  return (
    <div className="flex min-h-[3.5rem] items-center gap-2 px-4 py-2">
      <label htmlFor={id} className="ur-tight min-w-0 flex-1 break-words font-medium">
        {minus && <span className="text-destructive">− </span>}
        {label}
      </label>
      {edited && onReset && (
        <button
          type="button"
          onClick={onReset}
          aria-label={tr("zk_reset")}
          className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted"
        >
          <RotateCcw className="h-4 w-4" />
        </button>
      )}
      <div
        dir="ltr"
        className="flex h-11 w-[8.5rem] shrink-0 items-center gap-1 rounded-xl border border-input bg-background px-2.5 focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/30"
      >
        <span className="text-xs text-muted-foreground">{getDefaultCurrency()}</span>
        <input
          id={id}
          inputMode="decimal"
          value={grouped(value)}
          placeholder="0"
          onChange={(e) => onChange(cleanAmount(e.target.value))}
          className="num min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground/50"
        />
      </div>
    </div>
  );
}

export function ZakatPage() {
  const tr = useTr();
  const { mode } = useMode();
  const settings = useSettings();
  const today = useToday();
  const customers = useCustomersWithBalance();
  const suppliers = useSuppliersWithBalance();
  const products = useProducts(null);

  // Cash in the galla now: every branch's galla when the shop has branches.
  const cash = useLiveQuery(async () => {
    const branches = await db.branches.toArray();
    const list: (string | null)[] = branches.length ? [MAIN_BRANCH, ...branches.map((b) => b.id)] : [null];
    let total = 0;
    for (const b of list) {
      const g = await loadGalla(today, CARRY_DAYS, b);
      total += g.book[g.book.length - 1]?.close ?? 0;
    }
    return roundMoney(total);
  }, [today]);

  const fromShop: Record<ShopKey, number> = useMemo(
    () => ({
      cash: cash ?? 0,
      stock: roundMoney((products ?? []).filter((p) => p.isActive !== false).reduce((s, p) => s + Math.max(0, p.stock || 0) * (p.costPrice || 0), 0)),
      receivable: sumMoney((customers ?? []).filter((c) => c.balance > 0).map((c) => c.balance)),
      payables: sumMoney((suppliers ?? []).filter((s) => s.balance > 0).map((s) => s.balance)),
    }),
    [cash, products, customers, suppliers],
  );

  const [edits, setEdits] = useState<Partial<Record<ShopKey, string>>>({});
  const [extra, setExtra] = useState<Record<ExtraKey, string>>({ bank: "", gold: "", other: "" });
  const [by, setBy] = useState<NisabBy>(() => (localStorage.getItem(BY_KEY) === "gold" ? "gold" : "silver"));
  const [rate, setRate] = useState(() => readRate(by));

  const shopVal = (k: ShopKey) => edits[k] ?? plain(fromShop[k]);
  const r = zakatOf({
    cash: num(shopVal("cash")),
    stock: num(shopVal("stock")),
    receivable: num(shopVal("receivable")),
    payables: num(shopVal("payables")),
    bank: num(extra.bank),
    gold: num(extra.gold),
    other: num(extra.other),
    nisabBy: by,
    ratePerTola: num(rate),
  });

  function pickBy(v: NisabBy) {
    setBy(v);
    setRate(readRate(v));
    try {
      localStorage.setItem(BY_KEY, v);
    } catch {
      /* ignore */
    }
  }

  const shopRows: { k: ShopKey; label: string; minus?: boolean; show: boolean }[] = [
    { k: "cash", label: tr("zk_cash"), show: true },
    { k: "stock", label: tr("zk_stock"), show: modeIncludes(mode, "advanced") || fromShop.stock > 0 },
    { k: "receivable", label: tr("zk_receivable"), show: true },
    { k: "payables", label: tr("zk_payables"), minus: true, show: true },
  ];

  function share() {
    const lines = [
      `${tr("zakat")}${settings?.shopName ? ` — ${settings.shopName}` : ""}`,
      `${tr("zk_net")}: ${formatCurrency(r.net)}`,
      `${tr("zk_nisab")}: ${formatCurrency(r.nisab)}`,
      r.above ? `${tr("zk_due")}: ${formatCurrency(r.due)}` : tr("zk_below"),
    ];
    shareOnWhatsApp(lines.join("\n"));
  }

  return (
    <>
      <TopBar title={tr("zakat")} back="/more" />
      <div className="mx-auto w-full max-w-md space-y-6 px-4 pb-28 pt-4 lg:pb-10">
        <Group title={tr("zk_from_shop")}>
          {shopRows
            .filter((x) => x.show)
            .map((x) => (
              <AmountRow
                key={x.k}
                label={x.label}
                minus={x.minus}
                value={shopVal(x.k)}
                onChange={(v) => setEdits((e) => ({ ...e, [x.k]: v }))}
                edited={edits[x.k] !== undefined && edits[x.k] !== plain(fromShop[x.k])}
                onReset={() =>
                  setEdits((e) => {
                    const next = { ...e };
                    delete next[x.k];
                    return next;
                  })
                }
              />
            ))}
        </Group>

        <Group title={tr("zk_also")}>
          {(["bank", "gold", "other"] as const).map((k) => (
            <AmountRow
              key={k}
              label={tr(k === "bank" ? "zk_bank" : k === "gold" ? "zk_gold" : "zk_other")}
              value={extra[k]}
              onChange={(v) => setExtra((e) => ({ ...e, [k]: v }))}
            />
          ))}
        </Group>

        <Group title={tr("zk_nisab")}>
          <div className="space-y-3 p-4">
            <Segmented
              value={by}
              onChange={pickBy}
              options={[
                { value: "silver", label: tr("zk_silver") },
                { value: "gold", label: tr("zk_gold_metal") },
              ]}
            />
            <MoneyInput
              id="zk-rate"
              label={tr(by === "gold" ? "zk_rate_gold" : "zk_rate_silver")}
              value={rate}
              onChange={(v) => {
                setRate(v);
                saveRate(by, v);
              }}
            />
            <p className="text-sm text-muted-foreground">
              {tr(by === "gold" ? "zk_nisab_gold" : "zk_nisab_silver", { tola: by === "gold" ? GOLD_NISAB_TOLA : SILVER_NISAB_TOLA })}
              {r.rateKnown && (
                <>
                  {" = "}
                  <span dir="ltr" className="num font-medium text-foreground">
                    {formatCurrency(r.nisab)}
                  </span>
                </>
              )}
            </p>
          </div>
        </Group>

        <section className="rounded-2xl border border-border bg-card p-5">
          <dl className="space-y-2 text-sm">
            <div className="flex items-center justify-between gap-3">
              <dt className="ur-tight min-w-0 text-muted-foreground">{tr("zk_net")}</dt>
              <dd dir="ltr" className="num shrink-0 font-semibold">
                {formatCurrency(r.net)}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="ur-tight min-w-0 text-muted-foreground">{tr("zk_nisab")}</dt>
              <dd dir="ltr" className="num shrink-0 font-semibold">
                {r.rateKnown ? formatCurrency(r.nisab) : "—"}
              </dd>
            </div>
          </dl>
          <div className="mt-4 border-t border-border pt-4">
            {!r.rateKnown ? (
              <p className="ur-tight font-medium text-muted-foreground">{tr("zk_need_rate")}</p>
            ) : r.above ? (
              <>
                <p className="ur-tight text-sm font-medium text-muted-foreground">{tr("zk_due")}</p>
                <p className="mt-1 text-[2rem] font-bold leading-tight text-primary">
                  <span dir="ltr" className="num break-all">
                    {formatCurrency(r.due)}
                  </span>
                </p>
              </>
            ) : (
              <p className="ur-tight text-lg font-semibold">{tr("zk_below")}</p>
            )}
          </div>
          <p className="ur-tight mt-4 text-xs text-muted-foreground">{tr("zk_aalim")}</p>
        </section>

        {r.rateKnown && (
          <Button block size="lg" variant="secondary" icon={<MessageCircle className="h-5 w-5" />} onClick={share}>
            {tr("share")}
          </Button>
        )}
      </div>
    </>
  );
}
