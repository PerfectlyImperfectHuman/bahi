/**
 * forecast.ts — how much of an item sells per day, and how sure we are.
 * Pure maths, no database.
 *
 * Methods (standard in retail inventory):
 *  - Days the item was out of stock are left out: zero sales on an empty
 *    shelf say nothing about demand ("censored" days). Stock at the start
 *    of each day is rebuilt backwards from today's stock and each day's
 *    movement.
 *  - Recent days count more: an exponentially weighted mean with a 14-day
 *    half-life, so a rise or fall in the last weeks shows quickly.
 *  - Items that sell only now and then ("slow movers") use Croston's method
 *    with the Syntetos–Boylan correction (SBA): average size of a sale
 *    divided by the average gap between sales, × (1 − α/2).
 *  - Safety stock = z · σ · √L (z = 1.65 for 95% of order cycles without
 *    running out, σ = spread of daily sales, L = days for an order to arrive).
 */

export interface Demand {
  /** Expected sales per day. */
  rate: number;
  /** Spread (standard deviation) of daily sales. */
  sd: number;
  /** Sold on fewer than a third of in-stock days: Croston/SBA was used. */
  slow: boolean;
  /** In-stock days the estimate rests on. */
  days: number;
}

const HALF_LIFE = 14;
const ALPHA = 0.15;

/**
 * sales[i], start[i]: units sold on day i and stock at the start of day i,
 * oldest first. start[i] === null when stock was not counted (always "in stock").
 */
export function estimateDemand(sales: number[], start: (number | null)[]): Demand {
  const n = sales.length;
  const days: { q: number; age: number }[] = [];
  for (let i = 0; i < n; i++) {
    const s = start[i];
    // Out of stock all day and nothing sold: no information about demand.
    if (s !== null && s !== undefined && s <= 0 && sales[i] <= 0) continue;
    days.push({ q: Math.max(0, sales[i]), age: n - 1 - i });
  }
  if (!days.length) return { rate: 0, sd: 0, slow: false, days: 0 };
  const sellingDays = days.filter((d) => d.q > 0).length;
  if (!sellingDays) return { rate: 0, sd: 0, slow: false, days: days.length };

  // Exponentially weighted mean and spread.
  let w = 0;
  let sum = 0;
  for (const d of days) {
    const k = Math.pow(0.5, d.age / HALF_LIFE);
    w += k;
    sum += k * d.q;
  }
  const mean = sum / w;
  let v = 0;
  for (const d of days) v += Math.pow(0.5, d.age / HALF_LIFE) * (d.q - mean) ** 2;
  const sd = Math.sqrt(v / w);

  const slow = sellingDays / days.length < 1 / 3;
  if (!slow) return { rate: mean, sd, slow, days: days.length };

  // Croston / SBA over the in-stock days, oldest first, started from the
  // plain averages (average sale size, average gap between sales).
  const nonZero = days.filter((d) => d.q > 0);
  let size = nonZero.reduce((a, d) => a + d.q, 0) / nonZero.length;
  let gap = days.length / nonZero.length;
  let since = 0;
  for (const d of days) {
    since++;
    if (d.q <= 0) continue;
    size += ALPHA * (d.q - size);
    gap += ALPHA * (since - gap);
    since = 0;
  }
  const rate = gap > 0 ? (1 - ALPHA / 2) * (size / gap) : mean;
  return { rate, sd, slow, days: days.length };
}

/** Safety stock for a service level (default 95%) and a lead time in days. */
export function safetyStock(sd: number, leadDays: number, z = 1.65): number {
  return z * sd * Math.sqrt(Math.max(1, leadDays));
}

/** The middle value (for lead times: one late delivery should not set the rule). */
export function median(xs: number[]): number {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
