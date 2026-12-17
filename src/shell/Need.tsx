import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { useMode } from "@/contexts/ModeContext";
import { isRouteAllowed } from "@/lib/modeConfig";

/** Opens the screen only at a level that includes it; otherwise back to Khata. */
export function Need({ children }: { children: ReactNode }) {
  const { mode, isLoading } = useMode();
  const { pathname } = useLocation();
  if (isLoading) return null;
  if (!isRouteAllowed(pathname, mode)) return <Navigate to="/" replace />;
  return <>{children}</>;
}
