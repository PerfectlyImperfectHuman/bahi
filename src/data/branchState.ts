/**
 * branchState.ts — which branch this phone is working at (Pro branches).
 *
 * `null` means branches are not in use: every figure is for the whole shop,
 * exactly as before branches existed. Once the shop has another branch (and
 * is on Pro), the app sets the branch this phone is at, and stock, the galla
 * and the day book show that branch; new entries are stamped with it.
 * Khata balances are always for the whole shop (a customer is one customer).
 */
export const MAIN_BRANCH = "main";

let current: string | null = null;
const listeners = new Set<() => void>();

export function getBranch(): string | null {
  return current;
}
export function setBranch(id: string | null): void {
  if (id === current) return;
  current = id;
  listeners.forEach((l) => l());
}
export function subscribeBranch(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Fields to put on a new entry: nothing on the main branch (old data stays as it was). */
export function branchStamp(): { branchId?: string } {
  return current && current !== MAIN_BRANCH ? { branchId: current } : {};
}

/** The branch a record belongs to. */
export const branchOf = (r: { branchId?: string }): string => r.branchId || MAIN_BRANCH;

/** A filter for records of one branch. */
export const inBranch =
  (b: string) =>
  (r: { branchId?: string }): boolean =>
    branchOf(r) === b;

/** The galla row id of a day at a branch. */
export function dayKey(day: string, branch: string | null = current): string {
  return branch && branch !== MAIN_BRANCH ? `${day}__${branch}` : day;
}

/** The day and branch of a galla row id. */
export function splitDayKey(id: string): { day: string; branch: string } {
  const i = id.indexOf("__");
  return i < 0 ? { day: id, branch: MAIN_BRANCH } : { day: id.slice(0, i), branch: id.slice(i + 2) };
}
