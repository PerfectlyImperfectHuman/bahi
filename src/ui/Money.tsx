import { cn, formatCurrency } from "@/lib/utils";

type Tone = "gave" | "got" | "muted" | "plain";

const TONE: Record<Tone, string> = {
  gave: "text-destructive",
  got: "text-success",
  muted: "text-muted-foreground",
  plain: "text-foreground",
};

/** An amount, always with tabular figures; colour only says money direction. */
export function Money({
  value,
  tone = "plain",
  signed,
  className,
}: {
  value: number;
  tone?: Tone;
  /** Prefix − for negatives (closing cash, losses). */
  signed?: boolean;
  className?: string;
}) {
  return (
    <span dir="ltr" className={cn("num whitespace-nowrap", TONE[tone], className)}>
      {signed && value < 0 ? "−" : ""}
      {formatCurrency(value)}
    </span>
  );
}
