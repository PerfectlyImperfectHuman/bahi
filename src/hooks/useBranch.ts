import { useEffect, useSyncExternalStore } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import type { Branch } from "@/types";
import { db } from "@/data/schema";
import { MAIN_BRANCH, getBranch, setBranch, subscribeBranch } from "@/data/branchState";
import { useFeature } from "@/contexts/ModeContext";
import { useSettings } from "@/hooks/useData";
import { useTr } from "@/lib/tr";

/** The branch this phone is at, or null when branches are not in use. */
export function useBranchId(): string | null {
  return useSyncExternalStore(subscribeBranch, getBranch, getBranch);
}

/** Every branch of the shop (main first), with names. Undefined while loading. */
export function useBranches(): { id: string; name: string; branch?: Branch }[] | undefined {
  const tr = useTr();
  const settings = useSettings();
  const list = useLiveQuery(() => db.branches.toArray(), []);
  if (!list || !settings) return undefined;
  return [
    { id: MAIN_BRANCH, name: tr("branch_main_name", { shop: settings.shopName || tr("app_name") }) },
    ...list.sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map((b) => ({ id: b.id, name: b.name, branch: b })),
  ];
}

/** Branch names by id (closed branches included, for old entries). */
export function useBranchNames(): Map<string, string> {
  const all = useBranches();
  return new Map((all ?? []).map((b) => [b.id, b.name]));
}

/**
 * Keeps the data layer's branch in step with this phone's setting: on Pro,
 * once the shop has another branch, everything is per branch; otherwise
 * branches are off and every figure is for the whole shop.
 */
export function useBranchSync(): void {
  const on = useFeature("branches");
  const settings = useSettings();
  const open = useLiveQuery(() => db.branches.filter((b) => b.isActive !== false).toArray(), []);
  useEffect(() => {
    if (!settings || !open) return;
    if (!on || open.length === 0) return setBranch(null);
    const mine = settings.branchId && open.some((b) => b.id === settings.branchId) ? settings.branchId : MAIN_BRANCH;
    setBranch(mine);
  }, [on, settings, open]);
}
