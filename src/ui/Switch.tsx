import { cn } from "@/lib/utils";

/** An on/off switch (settings rows). */
export function Switch({ on, onChange, label }: { on: boolean; onChange: () => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={onChange}
      className={cn("relative h-7 w-12 shrink-0 rounded-full transition-colors", on ? "bg-primary" : "bg-input")}
    >
      <span className={cn("absolute top-0.5 h-6 w-6 rounded-full bg-card shadow transition-all duration-200", on ? "start-[1.375rem]" : "start-0.5")} />
    </button>
  );
}
