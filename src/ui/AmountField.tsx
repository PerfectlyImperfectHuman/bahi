import { useId } from "react";
import { useLanguage } from "@/contexts/LanguageContext";
import { amountInWords, useTr } from "@/lib/tr";
import { amountOf, hasOperator, typedShort } from "@/lib/calc";
import { cn, formatCurrency, getDefaultCurrency, latinDigits } from "@/lib/utils";

/**
 * The big amount box. Number keypad on phones, grouped with commas while
 * typing, and read back in words underneath — "1 lakh 25 thousand rupees" —
 * so a missing zero is caught before saving.
 *
 * It is also a calculator: typing 250+120 shows "= Rs 370" and saves 370.
 * The + − × ÷ keys under the box are there because most phone number pads
 * don't have them.
 */
export function AmountField({
  value,
  onChange,
  label,
  tone = "plain",
  autoFocus,
  id,
  calculator = true,
  size = "lg",
}: {
  value: string;
  onChange: (v: string) => void;
  label: string;
  tone?: "gave" | "got" | "plain";
  autoFocus?: boolean;
  id?: string;
  calculator?: boolean;
  size?: "lg" | "md";
}) {
  const { lang } = useLanguage();
  const tr = useTr();
  const auto = useId();
  const fid = id ?? auto;
  const isSum = calculator && hasOperator(value);
  const parsed = amountOf(value);

  function handle(input: string) {
    // Urdu-keyboard digits count; "5k" / "2l" typed at the end mean thousand / lakh.
    const raw = typedShort(latinDigits(input));
    if (calculator && /[+\-×÷*/x%]/.test(raw.replace(/,/g, "").slice(1))) {
      onChange(raw.replace(/[^\d.+\-×÷*/x%]/g, "").replace(/[*x]/g, "×").replace(/\//g, "÷").slice(0, 80));
      return;
    }
    // Plain number: keep digits and one dot; group thousands as they type.
    const clean = raw.replace(/[^\d.]/g, "");
    const [intPart, ...dec] = clean.split(".");
    const int = intPart.replace(/^0+(?=\d)/, "");
    const grouped = int ? Number(int).toLocaleString("en-PK") : "";
    const decimals = clean.includes(".") ? "." + dec.join("").slice(0, 2) : "";
    onChange(int.length > 12 ? value : grouped + decimals);
  }

  function press(op: string) {
    const v = value.replace(/[+\-×÷]$/, "");
    if (!v) return;
    onChange(v.replace(/,/g, "") + op);
    document.getElementById(fid)?.focus();
  }

  return (
    <div>
      <label htmlFor={fid} className="mb-1.5 block text-sm font-medium text-muted-foreground">
        {label}
      </label>
      <div
        dir="ltr"
        className={cn(
          "flex items-baseline gap-2 rounded-2xl border-2 border-input bg-background px-4 transition-colors focus-within:border-ring",
          size === "lg" ? "py-3" : "py-2",
          tone === "gave" && "focus-within:border-destructive",
          tone === "got" && "focus-within:border-success",
        )}
      >
        <span className={cn("font-semibold text-muted-foreground", size === "lg" ? "text-xl" : "text-lg")}>{getDefaultCurrency()}</span>
        <input
          id={fid}
          data-autofocus={autoFocus ? "" : undefined}
          inputMode="decimal"
          autoComplete="off"
          enterKeyHint="done"
          placeholder="0"
          value={value}
          onChange={(e) => handle(e.target.value)}
          className={cn(
            "num min-w-0 flex-1 bg-transparent font-bold tracking-tight outline-none placeholder:text-muted-foreground/40",
            size === "lg" ? (isSum ? "text-2xl" : "text-4xl") : "text-2xl",
            tone === "gave" && "text-destructive",
            tone === "got" && "text-success",
          )}
        />
      </div>
      <div className="mt-1.5 flex min-h-[2.25rem] items-center gap-2">
        <p className="min-w-0 flex-1 text-sm text-muted-foreground" aria-live="polite">
          {isSum && parsed ? (
            <>
              <span className="num font-semibold text-foreground">= {formatCurrency(parsed)}</span>
              <span className="ms-2">{amountInWords(parsed, lang)}</span>
            </>
          ) : parsed ? (
            amountInWords(parsed, lang)
          ) : (
            "\u00a0"
          )}
        </p>
        {calculator && (
          <div className="flex shrink-0 gap-1" dir="ltr" aria-label={tr("calculator")}>
            {["+", "−", "×"].map((op) => (
              <button
                key={op}
                type="button"
                tabIndex={-1}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => press(op === "−" ? "-" : op)}
                className="grid h-9 w-9 place-items-center rounded-lg bg-muted text-lg font-semibold text-muted-foreground hover:bg-secondary hover:text-foreground"
                aria-label={op}
              >
                {op}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
