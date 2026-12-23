/**
 * committees.ts — committees (BC) the shopkeeper runs.
 *
 * Every member pays the same amount each month; each month one member, in the
 * order fixed at the start, gets the whole pot. A committee of N members runs
 * N months. Month 0 is the start month. The record keeps who paid which month
 * and when each month's pot was handed over.
 */
import type { Committee, CommitteeMember } from "@/types";
import { db } from "./schema";
import { addTrash, asRec, deleteRecord, nowIso, putRecord, requireAmount, requireName, ValidationError, writeTx } from "./core";
import { requirePerm } from "./actor";
import { COMMITTEE_MAX_MEMBERS } from "./sanitize";
import { roundMoney } from "@/lib/utils";

export { COMMITTEE_MAX_MEMBERS };

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const PERM = "cashOut" as const;

// ── Pure helpers ────────────────────────────────────────────────────────────

const monthNo = (ym: string) => Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1;

/** Months from `startMonth` to `today` (YYYY-MM or YYYY-MM-DD). Negative before it starts. */
export function monthIndex(startMonth: string, today: string): number {
  return monthNo(today.slice(0, 7)) - monthNo(startMonth);
}

/** "YYYY-MM" of month `k` of a committee. */
export function monthOf(startMonth: string, k: number): string {
  const n = monthNo(startMonth) + k;
  return `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, "0")}`;
}

/** The month to show: this month while it runs (first or last month before / after). */
export function currentMonth(c: Pick<Committee, "startMonth" | "members">, today: string): number {
  return Math.min(Math.max(monthIndex(c.startMonth, today), 0), c.members.length - 1);
}

export type CommitteeStage = "upcoming" | "running" | "finished";
export function stageOf(c: Pick<Committee, "startMonth" | "members">, today: string): CommitteeStage {
  const k = monthIndex(c.startMonth, today);
  return k < 0 ? "upcoming" : k >= c.members.length ? "finished" : "running";
}

/** The whole pot one member gets: amount × members. */
export function potOf(c: Pick<Committee, "amount" | "members">): number {
  return roundMoney(c.amount * c.members.length);
}

/** Whose turn month `k` is. */
export function turnOf(c: Pick<Committee, "members">, k: number): CommitteeMember | null {
  return c.members[k] ?? null;
}

export function paidIds(c: Pick<Committee, "paid">, k: number): Set<string> {
  return new Set(c.paid[String(k)] ?? []);
}

/** Members who have not paid month `k`, in turn order. */
export function unpaidIn(c: Pick<Committee, "paid" | "members">, k: number): CommitteeMember[] {
  const paid = paidIds(c, k);
  return c.members.filter((m) => !paid.has(m.id));
}

/** Months before `k` that still have someone unpaid or the pot not handed over. */
export function openPastMonths(c: Pick<Committee, "paid" | "members" | "given">, k: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < Math.min(k, c.members.length); i++) if (unpaidIn(c, i).length > 0 || !c.given[String(i)]) out.push(i);
  return out;
}

/** A fair random order (crypto random, Fisher–Yates). */
export function drawOrder<T>(list: readonly T[]): T[] {
  const out = list.slice();
  const r = new Uint32Array(1);
  for (let i = out.length - 1; i > 0; i--) {
    // Rejection sampling so every order is equally likely.
    const lim = Math.floor(0x1_0000_0000 / (i + 1)) * (i + 1);
    let x: number;
    do {
      crypto.getRandomValues(r);
      x = r[0];
    } while (x >= lim);
    const j = x % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// ── Writes ──────────────────────────────────────────────────────────────────

const newMemberId = () => `m_${crypto.randomUUID().replace(/-/g, "").slice(0, 10)}`;

export interface MemberInput {
  id?: string;
  name: string;
  phone?: string;
}

function cleanMembers(list: MemberInput[]): CommitteeMember[] {
  const out: CommitteeMember[] = [];
  const seen = new Set<string>();
  for (const m of list) {
    const name = m.name.trim().slice(0, 80);
    if (!name) continue;
    let id = m.id && /^[A-Za-z0-9_-]{1,40}$/.test(m.id) && !seen.has(m.id) ? m.id : newMemberId();
    while (seen.has(id)) id = newMemberId();
    seen.add(id);
    const phone = (m.phone ?? "").trim().slice(0, 30);
    out.push(phone ? { id, name, phone } : { id, name });
  }
  if (out.length < 2) throw new ValidationError("A committee needs at least 2 members", "cm_err_members");
  if (out.length > COMMITTEE_MAX_MEMBERS) throw new ValidationError("Too many members", "cm_err_members_max", { n: COMMITTEE_MAX_MEMBERS });
  return out;
}

function requireMonth(m: string): string {
  if (!MONTH_RE.test(m)) throw new ValidationError("Bad start month", "cm_err_month");
  return m;
}

/** Drop paid / given marks that point at members or months that no longer exist. */
function prune(c: Committee): Committee {
  const ids = new Set(c.members.map((m) => m.id));
  const n = c.members.length;
  const paid: Record<string, string[]> = {};
  for (const [k, list] of Object.entries(c.paid)) {
    const keep = list.filter((x) => ids.has(x));
    if (Number(k) < n && keep.length) paid[k] = keep;
  }
  const given: Record<string, string> = {};
  for (const [k, d] of Object.entries(c.given)) if (Number(k) < n) given[k] = d;
  let paidAt: Record<string, string> | undefined;
  for (const [k, d] of Object.entries(c.paidAt ?? {})) {
    const [month, member] = k.split(":");
    if (Number(month) < n && ids.has(member) && paid[month]?.includes(member)) (paidAt ??= {})[k] = d;
  }
  return { ...c, paid, given, paidAt };
}

export async function addCommittee(input: { name: string; amount: number; startMonth: string; members: MemberInput[]; notes?: string }): Promise<Committee> {
  requirePerm(PERM);
  const now = nowIso();
  const c: Committee = {
    id: `c_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`,
    name: requireName(input.name).slice(0, 80),
    amount: requireAmount(input.amount),
    startMonth: requireMonth(input.startMonth),
    members: cleanMembers(input.members),
    paid: {},
    given: {},
    notes: (input.notes ?? "").trim().slice(0, 500) || undefined,
    isActive: true,
    createdAt: now,
    updatedAt: now,
  };
  await writeTx(["committees"], async () => putRecord("committees", asRec(c)));
  return c;
}

async function change(id: string, fn: (c: Committee) => Committee): Promise<void> {
  requirePerm(PERM);
  await writeTx(["committees"], async () => {
    const cur = await db.committees.get(id);
    if (!cur) throw new ValidationError("Committee not found", "err_not_found");
    await putRecord("committees", asRec(prune({ ...fn(cur), updatedAt: nowIso() })));
  });
}

export async function updateCommittee(
  id: string,
  u: { name?: string; amount?: number; startMonth?: string; members?: MemberInput[]; notes?: string; isActive?: boolean },
): Promise<void> {
  const name = u.name !== undefined ? requireName(u.name).slice(0, 80) : undefined;
  const amount = u.amount !== undefined ? requireAmount(u.amount) : undefined;
  const startMonth = u.startMonth !== undefined ? requireMonth(u.startMonth) : undefined;
  const members = u.members !== undefined ? cleanMembers(u.members) : undefined;
  await change(id, (c) => ({
    ...c,
    ...(name !== undefined ? { name } : {}),
    ...(amount !== undefined ? { amount } : {}),
    ...(startMonth !== undefined ? { startMonth } : {}),
    ...(members !== undefined ? { members } : {}),
    ...(u.notes !== undefined ? { notes: u.notes.trim().slice(0, 500) || undefined } : {}),
    ...(u.isActive !== undefined ? { isActive: u.isActive } : {}),
  }));
}

/** Mark one member paid (on `day`, YYYY-MM-DD) or unpaid for month `k`. */
export async function setCommitteePaid(id: string, k: number, memberId: string, paid: boolean, day: string): Promise<void> {
  await change(id, (c) => {
    if (!Number.isInteger(k) || k < 0 || k >= c.members.length) throw new ValidationError("Bad month", "err_not_found");
    if (!c.members.some((m) => m.id === memberId)) throw new ValidationError("Member not found", "err_not_found");
    const key = String(k);
    const list = (c.paid[key] ?? []).filter((x) => x !== memberId);
    const paidAt = { ...(c.paidAt ?? {}) };
    delete paidAt[`${key}:${memberId}`];
    if (paid) {
      list.push(memberId);
      if (/^\d{4}-\d{2}-\d{2}$/.test(day)) paidAt[`${key}:${memberId}`] = day;
    }
    return { ...c, paid: { ...c.paid, [key]: list }, paidAt };
  });
}

/** Mark month `k`'s pot as handed over (now), or take that back (null). */
export async function setCommitteeGiven(id: string, k: number, at: string | null): Promise<void> {
  await change(id, (c) => {
    if (!Number.isInteger(k) || k < 0 || k >= c.members.length) throw new ValidationError("Bad month", "err_not_found");
    const given = { ...c.given };
    if (at) given[String(k)] = at;
    else delete given[String(k)];
    return { ...c, given };
  });
}

/** Delete a committee (to the recycle bin). */
export async function deleteCommittee(id: string): Promise<void> {
  requirePerm(PERM);
  await writeTx(["committees", "trash"], async () => {
    const c = await db.committees.get(id);
    if (!c) return;
    await addTrash("committee", c.name, [{ table: "committees", data: asRec(c) }]);
    await deleteRecord("committees", id);
  });
}
