import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

/** A grouped list: one sheet with hairline rows (instead of a pile of cards). */
export function Group({ children, className, title }: { children: ReactNode; className?: string; title?: ReactNode }) {
  return (
    <section className={className}>
      {title && <h3 className="px-1 pb-2 text-[0.8125rem] font-semibold text-muted-foreground">{title}</h3>}
      <div className="overflow-hidden rounded-2xl border border-border bg-card divide-y divide-border">{children}</div>
    </section>
  );
}

interface RowProps {
  icon?: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  right?: ReactNode;
  to?: string;
  onClick?: () => void;
  chevron?: boolean;
  className?: string;
}

/** A tappable row: at least 56 px tall, icon/avatar, text, value, chevron. */
export function Row({ icon, title, subtitle, right, to, onClick, chevron, className }: RowProps) {
  // A row that holds a control (switch, segmented) explains a setting: let its
  // words wrap. A row that navigates is a list item: keep it on one line.
  const clip = to || onClick ? "truncate" : "break-words";
  const body = (
    <>
      {icon}
      <div className="min-w-0 flex-1">
        <div className={cn(clip, "font-medium text-foreground")}>{title}</div>
        {subtitle && <div className={cn(clip, "text-sm text-muted-foreground")}>{subtitle}</div>}
      </div>
      {right}
      {chevron && <ChevronRight className="w-4 h-4 shrink-0 text-muted-foreground rtl:rotate-180" />}
    </>
  );
  const cls = cn(
    "flex min-h-[3.5rem] w-full items-center gap-3 px-4 py-2.5 text-start transition-colors",
    (to || onClick) && "hover:bg-muted/60 active:bg-muted",
    className,
  );
  if (to)
    return (
      <Link to={to} className={cls}>
        {body}
      </Link>
    );
  if (onClick)
    return (
      <button type="button" onClick={onClick} className={cls}>
        {body}
      </button>
    );
  return <div className={cls}>{body}</div>;
}

export function EmptyState({
  icon,
  title,
  body,
  action,
}: {
  icon?: ReactNode;
  title: ReactNode;
  body?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center px-6 py-12 text-center">
      {icon && (
        <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-accent text-accent-foreground">
          {icon}
        </div>
      )}
      <h3 className="text-lg font-semibold">{title}</h3>
      {body && <p className="mt-1.5 max-w-xs text-sm text-muted-foreground">{body}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}
