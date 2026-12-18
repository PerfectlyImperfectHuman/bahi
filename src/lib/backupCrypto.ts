/**
 * Password-locked backup files.
 *
 * A backup file holds every customer's name, phone and balance, and shop
 * owners often send it to themselves on WhatsApp. With a password the file is
 * encrypted (AES-256-GCM, key from PBKDF2-SHA256 with 600,000 rounds and a
 * random salt), so a leaked or forwarded file shows nothing.
 *
 * File format (JSON):
 *   { "bahiEncrypted": 1, "kdf": "PBKDF2-SHA256", "iter": 600000,
 *     "salt": base64, "iv": base64, "data": base64 }
 * The password is never stored anywhere. A forgotten password cannot be
 * recovered — the UI says so before encrypting.
 */

const FORMAT = 1;
const ITERATIONS = 600_000;
export const MIN_BACKUP_PASSWORD = 6;

interface EncryptedFile {
  bahiEncrypted: number;
  kdf: string;
  iter: number;
  salt: string;
  iv: string;
  data: string;
}

export class WrongPasswordError extends Error {
  constructor() {
    super("Wrong password, or the file is damaged");
    this.name = "WrongPasswordError";
  }
}

/** The file was locked by a newer Bahi version than this one. */
export class NewerBackupError extends Error {
  constructor() {
    super("This backup was made by a newer Bahi version — update the app");
    this.name = "NewerBackupError";
  }
}

function toB64(bytes: Uint8Array): string {
  let s = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) s += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(s);
}

function fromB64(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

async function deriveKey(password: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, [
    "deriveKey",
  ]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/** True when `text` looks like a password-locked Bahi backup. */
export function isEncryptedBackup(text: string): boolean {
  if (!text.trimStart().startsWith("{")) return false;
  try {
    const o = JSON.parse(text) as Partial<EncryptedFile>;
    return typeof o.bahiEncrypted === "number" && typeof o.data === "string";
  } catch {
    return false;
  }
}

export async function encryptBackup(json: string, password: string): Promise<string> {
  if (password.length < MIN_BACKUP_PASSWORD) throw new Error(`Password must be at least ${MIN_BACKUP_PASSWORD} characters`);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt, ITERATIONS);
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv as BufferSource }, key, new TextEncoder().encode(json)),
  );
  const file: EncryptedFile = {
    bahiEncrypted: FORMAT,
    kdf: "PBKDF2-SHA256",
    iter: ITERATIONS,
    salt: toB64(salt),
    iv: toB64(iv),
    data: toB64(cipher),
  };
  return JSON.stringify(file);
}

export async function decryptBackup(text: string, password: string): Promise<string> {
  let file: EncryptedFile;
  try {
    file = JSON.parse(text) as EncryptedFile;
  } catch {
    throw new WrongPasswordError();
  }
  if (file.bahiEncrypted !== FORMAT || file.kdf !== "PBKDF2-SHA256") {
    throw new NewerBackupError();
  }
  // Bound the work a crafted file can demand from the phone.
  const iter = Number(file.iter);
  if (!Number.isInteger(iter) || iter < 100_000 || iter > 5_000_000) throw new WrongPasswordError();
  try {
    const key = await deriveKey(password, fromB64(file.salt), iter);
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: fromB64(file.iv) as BufferSource },
      key,
      fromB64(file.data) as BufferSource,
    );
    return new TextDecoder().decode(plain);
  } catch {
    throw new WrongPasswordError();
  }
}
