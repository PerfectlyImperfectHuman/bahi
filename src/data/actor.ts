/**
 * actor.ts — who is using the app right now, and what they may do (Pro staff).
 *
 * The owner may do everything. On a phone in staff mode, the lock screen sets
 * the person whose PIN was entered; the data layer then refuses what their
 * role does not allow (so a button missed in the UI still cannot delete or
 * change anything), and every entry they write carries their id ("by").
 */
import { ValidationError } from "./core";

export type Role = "owner" | "manager" | "cashier";
export interface Actor {
  id: string;
  name: string;
  role: Role;
}
export const OWNER: Actor = { id: "owner", name: "", role: "owner" };

export type Perm =
  /** delete entries, bills, people, items, expenses */
  | "delete"
  /** change an entry after it was written */
  | "edit"
  /** see profit, cost prices and reports */
  | "profit"
  /** add or change items, prices and stock */
  | "items"
  /** expenses and cash taken out of the galla */
  | "cashOut"
  /** cheques */
  | "cheques"
  /** change a price or give a discount on a bill */
  | "billPrice"
  /** shop settings, app level, lock, recycle bin emptying */
  | "settings"
  /** add or change staff */
  | "staff"
  /** backups: restore or import */
  | "backup";

const MANAGER: Perm[] = ["delete", "edit", "profit", "items", "cashOut", "cheques", "billPrice"];
const CASHIER: Perm[] = [];

let actor: Actor = OWNER;
const listeners = new Set<() => void>();

export function getActor(): Actor {
  return actor;
}
export function setActor(a: Actor): void {
  actor = a;
  listeners.forEach((l) => l());
}
export function subscribeActor(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function can(perm: Perm, a: Actor = actor): boolean {
  if (a.role === "owner") return true;
  return (a.role === "manager" ? MANAGER : CASHIER).includes(perm);
}

/** Throws (with a message for the screen) when the current person may not do this. */
export function requirePerm(perm: Perm): void {
  if (!can(perm)) throw new ValidationError(`Not allowed for ${actor.role}`, "err_not_allowed", { name: actor.name });
}

/** The "by" stamp for new records (undefined for the owner). */
export const byStamp = (): string | undefined => (actor.role === "owner" ? undefined : actor.id);
