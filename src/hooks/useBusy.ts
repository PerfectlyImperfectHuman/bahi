import { useCallback, useRef, useState } from "react";
import { toast } from "sonner";
import { ValidationError } from "@/data/core";
import { logError } from "@/lib/errorLog";

/** Message to show for a failed save/delete: validation text as-is, else a generic one. */
export function errorText(err: unknown, fallback = "Could not save — please try again"): string {
  if (err instanceof ValidationError) return err.message;
  return fallback;
}

/**
 * Runs one async action at a time. A second tap while the first is still
 * saving is ignored (so a double-tap can never create two entries), and a
 * failure becomes an error toast instead of an unhandled rejection.
 * Returns true when the action finished without throwing.
 */
export function useBusy(): [boolean, (action: () => Promise<unknown>, fallback?: string) => Promise<boolean>] {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const run = useCallback(async (action: () => Promise<unknown>, fallback?: string) => {
    if (running.current) return false;
    running.current = true;
    setBusy(true);
    try {
      await action();
      return true;
    } catch (err) {
      console.error(err);
      if (!(err instanceof ValidationError)) logError("action", err);
      toast.error(errorText(err, fallback));
      return false;
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, []);
  return [busy, run];
}
