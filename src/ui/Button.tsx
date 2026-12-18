import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

type Variant = "primary" | "gave" | "got" | "secondary" | "ghost" | "danger-ghost";
type Size = "lg" | "md" | "sm";

const VARIANT: Record<Variant, string> = {
  primary: "bg-primary text-primary-foreground hover:bg-primary/90 active:bg-primary/85",
  // Money direction: "gave" = udhar/out (ledger red), "got" = received (ledger green).
  gave: "bg-destructive text-destructive-foreground hover:bg-destructive/90 active:bg-destructive/85",
  got: "bg-success text-success-foreground hover:bg-success/90 active:bg-success/85",
  secondary: "bg-secondary text-secondary-foreground hover:bg-secondary/80",
  ghost: "text-foreground hover:bg-muted",
  "danger-ghost": "text-destructive hover:bg-destructive/10",
};
const SIZE: Record<Size, string> = {
  lg: "h-[3.25rem] px-5 text-base rounded-xl gap-2",
  md: "h-11 px-4 text-sm rounded-xl gap-2",
  sm: "h-10 px-3 text-sm rounded-lg gap-1.5",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  icon?: ReactNode;
  block?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "primary", size = "md", loading, icon, block, className, children, disabled, type = "button", ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      className={cn(
        "inline-flex items-center justify-center font-semibold select-none transition-colors",
        "disabled:opacity-50 disabled:pointer-events-none",
        VARIANT[variant],
        SIZE[size],
        block && "w-full",
        className,
      )}
      {...rest}
    >
      {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : icon}
      {children}
    </button>
  );
});
