/**
 * What the internet knows about a barcode, shown inside the item form: the
 * product's photo and name, where its barcode is from, and what other shops
 * sell and buy it for. Also the name suggestions shown while typing.
 */
import { useEffect, useState } from "react";
import { CloudOff, Globe2, Loader2, MapPin, Scale, Search, Store, Undo2 } from "lucide-react";
import { useTr, type TrKey } from "@/lib/tr";
import { useLanguage } from "@/contexts/LanguageContext";
import { gs1CheckDigitOk } from "@/lib/scan";
import { cn, formatCurrency } from "@/lib/utils";
import {
  isInStoreCode,
  isLookupable,
  lookupProduct,
  normalizeCode,
  originOf,
  suggestByName,
  type LookupProgress,
  type NameSuggestion,
  type PriceHint,
  type SourceName,
} from "@/lib/lookup";

export type LookupState = (LookupProgress & { code: string }) | null;

/** Look a barcode up everywhere while `enabled`; results arrive bit by bit. */
export function useLookup(code: string, enabled: boolean): LookupState {
  const [state, setState] = useState<LookupState>(null);
  useEffect(() => {
    const c = normalizeCode(code);
    if (!enabled || !isLookupable(c)) {
      setState(null);
      return;
    }
    const ctrl = new AbortController();
    // A short pause so typing a barcode by hand doesn't start a search per key.
    const t = setTimeout(() => {
      setState({ code: c, info: null, pending: ["seed"], offline: false });
      void lookupProduct(c, {
        signal: ctrl.signal,
        onUpdate: (p) => {
          if (!ctrl.signal.aborted) setState({ ...p, code: c });
        },
      });
    }, 120);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [code, enabled]);
  return state;
}

const SOURCE_KEY: Record<SourceName, TrKey> = {
  saved: "src_saved",
  seed: "src_seed",
  bahi: "src_bahi",
  food: "src_food",
  beauty: "src_beauty",
  pet: "src_pet",
  products: "src_products",
  prices: "src_prices",
};

/** Barcode problems that need no internet to spot. */
export function codeNote(code: string): "scale" | "typo" | null {
  const c = code.trim();
  if (!/^\d+$/.test(c)) return null;
  const n = normalizeCode(c);
  if (isInStoreCode(n)) return "scale";
  if ([8, 13, 14].includes(n.length) && !gs1CheckDigitOk(n)) return "typo";
  return null;
}

export function LookupCard({
  code,
  state,
  filled,
  onUndo,
  showPrices = true,
  willShare,
}: {
  code: string;
  state: LookupState;
  /** Fields that were filled from this result (to offer Undo). */
  filled: number;
  onUndo?: () => void;
  showPrices?: boolean;
  /** This shop shares names: say so when nobody knows the product yet. */
  willShare: boolean;
}) {
  const tr = useTr();
  const { lang } = useLanguage();
  const note = codeNote(code);
  if (note === "scale")
    return (
      <Note icon={<Scale className="h-4 w-4" />} tone="muted">
        {tr("lookup_scale_code")}
      </Note>
    );
  if (note === "typo")
    return (
      <Note icon={<Scale className="h-4 w-4" />} tone="warn">
        {tr("lookup_typo")}
      </Note>
    );
  if (!state) return null;
  const { info, pending, offline } = state;
  const asking = pending.length > 0;
  const origin = originOf(state.code, lang);

  if (!info) {
    if (asking)
      return (
        <Note icon={<Loader2 className="h-4 w-4 animate-spin" />} tone="muted" live>
          {tr("lookup_searching")}
        </Note>
      );
    if (offline)
      return (
        <Note icon={<CloudOff className="h-4 w-4" />} tone="muted" live>
          {tr("lookup_offline")}
        </Note>
      );
    return (
      <Note icon={<Search className="h-4 w-4" />} tone="muted" live>
        {tr("lookup_none")} {willShare && tr("lookup_first_share")}
        {origin && (
          <span className="mt-1 flex items-center gap-1 text-xs">
            <MapPin className="h-3.5 w-3.5" /> {tr("barcode_from", { place: origin })}
          </span>
        )}
      </Note>
    );
  }

  const sub = [info.brand && !info.name.toLowerCase().includes(info.brand.toLowerCase()) ? info.brand : "", info.size].filter(Boolean).join(" · ");
  return (
    <div className="mt-2 overflow-hidden rounded-2xl border border-primary/30 bg-accent/40" aria-live="polite" data-testid="lookup-card">
      <div className="flex gap-3 p-3">
        <ProductThumb name={info.name} image={info.image} size="lg" />
        <div className="min-w-0 flex-1">
          <p dir="auto" className="font-semibold leading-snug rtl:text-right">
            {info.name}
          </p>
          {sub && (
            <p dir="auto" className="truncate text-sm text-muted-foreground">
              {sub}
            </p>
          )}
          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
            {origin && (
              <span className="flex items-center gap-1">
                <MapPin className="h-3.5 w-3.5" /> {tr("barcode_from", { place: origin })}
              </span>
            )}
            {info.shops > 0 && (
              <span className="flex items-center gap-1">
                <Store className="h-3.5 w-3.5" /> {tr("lookup_shops_named", { n: info.shops })}
              </span>
            )}
          </p>
        </div>
      </div>

      {showPrices && (info.sell || info.buy || info.seen) && (
        <dl className="grid gap-px border-t border-primary/20 bg-primary/10 text-sm">
          {info.sell && <PriceRow label={tr("lookup_sell_at")} hint={info.sell} unit={tr("lookup_shops", { n: info.sell.count })} />}
          {info.buy && <PriceRow label={tr("lookup_buy_at")} hint={info.buy} unit={tr("lookup_shops", { n: info.buy.count })} />}
          {info.seen && <PriceRow label={tr("lookup_seen_at")} hint={info.seen} unit={tr("lookup_times", { n: info.seen.count })} />}
        </dl>
      )}

      <div className="flex items-center gap-2 border-t border-primary/20 px-3 py-2 text-xs text-muted-foreground">
        {asking ? <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" /> : <Globe2 className="h-3.5 w-3.5 shrink-0" />}
        <span className="min-w-0 flex-1">
          {tr("lookup_found_in")} {info.sources.map((s) => tr(SOURCE_KEY[s])).join(" · ")}
        </span>
        {filled > 0 && onUndo && (
          <button type="button" onClick={onUndo} className="flex h-9 shrink-0 items-center gap-1 rounded-full px-3 font-medium text-primary hover:bg-primary/10">
            <Undo2 className="h-3.5 w-3.5" /> {tr("lookup_undo")}
          </button>
        )}
      </div>
    </div>
  );
}

function PriceRow({ label, hint, unit }: { label: string; hint: PriceHint; unit: string }) {
  return (
    <div className="flex items-start justify-between gap-3 bg-card/80 px-3 py-2">
      <dt className="pt-0.5 text-muted-foreground">{label}</dt>
      <dd className="text-end">
        <span className="num block font-semibold" dir="ltr">
          {formatCurrency(hint.value)}
        </span>
        <span className="block text-xs text-muted-foreground">
          {hint.count > 1 && hint.low !== hint.high && (
            <>
              <bdi className="num" dir="ltr">
                {formatCurrency(hint.low)}–{formatCurrency(hint.high)}
              </bdi>
              {" · "}
            </>
          )}
          <bdi>{unit}</bdi>
        </span>
      </dd>
    </div>
  );
}

function Note({ icon, tone, children, live }: { icon: React.ReactNode; tone: "muted" | "warn"; children: React.ReactNode; live?: boolean }) {
  return (
    <div
      className={cn("mt-2 flex items-start gap-2 rounded-xl px-3 py-2.5 text-sm", tone === "warn" ? "bg-warning/10 text-warning" : "bg-muted text-muted-foreground")}
      aria-live={live ? "polite" : undefined}
    >
      <span className="mt-0.5 shrink-0">{icon}</span>
      <span className="min-w-0 flex-1">{children}</span>
    </div>
  );
}

/** A product photo, or its first letter when there is none (or it fails to load). */
export function ProductThumb({ name, image, size = "md" }: { name: string; image?: string; size?: "md" | "lg" }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [image]);
  const box = size === "lg" ? "h-16 w-16 rounded-xl" : "h-11 w-11 rounded-lg";
  if (image && !broken)
    return (
      <img
        src={image}
        alt=""
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setBroken(true)}
        className={cn(box, "shrink-0 border border-border bg-white object-contain")}
      />
    );
  const letter = (name.trim()[0] ?? "?").toLocaleUpperCase();
  return (
    <span aria-hidden className={cn(box, "grid shrink-0 place-items-center bg-muted font-semibold text-muted-foreground", size === "lg" ? "text-xl" : "text-base")}>
      {letter}
    </span>
  );
}

/** Products whose name starts like what is being typed (built-in list, then online). */
export function useNameSuggestions(q: string, enabled: boolean): { items: NameSuggestion[]; loading: boolean } {
  const [items, setItems] = useState<NameSuggestion[]>([]);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    const text = q.trim();
    if (!enabled || text.length < 3) {
      setItems([]);
      setLoading(false);
      return;
    }
    const ctrl = new AbortController();
    setLoading(true);
    const t = setTimeout(() => {
      void suggestByName(text, { signal: ctrl.signal })
        .then((r) => {
          if (!ctrl.signal.aborted) setItems(r);
        })
        .finally(() => {
          if (!ctrl.signal.aborted) setLoading(false);
        });
    }, 350);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [q, enabled]);
  return { items, loading };
}

export function NameSuggestions({
  items,
  loading,
  onPick,
}: {
  items: NameSuggestion[];
  loading: boolean;
  onPick: (s: NameSuggestion) => void;
}) {
  const tr = useTr();
  if (!items.length && !loading) return null;
  return (
    <div className="mt-2 overflow-hidden rounded-xl border border-border bg-card" role="listbox" aria-label={tr("name_suggestions")}>
      <p className="flex items-center gap-2 px-3 pt-2 text-xs font-medium text-muted-foreground">
        {tr("name_suggestions")} {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
      </p>
      <ul className="max-h-64 overflow-y-auto py-1">
        {items.map((s) => (
          <li key={s.code}>
            <button
              type="button"
              role="option"
              aria-selected={false}
              onClick={() => onPick(s)}
              className="flex min-h-[3rem] w-full items-center gap-3 px-3 py-1.5 text-start hover:bg-muted active:bg-secondary"
            >
              <ProductThumb name={s.name} image={s.image} />
              <span className="min-w-0 flex-1">
                <span dir="auto" className="block truncate text-sm font-medium rtl:text-right">
                  {s.name}
                </span>
                <span className="num block truncate text-xs text-muted-foreground" dir="ltr">
                  {s.code}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
