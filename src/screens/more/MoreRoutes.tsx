import { timeOf } from "@/screens/shared";
import { ReceiptDoc, taxIdsOf, type ReceiptData } from "@/screens/bill/Receipt";
import { hasFeature } from "@/lib/modeConfig";
import { useBranchId, useBranchNames } from "@/hooks/useBranch";
import { useEffect, useState } from "react";
import { Switch } from "@/ui/Switch";
import { Navigate, Route, Routes, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { useLiveQuery } from "dexie-react-hooks";
import {
  BarChart3,
  Image as ImageIcon,
  Check,
  Cloud,
  CloudOff,
  Database,
  FileCheck2,
  Languages,
  Layers,
  LifeBuoy,
  Lock,
  Fingerprint,
  KeyRound,
  LogOut,
  Moon,
  Printer,
  RefreshCw,
  Building2,
  Receipt,
  Store,
  UserCog,
  Users,
  Trash2,
} from "lucide-react";
import type { User } from "firebase/auth";
import {
  db,
  initSettings,
  updateSettings,
  staffByPin,
  exportData,
  markExported,
  clearDeviceData,
} from "@/lib/db";
import { shareBaseUrl } from "@/data/share";
import { useTr } from "@/lib/tr";
import { useLanguage } from "@/contexts/LanguageContext";
import { useFeature, useMode } from "@/contexts/ModeContext";
import { MODE_INFO, modeIncludes, type AppMode } from "@/lib/modeConfig";
import { useSettings, useSyncStatus } from "@/hooks/useData";
import { cn, daysAgo, endOfLocalDay, shareOnWhatsApp, todayLocal } from "@/lib/utils";
import { signOutAccount, onAuthChange, getCurrentUser, accountLabel, phoneOfUser } from "@/lib/authService";
import { getLegacyBackupInfo, mergeLegacyCloudBackup } from "@/lib/cloudBackup";
import { flushOutbox, retryStuckItems, waitForOutboxEmpty, stopSync, isFullySynced } from "@/lib/syncService";
import { saveTextFile, isKept } from "@/lib/fileShare";
import { diagnosticsText, getErrorLog, clearErrorLog } from "@/lib/errorLog";
import { TopBar } from "@/ui/TopBar";
import { Group, Row } from "@/ui/List";
import { Button } from "@/ui/Button";
import { Segmented } from "@/ui/Segmented";
import { inputClass } from "@/ui/Field";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { AccountSheet, AccountSafety, DeleteAccount, OtherPhones } from "./Account";
import { BackupPage, BinPage } from "./DataPages";
import { StaffPage } from "./StaffPage";
import { FbrPage } from "./FbrPage";
import { BranchesPage } from "./BranchesPage";
import { PrinterPage, usePrintPrefs } from "./PrinterPage";
import { Need } from "@/shell/Need";
import { useActor } from "@/hooks/useActor";
import { can } from "@/data/actor";
import { PinNumpad, PinDots } from "@/screens/lock/PinLock";
import type { Settings } from "@/types";
import { deviceUnlockAvailable, deviceUnlockOn, turnOffDeviceUnlock, turnOnDeviceUnlock, unlockWithDevice } from "@/lib/deviceUnlock";

export default function MoreRoutes() {
  return (
    <Routes>
      <Route index element={<MoreHub />} />
      <Route path="shop" element={<Need><ShopPage /></Need>} />
      <Route path="level" element={<Need><LevelPage /></Need>} />
      <Route path="account" element={<Need><AccountPage /></Need>} />
      <Route path="backup" element={<Need><BackupPage /></Need>} />
      <Route path="bin" element={<Need><BinPage /></Need>} />
      <Route path="lock" element={<Need><LockPage /></Need>} />
      <Route path="staff" element={<Need><StaffPage /></Need>} />
      <Route path="printer" element={<PrinterPage />} />
      <Route path="fbr" element={<Need><FbrPage /></Need>} />
      <Route path="branches" element={<BranchesPage />} />
      <Route path="help" element={<HelpPage />} />
      <Route path="*" element={<Navigate to="/more" replace />} />
    </Routes>
  );
}

function Icon({ children, tone = "plain" }: { children: React.ReactNode; tone?: "plain" | "warn" | "ok" | "bad" }) {
  return (
    <span
      className={cn(
        "grid h-9 w-9 shrink-0 place-items-center rounded-xl",
        tone === "warn" ? "bg-warning/15 text-warning" : tone === "ok" ? "bg-success/10 text-success" : tone === "bad" ? "bg-destructive/10 text-destructive" : "bg-muted text-foreground",
      )}
    >
      {children}
    </span>
  );
}


const ago = (iso: string | undefined, tr: ReturnType<typeof useTr>) => {
  if (!iso) return tr("never");
  const d = daysAgo(iso);
  return d <= 0 ? tr("today") : d === 1 ? tr("yesterday") : tr("days_ago", { n: d });
};

// ── Hub ──────────────────────────────────────────────────────────────────────

function MoreHub() {
  const tr = useTr();
  const { lang, setLang } = useLanguage();
  const { mode } = useMode();
  const settings = useSettings();
  const sync = useSyncStatus();
  const actor = useActor();
  const isOwner = actor.role === "owner";
  const pro = modeIncludes(mode, "pro");
  const staffMode = pro && !!settings?.staffMode && !!settings?.pinEnabled;
  const branchesOn = hasFeature(mode, "branches");
  const branchId = useBranchId();
  const branchNames = useBranchNames();
  const [user, setUser] = useState<User | null>(getCurrentUser());
  useEffect(() => onAuthChange(setUser), []);

  // Received cheques whose date has come: worth a word on the Cheques row.
  const chequesDue = useLiveQuery(async () => {
    const end = endOfLocalDay(todayLocal()).toISOString();
    return db.cheques.filter((c) => c.type === "received" && c.status === "pending" && c.chequeDate <= end).count();
  }, []);
  const backupOld = !settings?.lastExportAt || daysAgo(settings.lastExportAt) >= 7;
  const cloudTone = !user ? "warn" : sync.phase === "error" || sync.phase === "update_required" || sync.stuck > 0 ? "bad" : "ok";

  function toggleDark() {
    if (!settings) return;
    const next = !settings.darkMode;
    document.documentElement.classList.toggle("dark", next);
    void updateSettings({ darkMode: next });
  }

  return (
    <>
      <TopBar title={tr("nav_more")} />
      <div className="mx-auto w-full max-w-3xl space-y-6 px-4 pb-28 pt-4 lg:px-6 lg:pb-10">
        {staffMode && (
          <div className="flex items-center gap-3 rounded-2xl border border-border bg-card p-4">
            <Icon tone="ok"><UserCog className="h-5 w-5" /></Icon>
            <div className="min-w-0 flex-1">
              <p className="truncate font-semibold">{isOwner ? tr("role_owner_name") : actor.name}</p>
              <p className="text-sm text-muted-foreground">{tr(actor.role === "owner" ? "role_owner" : actor.role === "manager" ? "role_manager" : "role_cashier")}</p>
            </div>
            <Button variant="secondary" icon={<Lock className="h-4 w-4" />} onClick={() => window.dispatchEvent(new Event("bahi:lock"))}>
              {tr("staff_switch")}
            </Button>
          </div>
        )}
        {(can("settings", actor) || (pro && (can("profit", actor) || can("cheques", actor)))) && (
        <Group>
          {can("settings", actor) && (
            <>
              <Row to="/more/shop" icon={<Icon><Store className="h-5 w-5" /></Icon>} title={settings?.shopName || tr("shop_details")} subtitle={tr("shop_details_sub")} chevron />
              <Row to="/more/level" icon={<Icon><Layers className="h-5 w-5" /></Icon>} title={tr("app_level")} subtitle={MODE_INFO[mode].label[lang === "ur" ? 1 : 0]} chevron />
            </>
          )}
          {pro && (
            <>
              {can("profit", actor) && <Row to="/reports" icon={<Icon><BarChart3 className="h-5 w-5" /></Icon>} title={tr("reports")} subtitle={tr("reports_sub")} chevron />}
              {can("cheques", actor) && <Row to="/cheques" icon={<Icon><FileCheck2 className="h-5 w-5" /></Icon>} title={tr("cheques")} subtitle={chequesDue ? <span className="font-medium text-primary">{tr("chq_due_count", { n: chequesDue })}</span> : tr("cheques_sub")} chevron />}
              {branchesOn && (
                <Row
                  to="/more/branches"
                  icon={<Icon tone={branchId ? "ok" : "plain"}><Building2 className="h-5 w-5" /></Icon>}
                  title={tr("branches")}
                  subtitle={branchId ? tr("branch_at", { name: branchNames.get(branchId) ?? "" }) : tr("branches_sub")}
                  chevron
                />
              )}
              {can("settings", actor) && (
                <Row
                  to="/more/fbr"
                  icon={<Icon tone={settings?.fbr?.enabled ? "ok" : "plain"}><Receipt className="h-5 w-5" /></Icon>}
                  title={tr("fbr")}
                  subtitle={settings?.fbr?.enabled ? tr("fbr_on_short", { env: tr(settings.fbr.env === "live" ? "fbr_live" : "fbr_sandbox") }) : tr("fbr_sub")}
                  chevron
                />
              )}
              {can("staff", actor) && (
                <Row to="/more/staff" icon={<Icon><Users className="h-5 w-5" /></Icon>} title={tr("staff")} subtitle={settings?.staffMode ? tr("staff_mode_on_short") : tr("staff_sub")} chevron />
              )}
            </>
          )}
        </Group>
        )}

        {isOwner && (
        <Group title={tr("keep_safe")}>
          <Row
            to="/more/account"
            icon={<Icon tone={cloudTone}>{user ? <Cloud className="h-5 w-5" /> : <CloudOff className="h-5 w-5" />}</Icon>}
            title={tr("cloud_account")}
            subtitle={
              !user
                ? tr("cloud_off")
                : sync.stuck > 0 || sync.phase === "error"
                  ? tr("cloud_problem")
                  : sync.pending > 0
                    ? tr("cloud_pending", { n: sync.pending })
                    : tr("cloud_ok")
            }
            chevron
          />
          <Row
            to="/more/backup"
            icon={<Icon tone={backupOld ? "warn" : "plain"}><Database className="h-5 w-5" /></Icon>}
            title={tr("backup_file")}
            subtitle={`${tr("last_backup")}: ${ago(settings?.lastExportAt, tr)}`}
            chevron
          />
          <Row to="/more/lock" icon={<Icon><Lock className="h-5 w-5" /></Icon>} title={tr("app_lock")} subtitle={settings?.pinEnabled || deviceUnlockOn() ? tr("on") : tr("off")} chevron />
          <Row to="/more/bin" icon={<Icon><Trash2 className="h-5 w-5" /></Icon>} title={tr("recycle_bin")} subtitle={tr("recycle_bin_sub")} chevron />
        </Group>
        )}

        <Group title={tr("app")}>
          <Row
            icon={<Icon><Languages className="h-5 w-5" /></Icon>}
            title={tr("language")}
            right={
              <div className="w-36 shrink-0">
                <Segmented
                  value={lang}
                  onChange={(v) => setLang(v)}
                  options={[
                    { value: "en", label: "English" },
                    { value: "ur", label: "اردو" },
                  ]}
                />
              </div>
            }
          />
          <Row icon={<Icon><Moon className="h-5 w-5" /></Icon>} title={tr("dark_mode")} right={<Switch on={!!settings?.darkMode} onChange={toggleDark} label={tr("dark_mode")} />} />
          {modeIncludes(mode, "advanced") && <PrinterRow />}
        </Group>

        <Group>
          <Row to="/more/help" icon={<Icon><LifeBuoy className="h-5 w-5" /></Icon>} title={tr("help")} subtitle={tr("help_sub")} chevron />
        </Group>

        <p className="pb-2 text-center text-xs text-muted-foreground">Bahi · {tr("offline_note")}</p>
      </div>
    </>
  );
}

function PrinterRow() {
  const tr = useTr();
  const { printerWidth, setPrinterWidth } = useLanguage();
  const bt = useFeature("btPrint");
  const prefs = usePrintPrefs();
  if (bt)
    return (
      <Row
        to="/more/printer"
        icon={<Icon tone={prefs.printer ? "ok" : "plain"}><Printer className="h-5 w-5" /></Icon>}
        title={tr("printer")}
        subtitle={`${printerWidth === "80mm" ? "80" : "58"} mm · ${prefs.printer ? prefs.printer.name : tr("bt_not_set")}`}
        chevron
      />
    );
  return (
    <Row
      icon={<Icon><Printer className="h-5 w-5" /></Icon>}
      title={tr("printer")}
      right={
        <div className="w-36 shrink-0">
          <Segmented
            value={printerWidth}
            onChange={(v) => setPrinterWidth(v)}
            options={[
              { value: "58mm", label: "58 mm" },
              { value: "80mm", label: "80 mm" },
            ]}
          />
        </div>
      }
    />
  );
}

// ── Shop ─────────────────────────────────────────────────────────────────────

function ShopPage() {
  const tr = useTr();
  const { lang } = useLanguage();
  const { mode } = useMode();
  const [s, setS] = useState<Settings | null>(null);
  const [saving, setSaving] = useState(false);
  const [logoBusy, setLogoBusy] = useState(false);
  useEffect(() => {
    void initSettings().then(setS);
  }, []);
  if (!s) return <TopBar title={tr("shop_details")} back="/more" />;
  const set = (k: keyof Settings, v: string) => setS((x) => (x ? { ...x, [k]: v } : x));
  const adv = modeIncludes(mode, "advanced");
  const pro = modeIncludes(mode, "pro");

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!s) return;
    const taxRate = Number(s.taxRate) || 0;
    if (taxRate < 0 || taxRate > 100) return toast.error(tr("tax_invalid"));
    setSaving(true);
    try {
      await updateSettings({
        shopName: s.shopName.trim() || tr("my_shop"),
        ownerName: s.ownerName.trim(),
        phone: s.phone.trim(),
        address: s.address.trim(),
        currency: s.currency.trim() || "Rs.",
        taxRate: Math.round(taxRate * 100) / 100,
        receiptFooter: (s.receiptFooter ?? "").trim(),
        paymentInfo: (s.paymentInfo ?? "").trim(),
        ntn: (s.ntn ?? "").trim().slice(0, 20) || undefined,
        strn: (s.strn ?? "").trim().slice(0, 20) || undefined,
      });
      toast.success(tr("saved"));
    } catch {
      toast.error(tr("error_generic"));
    } finally {
      setSaving(false);
    }
  }

  function pickLogo() {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      setLogoBusy(true);
      try {
        const { makeLogo } = await import("@/lib/logo");
        const logo = await makeLogo(file);
        await updateSettings({ logo });
        setS((x) => (x ? { ...x, logo } : x));
        toast.success(tr("logo_saved"));
      } catch {
        toast.error(tr("logo_bad"));
      } finally {
        setLogoBusy(false);
      }
    };
    input.click();
  }

  async function removeLogo() {
    await updateSettings({ logo: undefined });
    setS((x) => (x ? { ...x, logo: undefined } : x));
  }

  const field = (k: keyof Settings, label: string, ph = "", extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div>
      <label htmlFor={`shop-${k}`} className="mb-1.5 block text-sm font-medium text-muted-foreground">
        {label}
      </label>
      <input id={`shop-${k}`} value={String(s[k] ?? "")} onChange={(e) => set(k, e.target.value)} placeholder={ph} className={inputClass} {...extra} />
    </div>
  );

  // What the top and bottom of a bill will look like, with two sample items.
  const sample: ReceiptData = {
    receiptNo: "B-SAMPLE",
    at: new Date().toISOString(),
    lines: [
      { key: "1", productId: "s1", name: tr("sample_item_1"), unit: "pcs", qty: 2, unitPrice: 450, costPrice: 0 },
      { key: "2", productId: "s2", name: tr("sample_item_2"), unit: "kg", qty: 1, unitPrice: 320, costPrice: 0 },
    ],
    totals: { subtotal: 1220, discount: 0, tax: 0, total: 1220, count: 2 },
    mode: "cash",
    cashGiven: 0,
    change: 0,
    paidNow: 0,
    customerName: "",
    customerPhone: "",
    balanceAfter: 0,
    shopName: s.shopName.trim() || tr("my_shop"),
    shopPhone: s.phone.trim(),
    shopAddress: s.address.trim(),
    footer: (s.receiptFooter ?? "").trim(),
    paymentInfo: (s.paymentInfo ?? "").trim(),
    taxRate: 0,
    logo: adv ? s.logo : undefined,
    taxIds: pro ? taxIdsOf(s) || undefined : undefined,
  };

  return (
    <>
      <TopBar title={tr("shop_details")} back="/more" />
      <form onSubmit={save} className="mx-auto w-full max-w-2xl space-y-4 px-4 pb-32 pt-4 lg:px-6">
        {field("shopName", tr("shop_name"), tr("shop_name_ph"))}
        {field("ownerName", tr("owner_name"))}
        {field("phone", tr("phone"), "03XX XXXXXXX", { inputMode: "tel", dir: "ltr" })}
        {field("address", tr("address"))}
        <div>
          <label htmlFor="shop-pay" className="mb-1.5 block text-sm font-medium text-muted-foreground">
            {tr("payment_info")}
          </label>
          <textarea
            id="shop-pay"
            rows={3}
            value={s.paymentInfo ?? ""}
            onChange={(e) => set("paymentInfo", e.target.value)}
            placeholder={tr("payment_info_ph")}
            className={cn(inputClass, "h-auto py-3")}
          />
          <p className="mt-1 text-xs text-muted-foreground">{tr("payment_info_hint")}</p>
        </div>
        {adv && field("receiptFooter", tr("receipt_footer"), tr("receipt_footer_ph"))}
        <div className="grid grid-cols-2 gap-3">
          {field("currency", tr("currency"), "Rs.")}
          {pro && field("taxRate", tr("tax_rate"), "0", { inputMode: "decimal", dir: "ltr" })}
        </div>
        {pro && (
          <div className="grid grid-cols-2 gap-3">
            {field("ntn", tr("shop_ntn"), "1234567-8", { dir: "ltr", maxLength: 20 })}
            {field("strn", tr("shop_strn"), "32-77-8761-234-56", { dir: "ltr", maxLength: 20 })}
          </div>
        )}

        {adv && (
          <section className="rounded-2xl border border-border bg-card p-4">
            <p className="font-semibold">{tr("logo")}</p>
            <p className="mt-0.5 text-sm text-muted-foreground">{tr("logo_sub")}</p>
            <div className="mt-3 flex items-center gap-3">
              <div className="grid h-20 w-32 shrink-0 place-items-center overflow-hidden rounded-xl border border-dashed border-border bg-white">
                {s.logo ? (
                  <img src={s.logo} alt={tr("logo")} className="max-h-full max-w-full" />
                ) : (
                  <ImageIcon className="h-6 w-6 text-muted-foreground" />
                )}
              </div>
              <div className="flex min-w-0 flex-col gap-2">
                <Button type="button" size="sm" variant="secondary" loading={logoBusy} onClick={pickLogo}>
                  {s.logo ? tr("logo_change") : tr("logo_add")}
                </Button>
                {s.logo && (
                  <Button type="button" size="sm" variant="ghost" onClick={() => void removeLogo()}>
                    {tr("logo_remove")}
                  </Button>
                )}
              </div>
            </div>
          </section>
        )}

        {adv && (
          <section>
            <p className="px-1 pb-2 text-sm font-semibold text-muted-foreground">{tr("bill_preview")}</p>
            <div className="overflow-hidden rounded-2xl border border-border bg-white p-3 text-black shadow-sm" aria-hidden="true">
              <ReceiptDoc r={sample} width={s.printerWidth === "80mm" ? "80mm" : "58mm"} lang={lang} />
            </div>
          </section>
        )}

        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-background/95 backdrop-blur lg:start-60">
          <div className="mx-auto max-w-2xl px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] lg:px-6">
            <Button type="submit" size="lg" block loading={saving}>
              {tr("save")}
            </Button>
          </div>
        </div>
      </form>
    </>
  );
}

// ── App level ────────────────────────────────────────────────────────────────

function LevelPage() {
  const tr = useTr();
  const { lang } = useLanguage();
  const { mode, setMode } = useMode();
  const L = lang === "ur" ? 1 : 0;
  return (
    <>
      <TopBar title={tr("app_level")} back="/more" />
      <div className="mx-auto w-full max-w-2xl space-y-3 px-4 pb-10 pt-4 lg:px-6">
        <p className="text-sm text-muted-foreground">{tr("level_intro")}</p>
        {(["simple", "advanced", "pro"] as AppMode[]).map((m) => {
          const info = MODE_INFO[m];
          const on = mode === m;
          return (
            <button
              key={m}
              type="button"
              onClick={() => {
                void setMode(m);
                toast.success(tr("level_set", { name: info.label[L] }));
              }}
              aria-pressed={on}
              className={cn("w-full rounded-2xl border-2 p-4 text-start transition-colors", on ? "border-primary bg-accent/60" : "border-border bg-card hover:bg-muted/50")}
            >
              <div className="flex items-center gap-3">
                <span className={cn("grid h-6 w-6 shrink-0 place-items-center rounded-full border-2", on ? "border-primary bg-primary text-primary-foreground" : "border-input")}>
                  {on && <Check className="h-4 w-4" />}
                </span>
                <span className="text-lg font-semibold">{info.label[L]}</span>
              </div>
              <p className="ms-9 mt-1 text-sm text-muted-foreground">{info.who[L]}</p>
              <ul className="ms-9 mt-2 space-y-1">
                {info.adds.map((a) => (
                  <li key={a[0]} className="flex items-start gap-2 text-sm">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                    {a[L]}
                  </li>
                ))}
              </ul>
            </button>
          );
        })}
        <p className="text-sm text-muted-foreground">{tr("level_safe")}</p>
      </div>
    </>
  );
}

// ── Account & cloud ──────────────────────────────────────────────────────────

function AccountPage() {
  const tr = useTr();
  const { lang } = useLanguage();
  const { mode } = useMode();
  const sync = useSyncStatus();
  const [user, setUser] = useState<User | null>(getCurrentUser());
  const [legacy, setLegacy] = useState<{ backedUpAt: string; shopName: string } | null>(null);
  const [busy, setBusy] = useState(false);
  // From the first screen's "Sign in to get my khata back": open sign-in at once.
  const [params, setParams] = useSearchParams();
  const [modal, setModal] = useState(() => params.get("connect") === "1" && !getCurrentUser());
  useEffect(() => {
    if (params.has("connect")) setParams({}, { replace: true });
  }, [params, setParams]);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [confirmSignOut, setConfirmSignOut] = useState(false);

  useEffect(
    () =>
      onAuthChange(async (u) => {
        setUser(u);
        setLegacy(u ? await getLegacyBackupInfo() : null);
      }),
    [],
  );

  async function signOut() {
    await signOutAccount();
    toast.success(tr("signed_out"));
  }

  async function signOutAndRemove() {
    setConfirmRemove(false);
    setBusy(true);
    try {
      const uploaded = await waitForOutboxEmpty(20_000);
      if (!uploaded || !(await isFullySynced())) {
        toast.error(tr("sign_out_unsynced"), { duration: 8000 });
        return;
      }
      const json = await exportData();
      const res = await saveTextFile(`bahi-backup-${todayLocal()}.json`, json);
      if (!isKept(res)) {
        toast.warning(tr("backup_not_kept"));
        return;
      }
      await markExported();
      const phone = phoneOfUser(user) ?? undefined;
      stopSync();
      await signOutAccount(phone);
      await clearDeviceData();
      toast.success(tr("signed_out_removed"));
      setTimeout(() => window.location.reload(), 1000);
    } catch {
      toast.error(tr("error_generic"));
    } finally {
      setBusy(false);
    }
  }

  const status =
    sync.phase === "update_required"
      ? sync.error
      : sync.phase === "error"
        ? `${tr("sync_error")}${sync.error ? `: ${sync.error}` : ""}`
        : sync.phase === "offline"
          ? tr("sync_offline")
          : sync.pending > 0
            ? tr("sync_pending", { n: sync.pending })
            : sync.lastSyncedAt
              ? `${tr("sync_all_saved")} · ${tr("sync_last", { time: timeOf(new Date(sync.lastSyncedAt).toISOString(), lang) })}`
              : tr("sync_all_saved");

  return (
    <>
      <TopBar title={tr("cloud_account")} back="/more" />
      <div className="mx-auto w-full max-w-2xl space-y-5 px-4 pb-10 pt-4 lg:px-6">
        {!user ? (
          <div className="rounded-2xl border border-border bg-card p-5">
            <div className="flex items-start gap-3">
              <Icon tone="warn">
                <CloudOff className="h-5 w-5" />
              </Icon>
              <div>
                <p className="font-semibold">{tr("cloud_off")}</p>
                <p className="mt-1 text-sm text-muted-foreground">{tr("cloud_off_body")}</p>
              </div>
            </div>
            <Button size="lg" block className="mt-4" onClick={() => setModal(true)}>
              {tr("cloud_connect")}
            </Button>
          </div>
        ) : (
          <>
            <Group>
              <Row
                icon={<Icon tone="ok"><Cloud className="h-5 w-5" /></Icon>}
                title={<bdi dir="ltr" className="block truncate">{accountLabel(user)}</bdi>}
                subtitle={status}
              />
              {sync.stuck > 0 && <Row title={<span className="text-destructive">{tr("sync_stuck", { n: sync.stuck })}</span>} />}
            </Group>
            <div className="grid grid-cols-2 gap-3">
              <Button
                size="lg"
                loading={busy}
                icon={<RefreshCw className="h-5 w-5" />}
                onClick={async () => {
                  setBusy(true);
                  try {
                    if (sync.stuck > 0) await retryStuckItems();
                    await flushOutbox();
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {sync.stuck > 0 ? tr("sync_retry") : tr("sync_now")}
              </Button>
              <Button size="lg" variant="secondary" icon={<LogOut className="h-5 w-5" />} onClick={() => (sync.pending > 0 ? setConfirmSignOut(true) : void signOut())}>
                {tr("sign_out")}
              </Button>
            </div>
            <AccountSafety />
            <OtherPhones pro={mode === "pro"} />
            {legacy && (
              <div className="flex items-center gap-3 rounded-2xl bg-muted/60 p-4 text-sm">
                <p className="flex-1">{tr("legacy_found")}</p>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const r = await mergeLegacyCloudBackup();
                      toast.success(tr("import_done", { added: r.added, updated: r.updated }));
                    } catch {
                      toast.error(tr("error_generic"));
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  {tr("legacy_merge")}
                </Button>
              </div>
            )}
            <p className="text-sm text-muted-foreground">{tr("cloud_how")}</p>
            <Button variant="danger-ghost" block onClick={() => setConfirmRemove(true)} disabled={busy}>
              {tr("sign_out_remove")}
            </Button>
            <DeleteAccount />
          </>
        )}
      </div>
      <AccountSheet
        open={modal}
        onSuccess={(u, l) => {
          setUser(u);
          setLegacy(l);
          setModal(false);
          toast.success(tr("cloud_connected"));
        }}
        onClose={() => setModal(false)}
      />
      <ConfirmDialog
        open={confirmRemove}
        onOpenChange={setConfirmRemove}
        title={tr("sign_out_remove")}
        description={tr("sign_out_remove_body")}
        confirmLabel={tr("sign_out")}
        cancelLabel={tr("cancel")}
        onConfirm={() => void signOutAndRemove()}
      />
      <ConfirmDialog
        open={confirmSignOut}
        onOpenChange={setConfirmSignOut}
        title={tr("sign_out")}
        description={tr("sign_out_unsynced")}
        confirmLabel={tr("sign_out")}
        cancelLabel={tr("cancel")}
        onConfirm={() => {
          setConfirmSignOut(false);
          void signOut();
        }}
      />
    </>
  );
}

// ── App lock ─────────────────────────────────────────────────────────────────

function LockPage() {
  const tr = useTr();
  const [s, setS] = useState<Settings | null>(null);
  const [pair, setPair] = useState({ a: "", b: "" });
  const [verified, setVerified] = useState(false);
  const [verify, setVerify] = useState("");
  const [deviceOn, setDeviceOn] = useState(() => deviceUnlockOn());
  const [deviceCan, setDeviceCan] = useState<boolean | null>(null);
  const [deviceBusy, setDeviceBusy] = useState(false);
  const [showPinPad, setShowPinPad] = useState(false);
  useEffect(() => {
    void initSettings().then(setS);
    void deviceUnlockAvailable().then(setDeviceCan);
  }, []);

  useEffect(() => {
    const { a, b } = pair;
    if (a.length !== 4 || b.length !== 4) return;
    setPair({ a: "", b: "" });
    if (a !== b) {
      toast.error(tr("pin_mismatch"));
      return;
    }
    void staffByPin(b).then((taken) => {
      if (taken) {
        toast.error(tr("err_pin_taken"));
        return;
      }
      return updateSettings({ pinCode: b, lockResetRequestedAt: undefined }).then((next) => {
      setS((x) => (x ? { ...x, pinCode: next.pinCode } : x));
      toast.success(tr("pin_saved"));
      });
    });
  }, [pair, tr]);

  if (!s) return <TopBar title={tr("app_lock")} back="/more" />;
  const active = s.pinEnabled && /^\d{4}$/.test(s.pinCode);
  // Locked by the PIN, the phone's own lock, or both: changing it needs one of them.
  const unlocked = !(active || deviceOn) || verified;

  const staffOnNow = !!s.staffMode;
  async function toggleDevice() {
    if (deviceBusy || !s) return;
    if (deviceOn) {
      turnOffDeviceUnlock();
      setDeviceOn(false);
      return;
    }
    setDeviceBusy(true);
    try {
      const r = await turnOnDeviceUnlock({ title: tr("lock_device_row"), subtitle: tr("unlock_prompt_sub"), shop: s.shopName || "Bahi" });
      if (r === "ok") {
        setDeviceOn(true);
        setVerified(true);
        toast.success(tr("lock_device_on"));
      } else if (r === "unavailable") toast.error(tr("lock_device_none"), { duration: 8000 });
      else if (r === "failed") toast.error(tr("lock_device_fail"));
    } finally {
      setDeviceBusy(false);
    }
  }

  async function toggle() {
    if (!s) return;
    const next = !s.pinEnabled;
    if (next && !/^\d{4}$/.test(s.pinCode)) return toast.error(tr("pin_needed_first"));
    if (!next && !unlocked) return;
    try {
      await updateSettings({ pinEnabled: next });
      setS({ ...s, pinEnabled: next });
      // Just turned on with the PIN set here: no need to type it again at once.
      setVerified(next);
    } catch {
      toast.error(tr("error_generic"));
    }
  }

  return (
    <>
      <TopBar title={tr("app_lock")} back="/more" />
      <div className="mx-auto w-full max-w-md space-y-5 px-4 pb-10 pt-4">
        <p className="text-sm text-muted-foreground">{tr("lock_page_body")}</p>
        {!unlocked ? (
          <div className="space-y-4 rounded-2xl border border-border bg-card p-5">
            <p className="text-center text-sm text-muted-foreground">{tr(active ? "lock_verify_first" : "lock_verify_phone")}</p>
            {active && (
              <>
                <PinDots filled={verify.length} />
                <PinNumpad
                  onDigit={(d) => {
                    const next = (verify + d).slice(0, 4);
                    if (next.length < 4) return setVerify(next);
                    setVerify("");
                    if (next === s.pinCode) setVerified(true);
                    else toast.error(tr("pin_wrong"));
                  }}
                  onBackspace={() => setVerify((v) => v.slice(0, -1))}
                />
              </>
            )}
            {deviceOn && !staffOnNow && (
              <Button
                block
                variant="secondary"
                loading={deviceBusy}
                icon={<Fingerprint className="h-5 w-5" />}
                onClick={async () => {
                  setDeviceBusy(true);
                  try {
                    const r = await unlockWithDevice({ title: tr("app_lock"), subtitle: tr("unlock_prompt_sub") });
                    if (r === "ok") setVerified(true);
                    else if (r === "failed") toast.error(tr("lock_device_fail"));
                  } finally {
                    setDeviceBusy(false);
                  }
                }}
              >
                {tr("unlock_device")}
              </Button>
            )}
          </div>
        ) : (
          <>
            {deviceCan !== null && (
              <Group>
                <Row
                  icon={<Icon><Fingerprint className="h-5 w-5" /></Icon>}
                  title={<span className="whitespace-normal">{tr("lock_device_row")}</span>}
                  subtitle={
                    <span className="whitespace-normal">
                      {staffOnNow ? tr("lock_device_staff") : !deviceCan && !deviceOn ? tr("lock_device_none") : tr(active ? "lock_device_hint" : "lock_device_hint2")}
                    </span>
                  }
                  right={
                    <Switch
                      on={deviceOn && !staffOnNow}
                      onChange={() => void toggleDevice()}
                      label={tr("lock_device_row")}
                      disabled={staffOnNow || deviceBusy || (!deviceCan && !deviceOn)}
                    />
                  }
                />
              </Group>
            )}
            <Group title={tr("lock_pin_group")}>
              <Row
                title={tr("lock_require")}
                subtitle={<span className="whitespace-normal">{/^\d{4}$/.test(s.pinCode) ? tr("lock_pin_why") : tr("lock_require_hint")}</span>}
                right={<Switch on={s.pinEnabled} onChange={() => void toggle()} label={tr("lock_require")} />}
              />
            </Group>
            {/^\d{4}$/.test(s.pinCode) || showPinPad ? (
            <div className="rounded-2xl border border-border bg-card p-5">
              <p className="mb-1 text-sm font-medium text-muted-foreground">{tr("pin_create")}</p>
              <PinDots filled={pair.a.length} />
              <p className="mb-1 mt-3 text-sm font-medium text-muted-foreground">{tr("pin_confirm")}</p>
              <PinDots filled={pair.b.length} />
              <p className="mb-3 mt-2 text-xs text-muted-foreground">{tr("pin_set_hint")}</p>
              <PinNumpad
                onDigit={(d) => setPair(({ a, b }) => (a.length < 4 ? { a: a + d, b } : b.length < 4 ? { a, b: b + d } : { a, b }))}
                onBackspace={() => setPair(({ a, b }) => (b.length ? { a, b: b.slice(0, -1) } : { a: a.slice(0, -1), b }))}
              />
            </div>
            ) : (
              <Button variant="secondary" block icon={<KeyRound className="h-4 w-4" />} onClick={() => setShowPinPad(true)}>
                {tr("lock_set_pin")}
              </Button>
            )}
          </>
        )}
      </div>
    </>
  );
}

// ── Help ─────────────────────────────────────────────────────────────────────

function HelpPage() {
  const tr = useTr();
  const { mode } = useMode();
  const sync = useSyncStatus();
  const settings = useSettings();
  const [errors, setErrors] = useState(getErrorLog().length);

  async function copyReport() {
    const [customers, transactions] = await Promise.all([db.customers.count(), db.transactions.count()]);
    const text = diagnosticsText({ mode, sync: sync.phase, pending: sync.pending, stuck: sync.stuck, customers, transactions, lastBackup: settings?.lastExportAt ?? null });
    try {
      await navigator.clipboard.writeText(text);
      toast.success(tr("report_copied"));
    } catch {
      shareOnWhatsApp(text);
    }
  }

  return (
    <>
      <TopBar title={tr("help")} back="/more" />
      <div className="mx-auto w-full max-w-2xl space-y-5 px-4 pb-10 pt-4 lg:px-6">
        <Group title={tr("how_to")}>
          {(["howto_udhar", "howto_payment", "howto_remind", "howto_backup", "howto_scan_add"] as const).map((k) => (
            <Row key={k} title={<span className="whitespace-normal">{tr(k)}</span>} className="py-3" />
          ))}
        </Group>
        <div className="rounded-2xl border border-border bg-card p-4">
          <p className="font-semibold">{tr("support_report")}</p>
          <p className="mt-1 text-sm text-muted-foreground">{tr("support_report_body")}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button icon={<LifeBuoy className="h-4 w-4" />} onClick={() => void copyReport()}>
              {tr("copy_report")}
            </Button>
            {errors > 0 && (
              <Button
                variant="ghost"
                onClick={() => {
                  clearErrorLog();
                  setErrors(0);
                  toast.success(tr("log_cleared"));
                }}
              >
                {tr("clear_log", { n: errors })}
              </Button>
            )}
          </div>
        </div>
        <p className="flex flex-wrap gap-x-4 gap-y-1 px-1 text-sm">
          <a className="inline-flex min-h-11 items-center text-primary underline" href={`${shareBaseUrl()}/privacy`} target="_blank" rel="noreferrer">
            {tr("privacy_policy")}
          </a>
          <a className="inline-flex min-h-11 items-center text-primary underline" href={`${shareBaseUrl()}/delete-account`} target="_blank" rel="noreferrer">
            {tr("del_how")}
          </a>
        </p>
        <div className="rounded-2xl border border-border bg-card p-4">
          <p className="font-semibold">{tr("credits_title")}</p>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{tr("share_sources")}</p>
          <p className="mt-2 text-sm">
            <a className="text-primary underline" href="https://world.openfoodfacts.org" target="_blank" rel="noreferrer">
              openfoodfacts.org
            </a>
            {" · "}
            <a className="text-primary underline" href="https://opendatacommons.org/licenses/odbl/1-0/" target="_blank" rel="noreferrer">
              ODbL
            </a>
          </p>
        </div>
      </div>
    </>
  );
}
