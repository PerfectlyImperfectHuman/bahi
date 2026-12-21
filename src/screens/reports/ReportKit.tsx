/**
 * Small pieces the report tabs are built from: a card, a figure, a sum line,
 * ranked bars and two column charts. One brand colour; the number is always
 * written out next to any bar, so nothing has to be read off a chart.
 */
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import { useTr } from "@/lib/tr";
import { cn, formatCurrency, parseLocalDate } from "@/lib/utils";
import { Money } from "@/ui/Money";
import type { Bucket } from "./compute";

export function Card({ title, right, note, children, label }: { title: ReactNode; right?: ReactNode; note?: ReactNode; children: ReactNode; label?: string }) {
  return (
    <section className="rounded-2xl border border-border bg-card p-4" aria-label={label}>
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h2 className="min-w-0 font-semibold">{title}</h2>
        {right}
      </div>
      {children}
      {note && <p className="mt-3 text-xs text-muted-foreground">{note}</p>}
    </section>
  );
}

/** "Right now" badge for cards that do not follow the period. */
export function NowBadge() {
  const tr = useTr();
  return <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">{tr("rp_right_now")}</span>;
}

export function Figure({
  label,
  value,
  tone = "plain",
  sub,
  money = true,
}: {
  label: string;
  value: number;
  tone?: "gave" | "got" | "plain";
  sub?: ReactNode;
  money?: boolean;
}) {
  return (
    <div className="min-w-0">
      <p className="truncate text-sm text-muted-foreground">{label}</p>
      {money ? (
        <Money value={value} tone={value ? tone : "muted"} className="mt-0.5 block text-xl font-bold" />
      ) : (
        <p className="num mt-0.5 text-xl font-bold">{value.toLocaleString("en-PK")}</p>
      )}
      {sub && <p className="mt-0.5 text-xs text-muted-foreground">{sub}</p>}
    </div>
  );
}

export function Line({ label, value, sign, muted, strong, tone }: { label: ReactNode; value: number; sign?: "+" | "−" | "="; muted?: boolean; strong?: boolean; tone?: "got" | "gave" }) {
  return (
    <div className={cn("flex items-center justify-between gap-3", muted && "text-muted-foreground", strong && "border-t border-border pt-2 font-semibold")}>
      <dt className="min-w-0">
        {sign ? `${sign} ` : ""}
        {label}
      </dt>
      <dd className="shrink-0">
        <Money value={value} tone={tone} />
      </dd>
    </div>
  );
}

export interface BarRow {
  key: string;
  name: string;
  value: number;
  sub?: ReactNode;
  /** Shown instead of the money (e.g. a quantity). */
  shown?: ReactNode;
  to?: string;
  tone?: "gave" | "got";
}

/** Ranked rows with a thin bar for size; the number is always written out. */
export function BarList({ rows, limit }: { rows: BarRow[]; limit?: number }) {
  const tr = useTr();
  const [all, setAll] = useState(false);
  const max = Math.max(...rows.map((r) => Math.abs(r.value)), 0);
  const shown = limit && !all ? rows.slice(0, limit) : rows;
  return (
    <>
      <ul className="space-y-3">
        {shown.map((r) => {
          const body = (
            <>
              <div className="flex items-baseline justify-between gap-3">
                <span dir="auto" className="min-w-0 truncate font-medium rtl:text-right">
                  {r.name}
                </span>
                <span className="flex shrink-0 items-center gap-1">
                  {r.shown ?? <Money value={r.value} tone={r.tone} className="font-semibold" />}
                  {r.to && <ChevronRight className="h-4 w-4 text-muted-foreground rtl:rotate-180" aria-hidden />}
                </span>
              </div>
              {r.sub && <p className="text-xs text-muted-foreground">{r.sub}</p>}
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
                <div
                  className={cn("h-full rounded-full", r.value < 0 ? "bg-destructive" : "bg-primary")}
                  style={{ width: `${max > 0 ? Math.max(2, (Math.abs(r.value) / max) * 100) : 0}%` }}
                />
              </div>
            </>
          );
          return (
            <li key={r.key}>
              {r.to ? (
                <Link to={r.to} className="-mx-2 block rounded-lg px-2 py-1 hover:bg-muted/50">
                  {body}
                </Link>
              ) : (
                body
              )}
            </li>
          );
        })}
      </ul>
      {limit && rows.length > limit && (
        <button type="button" onClick={() => setAll(!all)} className="mt-3 h-10 w-full rounded-xl bg-muted/60 text-sm font-medium hover:bg-muted">
          {all ? tr("rp_show_less") : tr("rp_show_all", { n: rows.length })}
        </button>
      )}
    </>
  );
}

/**
 * Columns with a caption that names the best one, or the tapped one. Time
 * runs left to right in both languages, as on every calendar.
 */
export function Columns({
  cols,
  best,
  ticks,
  height = "h-28",
}: {
  cols: { key: string; label: string; long: string; value: number }[];
  /** Caption when nothing is tapped. */
  best: ReactNode;
  /** Which labels to print under the columns (all when omitted). */
  ticks?: string[];
  height?: string;
}) {
  const [sel, setSel] = useState<string | null>(null);
  const max = Math.max(...cols.map((c) => c.value), 0);
  const shown = cols.find((c) => c.key === sel) ?? null;
  const tickSet = ticks ? new Set(ticks) : null;
  return (
    <div>
      <p className="mb-2 min-h-5 text-sm text-muted-foreground" aria-live="polite">
        {shown ? (
          <>
            {shown.long} · <Money value={shown.value} className="font-semibold text-foreground" />
          </>
        ) : (
          best
        )}
      </p>
      <div dir="ltr">
        <div className={cn("relative flex items-end gap-0.5 border-b border-border", height)} onMouseLeave={() => setSel(null)}>
          {cols.map((c) => {
            const h = max > 0 ? Math.max((c.value / max) * 100, c.value > 0 ? 3 : 0) : 0;
            const active = sel === c.key;
            return (
              <button
                key={c.key}
                type="button"
                onClick={() => setSel(active ? null : c.key)}
                onMouseEnter={() => setSel(c.key)}
                aria-label={`${c.long}: ${formatCurrency(c.value)}`}
                aria-pressed={active}
                className="flex h-full min-w-0 flex-1 items-end justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
              >
                <span
                  className={cn(
                    "block w-full max-w-7 rounded-t transition-colors",
                    c.value <= 0 ? "h-0.5 bg-border" : c.value === max && !sel ? "bg-primary" : sel && !active ? "bg-primary/35" : "bg-primary/70",
                    active && "bg-primary",
                  )}
                  style={c.value <= 0 ? undefined : { height: `${h}%` }}
                />
              </button>
            );
          })}
        </div>
        {tickSet ? (
          // A few labels, each under its own column; the first and last stay inside the card.
          <div className="relative mt-1.5 h-4 text-[0.6875rem] text-muted-foreground" aria-hidden>
            {cols.map((c, i) =>
              tickSet.has(c.key) ? (
                <span
                  key={c.key}
                  className="absolute top-0 whitespace-nowrap"
                  style={
                    i === 0
                      ? { left: 0 }
                      : i === cols.length - 1
                        ? { right: 0 }
                        : { left: `${((i + 0.5) / cols.length) * 100}%`, transform: "translateX(-50%)" }
                  }
                >
                  {c.label}
                </span>
              ) : null,
            )}
          </div>
        ) : (
          <div className="mt-1.5 flex gap-0.5 text-[0.6875rem] text-muted-foreground" aria-hidden>
            {cols.map((c) => (
              <span key={c.key} className="min-w-0 flex-1 truncate text-center">
                {c.label}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** Sales per day or per month. */
export function SalesChart({ unit, buckets, lang }: { unit: "day" | "month"; buckets: Bucket[]; lang: "en" | "ur" }) {
  const tr = useTr();
  const locale = lang === "ur" ? "ur-PK" : "en-PK";
  const name = (key: string, long = false) => {
    const d = parseLocalDate(unit === "day" ? key : `${key}-01`);
    return unit === "day"
      ? d.toLocaleDateString(locale, long ? { weekday: "short", day: "numeric", month: "short" } : { day: "numeric", month: "short" })
      : d.toLocaleDateString(locale, long ? { month: "long", year: "numeric" } : { month: "short" });
  };
  const best = buckets.reduce<Bucket | null>((a, b) => (b.value > (a?.value ?? 0) ? b : a), null);
  const ticks =
    buckets.length > 7 ? [buckets[0], buckets[Math.floor((buckets.length - 1) / 2)], buckets[buckets.length - 1]].map((b) => b.key) : undefined;
  return (
    <Columns
      height="h-36"
      cols={buckets.map((b) => ({ key: b.key, label: name(b.key), long: name(b.key, true), value: b.value }))}
      ticks={ticks}
      best={
        best ? (
          <>
            {tr(unit === "day" ? "rp_best_day" : "rp_best_month", { date: name(best.key, true) })} ·{" "}
            <Money value={best.value} className="font-semibold text-foreground" />
          </>
        ) : null
      }
    />
  );
}

/** Whole-number percent, or null when there is nothing to divide by. */
export const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : null);
