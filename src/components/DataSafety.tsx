/**
 * DataSafety.tsx — Settings sections that protect the shopkeeper's data:
 * import preview (merge / replace), Recycle Bin, automatic safety copies.
 * Styled with the same card/button classes as the rest of Settings.
 */
import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import * as Dialog from "@radix-ui/react-dialog";
import { Trash2, RotateCcw, History, Download, Check } from "lucide-react";
import { toast } from "sonner";
import {
  db,
  applyImport,
  restoreFromTrash,
  purgeTrashEntry,
  getSnapshotJson,
  type ImportPreview,
} from "@/lib/db";
import { cn, formatDateTime } from "@/lib/utils";
import { useT } from "@/contexts/LanguageContext";
import { saveTextFile } from "@/lib/fileShare";

const TABLE_LABELS: Record<string, string> = {
  customers: "Customers",
  suppliers: "Suppliers",
  transactions: "Transactions",
  products: "Products",
  expenses: "Expenses",
  kists: "Kist plans",
  kistInstallments: "Installments",
  cheques: "Cheques",
  stockAdjustments: "Stock adjustments",
};

// ── Import preview ──────────────────────────────────────────────────────────

export function ImportPreviewDialog({
  preview,
  onClose,
}: {
  preview: ImportPreview | null;
  onClose: () => void;
}) {
  const t = useT();
  const [mode, setMode] = useState<"merge" | "replace">("merge");
  const [busy, setBusy] = useState(false);

  async function run() {
    if (!preview) return;
    setBusy(true);
    try {
      const r = await applyImport(preview, mode);
      toast.success(
        `${t("import_done")}: +${r.added}, ↻${r.updated}${r.removed ? `, −${r.removed}` : ""}`,
      );
      onClose();
      setTimeout(() => window.location.reload(), 1200);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("invalid_backup"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog.Root open={!!preview} onOpenChange={(o) => !o && !busy && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[100] bg-black/60" />
        <Dialog.Content
          className="fixed left-1/2 top-1/2 z-[101] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-xl border border-border bg-card p-5 shadow-xl outline-none max-h-[90vh] overflow-y-auto"
          onOpenAutoFocus={(e) => e.preventDefault()}
        >
          <Dialog.Title className="font-display font-semibold text-base text-card-foreground">
            {t("import_preview_title")}
          </Dialog.Title>
          <Dialog.Description className="mt-1 text-xs text-muted-foreground">
            {preview?.exportedAt ? formatDateTime(preview.exportedAt) : ""} · {preview?.total ?? 0} {t("records")}
            {preview?.skipped ? ` · ${preview.skipped} skipped (damaged)` : ""}
          </Dialog.Description>

          <ul className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
            {preview &&
              Object.entries(preview.counts)
                .filter(([, n]) => n > 0)
                .map(([table, n]) => (
                  <li key={table} className="flex justify-between text-muted-foreground">
                    <span>{TABLE_LABELS[table] ?? table}</span>
                    <span className="font-mono text-foreground">{n}</span>
                  </li>
                ))}
          </ul>

          <div className="mt-4 space-y-2">
            {(["merge", "replace"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                className={cn(
                  "flex items-start gap-3 w-full p-3 rounded-xl border-2 text-left transition-all",
                  mode === m
                    ? m === "replace"
                      ? "border-destructive bg-destructive/5"
                      : "border-primary bg-primary/5 ring-2 ring-primary/20"
                    : "border-border bg-card",
                )}
              >
                <div
                  className={cn(
                    "w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 mt-0.5",
                    mode === m ? (m === "replace" ? "bg-destructive border-destructive" : "bg-primary border-primary") : "border-border",
                  )}
                >
                  {mode === m && <Check className="w-3 h-3 text-primary-foreground" />}
                </div>
                <div>
                  <p className="font-semibold text-card-foreground text-sm">
                    {m === "merge" ? t("import_merge") : t("import_replace")}
                  </p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {m === "merge" ? t("import_merge_desc") : t("import_replace_desc")}
                  </p>
                </div>
              </button>
            ))}
          </div>

          <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="inline-flex h-10 items-center justify-center rounded-lg border border-border bg-background px-4 text-sm font-medium text-foreground transition hover:bg-muted"
            >
              {t("cancel")}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void run()}
              className={cn(
                "inline-flex h-10 items-center justify-center rounded-lg px-4 text-sm font-medium transition hover:opacity-90 disabled:opacity-60",
                mode === "replace" ? "bg-destructive text-destructive-foreground" : "bg-primary text-primary-foreground",
              )}
            >
              {busy ? t("loading") : mode === "merge" ? t("import_merge") : t("import_replace")}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

// ── Recycle Bin ──────────────────────────────────────────────────────────────

const KIND_LABELS: Record<string, string> = {
  customer: "Customer",
  supplier: "Supplier",
  transaction: "Entry",
  product: "Product",
  expense: "Expense",
  kist: "Kist plan",
  cheque: "Cheque",
  remote: "Deleted on another device",
};

export function RecycleBinSection({ SectionHeader }: { SectionHeader: SectionHeaderType }) {
  const t = useT();
  const entries = useLiveQuery(() => db.trash.orderBy("deletedAt").reverse().limit(100).toArray(), []);
  const [busyId, setBusyId] = useState<string | null>(null);

  async function restore(id: string) {
    setBusyId(id);
    try {
      await restoreFromTrash(id);
      toast.success(t("restored"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Restore failed");
    } finally {
      setBusyId(null);
    }
  }

  async function purge(id: string) {
    if (!window.confirm(t("delete_forever") + "?")) return;
    await purgeTrashEntry(id);
  }

  return (
    <div className="bg-card rounded-xl border border-border p-5 shadow-sm">
      <SectionHeader icon={Trash2} title={t("recycle_bin")} subtitle={t("recycle_bin_desc")} />
      {!entries || entries.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t("recycle_empty")}</p>
      ) : (
        <ul className="divide-y divide-border">
          {entries.map((e) => (
            <li key={e.id} className="flex items-center gap-3 py-2.5">
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-card-foreground truncate">{e.label}</p>
                <p className="text-[11px] text-muted-foreground">
                  {KIND_LABELS[e.kind] ?? e.kind} · {formatDateTime(e.deletedAt)}
                  {e.records.length > 1 ? ` · ${e.records.length} ${t("records")}` : ""}
                </p>
              </div>
              <button
                type="button"
                disabled={busyId === e.id}
                onClick={() => void restore(e.id)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary/10 text-primary text-xs font-medium hover:bg-primary/15 transition disabled:opacity-60"
              >
                <RotateCcw className="w-3.5 h-3.5" /> {t("restore")}
              </button>
              <button
                type="button"
                onClick={() => void purge(e.id)}
                title={t("delete_forever")}
                className="p-1.5 rounded-lg hover:bg-destructive/10 text-muted-foreground hover:text-destructive transition"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ── Automatic safety copies ──────────────────────────────────────────────────

export function SnapshotsSection({ SectionHeader }: { SectionHeader: SectionHeaderType }) {
  const t = useT();
  const snapshots = useLiveQuery(
    async () =>
      (await db.snapshots.orderBy("createdAt").reverse().toArray()).map(({ json, ...rest }) => ({
        ...rest,
        size: json.length,
      })),
    [],
  );

  async function download(id: string, createdAt: string) {
    const json = await getSnapshotJson(id);
    if (!json) return;
    const stamp = createdAt.slice(0, 16).replace(/[:T]/g, "-");
    try {
      await saveTextFile(`bahi-safety-copy-${stamp}.json`, json);
    } catch {
      toast.error("Could not save file");
    }
  }

  return (
    <div className="bg-card rounded-xl border border-border p-5 shadow-sm">
      <SectionHeader icon={History} title={t("snapshots_title")} subtitle={t("snapshots_desc")} />
      {!snapshots || snapshots.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t("snapshots_empty")}</p>
      ) : (
        <ul className="divide-y divide-border">
          {snapshots.map((s) => (
            <li key={s.id} className="flex items-center gap-3 py-2.5">
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-card-foreground">{formatDateTime(s.createdAt)}</p>
                <p className="text-[11px] text-muted-foreground">
                  {s.reason} · {Math.max(1, Math.round(s.size / 1024))} KB
                </p>
              </div>
              <button
                type="button"
                onClick={() => void download(s.id, s.createdAt)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-secondary text-secondary-foreground text-xs font-medium hover:opacity-90 transition"
              >
                <Download className="w-3.5 h-3.5" /> {t("download")}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

type SectionHeaderType = (props: {
  icon: React.ElementType;
  title: string;
  subtitle?: string;
}) => JSX.Element;
