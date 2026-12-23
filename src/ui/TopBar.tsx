import type { ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { useTr } from "@/lib/tr";

/**
 * Screen title bar. `back` shows an arrow (history back, or the given path
 * when the screen was opened directly). Actions sit on the right.
 */
export function TopBar({
  title,
  subtitle,
  back,
  actions,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  back?: string | true;
  actions?: ReactNode;
}) {
  const navigate = useNavigate();
  const tr = useTr();
  const goBack = () => {
    if (window.history.state && window.history.state.idx > 0) navigate(-1);
    else navigate(typeof back === "string" ? back : "/", { replace: true });
  };
  return (
    <header className="sticky top-0 z-20 bg-background/95 pt-[var(--sat)] supports-[backdrop-filter]:bg-background/85 supports-[backdrop-filter]:backdrop-blur border-b border-border/70">
      <div className="mx-auto flex h-14 max-w-3xl items-center gap-2 px-3 lg:px-6">
        {back && (
          <button
            type="button"
            onClick={goBack}
            aria-label={tr("back")}
            className="-ms-1.5 grid h-11 w-11 shrink-0 place-items-center rounded-full text-foreground hover:bg-muted"
          >
            <ArrowLeft className="w-5 h-5 rtl:rotate-180" />
          </button>
        )}
        <div className="min-w-0 flex-1 px-1">
          <h1 className="ur-title truncate text-[1.0625rem] font-semibold leading-tight">{title}</h1>
          {subtitle && <p className="truncate text-xs text-muted-foreground">{subtitle}</p>}
        </div>
        {actions && <div className="-me-1.5 flex items-center">{actions}</div>}
      </div>
    </header>
  );
}

export function IconButton({
  label,
  onClick,
  children,
  disabled,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-foreground transition-colors hover:bg-muted disabled:pointer-events-none"
    >
      {children}
    </button>
  );
}

/** Page body container: phone-width friendly, roomy on desktop. */
export function Page({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`mx-auto w-full max-w-3xl px-4 lg:px-6 py-4 ${className}`}>{children}</div>;
}
