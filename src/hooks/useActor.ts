import { useLiveQuery } from "dexie-react-hooks";
import { db } from "@/data/schema";
import { useSyncExternalStore } from "react";
import { can, getActor, subscribeActor, type Actor, type Perm } from "@/data/actor";

/** Who is using the app now (the owner unless a staff PIN opened it). */
export function useActor(): Actor {
  return useSyncExternalStore(subscribeActor, getActor, getActor);
}

/** May the person using the app do this? (Always true for the owner.) */
export function useCan(perm: Perm): boolean {
  const a = useActor();
  return can(perm, a);
}

/** The name of the staff member who wrote a record ("by"), or null for the owner. */
export function useStaffName(id: string | undefined): string | null {
  const name = useLiveQuery(async () => (id ? ((await db.staff.get(id))?.name ?? "?") : null), [id]);
  return name ?? null;
}
