/**
 * DataPages.tsx — the pages that keep a shop's records safe: the backup file
 * (make, restore, delete everything) and the recycle bin with the automatic
 * safety copies. Every restore goes through one preview sheet that shows what
 * the file holds before anything changes.
 */
import { entriesCsv } from "@/lib/entriesFile";
import { productsToCsv } from "@/lib/itemsFile";
import { useBranchId, useBranchNames } from "@/hooks/useBranch";
import { useCallback, useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { toast } from "sonner";
import { AlertTriangle, Check, CheckCircle2, Download, FolderCheck, History, RotateCcw, ShieldCheck, Trash2, Upload, X, FileSpreadsheet } from "lucide-react";
import {
  db,
  applyImport,
  exportData,
  getSnapshotJson,
  getProductsWithStock,
  markExported,
  parseBackup,
  purgeTrashEntry,
  restoreFromTrash,
  wipeAllData,
  type ImportPreview,
} from "@/lib/db";
import { useTr, type TrKey } from "@/lib/tr";
import { useLanguage } from "@/contexts/LanguageContext";
import { useSettings } from "@/hooks/useData";
import { useBusy } from "@/hooks/useBusy";
import { cn, daysAgo, formatDate, todayLocal } from "@/lib/utils";
import { saveTextFile, isKept } from "@/lib/fileShare";
import { allowFileBackup, BACKUP_FOLDER, fileBackupState, fileBackupSupported, writeBackupFile, type FileBackupState } from "@/lib/backupFile";
import { Switch } from "@/ui/Switch";
import { updateSettings } from "@/data/settings";
import {
  encryptBackup,
  decryptBackup,
  isEncryptedBackup,
  MIN_BACKUP_PASSWORD,
  NewerBackupError,
  WrongPasswordError,
} from "@/lib/backupCrypto";
import { TopBar } from "@/ui/TopBar";
import { EmptyState, Group } from "@/ui/List";
import { Button } from "@/ui/Button";
import { Sheet } from "@/ui/Sheet";
import { Field } from "@/ui/Field";
import { Money } from "@/ui/Money";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { expenseLabel, relativeDay, timeOf } from "@/screens/shared";
import type { TrashEntry, TransactionType } from "@/types";

const MAX_IMPORT_BYTES = 25 * 1024 * 1024;

type Tr = ReturnType<typeof useTr>;

function agoText(iso: string | undefined, tr: Tr): string {
  if (!iso) return tr("never");
  const d = daysAgo(iso);
  return d <= 0 ? tr("today") : d === 1 ? tr("yesterday") : tr("days_ago", { n: d });
}

/** Save the whole shop as a file. Returns true only if the person kept it. */
async function saveBackupFile(tr: Tr, password?: string): Promise<boolean> {
  try {
    const json = await exportData();
    const body = password ? await encryptBackup(json, password) : json;
    const res = await saveTextFile(`bahi-backup-${todayLocal()}${password ? "-locked" : ""}.json`, body);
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
}

// ── Backup file ──────────────────────────────────────────────────────────────

export function BackupPage() {
  const tr = useTr();
  const settings = useSettings();
  const [lockOn, setLockOn] = useState(false);
  const [pw, setPw] = useState("");
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [locked, setLocked] = useState<string | null>(null);
  const [importPw, setImportPw] = useState("");
  const [wipeStep, setWipeStep] = useState<0 | 1 | 2>(0);
  const [busy, run] = useBusy();
  const [unlocking, runUnlock] = useBusy();
  const pwOk = pw.length >= MIN_BACKUP_PASSWORD;
  const old = !settings?.lastExportAt || daysAgo(settings.lastExportAt) >= 7;

  function pickFile() {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json,application/json";
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      if (file.size > MAX_IMPORT_BYTES) return void toast.error(tr("file_too_big"));
      try {
        const text = await file.text();
        if (isEncryptedBackup(text)) {
          setImportPw("");
          setLocked(text);
          return;
        }
        setPreview(parseBackup(text));
      } catch {
        toast.error(tr("backup_bad_file"));
      }
    };
    input.click();
  }

  return (
    <>
      <TopBar title={tr("backup_file")} back="/more" />
      <div className="mx-auto w-full max-w-2xl space-y-5 px-4 pb-10 pt-4 lg:px-6">
        <div
          role="status"
          className={cn(
            "flex items-start gap-3 rounded-2xl border p-4",
            old ? "border-warning/40 bg-warning/10" : "border-success/30 bg-success/5",
          )}
        >
          {old ? (
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-warning" />
          ) : (
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-success" />
          )}
          <div className="min-w-0 text-sm">
            <p className="font-semibold text-foreground">
              {tr(fileBackupSupported() ? "last_backup_off" : "last_backup")}: {agoText(settings?.lastExportAt, tr)}
            </p>
            <p className="mt-0.5 text-muted-foreground">{old ? tr("backup_old") : tr("backup_ok")}</p>
          </div>
        </div>

        <ShopContents />

        <DailyFile />

        <section className="rounded-2xl border border-border bg-card p-4">
          <p className="text-sm text-muted-foreground">{tr("backup_explain")}</p>
          <label className="mt-4 flex min-h-11 cursor-pointer items-center gap-3 text-sm font-medium">
            <input
              type="checkbox"
              checked={lockOn}
              onChange={(e) => setLockOn(e.target.checked)}
              className="h-5 w-5 shrink-0 accent-[hsl(var(--primary))]"
            />
            {tr("backup_password_q")}
          </label>
          {lockOn && (
            <div className="mt-2 space-y-2">
              <Field
                label={tr("password")}
                type="password"
                autoComplete="new-password"
                value={pw}
                onChange={(e) => setPw(e.target.value)}
                placeholder={tr("backup_password_ph", { n: MIN_BACKUP_PASSWORD })}
                error={pw && !pwOk ? tr("backup_password_short", { n: MIN_BACKUP_PASSWORD }) : undefined}
              />
              <p className="flex gap-2 text-sm text-warning">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                {tr("backup_password_warn")}
              </p>
            </div>
          )}
          <Button
            size="lg"
            block
            className="mt-4"
            loading={busy}
            disabled={lockOn && !pwOk}
            icon={<Download className="h-5 w-5" />}
            onClick={() =>
              run(async () => {
                if (await saveBackupFile(tr, lockOn ? pw : undefined)) toast.success(tr("backup_saved"));
              })
            }
          >
            {tr("make_backup")}
          </Button>
        </section>

        <section className="rounded-2xl border border-border bg-card p-4">
          <p className="font-semibold">{tr("import_title")}</p>
          <p className="mt-1 text-sm text-muted-foreground">{tr("restore_hint")}</p>
          {fileBackupSupported() && <p className="mt-2 text-sm text-muted-foreground">{tr("file_backup_where", { folder: BACKUP_FOLDER })}</p>}
          <Button size="lg" block variant="secondary" className="mt-4" icon={<Upload className="h-5 w-5" />} onClick={pickFile}>
            {tr("restore_backup")}
          </Button>
        </section>

        <Spreadsheets />

        <SafetyCopies onPreview={setPreview} />

        <section className="rounded-2xl border border-destructive/30 bg-card p-4">
          <p className="font-semibold text-destructive">{tr("danger_title")}</p>
          <p className="mt-1 text-sm text-muted-foreground">{tr("danger_body")}</p>
          <Button variant="danger-ghost" className="mt-3" icon={<Trash2 className="h-4 w-4" />} onClick={() => setWipeStep(1)}>
            {tr("danger_title")}
          </Button>
        </section>
      </div>

      <ImportSheet preview={preview} onClose={() => setPreview(null)} />

      <Sheet
        open={!!locked}
        onClose={() => setLocked(null)}
        title={tr("backup_locked_title")}
        subtitle={tr("backup_locked_body")}
        footer={
          <Button
            size="lg"
            block
            loading={unlocking}
            disabled={!importPw}
            onClick={() =>
              runUnlock(async () => {
                if (!locked) return;
                try {
                  setPreview(parseBackup(await decryptBackup(locked, importPw)));
                  setLocked(null);
                  setImportPw("");
                } catch (err) {
                  toast.error(
                    err instanceof WrongPasswordError
                      ? tr("backup_wrong_password")
                      : err instanceof NewerBackupError
                        ? tr("backup_newer")
                        : tr("backup_bad_file"),
                  );
                }
              })
            }
          >
            {tr("open")}
          </Button>
        }
      >
        <Field
          label={tr("password")}
          type="password"
          autoComplete="current-password"
          value={importPw}
          onChange={(e) => setImportPw(e.target.value)}
        />
      </Sheet>

      <ConfirmDialog
        open={wipeStep === 1}
        onOpenChange={(o) => !o && setWipeStep(0)}
        title={tr("wipe_q1")}
        description={tr("wipe_body1")}
        confirmLabel={tr("continue")}
        cancelLabel={tr("cancel")}
        onConfirm={() => setWipeStep(2)}
      />
      <ConfirmDialog
        open={wipeStep === 2}
        onOpenChange={(o) => !o && setWipeStep(0)}
        title={tr("wipe_q2")}
        description={tr("wipe_body2")}
        confirmLabel={tr("danger_title")}
        cancelLabel={tr("cancel")}
        onConfirm={async () => {
          setWipeStep(0);
          // The file must be kept before anything is deleted.
          if (!(await saveBackupFile(tr))) return void toast.error(tr("wipe_need_backup"), { duration: 8000 });
          try {
            await wipeAllData();
            toast.success(tr("wipe_done"));
            setTimeout(() => window.location.reload(), 1000);
          } catch {
            toast.error(tr("error_generic"));
          }
        }}
      />
    </>
  );
}

// ── Daily backup file (Android app) ─────────────────────────────────────────

/** The file Bahi writes every day in Documents/Bahi, with its on/off switch. */
function DailyFile() {
  const tr = useTr();
  const { lang } = useLanguage();
  const settings = useSettings();
  const [state, setState] = useState<FileBackupState | null>(null);
  const [busy, run] = useBusy();
  useEffect(() => {
    void fileBackupState().then(setState);
  }, []);
  if (!fileBackupSupported() || !settings) return null;
  const on = settings.fileBackup !== false;

  const saveNow = () =>
    run(async () => {
      const next = await writeBackupFile({ force: true });
      setState(next);
      if (next.problem === "permission") toast.error(tr("file_backup_need_allow"));
      else if (next.problem) toast.error(tr("file_backup_failed"));
      else toast.success(tr("file_backup_saved", { folder: BACKUP_FOLDER }));
    });
  const allow = () =>
    run(async () => {
      if (!(await allowFileBackup())) return void toast.error(tr("file_backup_denied"), { duration: 8000 });
      setState(await writeBackupFile({ force: true }));
      toast.success(tr("file_backup_saved", { folder: BACKUP_FOLDER }));
    });
  const last = state?.at ? `${relativeDay(state.at, tr, lang)}, ${timeOf(state.at, lang)}` : tr("never");

  return (
    <section className="rounded-2xl border border-border bg-card p-4">
      <div className="flex items-start gap-3">
        <FolderCheck className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="font-semibold">{tr("file_backup_title")}</p>
          <p className="mt-1 text-sm text-muted-foreground">{tr("file_backup_body", { folder: BACKUP_FOLDER })}</p>
        </div>
        <Switch
          on={on}
          label={tr("file_backup_title")}
          onChange={() =>
            void updateSettings({ fileBackup: !on }).then(() => {
              if (!on) void writeBackupFile({ force: true }).then(setState);
            })
          }
        />
      </div>
      {on && (
        <>
          <p className="mt-3 text-sm">
            <span className="text-muted-foreground">{tr("file_backup_last")}:</span> <span className="font-medium">{last}</span>
            {state?.path && (
              <bdi dir="ltr" className="mt-0.5 block break-all text-xs text-muted-foreground">
                Documents/{state.path}
              </bdi>
            )}
          </p>
          {state?.problem === "permission" ? (
            <div className="mt-3 rounded-xl bg-warning/10 p-3 text-sm">
              <p className="flex gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
                {tr("file_backup_need_allow")}
              </p>
              <Button className="mt-2" size="sm" loading={busy} onClick={allow}>
                {tr("file_backup_allow")}
              </Button>
            </div>
          ) : (
            <Button className="mt-3" size="sm" variant="secondary" loading={busy} onClick={saveNow}>
              {tr("file_backup_now")}
            </Button>
          )}
        </>
      )}
      <p className="mt-3 text-xs text-muted-foreground">{tr("file_backup_onphone")}</p>
    </section>
  );
}

// ── Restore preview ──────────────────────────────────────────────────────────

const TABLE_KEY: Record<string, TrKey> = {
  customers: "imp_customers",
  suppliers: "imp_suppliers",
  transactions: "imp_transactions",
  products: "imp_products",
  expenses: "imp_expenses",
  kists: "imp_kists",
  kistInstallments: "imp_kistInstallments",
  cheques: "imp_cheques",
  stockAdjustments: "imp_stockAdjustments",
};

export function ImportSheet({ preview, onClose }: { preview: ImportPreview | null; onClose: () => void }) {
  const tr = useTr();
  const { lang } = useLanguage();
  const [mode, setMode] = useState<"merge" | "replace">("merge");
  const [busy, run] = useBusy();
  const made = preview?.exportedAt
    ? `${relativeDay(preview.exportedAt, tr, lang)}, ${timeOf(preview.exportedAt, lang)}`
    : "—";

  const apply = () =>
    run(async () => {
      if (!preview) return;
      try {
        const r = await applyImport(preview, mode);
        const removed = r.removed ? ` · ${tr("import_done_removed", { n: r.removed })}` : "";
        const kept = r.skippedDeleted ? ` · ${tr("import_kept_deleted", { n: r.skippedDeleted })}` : "";
        toast.success(tr("import_done", { added: r.added, updated: r.updated }) + removed + kept, { duration: kept ? 8000 : 4000 });
        onClose();
        setTimeout(() => window.location.reload(), 1200);
      } catch {
        toast.error(tr("error_generic"));
      }
    });

  return (
    <Sheet
      open={!!preview}
      onClose={() => !busy && onClose()}
      title={tr("import_title")}
      subtitle={tr("import_from", { date: made, n: preview?.total ?? 0 })}
      focusField={false}
      footer={
        <Button size="lg" block loading={busy} variant={mode === "replace" ? "gave" : "primary"} onClick={apply}>
          {tr("restore")}
        </Button>
      }
    >
      {preview && (
        <ul className="grid grid-cols-2 gap-x-4 gap-y-1.5 rounded-2xl bg-muted/60 p-3 text-sm">
          {Object.entries(preview.counts)
            .filter(([, n]) => n > 0)
            .map(([table, n]) => (
              <li key={table} className="flex justify-between gap-2">
                <span className="truncate text-muted-foreground">{TABLE_KEY[table] ? tr(TABLE_KEY[table]) : table}</span>
                <span className="num font-medium">{n}</span>
              </li>
            ))}
        </ul>
      )}
      {!!preview?.skipped && (
        <p className="mt-2 flex gap-2 text-sm text-warning">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          {tr("import_damaged", { n: preview.skipped })}
        </p>
      )}
      <div role="radiogroup" aria-label={tr("import_title")} className="mt-4 space-y-2">
        {(["merge", "replace"] as const).map((m) => {
          const on = mode === m;
          const danger = m === "replace";
          return (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => setMode(m)}
              className={cn(
                "flex w-full items-start gap-3 rounded-2xl border-2 p-3 text-start transition-colors",
                on ? (danger ? "border-destructive bg-destructive/5" : "border-primary bg-primary/5") : "border-border bg-card",
              )}
            >
              <span
                className={cn(
                  "mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full border-2",
                  on ? (danger ? "border-destructive bg-destructive" : "border-primary bg-primary") : "border-input",
                )}
              >
                {on && <Check className="h-3 w-3 text-primary-foreground" />}
              </span>
              <span>
                <span className="block font-semibold">{tr(m === "merge" ? "import_merge" : "import_replace")}</span>
                <span className="mt-0.5 block text-sm text-muted-foreground">
                  {tr(m === "merge" ? "import_merge_body" : "import_replace_body")}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </Sheet>
  );
}

// ── Recycle bin & safety copies ──────────────────────────────────────────────

const KIND_KEY: Record<TrashEntry["kind"], TrKey> = {
  customer: "kind_customer",
  supplier: "kind_supplier",
  transaction: "kind_transaction",
  product: "kind_product",
  expense: "kind_expense",
  cheque: "kind_cheque",
  kist: "kind_kist",
  cash: "kind_cash",
  batch: "kind_batch",
  serial: "kind_serial",
  staff: "kind_staff",
  branch: "kind_branch",
};

const TXN_KEY: Record<TransactionType, TrKey> = {
  credit: "udhar",
  payment: "payment_received",
  sale: "txn_sale",
  purchase: "txn_purchase",
  supplier_payment: "txn_supplier_payment",
  return: "txn_return",
};

const OTHER_DEVICE = " (deleted on another device)";

/** What a bin entry was, in the person's language, read from the saved record. */
function describe(e: TrashEntry, tr: Tr): { title: string; amount?: number; extra?: string } {
  const main = e.records[0]?.data ?? {};
  const str = (k: string) => (typeof main[k] === "string" ? (main[k] as string) : "");
  const num = (k: string) => (typeof main[k] === "number" ? (main[k] as number) : undefined);
  const plain = e.label.endsWith(OTHER_DEVICE) ? e.label.slice(0, -OTHER_DEVICE.length) : e.label;
  switch (e.kind) {
    case "transaction": {
      const type = str("type") as TransactionType;
      const who = str("customerName") || str("supplierName");
      const what = TXN_KEY[type] ? tr(TXN_KEY[type]) : tr("kind_transaction");
      return { title: who ? `${what} · ${who}` : what, amount: num("amount"), extra: str("description") || undefined };
    }
    case "expense":
      return { title: `${tr("kind_expense")} · ${expenseLabel(str("category"), tr)}`, amount: num("amount") };
    case "cheque":
      return { title: `${tr("kind_cheque")} · ${str("partyName") || plain}`, amount: num("amount") };
    case "cash":
      return {
        title: `${tr(str("direction") === "in" ? "cash_added" : "cash_taken_out")}${str("note") ? ` · ${str("note")}` : ""}`,
        amount: num("amount"),
      };
    default: {
      const entries = e.records.length - 1;
      return {
        title: `${tr(KIND_KEY[e.kind])} · ${plain}`,
        extra: entries > 0 && (e.kind === "customer" || e.kind === "supplier") ? tr("bin_with_entries", { n: entries }) : undefined,
      };
    }
  }
}

const SNAP_KEY: Record<string, TrKey> = {
  "Daily automatic": "snap_daily",
  "Before replace-import": "snap_before_replace",
  "Before delete-all": "snap_before_wipe",
};

export function BinPage() {
  const tr = useTr();
  const { lang } = useLanguage();
  const entries = useLiveQuery(() => db.trash.orderBy("deletedAt").reverse().limit(200).toArray(), []);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [forget, setForget] = useState<TrashEntry | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);

  const restore = useCallback(
    async (id: string) => {
      setBusyId(id);
      try {
        await restoreFromTrash(id);
        toast.success(tr("restored"));
      } catch {
        toast.error(tr("error_generic"));
      } finally {
        setBusyId(null);
      }
    },
    [tr],
  );

  return (
    <>
      <TopBar title={tr("recycle_bin")} back="/more" />
      <div className="mx-auto w-full max-w-2xl space-y-6 px-4 pb-10 pt-4 lg:px-6">
        {entries && entries.length === 0 ? (
          <div className="rounded-2xl border border-border bg-card">
            <EmptyState icon={<Trash2 className="h-6 w-6" />} title={tr("bin_empty_title")} body={tr("bin_empty_body")} />
          </div>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">{tr("bin_explain")}</p>
            <Group>
              {(entries ?? []).map((e) => {
                const d = describe(e, tr);
                const remote = e.label.endsWith(OTHER_DEVICE);
                return (
                  <div key={e.id} className="flex items-center gap-3 px-4 py-3">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium" dir="auto">
                        {d.title}
                      </p>
                      <p className="truncate text-sm text-muted-foreground">
                        {d.amount !== undefined && (
                          <>
                            <Money value={d.amount} className="font-medium text-foreground" />
                            {" · "}
                          </>
                        )}
                        <bdi>{relativeDay(e.deletedAt, tr, lang)}</bdi>
                        {d.extra && (
                          <>
                            {" · "}
                            <bdi>{d.extra}</bdi>
                          </>
                        )}
                        {remote && ` · ${tr("bin_other_device")}`}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="secondary"
                      loading={busyId === e.id}
                      icon={<RotateCcw className="h-4 w-4" />}
                      onClick={() => void restore(e.id)}
                    >
                      {tr("restore")}
                    </Button>
                    <button
                      type="button"
                      aria-label={tr("delete_forever")}
                      onClick={() => setForget(e)}
                      className="grid h-11 w-11 shrink-0 place-items-center rounded-xl text-muted-foreground transition hover:bg-destructive/10 hover:text-destructive"
                    >
                      <X className="h-5 w-5" />
                    </button>
                  </div>
                );
              })}
            </Group>
          </>
        )}

        <SafetyCopies onPreview={setPreview} />
      </div>

      <ImportSheet preview={preview} onClose={() => setPreview(null)} />
      <ConfirmDialog
        open={!!forget}
        onOpenChange={(o) => !o && setForget(null)}
        title={tr("delete_forever_q")}
        description={tr("delete_forever_body")}
        confirmLabel={tr("delete_forever")}
        cancelLabel={tr("cancel")}
        onConfirm={async () => {
          if (forget) await purgeTrashEntry(forget.id);
          setForget(null);
        }}
      />
    </>
  );
}

/** The automatic safety copies kept on this phone (daily, and before a restore or delete-all). */
function SafetyCopies({ onPreview }: { onPreview: (p: ImportPreview) => void }) {
  const tr = useTr();
  const { lang } = useLanguage();
  const snapshots = useLiveQuery(
    async () =>
      (await db.snapshots.orderBy("createdAt").reverse().toArray()).map(({ json, ...rest }) => ({ ...rest, size: json.length })),
    [],
  );

  async function openSnapshot(id: string) {
    const json = await getSnapshotJson(id);
    if (!json) return;
    try {
      onPreview(parseBackup(json));
    } catch {
      toast.error(tr("backup_bad_file"));
    }
  }

  async function saveSnapshot(id: string, createdAt: string) {
    const json = await getSnapshotJson(id);
    if (!json) return;
    try {
      const res = await saveTextFile(`bahi-safety-copy-${createdAt.slice(0, 16).replace(/[:T]/g, "-")}.json`, json);
      if (!isKept(res)) toast.warning(tr("backup_not_kept"));
    } catch {
      toast.error(tr("file_not_saved"));
    }
  }

  return (
        <section>
          <div className="mb-2 flex items-start gap-3 px-1">
            <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-success" />
            <div>
              <h2 className="font-semibold">{tr("snapshots_title")}</h2>
              <p className="text-sm text-muted-foreground">{tr("snapshots_body")}</p>
            </div>
          </div>
          {snapshots && snapshots.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-border p-4 text-sm text-muted-foreground">{tr("snapshots_empty")}</p>
          ) : (
            <Group>
              {(snapshots ?? []).map((s) => (
                <div key={s.id} className="flex items-center gap-3 px-4 py-3">
                  <History className="h-5 w-5 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">
                      <bdi>{relativeDay(s.createdAt, tr, lang)}</bdi>, <bdi>{timeOf(s.createdAt, lang)}</bdi>
                    </p>
                    <p className="truncate text-sm text-muted-foreground">
                      {SNAP_KEY[s.reason] ? tr(SNAP_KEY[s.reason]) : s.reason} · <span dir="ltr">{Math.max(1, Math.round(s.size / 1024))} KB</span>
                    </p>
                  </div>
                  <Button size="sm" variant="secondary" icon={<RotateCcw className="h-4 w-4" />} onClick={() => void openSnapshot(s.id)}>
                    {tr("restore")}
                  </Button>
                  <button
                    type="button"
                    aria-label={tr("save_file")}
                    onClick={() => void saveSnapshot(s.id, s.createdAt)}
                    className="grid h-11 w-11 shrink-0 place-items-center rounded-xl text-muted-foreground transition hover:bg-muted hover:text-foreground"
                  >
                    <Download className="h-5 w-5" />
                  </button>
                </div>
              ))}
            </Group>
          )}
        </section>
  );
}

/** What a backup holds: the counts, so the person can see nothing is missing. */
function ShopContents() {
  const tr = useTr();
  const { lang } = useLanguage();
  const c = useLiveQuery(async () => {
    const [customers, suppliers, entries, items, expenses, first] = await Promise.all([
      db.customers.count(),
      db.suppliers.count(),
      db.transactions.count(),
      db.products.count(),
      db.expenses.count(),
      db.transactions.orderBy("date").first(),
    ]);
    return { customers, suppliers, entries, items, expenses, since: first?.date };
  }, []);
  if (!c) return null;
  const n = (v: number) => v.toLocaleString(lang === "ur" ? "ur-PK" : "en-PK");
  const cells: [TrKey, number][] = [
    ["customers", c.customers],
    ["suppliers", c.suppliers],
    ["sc_entries", c.entries],
    ["sc_expenses", c.expenses],
    ...(c.items ? ([["sc_items", c.items]] as [TrKey, number][]) : []),
  ];
  return (
    <section className="rounded-2xl border border-border bg-card p-4">
      <p className="font-semibold">{tr("sc_title")}</p>
      {c.since && <p className="text-sm text-muted-foreground">{tr("sc_since", { date: formatDate(c.since) })}</p>}
      <div className="mt-3 grid grid-cols-3 gap-2">
        {cells.map(([k, v]) => (
          <div key={k} className="rounded-xl bg-muted/50 px-2 py-2 text-center">
            <p className="num text-lg font-bold">{n(v)}</p>
            <p className="truncate text-xs text-muted-foreground">{tr(k)}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

/** Spreadsheets for the accountant: every entry, and (with items) the item list. */
function Spreadsheets() {
  const tr = useTr();
  const [busy, run] = useBusy();
  const branchOn = useBranchId() !== null;
  const branchNames = useBranchNames();
  const hasItems = useLiveQuery(() => db.products.count(), []);

  const save = (name: string, make: () => Promise<string>) =>
    run(async () => {
      try {
        const res = await saveTextFile(name, await make(), "text/csv");
        if (!isKept(res)) toast.warning(tr("file_not_saved"));
      } catch {
        toast.error(tr("file_not_saved"));
      }
    });

  return (
    <section className="rounded-2xl border border-border bg-card p-4">
      <p className="font-semibold">{tr("sheets_title")}</p>
      <p className="mt-0.5 text-sm text-muted-foreground">{tr("sheets_body")}</p>
      <div className="mt-3 grid gap-2">
        <Button
          variant="secondary"
          block
          loading={busy}
          icon={<FileSpreadsheet className="h-5 w-5" />}
          onClick={() =>
            save(`bahi-all-entries-${todayLocal()}.csv`, async () => {
              const [txns, expenses, customers, suppliers] = await Promise.all([db.transactions.toArray(), db.expenses.toArray(), db.customers.toArray(), db.suppliers.toArray()]);
              const names = new Map([...customers, ...suppliers].map((p) => [p.id, p.name]));
              return entriesCsv(txns, expenses, names, branchOn ? branchNames : undefined);
            })
          }
        >
          {tr("sheets_entries")}
        </Button>
        {!!hasItems && (
          <Button
            variant="secondary"
            block
            loading={busy}
            icon={<FileSpreadsheet className="h-5 w-5" />}
            onClick={() => save(`bahi-items-${todayLocal()}.csv`, async () => productsToCsv(await getProductsWithStock()))}
          >
            {tr("sheets_items")}
          </Button>
        )}
      </div>
    </section>
  );
}
