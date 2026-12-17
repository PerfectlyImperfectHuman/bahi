import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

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

/**
 * Bottom sheet on phones, centred panel on wide screens. Used for every
 * "write something" task so the list behind stays in view and in context.
 */
export function Sheet({ open, onClose, title, subtitle, children, footer, wide, focusField = true }: SheetProps) {
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", onKey);
    // Focus the first field, or the panel, so keyboard users land inside.
    const t = window.setTimeout(() => {
      const first = focusField ? panel.current?.querySelector<HTMLElement>("[data-autofocus], input, textarea, select") : null;
      (first ?? panel.current)?.focus();
    }, 60);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, onClose]);

  return createPortal(
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center">
          <motion.div
            className="absolute inset-0 bg-foreground/40"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={onClose}
          />
          <motion.div
            ref={panel}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            tabIndex={-1}
            className={cn(
              "relative w-full bg-card text-card-foreground shadow-[0_-8px_30px_-12px_rgb(0_0_0/0.25)] outline-none",
              "rounded-t-[1.25rem] sm:rounded-2xl max-h-[92dvh] flex flex-col",
              wide ? "sm:max-w-xl" : "sm:max-w-md",
            )}
            initial={{ y: "100%" }}
            animate={{ y: 0 }}
            exit={{ y: "100%" }}
            transition={{ type: "tween", ease: [0.16, 1, 0.3, 1], duration: 0.24 }}
          >
            <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-border sm:hidden" aria-hidden />
            <div className="flex items-start gap-3 px-5 pt-3 pb-3">
              <div className="flex-1 min-w-0">
                <h2 id={titleId} className="text-lg font-semibold leading-snug truncate">
                  {title}
                </h2>
                {subtitle && <p className="text-sm text-muted-foreground mt-0.5">{subtitle}</p>}
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close"
                className="-me-2 -mt-1 p-2 rounded-full text-muted-foreground hover:bg-muted transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto px-5 pb-4">{children}</div>
            {footer && (
              <div className="border-t border-border px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] bg-card rounded-b-2xl">
                {footer}
              </div>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
