import { Component, type ErrorInfo, type ReactNode } from "react";
import { logError } from "@/lib/errorLog";
import { exportData } from "@/lib/db";
import { saveTextFile } from "@/lib/fileShare";
import { todayLocal } from "@/lib/utils";
import { translate, type TrKey } from "@/lib/tr";

/**
 * Last line of defence when a screen crashes. It sits above the language
 * context, so it reads the language from <html lang> and stays dependency-free:
 * the data in IndexedDB is fine, and the shopkeeper can always save it.
 */
interface Props {
  children: ReactNode;
}
interface State {
  error: Error | null;
  backup: "idle" | "saving" | "saved" | "failed";
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, backup: "idle" };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[Bahi Error]", error, info.componentStack);
    logError("screen", error);
  }

  private backup = async () => {
    this.setState({ backup: "saving" });
    try {
      const kept = await saveTextFile(`bahi-backup-${todayLocal()}.json`, await exportData());
      this.setState({ backup: kept === "cancelled" ? "failed" : "saved" });
    } catch (err) {
      logError("emergency backup", err);
      this.setState({ backup: "failed" });
    }
  };

  render() {
    const { error, backup } = this.state;
    if (!error) return this.props.children;
    const lang = document.documentElement.lang === "ur" ? "ur" : "en";
    const t = (k: TrKey) => translate(lang, k);

    return (
      <div dir={lang === "ur" ? "rtl" : "ltr"} className="flex min-h-[100dvh] flex-col items-center justify-center bg-background px-6 text-center">
        <div className="mb-4 grid h-16 w-16 place-items-center rounded-2xl bg-destructive/10">
          <svg viewBox="0 0 24 24" className="h-8 w-8 text-destructive" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden>
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M12 9v4m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"
            />
          </svg>
        </div>
        <h1 className="mb-2 text-xl font-bold text-foreground">{t("crash_title")}</h1>
        <p className="mb-6 max-w-xs text-sm text-muted-foreground">{t("crash_body")}</p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="h-12 w-full max-w-xs rounded-xl bg-primary px-6 text-base font-semibold text-primary-foreground hover:opacity-90"
        >
          {t("crash_restart")}
        </button>
        <button
          type="button"
          onClick={() => void this.backup()}
          disabled={backup === "saving"}
          className="mt-3 h-12 w-full max-w-xs rounded-xl bg-secondary px-6 text-base font-semibold text-secondary-foreground hover:opacity-90 disabled:opacity-60"
        >
          {t("crash_backup")}
        </button>
        {backup === "saved" && (
          <p role="status" className="mt-3 text-sm font-medium text-success">
            {t("backup_saved")}
          </p>
        )}
        {backup === "failed" && (
          <p role="alert" className="mt-3 text-sm font-medium text-destructive">
            {t("crash_backup_failed")}
          </p>
        )}
        <details className="mt-6 max-w-xs text-xs text-muted-foreground">
          <summary className="cursor-pointer">{t("crash_details")}</summary>
          <p className="mt-2 break-all font-mono" dir="ltr">
            {error.message}
          </p>
        </details>
      </div>
    );
  }
}
