import { useEffect, useState } from "react";
import { todayLocal } from "@/lib/utils";

/**
 * Today's local date (YYYY-MM-DD) that updates itself at midnight and when
 * the app comes back to the foreground — so a shop that leaves the app open
 * overnight never keeps adding entries to "yesterday".
 */
export function useToday(): string {
  const [today, setToday] = useState(todayLocal);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const refresh = () => setToday(todayLocal());
    const schedule = () => {
      const now = new Date();
      const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1);
      timer = setTimeout(() => {
        refresh();
        schedule();
      }, Math.min(next.getTime() - now.getTime(), 60 * 60 * 1000));
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    schedule();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
  return today;
}

/**
 * A date field that defaults to today and follows the date forward when the
 * day changes — unless the user picked a different date themselves.
 */
export function useDateField(today: string): [string, (v: string) => void] {
  const [value, setValue] = useState(today);
  const [shownToday, setShownToday] = useState(today);
  if (shownToday !== today) {
    setShownToday(today);
    if (value === shownToday) setValue(today);
  }
  return [value, setValue];
}
