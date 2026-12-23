import { beforeEach, describe, expect, it, vi } from "vitest";

// A fake Android phone: files in Documents, an optional permission, and
// files left by an earlier install that can't be replaced.
const h = vi.hoisted(() => ({
  files: new Map<string, string>(),
  foreign: new Set<string>(),
  permission: "granted" as "granted" | "denied" | "prompt",
  native: true,
  requested: 0,
}));
vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: () => h.native, getPlatform: () => (h.native ? "android" : "web") },
  registerPlugin: () => ({}),
}));
vi.mock("@capacitor/filesystem", () => ({
  Directory: { Documents: "DOCUMENTS", Cache: "CACHE" },
  Encoding: { UTF8: "utf8" },
  Filesystem: {
    checkPermissions: async () => ({ publicStorage: h.permission }),
    requestPermissions: async () => {
      h.requested++;
      h.permission = "granted";
      return { publicStorage: "granted" };
    },
    writeFile: async ({ path, data }: { path: string; data: string }) => {
      if (h.foreign.has(path)) throw new Error("EACCES (Permission denied)");
      h.files.set(path, data);
      return { uri: "file:///" + path };
    },
    copy: async ({ from, to }: { from: string; to: string }) => {
      if (!h.files.has(from)) throw new Error("not found");
      h.files.set(to, h.files.get(from)!);
    },
  },
}));

const { writeBackupFile, looksLikeLoss, weeklyDue, fileBackupState } = await import("@/lib/backupFile");
const { askStep } = await import("@/components/SafetyAsk");
const { addCustomer, updateSettings, db } = await import("@/lib/db");
const { setMeta, getMeta } = await import("@/data/core");

const customers = async (n: number) => {
  for (let i = 0; i < n; i++)
    await addCustomer({ name: `C${i}`, phone: "", address: "", notes: "", isActive: true, creditLimit: 0, cnic: "", email: "" });
};
const DAILY = "Munshi/Munshi backup.json";
const WEEKLY = "Munshi/Munshi backup - last week.json";
const customersIn = (path: string) => (JSON.parse(h.files.get(path)!).customers as unknown[]).length;

beforeEach(() => {
  h.files.clear();
  h.foreign.clear();
  h.permission = "granted";
  h.native = true;
  h.requested = 0;
});

describe("asking a shop that is not signed in", () => {
  it("asks at 15, 75 and 300 entries, once each", () => {
    expect(askStep(3, 0)).toBeNull();
    expect(askStep(15, 0)).toBe(15);
    expect(askStep(40, 15)).toBeNull();
    expect(askStep(80, 15)).toBe(75);
    // Came back after a long time: only the latest step, not three sheets in a row.
    expect(askStep(500, 0)).toBe(300);
    expect(askStep(5000, 300)).toBeNull();
  });
});

describe("daily backup file in Documents/Bahi", () => {
  it("nothing to save in an empty shop; then one file a day", async () => {
    expect((await writeBackupFile()).at).toBeUndefined();
    expect(h.files.size).toBe(0);
    await customers(3);
    const s1 = await writeBackupFile();
    expect(s1.path).toBe(DAILY);
    expect(customersIn(DAILY)).toBe(3);
    await customers(1);
    await writeBackupFile(); // same day: not again
    expect(customersIn(DAILY)).toBe(3);
    await writeBackupFile({ force: true }); // "Save now"
    expect(customersIn(DAILY)).toBe(4);
  });

  it("no PIN in the file", async () => {
    await customers(1);
    await updateSettings({ pinCode: "4321", pinEnabled: true });
    await writeBackupFile();
    expect(h.files.get(DAILY)).not.toContain("4321");
  });

  it("can be turned off", async () => {
    await customers(2);
    await updateSettings({ fileBackup: false });
    await writeBackupFile();
    expect(h.files.size).toBe(0);
  });

  it("never asks for a permission by itself (Android 10 and older); says so instead", async () => {
    await customers(2);
    h.permission = "prompt";
    const s = await writeBackupFile();
    expect(s.problem).toBe("permission");
    expect(h.requested).toBe(0);
    expect(h.files.size).toBe(0);
  });

  it("a khata that suddenly lost most records does not overwrite the good file", async () => {
    await customers(30);
    await writeBackupFile();
    expect(customersIn(DAILY)).toBe(30);
    // Everything deleted (or the app reset)…
    await db.customers.clear();
    await customers(2);
    const s = await writeBackupFile({ force: true });
    expect(customersIn(DAILY)).toBe(30); // the good file is untouched
    expect(s.path).toBe("Munshi/Munshi backup - new.json");
    expect(customersIn(s.path!)).toBe(2);
    // The next day, still the same file (no pile of files).
    await writeBackupFile({ force: true });
    expect([...h.files.keys()].sort()).toEqual(["Munshi/Munshi backup - new.json", DAILY]);
    // A week later it was clearly meant: the big file is kept aside, the main file follows.
    const st = await fileBackupState();
    await setMeta("fileBackup", { ...st, smallerSince: new Date(Date.now() - 8 * 86_400_000).toISOString() });
    const s2 = await writeBackupFile({ force: true });
    expect(s2.path).toBe(DAILY);
    expect(customersIn(DAILY)).toBe(2);
    const before = [...h.files.keys()].find((k) => /before \d{4}-\d{2}-\d{2}\.json$/.test(k))!;
    expect(customersIn(before)).toBe(30);
    expect(s2.smallerSince).toBeUndefined();
  });

  it("after a reinstall the old file can't be replaced: one file beside it, reused every day", async () => {
    await customers(2);
    h.foreign.add(DAILY);
    const s = await writeBackupFile();
    expect(s.problem).toBeUndefined();
    expect(s.path).toBe("Munshi/Munshi backup 2.json");
    await customers(1);
    await writeBackupFile({ force: true });
    expect(customersIn("Munshi/Munshi backup 2.json")).toBe(3);
    expect(h.files.size).toBe(1);
  });

  it("once a week the previous daily file is kept as last week's", async () => {
    await customers(2);
    await writeBackupFile();
    expect(h.files.has(WEEKLY)).toBe(false);
    // Eight days later.
    const st = await fileBackupState();
    const old = new Date(Date.now() - 8 * 86_400_000).toISOString();
    await setMeta("fileBackup", { ...st, at: old, weekAt: old });
    await customers(3);
    await writeBackupFile();
    expect(customersIn(WEEKLY)).toBe(2);
    expect(customersIn(DAILY)).toBe(5);
    expect(((await getMeta<{ weekAt: string }>("fileBackup"))!.weekAt > old)).toBe(true);
  });

  it("only in the Android app", async () => {
    h.native = false;
    await customers(2);
    await writeBackupFile();
    expect(h.files.size).toBe(0);
  });

  it("helpers", () => {
    expect(looksLikeLoss(undefined, 0)).toBe(false);
    expect(looksLikeLoss(10, 1)).toBe(false); // small shops: normal deleting
    expect(looksLikeLoss(100, 60)).toBe(false);
    expect(looksLikeLoss(100, 40)).toBe(true);
    expect(weeklyDue(undefined)).toBe(true);
    expect(weeklyDue(new Date().toISOString())).toBe(false);
  });
});
