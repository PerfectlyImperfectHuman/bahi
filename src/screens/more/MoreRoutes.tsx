import { useCallback, useEffect, useState } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { toast } from "sonner";
import { useLiveQuery } from "dexie-react-hooks";
import {
  BarChart3,
  Check,
  Cloud,
  CloudOff,
  Database,
  FileCheck2,
  Languages,
  Layers,
  LifeBuoy,
  Lock,
  LogOut,
  Moon,
  Printer,
  RefreshCw,
  Store,
  Trash2,
  Download,
  Upload,
} from "lucide-react";
import type { User } from "firebase/auth";
import {
  db,
  initSettings,
  updateSettings,
  exportData,
  parseBackup,
  markExported,
  wipeAllData,
  clearDeviceData,
  type ImportPreview,
} from "@/lib/db";
import { useTr } from "@/lib/tr";
import { useT, useLanguage } from "@/contexts/LanguageContext";
import { useMode } from "@/contexts/ModeContext";
import { MODE_INFO, modeIncludes, type AppMode } from "@/lib/modeConfig";
import { useSettings, useSyncStatus } from "@/hooks/useData";
import { cn, daysAgo, endOfLocalDay, shareOnWhatsApp, todayLocal } from "@/lib/utils";
import { signOutAccount, onAuthChange, getCurrentUser, formatPakistaniPhone } from "@/lib/authService";
import { getLegacyBackupInfo, mergeLegacyCloudBackup } from "@/lib/cloudBackup";
import { flushOutbox, retryStuckItems, waitForOutboxEmpty, stopSync, isFullySynced } from "@/lib/syncService";
import { saveTextFile, isKept } from "@/lib/fileShare";
import { diagnosticsText, getErrorLog, clearErrorLog } from "@/lib/errorLog";
import { encryptBackup, decryptBackup, isEncryptedBackup, MIN_BACKUP_PASSWORD } from "@/lib/backupCrypto";
import { TopBar } from "@/ui/TopBar";
import { Group, Row } from "@/ui/List";
import { Button } from "@/ui/Button";
import { Segmented } from "@/ui/Segmented";
import { Sheet } from "@/ui/Sheet";
import { inputClass } from "@/ui/Field";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { AccountModal } from "@/components/AccountModal";
import { AccountSecurity } from "@/components/AccountSecurity";
import { ImportPreviewDialog, RecycleBinSection, SnapshotsSection } from "@/components/DataSafety";
import { PinNumpad, PinDots } from "@/screens/lock/PinLock";
import type { Settings } from "@/types";

const MAX_IMPORT_BYTES = 25 * 1024 * 1024;

export default function MoreRoutes() {
  return (
    <Routes>
      <Route index element={<MoreHub />} />
      <Route path="shop" element={<ShopPage />} />
      <Route path="level" element={<LevelPage />} />
      <Route path="account" element={<AccountPage />} />
      <Route path="backup" element={<BackupPage />} />
      <Route path="bin" element={<BinPage />} />
      <Route path="lock" element={<LockPage />} />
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

function Switch({ on, onChange, label }: { on: boolean; onChange: () => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={onChange}
      className={cn("relative h-7 w-12 shrink-0 rounded-full transition-colors", on ? "bg-primary" : "bg-input")}
    >
      <span className={cn("absolute top-0.5 h-6 w-6 rounded-full bg-card shadow transition-all duration-200", on ? "start-[1.375rem]" : "start-0.5")} />
    </button>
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
        <Group>
          <Row to="/more/shop" icon={<Icon><Store className="h-5 w-5" /></Icon>} title={settings?.shopName || tr("shop_details")} subtitle={tr("shop_details_sub")} chevron />
          <Row to="/more/level" icon={<Icon><Layers className="h-5 w-5" /></Icon>} title={tr("app_level")} subtitle={MODE_INFO[mode].label[lang === "ur" ? 1 : 0]} chevron />
          {modeIncludes(mode, "pro") && (
            <>
              <Row to="/reports" icon={<Icon><BarChart3 className="h-5 w-5" /></Icon>} title={tr("reports")} subtitle={tr("reports_sub")} chevron />
              <Row to="/cheques" icon={<Icon><FileCheck2 className="h-5 w-5" /></Icon>} title={tr("cheques")} subtitle={chequesDue ? <span className="font-medium text-primary">{tr("chq_due_count", { n: chequesDue })}</span> : tr("cheques_sub")} chevron />
            </>
          )}
        </Group>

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
          <Row to="/more/lock" icon={<Icon><Lock className="h-5 w-5" /></Icon>} title={tr("app_lock")} subtitle={settings?.pinEnabled ? tr("on") : tr("off")} chevron />
          <Row to="/more/bin" icon={<Icon><Trash2 className="h-5 w-5" /></Icon>} title={tr("recycle_bin")} subtitle={tr("recycle_bin_sub")} chevron />
        </Group>

        <Group title={tr("app")}>
          <Row
            icon={<Icon><Languages className="h-5 w-5" /></Icon>}
            title={tr("language")}
            right={
              <div className="w-40">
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
  return (
    <Row
      icon={<Icon><Printer className="h-5 w-5" /></Icon>}
      title={tr("printer")}
      right={
        <div className="w-40">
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
  const { mode } = useMode();
  const [s, setS] = useState<Settings | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    void initSettings().then(setS);
  }, []);
  if (!s) return <TopBar title={tr("shop_details")} back="/more" />;
  const set = (k: keyof Settings, v: string) => setS((x) => (x ? { ...x, [k]: v } : x));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!s) return;
    const taxRate = Number(s.taxRate) || 0;
    if (taxRate < 0 || taxRate > 100) return toast.error(tr("tax_invalid"));
    setSaving(true);
    try {
      await updateSettings({
        shopName: s.shopName.trim() || "My Shop",
        ownerName: s.ownerName.trim(),
        phone: s.phone.trim(),
        address: s.address.trim(),
        currency: s.currency.trim() || "Rs.",
        taxRate: Math.round(taxRate * 100) / 100,
        receiptFooter: (s.receiptFooter ?? "").trim(),
        paymentInfo: (s.paymentInfo ?? "").trim(),
      });
      toast.success(tr("saved"));
    } catch {
      toast.error(tr("error_generic"));
    } finally {
      setSaving(false);
    }
  }

  const field = (k: keyof Settings, label: string, ph = "", extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div>
      <label htmlFor={`shop-${k}`} className="mb-1.5 block text-sm font-medium text-muted-foreground">
        {label}
      </label>
      <input id={`shop-${k}`} value={String(s[k] ?? "")} onChange={(e) => set(k, e.target.value)} placeholder={ph} className={inputClass} {...extra} />
    </div>
  );

  return (
    <>
      <TopBar title={tr("shop_details")} back="/more" />
      <form onSubmit={save} className="mx-auto w-full max-w-2xl space-y-4 px-4 pb-32 pt-4 lg:px-6">
        {field("shopName", tr("shop_name"), "Ali General Store")}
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
        {modeIncludes(mode, "advanced") && field("receiptFooter", tr("receipt_footer"), tr("receipt_footer_ph"))}
        <div className="grid grid-cols-2 gap-3">
          {field("currency", tr("currency"), "Rs.")}
          {modeIncludes(mode, "pro") && field("taxRate", tr("tax_rate"), "0", { inputMode: "decimal", dir: "ltr" })}
        </div>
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
  const t = useT();
  const sync = useSyncStatus();
  const [user, setUser] = useState<User | null>(getCurrentUser());
  const [legacy, setLegacy] = useState<{ backedUpAt: string; shopName: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [modal, setModal] = useState(false);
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
        toast.error(t("sign_out_unsynced"), { duration: 8000 });
        return;
      }
      const json = await exportData();
      const res = await saveTextFile(`bahi-backup-${todayLocal()}.json`, json);
      if (!isKept(res)) {
        toast.warning(tr("backup_not_kept"));
        return;
      }
      await markExported();
      const phone = user?.email?.replace("@bahi.app", "") ?? "";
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
        ? `${t("sync_error")}${sync.error ? `: ${sync.error}` : ""}`
        : sync.phase === "offline"
          ? t("sync_offline")
          : sync.pending > 0
            ? `${sync.pending} ${t("sync_pending")}`
            : t("sync_all_saved");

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
                title={<span dir="ltr">{formatPakistaniPhone((user.email ?? "").replace("@bahi.app", ""))}</span>}
                subtitle={status}
              />
              {sync.stuck > 0 && <Row title={<span className="text-destructive">{sync.stuck} {t("sync_stuck")}</span>} />}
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
                {sync.stuck > 0 ? t("sync_retry") : t("sync_now")}
              </Button>
              <Button size="lg" variant="secondary" icon={<LogOut className="h-5 w-5" />} onClick={() => (sync.pending > 0 ? setConfirmSignOut(true) : void signOut())}>
                {tr("sign_out")}
              </Button>
            </div>
            <AccountSecurity />
            {legacy && (
              <div className="flex items-center gap-3 rounded-2xl bg-muted/60 p-4 text-sm">
                <p className="flex-1">{t("legacy_backup_found")}</p>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const r = await mergeLegacyCloudBackup();
                      toast.success(`${t("import_done")}: +${r.added}, ↻${r.updated}`);
                    } catch {
                      toast.error(tr("error_generic"));
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  {t("legacy_backup_merge")}
                </Button>
              </div>
            )}
            <p className="text-sm text-muted-foreground">{tr("cloud_how")}</p>
            <Button variant="danger-ghost" block onClick={() => setConfirmRemove(true)} disabled={busy}>
              {t("sign_out_remove")}
            </Button>
          </>
        )}
      </div>
      {modal && (
        <AccountModal
          onSuccess={(u, l) => {
            setUser(u);
            setLegacy(l);
            setModal(false);
            toast.success(tr("cloud_connected"));
          }}
          onClose={() => setModal(false)}
        />
      )}
      <ConfirmDialog
        open={confirmRemove}
        onOpenChange={setConfirmRemove}
        title={t("sign_out_remove")}
        description={t("sign_out_remove_confirm")}
        confirmLabel={tr("sign_out")}
        cancelLabel={tr("cancel")}
        onConfirm={() => void signOutAndRemove()}
      />
      <ConfirmDialog
        open={confirmSignOut}
        onOpenChange={setConfirmSignOut}
        title={tr("sign_out")}
        description={t("sign_out_unsynced")}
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

// ── Backup file ──────────────────────────────────────────────────────────────

function BackupPage() {
  const tr = useTr();
  const t = useT();
  const settings = useSettings();
  const [lockOn, setLockOn] = useState(false);
  const [pw, setPw] = useState("");
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [locked, setLocked] = useState<string | null>(null);
  const [importPw, setImportPw] = useState("");
  const [unlocking, setUnlocking] = useState(false);
  const [wipeStep, setWipeStep] = useState<0 | 1 | 2>(0);
  const [busy, setBusy] = useState(false);
  const pwOk = pw.length >= MIN_BACKUP_PASSWORD;

  const download = useCallback(async (): Promise<boolean> => {
    try {
      const json = await exportData();
      const useLock = lockOn && pwOk;
      const body = useLock ? await encryptBackup(json, pw) : json;
      const res = await saveTextFile(`bahi-backup-${todayLocal()}${useLock ? "-locked" : ""}.json`, body);
      if (!isKept(res)) {
        toast.warning(tr("backup_not_kept"));
        return false;
      }
      await markExported();
      return true;
    } catch {
      toast.error(tr("backup_failed"));
      return false;
    }
  }, [lockOn, pwOk, pw, tr]);

  function pickFile() {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json,application/json";
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      if (file.size > MAX_IMPORT_BYTES) return toast.error(tr("file_too_big"));
      try {
        const text = await file.text();
        if (isEncryptedBackup(text)) {
          setImportPw("");
          setLocked(text);
          return;
        }
        setPreview(parseBackup(text));
      } catch (err) {
        toast.error(err instanceof Error && err.message ? err.message : t("invalid_backup"));
      }
    };
    input.click();
  }

  const old = !settings?.lastExportAt || daysAgo(settings.lastExportAt) >= 7;

  return (
    <>
      <TopBar title={tr("backup_file")} back="/more" />
      <div className="mx-auto w-full max-w-2xl space-y-5 px-4 pb-10 pt-4 lg:px-6">
        <div className={cn("rounded-2xl p-4 text-sm", old ? "bg-warning/15 text-warning" : "bg-muted text-muted-foreground")}>
          {tr("last_backup")}: <strong>{ago(settings?.lastExportAt, tr)}</strong>
          {old && <p className="mt-1">{t("backup_reminder")}</p>}
        </div>

        <div className="rounded-2xl border border-border bg-card p-4">
          <p className="text-sm text-muted-foreground">{tr("backup_explain")}</p>
          <label className="mt-4 flex items-center gap-3 text-sm">
            <input type="checkbox" checked={lockOn} onChange={(e) => setLockOn(e.target.checked)} className="h-5 w-5 accent-[hsl(var(--primary))]" />
            {tr("backup_password_q")}
          </label>
          {lockOn && (
            <div className="mt-3 space-y-2">
              <input
                type="password"
                autoComplete="new-password"
                value={pw}
                onChange={(e) => setPw(e.target.value)}
                placeholder={tr("backup_password_ph", { n: MIN_BACKUP_PASSWORD })}
                className={inputClass}
              />
              <p className="text-xs text-warning">{tr("backup_password_warn")}</p>
            </div>
          )}
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Button
              size="lg"
              loading={busy}
              icon={<Download className="h-5 w-5" />}
              onClick={async () => {
                if (lockOn && !pwOk) return toast.error(tr("backup_password_short", { n: MIN_BACKUP_PASSWORD }));
                setBusy(true);
                if (await download()) toast.success(t("backup_downloaded"));
                setBusy(false);
              }}
            >
              {tr("make_backup")}
            </Button>
            <Button size="lg" variant="secondary" icon={<Upload className="h-5 w-5" />} onClick={pickFile}>
              {tr("restore_backup")}
            </Button>
          </div>
          <p className="mt-3 text-xs text-muted-foreground">{t("import_warning")}</p>
        </div>

        <section className="rounded-2xl border border-destructive/30 bg-card p-4">
          <p className="font-semibold text-destructive">{t("danger_zone")}</p>
          <p className="mt-1 text-sm text-muted-foreground">{t("danger_zone_desc")}</p>
          <Button variant="danger-ghost" className="mt-3" onClick={() => setWipeStep(1)}>
            {t("clear_all_data")}
          </Button>
        </section>
      </div>

      <ImportPreviewDialog preview={preview} onClose={() => setPreview(null)} />
      <Sheet
        open={!!locked}
        onClose={() => setLocked(null)}
        title={tr("backup_locked_title")}
        footer={
          <Button
            size="lg"
            block
            loading={unlocking}
            disabled={!importPw}
            onClick={async () => {
              if (!locked) return;
              setUnlocking(true);
              try {
                setPreview(parseBackup(await decryptBackup(locked, importPw)));
                setLocked(null);
                setImportPw("");
              } catch (err) {
                toast.error(err instanceof Error && err.message ? err.message : t("invalid_backup"));
              } finally {
                setUnlocking(false);
              }
            }}
          >
            {tr("open")}
          </Button>
        }
      >
        <p className="mb-3 text-sm text-muted-foreground">{tr("backup_locked_body")}</p>
        <input type="password" value={importPw} onChange={(e) => setImportPw(e.target.value)} placeholder="Password" className={inputClass} />
      </Sheet>
      <ConfirmDialog
        open={wipeStep === 1}
        onOpenChange={(o) => !o && setWipeStep(0)}
        title={t("danger_zone")}
        description={t("clear_warning_1")}
        confirmLabel={t("yes")}
        cancelLabel={tr("cancel")}
        confirmVariant="primary"
        onConfirm={() => setWipeStep(2)}
      />
      <ConfirmDialog
        open={wipeStep === 2}
        onOpenChange={(o) => !o && setWipeStep(0)}
        title={t("clear_all_data")}
        description={t("clear_warning_2")}
        confirmLabel={t("clear_all_data")}
        cancelLabel={tr("cancel")}
        onConfirm={async () => {
          setWipeStep(0);
          await download();
          try {
            await wipeAllData();
            toast.success(t("all_data_cleared"));
            setTimeout(() => window.location.reload(), 1000);
          } catch {
            toast.error(tr("error_generic"));
          }
        }}
      />
    </>
  );
}

// ── Recycle bin & safety copies ──────────────────────────────────────────────

function SectionHeader({ icon: I, title, subtitle }: { icon: React.ElementType; title: string; subtitle?: string }) {
  return (
    <div className="mb-3 flex items-start gap-3">
      <Icon>
        <I className="h-5 w-5" />
      </Icon>
      <div>
        <h3 className="font-semibold leading-tight">{title}</h3>
        {subtitle && <p className="mt-0.5 text-sm text-muted-foreground">{subtitle}</p>}
      </div>
    </div>
  );
}

function BinPage() {
  const tr = useTr();
  return (
    <>
      <TopBar title={tr("recycle_bin")} back="/more" />
      <div className="mx-auto w-full max-w-2xl space-y-5 px-4 pb-10 pt-4 lg:px-6">
        <RecycleBinSection SectionHeader={SectionHeader} />
        <SnapshotsSection SectionHeader={SectionHeader} />
      </div>
    </>
  );
}

// ── App lock ─────────────────────────────────────────────────────────────────

function LockPage() {
  const tr = useTr();
  const t = useT();
  const [s, setS] = useState<Settings | null>(null);
  const [pair, setPair] = useState({ a: "", b: "" });
  const [verified, setVerified] = useState(false);
  const [verify, setVerify] = useState("");
  useEffect(() => {
    void initSettings().then(setS);
  }, []);

  useEffect(() => {
    const { a, b } = pair;
    if (a.length !== 4 || b.length !== 4) return;
    setPair({ a: "", b: "" });
    if (a !== b) {
      toast.error(t("pin_mismatch"));
      return;
    }
    void updateSettings({ pinCode: b, lockResetRequestedAt: undefined }).then((next) => {
      setS((x) => (x ? { ...x, pinCode: next.pinCode } : x));
      toast.success(t("pin_ready_save"));
    });
  }, [pair, t]);

  if (!s) return <TopBar title={tr("app_lock")} back="/more" />;
  const active = s.pinEnabled && /^\d{4}$/.test(s.pinCode);
  const unlocked = !active || verified;

  async function toggle() {
    if (!s) return;
    const next = !s.pinEnabled;
    if (next && !/^\d{4}$/.test(s.pinCode)) return toast.error(t("pin_enable_needs_pin"));
    if (!next && !unlocked) return;
    try {
      await updateSettings({ pinEnabled: next });
      setS({ ...s, pinEnabled: next });
      if (!next) setVerified(false);
    } catch {
      toast.error(tr("error_generic"));
    }
  }

  return (
    <>
      <TopBar title={tr("app_lock")} back="/more" />
      <div className="mx-auto w-full max-w-md space-y-5 px-4 pb-10 pt-4">
        <p className="text-sm text-muted-foreground">{t("pin_section_desc")}</p>
        {!unlocked ? (
          <div className="space-y-4 rounded-2xl border border-border bg-card p-5">
            <p className="text-center text-sm text-muted-foreground">{tr("lock_verify_first")}</p>
            <PinDots filled={verify.length} />
            <PinNumpad
              onDigit={(d) => {
                const next = (verify + d).slice(0, 4);
                if (next.length < 4) return setVerify(next);
                setVerify("");
                if (next === s.pinCode) setVerified(true);
                else toast.error(t("pin_wrong"));
              }}
              onBackspace={() => setVerify((v) => v.slice(0, -1))}
            />
          </div>
        ) : (
          <>
            <Group>
              <Row title={t("pin_require_lock")} subtitle={t("pin_require_lock_hint")} right={<Switch on={s.pinEnabled} onChange={() => void toggle()} label={t("pin_require_lock")} />} />
            </Group>
            <div className="rounded-2xl border border-border bg-card p-5">
              <p className="mb-1 text-sm font-medium text-muted-foreground">{t("pin_create_title")}</p>
              <PinDots filled={pair.a.length} />
              <p className="mb-1 mt-3 text-sm font-medium text-muted-foreground">{t("pin_confirm_title")}</p>
              <PinDots filled={pair.b.length} />
              <p className="mb-3 mt-2 text-xs text-muted-foreground">{t("pin_set_hint")}</p>
              <PinNumpad
                onDigit={(d) => setPair(({ a, b }) => (a.length < 4 ? { a: a + d, b } : b.length < 4 ? { a, b: b + d } : { a, b }))}
                onBackspace={() => setPair(({ a, b }) => (b.length ? { a, b: b.slice(0, -1) } : { a: a.slice(0, -1), b }))}
              />
            </div>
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
          {(["howto_udhar", "howto_payment", "howto_remind", "howto_backup"] as const).map((k) => (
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
      </div>
    </>
  );
}
