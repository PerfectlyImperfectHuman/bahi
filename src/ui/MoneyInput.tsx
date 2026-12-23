import { cn, getDefaultCurrency, latinDigits } from "@/lib/utils";
import { typedShort } from "@/lib/calc";

/** A plain money box (no calculator) for prices and counted cash. */
export function MoneyInput({
  id,
  label,
  value,
  onChange,
  strong,
  placeholder = "0",
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  strong?: boolean;
  placeholder?: string;
}) {
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-1.5 block truncate text-sm font-medium leading-snug text-muted-foreground">
        {label}
      </label>
      <div dir="ltr" className="flex h-12 items-center gap-1.5 rounded-xl border border-input bg-background px-3 focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/30">
        <span className="text-sm text-muted-foreground">{getDefaultCurrency()}</span>
        <input
          id={id}
          inputMode="decimal"
          value={value}
          onChange={(e) => {
            // Urdu-keyboard digits count; "5k" / "2l" typed at the end mean thousand / lakh.
            const c = typedShort(latinDigits(e.target.value)).replace(/[^\d.]/g, "");
            const [i, ...d] = c.split(".");
            onChange((i.slice(0, 10) || (d.length ? "0" : "")) + (c.includes(".") ? "." + d.join("").slice(0, 2) : ""));
          }}
          placeholder={placeholder}
          className={cn("num min-w-0 flex-1 bg-transparent text-lg outline-none placeholder:text-muted-foreground/50", strong && "font-semibold")}
        />
      </div>
    </div>
  );
}
