/**
 * Minimum app version gate.
 *
 * Bump SYNC_PROTOCOL whenever a change makes older apps write data the new
 * app would read wrongly. Then set `minProtocol` in the Firestore doc
 * config/app to the new number: older apps stop syncing (their changes wait
 * safely in the outbox) and show "please update" until they are updated.
 */
// 3: "return" entries (older apps would drop them and show wrong balances/stock).
// 4: galla cash moves and the carried-over galla (older apps would show a different galla).
// 5: Pro tools — packs (cartons) on bill lines, batches/IMEI, staff, branches
//    (older apps would drop the pack size and count stock wrong).
export const SYNC_PROTOCOL = 5;

/** Shape of the Firestore doc config/app (publicly readable, admin-written). */
export interface AppConfig {
  minProtocol?: number;
  updateMessage?: string;
}

/** True when the cloud requires a newer app than this one. */
export function needsUpdate(cfg: AppConfig | undefined, protocol = SYNC_PROTOCOL): boolean {
  const min = Number(cfg?.minProtocol);
  return Number.isFinite(min) && min > protocol;
}
