import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { useMode } from "@/contexts/ModeContext";
import { isRouteAllowed } from "@/lib/modeConfig";
import { useActor } from "@/hooks/useActor";
import { can, type Perm } from "@/data/actor";

/** Screens a staff member needs a permission for (the owner always passes). */
const ROUTE_PERM: [prefix: string, perm: Perm][] = [
  ["/reports", "profit"],
  ["/cheques", "cheques"],
  ["/reorder", "items"],
  ["/more/shop", "settings"],
  ["/more/level", "settings"],
  ["/more/lock", "settings"],
  ["/more/account", "settings"],
  ["/more/staff", "staff"],
  ["/more/fbr", "settings"],
  ["/more/backup", "backup"],
  ["/more/bin", "delete"],
  ["/more/zakat", "profit"],
  ["/more/committees", "cashOut"],
];

export function routePerm(pathname: string): Perm | null {
  return ROUTE_PERM.find(([p]) => pathname === p || pathname.startsWith(p + "/"))?.[1] ?? null;
}

/** Opens the screen only at a level (and for a person) that includes it; otherwise back to Khata. */
export function Need({ children }: { children: ReactNode }) {
  const { mode, isLoading } = useMode();
  const { pathname } = useLocation();
  const actor = useActor();
  if (isLoading) return null;
  if (!isRouteAllowed(pathname, mode)) return <Navigate to="/" replace />;
  const perm = routePerm(pathname);
  if (perm && !can(perm, actor)) return <Navigate to="/" replace />;
  return <>{children}</>;
}
