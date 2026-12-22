import { useMemo, useState } from "react";
import { phoneHit, searchScore } from "@/lib/textMatch";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Search } from "lucide-react";
import { mergeParties } from "@/lib/db";
import { useTr } from "@/lib/tr";
import { useCustomersWithBalance, useSuppliersWithBalance } from "@/hooks/useData";
import { errorText } from "@/hooks/useBusy";
import { cn } from "@/lib/utils";
import { Sheet } from "@/ui/Sheet";
import { Avatar } from "@/ui/Avatar";
import { Money } from "@/ui/Money";
import { inputClass } from "@/ui/Field";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import type { PartyKind } from "./PartyFormSheet";

/**
 * Two khatas that are one person (made twice, or a new number): pick the one
 * to keep, confirm, and every entry moves there. Undo is in the Recycle bin.
 */
export function MergeSheet({ open, onClose, kind, from }: { open: boolean; onClose: () => void; kind: PartyKind; from: { id: string; name: string; phone: string } }) {
  const tr = useTr();
  const navigate = useNavigate();
  const customers = useCustomersWithBalance();
  const suppliers = useSuppliersWithBalance();
  const [q, setQ] = useState("");
  const [into, setInto] = useState<{ id: string; name: string } | null>(null);

  const list = useMemo(() => {
    const all = (kind === "c" ? customers : suppliers) ?? [];
    const term = q.trim().toLowerCase();
    const digits = q.replace(/\D/g, "");
    const fromName = from.name.trim().toLowerCase();
    const fromPhone = from.phone.replace(/\D/g, "").slice(-10);
    return all
      .filter((p) => p.id !== from.id)
      .filter((p) => !term || searchScore(term, p.name) > 0 || phoneHit(p.phone, q))
      .map((p) => {
        // Likely the same person first: same phone, or a name that starts the same.
        const phone = p.phone.replace(/\D/g, "").slice(-10);
        const score = (fromPhone.length >= 7 && phone === fromPhone ? 2 : 0) + (p.name.trim().toLowerCase().split(" ")[0] === fromName.split(" ")[0] ? 1 : 0);
        return { p, score };
      })
      .sort((a, b) => b.score - a.score || a.p.name.localeCompare(b.p.name))
      .slice(0, 60)
      .map((x) => x.p);
  }, [kind, customers, suppliers, q, from]);

  async function merge() {
    if (!into) return;
    try {
      await mergeParties(kind, from.id, into.id);
      toast.success(tr("merged", { name: into.name }));
      setInto(null);
      onClose();
      navigate(`/khata/${kind}/${into.id}`, { replace: true });
    } catch (e) {
      toast.error(errorText(e));
    }
  }

  return (
    <>
      <Sheet open={open} onClose={onClose} title={tr("merge_title", { name: from.name })} subtitle={tr("merge_help", { name: from.name })}>
        <div className="relative">
          <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("search")} aria-label={tr("search")} className={cn(inputClass, "ps-9")} />
        </div>
        <ul className="mt-3 divide-y divide-border rounded-2xl border border-border">
          {list.length === 0 && <li className="px-4 py-6 text-center text-sm text-muted-foreground">{tr("no_entries_match")}</li>}
          {list.map((p) => (
            <li key={p.id}>
              <button type="button" onClick={() => setInto({ id: p.id, name: p.name })} className="flex w-full items-center gap-3 px-4 py-2.5 text-start hover:bg-muted/60 active:bg-muted">
                <Avatar name={p.name} size="sm" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{p.name}</span>
                  {p.phone && (
                    <span className="block truncate text-sm text-muted-foreground" dir="ltr">
                      {p.phone}
                    </span>
                  )}
                </span>
                <Money value={p.balance} tone={p.balance === 0 ? "muted" : "plain"} className="text-sm font-semibold" />
              </button>
            </li>
          ))}
        </ul>
      </Sheet>
      <ConfirmDialog
        open={!!into}
        onOpenChange={(o) => !o && setInto(null)}
        title={tr("merge_q", { from: from.name, into: into?.name ?? "" })}
        description={tr("merge_body", { from: from.name, into: into?.name ?? "" })}
        confirmLabel={tr("merge_go")}
        cancelLabel={tr("cancel")}
        confirmVariant="primary"
        onConfirm={merge}
      />
    </>
  );
}
