/**
 * staff.ts — Pro: people who work in the shop, each with a role and a PIN.
 *
 * PINs are stored only as PBKDF2-SHA256 hashes with their own random salt
 * (staff records sync to the shop's other phones). Two people can never have
 * the same PIN, and no staff PIN may equal the owner's app-lock PIN, so a PIN
 * always says exactly who is using the app.
 */
import type { Staff } from "@/types";
import { db } from "./schema";
import { addTrash, asRec, nowIso, putRecord, deleteRecord, requireName, ValidationError, writeTx } from "./core";
import { requirePerm, type Actor } from "./actor";

const ITER = 60_000;
const hex = (b: ArrayBuffer | Uint8Array) => Array.from(b instanceof Uint8Array ? b : new Uint8Array(b), (x) => x.toString(16).padStart(2, "0")).join("");

export async function hashPin(pin: string, saltHex: string): Promise<string> {
  const salt = new Uint8Array(saltHex.match(/../g)!.map((h) => parseInt(h, 16)));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: ITER }, key, 256);
  return hex(bits);
}

const newSalt = () => hex(crypto.getRandomValues(new Uint8Array(16)));
const validPin = (pin: string) => /^\d{4}$/.test(pin);

async function pinTaken(pin: string, exceptId?: string): Promise<boolean> {
  const s = await db.settings.get("default");
  if (s?.pinCode && s.pinCode === pin) return true;
  for (const m of await db.staff.toArray()) {
    if (m.id === exceptId || !m.pinHash || !m.pinSalt) continue;
    if ((await hashPin(pin, m.pinSalt)) === m.pinHash) return true;
  }
  return false;
}

export async function addStaff(input: { name: string; role: Staff["role"]; pin: string }): Promise<Staff> {
  requirePerm("staff");
  const name = requireName(input.name);
  if (!validPin(input.pin)) throw new ValidationError("PIN must be 4 digits", "err_pin_4");
  if (await pinTaken(input.pin)) throw new ValidationError("PIN already used", "err_pin_taken");
  const pinSalt = newSalt();
  const now = nowIso();
  const m: Staff = {
    id: crypto.randomUUID(),
    name,
    role: input.role === "manager" ? "manager" : "cashier",
    pinSalt,
    pinHash: await hashPin(input.pin, pinSalt),
    isActive: true,
    createdAt: now,
    updatedAt: now,
  };
  await writeTx(["staff"], async () => putRecord("staff", asRec(m)));
  return m;
}

export async function updateStaff(id: string, patch: { name?: string; role?: Staff["role"]; pin?: string; isActive?: boolean }): Promise<void> {
  requirePerm("staff");
  const cur = await db.staff.get(id);
  if (!cur) throw new ValidationError("Not found", "err_not_found");
  const next: Staff = { ...cur, updatedAt: nowIso() };
  if (patch.name !== undefined) next.name = requireName(patch.name);
  if (patch.role) next.role = patch.role === "manager" ? "manager" : "cashier";
  if (patch.isActive !== undefined) next.isActive = patch.isActive;
  if (patch.pin !== undefined) {
    if (!validPin(patch.pin)) throw new ValidationError("PIN must be 4 digits", "err_pin_4");
    if (await pinTaken(patch.pin, id)) throw new ValidationError("PIN already used", "err_pin_taken");
    next.pinSalt = newSalt();
    next.pinHash = await hashPin(patch.pin, next.pinSalt);
  }
  await writeTx(["staff"], async () => putRecord("staff", asRec(next)));
}

export async function deleteStaff(id: string): Promise<void> {
  requirePerm("staff");
  await writeTx(["staff", "trash"], async () => {
    const m = await db.staff.get(id);
    if (!m) return;
    await addTrash("staff", m.name, [{ table: "staff", data: asRec(m) }]);
    await deleteRecord("staff", id);
  });
}

/** Who has this PIN (active staff only); null when nobody. */
export async function staffByPin(pin: string): Promise<Actor | null> {
  if (!validPin(pin)) return null;
  for (const m of await db.staff.toArray()) {
    if (!m.isActive || !m.pinHash || !m.pinSalt) continue;
    if ((await hashPin(pin, m.pinSalt)) === m.pinHash) return { id: m.id, name: m.name, role: m.role };
  }
  return null;
}
