import { useEffect, useState, useCallback } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Save,
  Download,
  Upload,
  Store,
  Shield,
  Moon,
  Sun,
  Info,
  Database,
  Palette,
  Languages,
  Printer,
  Check,
  Lock,
  Cloud,
  CloudOff,
  LogOut,
  RefreshCw,
  ChevronRight,
  LifeBuoy,
} from "lucide-react";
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
import { PinNumpad, PinDots } from "@/pages/PinLock";
import { cn, todayLocal, daysAgo, shareOnWhatsApp } from "@/lib/utils";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { AccountModal } from "@/components/AccountModal";
import { AccountSecurity } from "@/components/AccountSecurity";
import { toast } from "sonner";
import { useT, useLanguage } from "@/contexts/LanguageContext";
import { useMode } from "@/contexts/ModeContext";
import {
  MODE_INFO,
  type AppMode,
} from "@/lib/modeConfig";
import {
  signOutAccount,
  onAuthChange,
  getCurrentUser,
  formatPakistaniPhone,
} from "@/lib/authService";
import { getLegacyBackupInfo, mergeLegacyCloudBackup } from "@/lib/cloudBackup";
import { flushOutbox, retryStuckItems, waitForOutboxEmpty, stopSync, isFullySynced } from "@/lib/syncService";
import { useSyncStatus } from "@/hooks/useData";
import { saveTextFile, isKept } from "@/lib/fileShare";
import { diagnosticsText, getErrorLog, clearErrorLog } from "@/lib/errorLog";
import { encryptBackup, decryptBackup, isEncryptedBackup, MIN_BACKUP_PASSWORD } from "@/lib/backupCrypto";

const MAX_IMPORT_BYTES = 25 * 1024 * 1024;
import { ImportPreviewDialog, RecycleBinSection, SnapshotsSection } from "@/components/DataSafety";
import type { User } from "firebase/auth";
import type { Settings } from "@/types";

/** Convert stored email (03001234567@bahi.app) back to display format */
function emailToDisplayPhone(email: string | null | undefined): string {
  if (!email) return "";
  const digits = email.replace("@bahi.app", "");
  return formatPakistaniPhone(digits);
}

// ─── Mode selector card ───────────────────────────────────────────────────────

interface ModeSelectorCardProps {
  info: (typeof MODE_INFO)[AppMode];
  isActive: boolean;
  onSelect: () => void;
}

function ModeSelectorCard({ info, isActive, onSelect }: ModeSelectorCardProps) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className={cn(
        "w-full text-left rounded-xl border-2 p-4 transition-all duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        isActive
          ? "border-primary bg-primary/5 ring-2 ring-primary/20"
          : "border-border bg-card hover:border-muted-foreground/30",
      )}
    >
      <div className="flex items-start gap-3">
        {/* Radio dot */}
        <div
          className={cn(
            "mt-0.5 w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 transition-colors",
            isActive ? "bg-primary border-primary" : "border-border",
          )}
        >
          {isActive && <Check className="w-3 h-3 text-primary-foreground" />}
        </div>

        <div className="flex-1 min-w-0">
          {/* Mode name + badge */}
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-semibold text-sm text-card-foreground">
              {info.label}
            </span>
            <span
              className={cn(
                "text-[10px] font-semibold px-2 py-0.5 rounded-full border",
                info.colorClasses,
              )}
            >
              {info.tagline}
            </span>
          </div>

          {/* Target audience */}
          <p className="text-xs text-muted-foreground mt-1">{info.audience}</p>

          {/* Feature list */}
          <ul className="mt-2.5 space-y-1">
            {info.features.map((feat) => (
              <li
                key={feat}
                className="flex items-center gap-1.5 text-xs text-muted-foreground"
              >
                <svg
                  className="w-3 h-3 text-primary shrink-0"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <polyline points="20 6 9 17 4 12" />
                </svg>
                {feat}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </button>
  );
}

// ─── Reusable binary choice card (language, printer) ─────────────────────────

function ChoiceCard<T extends string>({
  value,
  current,
  onClick,
  title,
  desc,
}: {
  value: T;
  current: T;
  onClick: () => void;
  title: string;
  desc: string;
}) {
  const active = current === value;
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex items-start gap-3 w-full p-4 rounded-xl border-2 text-left transition-all",
        active
          ? "border-primary bg-primary/5 ring-2 ring-primary/20"
          : "border-border hover:border-muted-foreground/30 bg-card",
      )}
    >
      <div
        className={cn(
          "w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 mt-0.5 transition-colors",
          active ? "bg-primary border-primary" : "border-border",
        )}
      >
        {active && <Check className="w-3 h-3 text-primary-foreground" />}
      </div>
      <div>
        <p className="font-semibold text-card-foreground text-sm">{title}</p>
        <p className="text-xs text-muted-foreground mt-0.5">{desc}</p>
      </div>
    </button>
  );
}

// ─── Section header ───────────────────────────────────────────────────────────

function SectionHeader({
  icon: Icon,
  title,
  subtitle,
}: {
  icon: React.ElementType;
  title: string;
  subtitle?: string;
}) {
  return (
    <div className="flex items-center gap-3 mb-4">
      <div className="p-2 rounded-lg bg-primary/10 shrink-0">
        <Icon className="w-4 h-4 text-primary" />
      </div>
      <div>
        <h3 className="font-display font-semibold text-card-foreground leading-tight">
          {title}
        </h3>
        {subtitle && (
          <p className="text-xs text-muted-foreground mt-0.5">{subtitle}</p>
        )}
      </div>
    </div>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────────

export default function SettingsPage() {
  const t = useT();
  const { lang, setLang, printerWidth, setPrinterWidth } = useLanguage();
  const { mode, setMode } = useMode();

  const [settings, setSettings] = useState<Settings | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [clearStep, setClearStep] = useState<0 | 1 | 2>(0);
  const [pinPair, setPinPair] = useState({ a: "", b: "" });

  // Cloud account / sync state
  const [cloudUser, setCloudUser] = useState<User | null>(getCurrentUser());
  const [legacyBackup, setLegacyBackup] = useState<{
    backedUpAt: string;
    shopName: string;
  } | null>(null);
  const [cloudBusy, setCloudBusy] = useState(false);
  const [showRemoveConfirm, setShowRemoveConfirm] = useState(false);
  const [showPhoneModal, setShowPhoneModal] = useState(false);
  const [importPreview, setImportPreview] = useState<ImportPreview | null>(null);
  // Optional backup password — kept only in memory, never saved.
  const [lockBackup, setLockBackup] = useState(false);
  const [backupPassword, setBackupPassword] = useState("");
  const [lockedImport, setLockedImport] = useState<string | null>(null);
  const [importPassword, setImportPassword] = useState("");
  const [unlocking, setUnlocking] = useState(false);
  const sync = useSyncStatus();

  useEffect(() => {
    initSettings().then((s) => {
      setSettings(s);
      setLoading(false);
    });
  }, []);

  useEffect(() => {
    const unsub = onAuthChange(async (user) => {
      setCloudUser(user);
      setLegacyBackup(user ? await getLegacyBackupInfo() : null);
    });
    return unsub;
  }, []);

  // PIN: stored as soon as both entries match (no separate Save step to forget).
  useEffect(() => {
    const { a, b } = pinPair;
    if (a.length !== 4 || b.length !== 4) return;
    setPinPair({ a: "", b: "" });
    if (a !== b) {
      toast.error(t("pin_mismatch"));
      return;
    }
    void updateSettings({ pinCode: b, lockResetRequestedAt: undefined }).then((next) => {
      setSettings((s) => (s ? { ...s, pinCode: next.pinCode } : s));
      toast.success(t("pin_ready_save"));
    });
  }, [pinPair.a, pinPair.b, t]);

  const pinPadDigit = useCallback((d: string) => {
    setPinPair(({ a, b }) => {
      if (a.length < 4) return { a: a + d, b };
      if (b.length < 4) return { a, b: b + d };
      return { a, b };
    });
  }, []);

  const pinPadBack = useCallback(() => {
    setPinPair(({ a, b }) => {
      if (b.length > 0) return { a, b: b.slice(0, -1) };
      return { a: a.slice(0, -1), b };
    });
  }, []);

  // While the lock is on, changing or disabling it needs the current PIN —
  // otherwise anyone holding an unlocked phone could switch it off.
  const [lockVerified, setLockVerified] = useState(false);
  const [verifyInput, setVerifyInput] = useState("");
  const lockActive = !!settings?.pinEnabled && /^\d{4}$/.test(settings?.pinCode ?? "");
  const lockUnlocked = !lockActive || lockVerified;
  const verifyDigit = (d: string) => {
    const next = (verifyInput + d).slice(0, 4);
    if (next.length < 4) return setVerifyInput(next);
    setVerifyInput("");
    if (next === settings?.pinCode) setLockVerified(true);
    else toast.error(t("pin_wrong"));
  };

  async function togglePinLock() {
    if (!settings) return;
    const next = !settings.pinEnabled;
    if (next && !/^\d{4}$/.test(settings.pinCode)) {
      toast.error(t("pin_enable_needs_pin"));
      return;
    }
    if (!next && !lockUnlocked) return;
    try {
      await updateSettings({ pinEnabled: next });
      // Keep any unsaved shop-detail edits in the form; only flip the switch.
      setSettings((s) => (s ? { ...s, pinEnabled: next } : s));
    } catch (err) {
      console.error(err);
      toast.error("Error");
      return;
    }
    if (!next) setLockVerified(false);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!settings) return;
    const taxRate = Number(settings.taxRate);
    if (!Number.isFinite(taxRate) || taxRate < 0 || taxRate > 100) {
      toast.error("Tax rate 0 se 100 ke darmiyan hona chahiye");
      return;
    }
    setSaving(true);
    try {
      // Only the shop-detail fields of this form are written; mode, language,
      // printer, PIN and dark mode are saved by their own controls.
      const next = await updateSettings({
        shopName: settings.shopName.trim() || "My Shop",
        ownerName: settings.ownerName.trim(),
        phone: settings.phone.trim(),
        address: settings.address.trim(),
        currency: settings.currency.trim() || "Rs.",
        taxRate: Math.round(taxRate * 100) / 100,
        receiptFooter: (settings.receiptFooter ?? "").trim(),
      });
      setSettings(next);
      toast.success(t("settings_saved"));
    } catch (err) {
      console.error(err);
      toast.error("Settings save nahi ho sakin — dobara koshish karein");
    } finally {
      setSaving(false);
    }
  }

  const backupPasswordOk = backupPassword.length >= MIN_BACKUP_PASSWORD;

  async function downloadBackup(): Promise<boolean> {
    try {
      const json = await exportData();
      // Safety backups (before wipe / remove) use the password when one is set.
      const locked = lockBackup && backupPasswordOk;
      const body = locked ? await encryptBackup(json, backupPassword) : json;
      const name = `bahi-backup-${todayLocal()}${locked ? "-locked" : ""}.json`;
      const res = await saveTextFile(name, body);
      // Closing the share sheet without saving anywhere is not a backup.
      if (!isKept(res)) {
        toast.warning("Backup kahin save nahi hua — dobara try karein aur WhatsApp/Drive par bhejein");
        return false;
      }
      await markExported();
      setSettings((s) => (s ? { ...s, lastExportAt: new Date().toISOString() } : s));
      return true;
    } catch (err) {
      console.error("[backup] export failed", err);
      toast.error("Backup file save nahi ho saki");
      return false;
    }
  }

  async function handleExport() {
    if (lockBackup && !backupPasswordOk) {
      toast.error(`Password kam az kam ${MIN_BACKUP_PASSWORD} characters ka rakhein`);
      return;
    }
    if (await downloadBackup()) toast.success(t("backup_downloaded"));
  }

  async function copyDiagnostics() {
    const [customers, transactions] = await Promise.all([db.customers.count(), db.transactions.count()]);
    const text = diagnosticsText({
      mode,
      sync: sync.phase,
      pending: sync.pending,
      stuck: sync.stuck,
      customers,
      transactions,
      lastBackup: settings?.lastExportAt ?? null,
    });
    try {
      await navigator.clipboard.writeText(text);
      toast.success("Report copy ho gayi — support ko WhatsApp par bhej dein");
    } catch {
      shareOnWhatsApp(text);
    }
  }

  async function unlockImport(e: React.FormEvent) {
    e.preventDefault();
    if (!lockedImport || unlocking) return;
    setUnlocking(true);
    try {
      const json = await decryptBackup(lockedImport, importPassword);
      setImportPreview(parseBackup(json));
      setLockedImport(null);
      setImportPassword("");
    } catch (err) {
      toast.error(err instanceof Error && err.message ? err.message : t("invalid_backup"));
    } finally {
      setUnlocking(false);
    }
  }

  function handleImport() {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json,application/json";
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      if (file.size > MAX_IMPORT_BYTES) {
        toast.error("Yeh file bohat bari hai — yeh Bahi backup nahi lagti");
        return;
      }
      try {
        const text = await file.text();
        if (isEncryptedBackup(text)) {
          setImportPassword("");
          setLockedImport(text);
          return;
        }
        setImportPreview(parseBackup(text));
      } catch (err) {
        toast.error(err instanceof Error && err.message ? err.message : t("invalid_backup"));
      }
    };
    input.click();
  }

  async function executeClearAll() {
    setClearStep(0);
    await downloadBackup(); // best effort; an internal safety copy is also made
    try {
      await wipeAllData();
      toast.success(t("all_data_cleared"));
      setTimeout(() => window.location.reload(), 1000);
    } catch (err) {
      console.error("[wipe] failed", err);
      toast.error("Data delete nahi ho saka — kuch nahi badla");
    }
  }

  async function handlePhoneAuthSuccess(
    user: User,
    legacy: { backedUpAt: string; shopName: string } | null,
  ) {
    setCloudUser(user);
    setLegacyBackup(legacy);
    setShowPhoneModal(false);
    toast.success("Account connected — cloud sync active hai ✓");
  }

  async function handleCloudSignOut() {
    if (sync.pending > 0 && !window.confirm(t("sign_out_unsynced") + "\n\nSign out anyway?")) return;
    // Phone stays in the device's account list so signing back in is one step.
    await signOutAccount();
    toast.success("Signed out. Data is still on this phone.");
  }

  async function handleSignOutAndRemove() {
    setShowRemoveConfirm(false);
    setCloudBusy(true);
    try {
      // Data leaves this phone only when the cloud provably has all of it:
      // every table finished its first full sync and nothing waits to upload.
      const uploaded = await waitForOutboxEmpty(20_000);
      if (!uploaded || !(await isFullySynced())) {
        toast.error(t("sign_out_unsynced"), { duration: 8000 });
        return;
      }
      // Last line of defence: a backup file the user keeps.
      if (!(await downloadBackup())) return;
      const phone = cloudUser?.email?.replace("@bahi.app", "") ?? "";
      stopSync();
      await signOutAccount(phone);
      await clearDeviceData();
      toast.success("Signed out and data removed from this phone");
      setTimeout(() => window.location.reload(), 1000);
    } catch (err) {
      console.error("[sign-out-remove] failed", err);
      toast.error("Kaam mukammal nahi hua — data phone par mehfooz hai");
    } finally {
      setCloudBusy(false);
    }
  }

  async function handleSyncNow() {
    setCloudBusy(true);
    try {
      if (sync.stuck > 0) await retryStuckItems();
      await flushOutbox();
    } finally {
      setCloudBusy(false);
    }
  }

  async function handleMergeLegacy() {
    setCloudBusy(true);
    try {
      const r = await mergeLegacyCloudBackup();
      toast.success(`${t("import_done")}: +${r.added}, ↻${r.updated}`);
    } catch {
      toast.error("Purana backup merge nahi ho saka. Internet check karein.");
    } finally {
      setCloudBusy(false);
    }
  }

  function formatBackupTime(iso: string): string {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "—";
    const diffMins = Math.floor((Date.now() - d.getTime()) / 60000);
    if (diffMins < 1) return "just now";
    if (diffMins < 60) return `${diffMins}m ago`;
    const diffHrs = Math.floor(diffMins / 60);
    if (diffHrs < 24) return `${diffHrs}h ago`;
    return d.toLocaleDateString("en-PK", {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
  }

  function toggleDarkMode() {
    if (!settings) return;
    const next = !settings.darkMode;
    setSettings((s) => (s ? { ...s, darkMode: next } : s));
    document.documentElement.classList.toggle("dark", next);
    void updateSettings({ darkMode: next });
  }

  if (loading || !settings) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="w-8 h-8 border-4 border-primary border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <div className="max-w-2xl mx-auto space-y-5 animate-fade-in">

      {/* ── Language ── */}
      <div className="bg-card rounded-xl border border-border p-5 shadow-sm">
        <SectionHeader icon={Languages} title={t("language")} />
        <div className="grid grid-cols-2 gap-3">
          <ChoiceCard
            value="en"
            current={lang}
            onClick={() => setLang("en")}
            title={t("language_english")}
            desc="Use the app in English"
          />
          <ChoiceCard
            value="ur"
            current={lang}
            onClick={() => setLang("ur")}
            title={t("language_urdu")}
            desc="اردو میں استعمال کریں"
          />
        </div>
      </div>

      {/* ── App Mode ── */}
      <div className="bg-card rounded-xl border border-border p-5 shadow-sm">
        <SectionHeader
          icon={Store}
          title={t("shop_mode")}
          subtitle="Apne kaam ke hisaab se features chunein. Kabhi bhi badal saktay hain."
        />

        <div className="space-y-3">
          {(["simple", "advanced", "pro"] as AppMode[]).map((m) => (
            <ModeSelectorCard
              key={m}
              info={MODE_INFO[m]}
              isActive={mode === m}
              onSelect={() => {
                void setMode(m);
                toast.success(`${MODE_INFO[m].label} mode active`);
              }}
            />
          ))}
        </div>

        {/* Contextual hint — only shown when a non-simple mode is active */}
        <AnimatePresence>
          {mode !== "simple" && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              className="overflow-hidden"
            >
              <div className="mt-3 flex items-start gap-2 p-3 bg-primary/5 border border-primary/15 rounded-lg">
                <Info className="w-4 h-4 text-primary shrink-0 mt-0.5" />
                <p className="text-xs text-muted-foreground">
                  Simple mode mein switch karne se extra features sidebar se
                  hata diye jayenge. Data safe rahega.
                </p>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* ── Printer Width ── */}
      <div className="bg-card rounded-xl border border-border p-5 shadow-sm">
        <SectionHeader icon={Printer} title={t("printer_width")} />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <ChoiceCard
            value="58mm"
            current={printerWidth}
            onClick={() => setPrinterWidth("58mm")}
            title={t("printer_58mm")}
            desc={t("printer_58mm_desc")}
          />
          <ChoiceCard
            value="80mm"
            current={printerWidth}
            onClick={() => setPrinterWidth("80mm")}
            title={t("printer_80mm")}
            desc={t("printer_80mm_desc")}
          />
        </div>
      </div>

      {/* ── Shop Details ── */}
      <motion.form
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        onSubmit={handleSave}
        className="bg-card rounded-xl border border-border p-5 shadow-sm"
      >
        <SectionHeader icon={Store} title={t("shop_details")} />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {[
            {
              label: t("shop_name"),
              key: "shopName" as const,
              placeholder: "My Dukan",
            },
            {
              label: t("owner_name"),
              key: "ownerName" as const,
              placeholder: "Owner",
            },
            {
              label: t("phone"),
              key: "phone" as const,
              placeholder: "03XX-XXXXXXX",
            },
            {
              label: t("currency_symbol"),
              key: "currency" as const,
              placeholder: "Rs.",
            },
          ].map((f) => (
            <div key={f.key}>
              <label className="block text-xs font-medium text-muted-foreground mb-1.5">
                {f.label}
              </label>
              <input
                value={settings[f.key]}
                onChange={(e) =>
                  setSettings((s) =>
                    s ? { ...s, [f.key]: e.target.value } : s,
                  )
                }
                placeholder={f.placeholder}
                className="w-full px-4 py-2.5 rounded-lg border border-input bg-background text-foreground text-sm focus:outline-none focus:ring-2 focus:ring-ring"
              />
            </div>
          ))}
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-muted-foreground mb-1.5">
              {t("address")}
            </label>
            <input
              value={settings.address}
              onChange={(e) =>
                setSettings((s) => (s ? { ...s, address: e.target.value } : s))
              }
              className="w-full px-4 py-2.5 rounded-lg border border-input bg-background text-foreground text-sm focus:outline-none focus:ring-2 focus:ring-ring"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-muted-foreground mb-1.5">
              {t("tax_rate")}
            </label>
            <input
              type="number"
              value={settings.taxRate || ""}
              placeholder="0"
              onChange={(e) =>
                setSettings((s) =>
                  s ? { ...s, taxRate: e.target.value === "" ? 0 : Number(e.target.value) } : s,
                )
              }
              className="w-full px-4 py-2.5 rounded-lg border border-input bg-background text-foreground text-sm font-mono focus:outline-none focus:ring-2 focus:ring-ring"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-muted-foreground mb-1.5">
              {t("receipt_footer")}
            </label>
            <input
              value={settings.receiptFooter || ""}
              placeholder="Thank you!"
              onChange={(e) =>
                setSettings((s) =>
                  s ? { ...s, receiptFooter: e.target.value } : s,
                )
              }
              className="w-full px-4 py-2.5 rounded-lg border border-input bg-background text-foreground text-sm focus:outline-none focus:ring-2 focus:ring-ring"
            />
          </div>
        </div>
        <button
          type="submit"
          disabled={saving}
          className="mt-4 flex items-center gap-2 px-5 py-2.5 bg-primary text-primary-foreground rounded-lg text-sm font-medium hover:opacity-90 transition disabled:opacity-60"
        >
          <Save className="w-4 h-4" />
          {saving ? t("loading") : t("save_settings")}
        </button>
      </motion.form>

      {/* ── Appearance ── */}
      <div className="bg-card rounded-xl border border-border p-5 shadow-sm">
        <SectionHeader icon={Palette} title={t("appearance")} />
        <button
          onClick={toggleDarkMode}
          className="flex items-center gap-4 w-full px-4 py-3.5 rounded-xl border border-border hover:bg-muted/50 transition text-left"
        >
          <div
            className={cn(
              "p-2 rounded-lg",
              settings.darkMode ? "bg-primary/10" : "bg-warning/10",
            )}
          >
            {settings.darkMode ? (
              <Moon className="w-4 h-4 text-primary" />
            ) : (
              <Sun className="w-4 h-4 text-warning" />
            )}
          </div>
          <div>
            <p className="text-sm font-medium text-card-foreground">
              {settings.darkMode ? t("dark_mode") : t("light_mode")}
            </p>
            <p className="text-xs text-muted-foreground">
              {settings.darkMode ? t("switch_to_light") : t("switch_to_dark")}
            </p>
          </div>
        </button>
      </div>

      {/* ── App PIN lock ── */}
      <div className="bg-card rounded-xl border border-border p-5 shadow-sm">
        <SectionHeader
          icon={Lock}
          title={t("pin_section_title")}
          subtitle={t("pin_section_desc")}
        />
        {!lockUnlocked ? (
          <div className="space-y-3">
            <p className="text-xs text-muted-foreground text-center">
              Lock badalne ya band karne ke liye pehle maujooda PIN darj karein
            </p>
            <PinDots filled={verifyInput.length} />
            <PinNumpad onDigit={verifyDigit} onBackspace={() => setVerifyInput((v) => v.slice(0, -1))} />
          </div>
        ) : (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-4 rounded-xl border border-border bg-muted/20 px-4 py-3">
            <div className="min-w-0">
              <p className="text-sm font-medium text-card-foreground">
                {t("pin_require_lock")}
              </p>
              <p className="text-xs text-muted-foreground mt-0.5">
                {t("pin_require_lock_hint")}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={settings.pinEnabled}
              onClick={() => void togglePinLock()}
              className={cn(
                "relative h-8 w-14 shrink-0 rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                settings.pinEnabled ? "bg-primary" : "bg-muted",
              )}
            >
              <span
                className={cn(
                  "absolute top-1 h-6 w-6 rounded-full bg-card shadow transition-all duration-200",
                  settings.pinEnabled ? "left-7" : "left-1",
                )}
              />
            </button>
          </div>

          <div>
            <p className="text-xs font-medium text-muted-foreground mb-1">
              {t("pin_create_title")}
            </p>
            <PinDots filled={pinPair.a.length} />
            <p className="text-xs font-medium text-muted-foreground mt-3 mb-1">
              {t("pin_confirm_title")}
            </p>
            <PinDots filled={pinPair.b.length} />
            <p className="text-xs text-muted-foreground mt-2 mb-3">
              {t("pin_set_hint")}
            </p>
            <PinNumpad onDigit={pinPadDigit} onBackspace={pinPadBack} />
          </div>
        </div>
        )}
      </div>

      {/* ── Cloud Backup ── */}
      <div className="bg-card rounded-xl border border-border p-5 shadow-sm">
        <SectionHeader
          icon={cloudUser ? Cloud : CloudOff}
          title="Cloud Backup"
          subtitle="Phone kho jaye toh bhi data safe rahe"
        />

        {!cloudUser ? (
          <div className="space-y-3">
            <div className="p-3 bg-warning/10 rounded-lg flex items-start gap-2">
              <Info className="w-4 h-4 text-warning shrink-0 mt-0.5" />
              <p className="text-xs text-warning font-medium">
                Cloud backup off hai. Phone reset ho ya app delete ho toh data
                kho sakta hai.
              </p>
            </div>

            <button
              onClick={() => setShowPhoneModal(true)}
              className="w-full flex items-center gap-4 px-4 py-3.5 bg-card border-2 border-primary/20 hover:border-primary/40 rounded-xl transition group shadow-sm"
            >
              <div className="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center shrink-0 group-hover:bg-primary/15 transition">
                <svg
                  className="w-5 h-5 text-primary"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07A19.5 19.5 0 0 1 4.69 10a19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 3.6 1.18h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" />
                </svg>
              </div>
              <div className="flex-1 text-left">
                <p className="text-sm font-semibold text-card-foreground">
                  Phone number se connect karein
                </p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  PIN se secure — free, fast, koi SMS nahi
                </p>
              </div>
              <ChevronRight className="w-4 h-4 text-muted-foreground group-hover:text-primary transition shrink-0" />
            </button>

            <div className="flex items-center justify-center gap-4 pt-1">
              {["Firebase Secured", "Auto-backup", "Cross-device sync"].map(
                (label) => (
                  <div
                    key={label}
                    className="flex items-center gap-1.5 text-[10px] text-muted-foreground"
                  >
                    <svg
                      className="w-3 h-3 text-success"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.5"
                    >
                      <polyline points="20 6 9 17 4 12" />
                    </svg>
                    {label}
                  </div>
                ),
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex items-center gap-3 p-3.5 bg-success/8 border border-success/20 rounded-xl">
              <div className="w-10 h-10 rounded-full bg-primary flex items-center justify-center shrink-0">
                <svg
                  className="w-5 h-5 text-white"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07A19.5 19.5 0 0 1 4.69 10a19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 3.6 1.18h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" />
                </svg>
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-card-foreground">
                  {emailToDisplayPhone(cloudUser.email)}
                </p>
                <p className="text-xs text-success font-medium">
                  Cloud backup active ✓
                </p>
              </div>
              <button
                onClick={handleCloudSignOut}
                className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground transition shrink-0"
                title="Disconnect"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>

            {/* Sync status */}
            <div className="flex items-center gap-2 text-xs px-1">
              {sync.phase === "error" || sync.phase === "update_required" ? (
                <CloudOff className="w-3.5 h-3.5 text-destructive shrink-0" />
              ) : sync.pending > 0 || sync.phase === "offline" ? (
                <RefreshCw className="w-3.5 h-3.5 text-warning shrink-0" />
              ) : (
                <Cloud className="w-3.5 h-3.5 text-success shrink-0" />
              )}
              <span className="text-muted-foreground">
                {sync.phase === "update_required"
                  ? sync.error
                  : sync.phase === "error"
                  ? `${t("sync_error")}${sync.error ? `: ${sync.error}` : ""}`
                  : sync.phase === "offline"
                    ? t("sync_offline")
                    : sync.pending > 0
                      ? `${sync.pending} ${t("sync_pending")}`
                      : t("sync_all_saved")}
                {sync.lastSyncedAt && sync.pending === 0 && sync.phase !== "error" && (
                  <span className="font-medium text-foreground">
                    {" "}· {formatBackupTime(new Date(sync.lastSyncedAt).toISOString())}
                  </span>
                )}
              </span>
            </div>
            {sync.stuck > 0 && (
              <p className="text-xs text-destructive px-1">
                ⚠ {sync.stuck} {t("sync_stuck")}
              </p>
            )}

            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={() => void handleSyncNow()}
                disabled={cloudBusy}
                className="flex items-center justify-center gap-2 px-4 py-2.5 bg-primary text-primary-foreground rounded-lg text-sm font-medium hover:opacity-90 transition disabled:opacity-60"
              >
                <RefreshCw className={cn("w-4 h-4", cloudBusy && "animate-spin")} />
                {sync.stuck > 0 ? t("sync_retry") : t("sync_now")}
              </button>
              <button
                onClick={() => setShowRemoveConfirm(true)}
                disabled={cloudBusy}
                className="flex items-center justify-center gap-2 px-4 py-2.5 bg-secondary text-secondary-foreground rounded-lg text-xs font-medium hover:opacity-90 transition disabled:opacity-60"
              >
                <LogOut className="w-4 h-4 shrink-0" />
                {t("sign_out_remove")}
              </button>
            </div>

            <AccountSecurity />

            {legacyBackup && (
              <div className="flex items-center gap-3 p-3 bg-muted/50 rounded-lg">
                <Info className="w-4 h-4 text-muted-foreground shrink-0" />
                <p className="flex-1 text-xs text-muted-foreground">
                  {t("legacy_backup_found")} ({formatBackupTime(legacyBackup.backedUpAt)})
                </p>
                <button
                  onClick={() => void handleMergeLegacy()}
                  disabled={cloudBusy}
                  className="px-3 py-1.5 rounded-lg bg-primary/10 text-primary text-xs font-medium hover:bg-primary/15 transition disabled:opacity-60"
                >
                  {t("legacy_backup_merge")}
                </button>
              </div>
            )}
            <p className="text-xs text-muted-foreground px-1">
              Har entry khud-ba-khud cloud par save hoti hai. Doosre phone par isi
              number se sign in karein — data wahan bhi aa jayega.
            </p>
          </div>
        )}
      </div>

      {/* ── Local Backup ── */}
      <div className="bg-card rounded-xl border border-border p-5 shadow-sm">
        <SectionHeader
          icon={Database}
          title={t("data_backup")}
          subtitle={t("data_backup_desc")}
        />
        <div className="flex flex-col sm:flex-row gap-3">
          <button
            onClick={handleExport}
            className="flex items-center justify-center gap-2 px-5 py-2.5 bg-success text-success-foreground rounded-lg text-sm font-medium hover:opacity-90 transition"
          >
            <Download className="w-4 h-4" /> {t("export_backup")}
          </button>
          <button
            onClick={handleImport}
            className="flex items-center justify-center gap-2 px-5 py-2.5 bg-info text-info-foreground rounded-lg text-sm font-medium hover:opacity-90 transition"
          >
            <Upload className="w-4 h-4" /> {t("import_backup")}
          </button>
        </div>
        <div className="mt-3 p-3 rounded-lg border border-border space-y-2">
          <label className="flex items-center gap-2 text-sm text-foreground">
            <input
              type="checkbox"
              checked={lockBackup}
              onChange={(e) => setLockBackup(e.target.checked)}
              className="w-4 h-4 accent-primary"
            />
            Backup file par password lagayein
          </label>
          {lockBackup && (
            <>
              <input
                type="password"
                autoComplete="new-password"
                value={backupPassword}
                onChange={(e) => setBackupPassword(e.target.value)}
                placeholder={`Password (kam az kam ${MIN_BACKUP_PASSWORD} characters)`}
                className="w-full px-3 py-2 rounded-lg border border-input bg-background text-sm"
              />
              <p className="text-xs text-warning">
                Yeh password kahin save nahi hota. Bhool gaye to yeh file kabhi nahi khulegi —
                isay likh kar mehfooz rakhein.
              </p>
            </>
          )}
        </div>
        <p className="mt-3 text-xs text-muted-foreground px-1">
          {t("last_backup_file")}:{" "}
          <span className="font-medium text-foreground">
            {settings.lastExportAt ? formatBackupTime(settings.lastExportAt) : t("never")}
          </span>
        </p>
        {(!settings.lastExportAt || daysAgo(settings.lastExportAt) >= 7) && (
          <div className="mt-2 p-3 bg-warning/10 rounded-lg flex items-start gap-2">
            <Info className="w-4 h-4 text-warning shrink-0 mt-0.5" />
            <p className="text-xs text-warning font-medium">{t("backup_reminder")}</p>
          </div>
        )}
        <div className="mt-3 flex items-start gap-2 p-3 bg-muted/50 rounded-lg">
          <Info className="w-4 h-4 text-muted-foreground shrink-0 mt-0.5" />
          <p className="text-xs text-muted-foreground">{t("import_warning")}</p>
        </div>
      </div>

      <RecycleBinSection SectionHeader={SectionHeader} />
      <SnapshotsSection SectionHeader={SectionHeader} />

      {/* ── Help ── */}
      <div className="bg-card rounded-xl border border-border p-5 shadow-sm">
        <SectionHeader
          icon={LifeBuoy}
          title="Madad / Support"
          subtitle="Masla ho to yeh report support ko bhejein — is mein aapke customers ya raqam nahi hoti"
        />
        <div className="flex flex-col sm:flex-row gap-3">
          <button
            onClick={() => void copyDiagnostics()}
            className="flex items-center justify-center gap-2 px-5 py-2.5 bg-secondary text-secondary-foreground rounded-lg text-sm font-medium hover:opacity-90 transition"
          >
            <LifeBuoy className="w-4 h-4" /> Support report copy karein
          </button>
          {getErrorLog().length > 0 && (
            <button
              onClick={() => {
                clearErrorLog();
                toast.success("Error log saaf ho gaya");
              }}
              className="px-5 py-2.5 rounded-lg text-sm text-muted-foreground hover:bg-muted transition"
            >
              Log saaf karein ({getErrorLog().length})
            </button>
          )}
        </div>
      </div>

      {/* ── Danger Zone ── */}
      <div className="bg-card rounded-xl border border-destructive/30 p-5 shadow-sm">
        <div className="flex items-center gap-3 mb-2">
          <div className="p-2 rounded-lg bg-destructive/10 shrink-0">
            <Shield className="w-4 h-4 text-destructive" />
          </div>
          <h3 className="font-display font-semibold text-destructive">
            {t("danger_zone")}
          </h3>
        </div>
        <p className="text-xs text-muted-foreground mb-4 ml-11">
          {t("danger_zone_desc")}
        </p>
        <button
          type="button"
          onClick={() => setClearStep(1)}
          className="flex items-center justify-center gap-2 px-5 py-2.5 bg-destructive text-destructive-foreground rounded-lg text-sm font-medium hover:opacity-90 transition"
        >
          {t("clear_all_data")}
        </button>
      </div>

      {/* ── Modals ── */}
      {showPhoneModal && (
        <AccountModal
          onSuccess={handlePhoneAuthSuccess}
          onClose={() => setShowPhoneModal(false)}
        />
      )}

      <ConfirmDialog
        open={showRemoveConfirm}
        onOpenChange={(o) => {
          if (!o) setShowRemoveConfirm(false);
        }}
        title={t("sign_out_remove")}
        description={t("sign_out_remove_confirm")}
        confirmLabel={t("sign_out")}
        cancelLabel={t("cancel")}
        onConfirm={() => void handleSignOutAndRemove()}
      />
      <ImportPreviewDialog preview={importPreview} onClose={() => setImportPreview(null)} />
      {lockedImport && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={(e) => void unlockImport(e)}
            className="bg-card rounded-xl border border-border p-5 w-full max-w-sm space-y-3 shadow-xl"
          >
            <h3 className="font-semibold text-card-foreground">Yeh backup password se band hai</h3>
            <p className="text-xs text-muted-foreground">
              Backup banate waqt jo password rakha tha woh darj karein.
            </p>
            <input
              type="password"
              autoFocus
              value={importPassword}
              onChange={(e) => setImportPassword(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-input bg-background text-sm"
              placeholder="Password"
            />
            <div className="flex gap-2">
              <button
                type="submit"
                disabled={unlocking || !importPassword}
                className="flex-1 py-2 bg-primary text-primary-foreground rounded-lg text-sm font-medium disabled:opacity-50"
              >
                {unlocking ? "Khol rahe hain…" : "Kholein"}
              </button>
              <button
                type="button"
                onClick={() => setLockedImport(null)}
                className="flex-1 py-2 bg-secondary text-secondary-foreground rounded-lg text-sm font-medium"
              >
                {t("cancel")}
              </button>
            </div>
          </form>
        </div>
      )}
      <ConfirmDialog
        open={clearStep === 1}
        onOpenChange={(o) => {
          if (!o) setClearStep(0);
        }}
        title={t("danger_zone")}
        description={t("clear_warning_1")}
        confirmLabel={t("yes")}
        cancelLabel={t("cancel")}
        confirmVariant="primary"
        onConfirm={() => setClearStep(2)}
      />
      <ConfirmDialog
        open={clearStep === 2}
        onOpenChange={(o) => {
          if (!o) setClearStep(0);
        }}
        title={t("clear_all_data")}
        description={t("clear_warning_2")}
        confirmLabel={t("clear_all_data")}
        cancelLabel={t("cancel")}
        onConfirm={() => void executeClearAll()}
      />

      <div className="text-center py-2">
        <p className="text-xs text-muted-foreground">{t("version_footer")}</p>
        <p className="text-xs text-muted-foreground mt-0.5">
          {t("offline_footer")}
        </p>
      </div>
    </div>
  );
}
