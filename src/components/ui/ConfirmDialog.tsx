import { useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { AlertTriangle } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/ui/Button";

export interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel: string;
  /** May be async: the buttons wait (and ignore a second tap) until it finishes. */
  onConfirm: () => unknown;
  onCancel?: () => void;
  /** Default destructive (e.g. delete). Use primary for neutral continues (e.g. first step of a wizard). */
  confirmVariant?: "destructive" | "primary";
}

/** A short yes/no question in the middle of the screen, in the app's kit. */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  cancelLabel,
  onConfirm,
  onCancel,
  confirmVariant = "destructive",
}: ConfirmDialogProps) {
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const danger = confirmVariant === "destructive";

  async function confirm() {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try {
      await onConfirm();
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <Dialog.Portal>
        <Dialog.Overlay
          className={cn(
            "fixed inset-0 z-[100] bg-foreground/40",
            "data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0",
          )}
        />
        <Dialog.Content
          className={cn(
            "fixed inset-0 z-[101] m-auto h-fit w-[calc(100%-2rem)] max-w-sm rounded-2xl border border-border bg-card p-5 text-card-foreground shadow-xl outline-none",
            "data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95",
          )}
          onOpenAutoFocus={(e) => e.preventDefault()}
        >
          {danger && (
            <span className="mb-3 grid h-10 w-10 place-items-center rounded-full bg-destructive/10 text-destructive" aria-hidden>
              <AlertTriangle className="h-5 w-5" />
            </span>
          )}
          <Dialog.Title className="text-lg font-semibold leading-snug">{title}</Dialog.Title>
          <Dialog.Description className="mt-1.5 whitespace-pre-line text-sm text-muted-foreground">{description}</Dialog.Description>
          <div className="mt-5 grid grid-cols-2 gap-2">
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => {
                onCancel?.();
                onOpenChange(false);
              }}
            >
              {cancelLabel}
            </Button>
            <Button variant={danger ? "gave" : "primary"} loading={busy} onClick={() => void confirm()}>
              {confirmLabel}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
