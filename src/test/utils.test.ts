import { describe, it, expect } from "vitest";
import { needsUpdate, SYNC_PROTOCOL } from "@/lib/appVersion";
import {
  parseAmount,
  parseNonNegative,
  roundMoney,
  sumMoney,
  toLocalDateInput,
  parseLocalDate,
  dateInputToISO,
  addDaysLocal,
  addMonthsClamped,
  toIntlPhone,
  formatCurrency,
} from "@/lib/utils";

describe("money helpers", () => {
  it("rounds floating-point noise away", () => {
    expect(roundMoney(0.1 + 0.2)).toBe(0.3);
    expect(roundMoney(1.005)).toBe(1.01);
    expect(roundMoney(-1.005)).toBe(-1.01);
    expect(roundMoney(NaN)).toBe(0);
  });

  it("sums without drift", () => {
    expect(sumMoney([0.1, 0.2, 0.3])).toBe(0.6);
    expect(sumMoney(Array(1000).fill(0.1))).toBe(100);
  });

  it("parses user amounts strictly", () => {
    expect(parseAmount("1,500")).toBe(1500);
    expect(parseAmount(" 200.50 ")).toBe(200.5);
    expect(parseAmount("0")).toBeNull();
    expect(parseAmount("-5")).toBeNull();
    expect(parseAmount("abc")).toBeNull();
    expect(parseAmount("1e5")).toBeNull();
    expect(parseAmount("")).toBeNull();
    expect(parseAmount("99999999999")).toBeNull();
    expect(parseNonNegative("")).toBe(0);
    expect(parseNonNegative("0")).toBe(0);
    expect(parseNonNegative("-1")).toBeNull();
  });

  it("formats currency", () => {
    expect(formatCurrency(1500)).toBe("Rs. 1,500");
    expect(formatCurrency(-20, "PKR")).toBe("PKR 20");
  });
});

describe("local date helpers", () => {
  it("parses YYYY-MM-DD as LOCAL midnight (not UTC)", () => {
    const d = parseLocalDate("2025-03-09");
    expect(d.getFullYear()).toBe(2025);
    expect(d.getMonth()).toBe(2);
    expect(d.getDate()).toBe(9);
    expect(d.getHours()).toBe(0);
    expect(toLocalDateInput(d)).toBe("2025-03-09");
  });

  it("keeps the picked calendar day when converting to ISO", () => {
    const now = new Date(2025, 0, 15, 1, 30); // 01:30 local — UTC would be the previous day in PK
    const iso = dateInputToISO("2025-01-15", now);
    expect(toLocalDateInput(new Date(iso))).toBe("2025-01-15");
    expect(new Date(iso).getHours()).toBe(1);
  });

  it("shifts days across month ends", () => {
    expect(addDaysLocal("2025-01-31", 1)).toBe("2025-02-01");
    expect(addDaysLocal("2025-03-01", -1)).toBe("2025-02-28");
  });

  it("clamps month arithmetic to month end", () => {
    const jan31 = new Date(2025, 0, 31);
    expect(toLocalDateInput(addMonthsClamped(jan31, 1))).toBe("2025-02-28");
    expect(toLocalDateInput(addMonthsClamped(jan31, 2))).toBe("2025-03-31");
    expect(toLocalDateInput(addMonthsClamped(new Date(2024, 0, 31), 1))).toBe("2024-02-29");
  });
});

describe("phone helpers", () => {
  it("converts Pakistani numbers for WhatsApp", () => {
    expect(toIntlPhone("0300-1234567")).toBe("923001234567");
    expect(toIntlPhone("+92 300 1234567")).toBe("923001234567");
    expect(toIntlPhone("00923001234567")).toBe("923001234567");
    expect(toIntlPhone("03001234567")).toBe("923001234567");
    expect(toIntlPhone("3001234567")).toBe("923001234567");
    expect(toIntlPhone("+92 0300 1234567")).toBe("923001234567");
    expect(toIntlPhone("۰۳۰۰۱۲۳۴۵۶۷")).toBe("923001234567");
    expect(toIntlPhone("00971501234567")).toBe("971501234567");
    expect(toIntlPhone("+971 50 123 4567")).toBe("971501234567");
    expect(toIntlPhone("0300-1234567 / 0321-7654321")).toBe("923001234567");
    expect(toIntlPhone("042-35761234")).toBe("924235761234");
    expect(toIntlPhone("")).toBeNull();
    expect(toIntlPhone("12")).toBeNull();
  });
});

describe("minimum app version gate", () => {
  it("blocks only when the cloud asks for a newer protocol", () => {
    expect(needsUpdate(undefined)).toBe(false);
    expect(needsUpdate({})).toBe(false);
    expect(needsUpdate({ minProtocol: SYNC_PROTOCOL })).toBe(false);
    expect(needsUpdate({ minProtocol: SYNC_PROTOCOL + 1 })).toBe(true);
    expect(needsUpdate({ minProtocol: "abc" as unknown as number })).toBe(false);
  });
});

describe("password-locked backups", () => {
  it("round-trips, rejects a wrong password and is detected", async () => {
    const { encryptBackup, decryptBackup, isEncryptedBackup, WrongPasswordError } = await import("@/lib/backupCrypto");
    const json = JSON.stringify({ customers: [{ id: "1", name: "Ali — علی" }] });
    const locked = await encryptBackup(json, "secret123");
    expect(locked).not.toContain("Ali");
    expect(isEncryptedBackup(locked)).toBe(true);
    expect(isEncryptedBackup(json)).toBe(false);
    expect(await decryptBackup(locked, "secret123")).toBe(json);
    await expect(decryptBackup(locked, "wrong-pass")).rejects.toBeInstanceOf(WrongPasswordError);
    await expect(encryptBackup(json, "123")).rejects.toThrow();
  }, 20_000);
});
