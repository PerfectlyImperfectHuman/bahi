import { useMemo, useState } from "react";
import { Plus, Search, UserX } from "lucide-react";
import { addCustomer } from "@/lib/db";
import { useTr } from "@/lib/tr";
import { useBusy } from "@/hooks/useBusy";
import type { CustomerWithBalance } from "@/hooks/useData";
import { Sheet } from "@/ui/Sheet";
import { Avatar } from "@/ui/Avatar";
import { Money } from "@/ui/Money";
import { Button } from "@/ui/Button";
import { inputClass } from "@/ui/Field";

/** Choose who the bill is for — or add them right here, name and phone only. */
export function CustomerPicker({
  open,
  onClose,
  customers,
  onPick,
  allowNone,
}: {
  open: boolean;
  onClose: () => void;
  customers: CustomerWithBalance[];
  onPick: (id: string) => void;
  allowNone?: boolean;
}) {
  const tr = useTr();
  const [busy, run] = useBusy();
  const [q, setQ] = useState("");
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");

  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    const digits = s.replace(/\D/g, "");
    const src = customers.filter((c) => c.isActive !== false);
    const hit = s ? src.filter((c) => c.name.toLowerCase().includes(s) || (digits.length >= 3 && c.phone.replace(/\D/g, "").includes(digits))) : src;
    return [...hit].sort((a, b) => (b.lastActivity ?? "").localeCompare(a.lastActivity ?? "")).slice(0, 60);
  }, [customers, q]);

  // Someone already in the khata with this name or phone: offer them instead.
  const existing = useMemo(() => {
    const key = name.trim().replace(/\s+/g, " ").toLowerCase();
    const digits = phone.replace(/\D/g, "");
    return (
      customers.find(
        (c) =>
          (key.length >= 2 && c.name.trim().replace(/\s+/g, " ").toLowerCase() === key) ||
          (digits.length >= 10 && c.phone.replace(/\D/g, "").endsWith(digits.slice(-10))),
      ) ?? null
    );
  }, [customers, name, phone]);

  function close() {
    setQ("");
    setCreating(false);
    setName("");
    setPhone("");
    onClose();
  }

  return (
    <Sheet open={open} onClose={close} title={tr("pick_customer")}>
      {creating ? (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) return;
            void run(async () => {
              const c = await addCustomer({
                name: name.trim(),
                phone: phone.trim(),
                address: "",
                notes: "",
                isActive: true,
                creditLimit: 0,
                cnic: "",
                email: "",
              });
              onPick(c.id);
              close();
            });
          }}
        >
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder={tr("customer_name_ph")} aria-label={tr("name")} className={inputClass} />
          <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder={tr("phone_ph")} aria-label={tr("phone")} inputMode="tel" dir="ltr" className={inputClass} />
          {existing && (
            <button
              type="button"
              onClick={() => {
                onPick(existing.id);
                close();
              }}
              className="flex w-full items-center gap-3 rounded-xl border border-warning/40 bg-warning/10 p-3 text-start text-sm"
            >
              <Avatar name={existing.name} size="sm" />
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{tr("already_in_khata", { name: existing.name })}</span>
                <span className="block text-primary">{tr("use_existing")}</span>
              </span>
            </button>
          )}
          <div className="flex gap-2">
            <Button variant="secondary" size="lg" onClick={() => setCreating(false)}>
              {tr("back")}
            </Button>
            <Button type="submit" size="lg" className="flex-1" loading={busy} disabled={!name.trim()}>
              {tr("add_and_select")}
            </Button>
          </div>
        </form>
      ) : (
        <div className="space-y-3">
          <div className="relative">
            <Search className="pointer-events-none absolute start-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" />
            <input
              autoFocus
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={tr("search_people")}
              aria-label={tr("search_people")}
              className={`${inputClass} ps-11`}
            />
          </div>
          <button
            type="button"
            onClick={() => {
              setCreating(true);
              setName(/\d{3,}/.test(q) ? "" : q);
              setPhone(/\d{3,}/.test(q) ? q : "");
            }}
            className="flex w-full items-center gap-3 rounded-xl border border-dashed border-primary/50 px-4 py-3 text-start font-medium text-primary hover:bg-accent"
          >
            <Plus className="h-5 w-5" /> {q.trim() && !/\d{3,}/.test(q) ? tr("add_name", { name: q.trim() }) : tr("new_customer")}
          </button>
          {allowNone && (
            <button
              type="button"
              onClick={() => {
                onPick("");
                close();
              }}
              className="flex w-full items-center gap-3 rounded-xl px-4 py-3 text-start text-muted-foreground hover:bg-muted"
            >
              <UserX className="h-5 w-5" /> {tr("no_customer")}
            </button>
          )}
          <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border">
            {list.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => {
                    onPick(c.id);
                    close();
                  }}
                  className="flex w-full items-center gap-3 px-4 py-3 text-start hover:bg-muted/50 active:bg-muted"
                >
                  <Avatar name={c.name} size="sm" />
                  <span className="min-w-0 flex-1">
                    <span dir="auto" className="block truncate font-medium rtl:text-right">{c.name}</span>
                    {c.phone && <span className="num block text-sm text-muted-foreground" dir="ltr">{c.phone}</span>}
                  </span>
                  {c.balance !== 0 && <Money value={c.balance} tone={c.balance > 0 ? "gave" : "got"} className="text-sm font-semibold" />}
                </button>
              </li>
            ))}
            {list.length === 0 && <li className="px-4 py-6 text-center text-muted-foreground">{tr("no_match", { q })}</li>}
          </ul>
        </div>
      )}
    </Sheet>
  );
}
