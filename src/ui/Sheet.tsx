import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useTr } from "@/lib/tr";

interface SheetProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  /** Small line under the title. */
  subtitle?: ReactNode;
  children: ReactNode;
  /** Sticky actions at the bottom (Save / Delete). */
  footer?: ReactNode;
  /** Wider sheet on desktop (bills, statements). */
  wide?: boolean;
  /** Focus the first field on open (default). false = don't pop the phone keyboard. */
  focusField?: boolean;
}

/** Open sheets, newest last: Escape and the phone's back button close only the top one. */
const stack: { close: () => void }[] = [];

/** Close the sheet on top, if any. Returns true if one was closed. */
export function closeTopSheet(): boolean {
  const top = stack[stack.length - 1];
  if (!top) return false;
  top.close();
  return true;
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const EXIT_MS = 160;

/**
 * Bottom sheet on phones, centred panel on wide screens. Used for every
 * "write something" task so the list behind stays in view and in context.
 * Animated with CSS only, so no motion library is needed at startup.
 */
export function Sheet({ open, onClose, title, subtitle, children, footer, wide, focusField = true }: SheetProps) {
  const tr = useTr();
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);
  // Parents often pass a new arrow each render; reading it through a ref keeps
  // the open effect from re-running (and re-focusing) while the person types.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const focusRef = useRef(focusField);
  focusRef.current = focusField;

  // Stay mounted for the exit animation after `open` turns false.
  const [mounted, setMounted] = useState(open);
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    if (open) {
      setMounted(true);
      setLeaving(false);
      return;
    }
    setLeaving(true);
    const t = window.setTimeout(() => {
      setMounted(false);
      setLeaving(false);
    }, EXIT_MS);
    return () => window.clearTimeout(t);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const entry = { close: () => closeRef.current() };
    stack.push(entry);
    const opener = document.activeElement as HTMLElement | null;
    if (stack.length === 1) document.body.dataset.sheetOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const onKey = (e: KeyboardEvent) => {
      if (stack[stack.length - 1] !== entry) return;
      if (e.key === "Escape") {
        e.preventDefault();
        entry.close();
        return;
      }
      // Keep Tab inside the sheet.
      if (e.key === "Tab" && panel.current) {
        const items = Array.from(panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null);
        if (items.length === 0) return;
        const first = items[0];
        const last = items[items.length - 1];
        const active = document.activeElement;
        if (e.shiftKey && (active === first || !panel.current.contains(active))) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && active === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", onKey);
    // Focus the first field, or the panel, so keyboard users land inside.
    const t = window.setTimeout(() => {
      const first = focusRef.current ? panel.current?.querySelector<HTMLElement>("[data-autofocus], input, textarea, select") : null;
      (first ?? panel.current)?.focus({ preventScroll: true });
    }, 60);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener("keydown", onKey);
      const i = stack.indexOf(entry);
      if (i >= 0) stack.splice(i, 1);
      if (stack.length === 0) {
        document.body.style.overflow = document.body.dataset.sheetOverflow ?? "";
        delete document.body.dataset.sheetOverflow;
      }
      // Give focus back to what opened the sheet.
      if (opener && opener.isConnected && opener !== document.body) opener.focus({ preventScroll: true });
    };
  }, [open]);

  if (!mounted) return null;

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center">
      <div
        aria-hidden
        className={cn(
          "absolute inset-0 bg-foreground/40 duration-200 motion-reduce:animate-none",
          leaving ? "animate-out fade-out-0 fill-mode-forwards" : "animate-in fade-in-0",
        )}
        onClick={() => closeRef.current()}
      />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={cn(
          "relative flex max-h-[calc(100dvh-var(--sat)-1rem)] w-full flex-col bg-card text-card-foreground shadow-[0_-8px_30px_-12px_rgb(0_0_0/0.25)] outline-none",
          "rounded-t-[1.25rem] sm:rounded-2xl motion-reduce:animate-none",
          wide ? "sm:max-w-xl" : "sm:max-w-md",
          leaving
            ? "animate-out slide-out-to-bottom fill-mode-forwards duration-150 ease-in sm:fade-out-0 sm:zoom-out-95 sm:slide-out-to-bottom-4"
            : "animate-in slide-in-from-bottom duration-200 ease-out sm:fade-in-0 sm:zoom-in-95 sm:slide-in-from-bottom-4",
        )}
      >
        <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-border sm:hidden" aria-hidden />
        <div className="flex items-start gap-3 px-5 pb-3 pt-3">
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="ur-title truncate text-lg font-semibold leading-snug">
              {title}
            </h2>
            {subtitle && <p className="mt-0.5 text-sm text-muted-foreground">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={() => closeRef.current()}
            aria-label={tr("close")}
            className="-me-3 -mt-2 grid h-11 w-11 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 pb-4">{children}</div>
        {footer && (
          <div className="rounded-b-2xl border-t border-border bg-card px-5 py-3 pb-[max(0.75rem,var(--sab))]">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
