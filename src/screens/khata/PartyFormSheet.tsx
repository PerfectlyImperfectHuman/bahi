import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { BookUser, ChevronDown, Trash2, GitMerge } from "lucide-react";
import { Sheet } from "@/ui/Sheet";
import { Button } from "@/ui/Button";
import { Field, TextAreaField } from "@/ui/Field";
import { AmountField } from "@/ui/AmountField";
import { useTr } from "@/lib/tr";
import { useBusy } from "@/hooks/useBusy";
import { addCustomer, addSupplier, db, updateCustomer, updateSupplier } from "@/lib/db";
import { cn, dateInputToISO, digitsOnly, parseNonNegative, toLocalDateInput, todayLocal } from "@/lib/utils";
import { amountOf } from "@/lib/calc";
import type { Customer, Supplier } from "@/types";
import { useFeature } from "@/contexts/ModeContext";
import { Switch } from "@/ui/Switch";

/** Android Chrome can open the phone's contact list (Contact Picker API). */
const canPickContact = typeof navigator !== "undefined" && "contacts" in navigator && typeof window !== "undefined" && "ContactsManager" in window;

export type PartyKind = "c" | "s";

/**
 * Add or edit a customer/supplier. Only the name is required; phone is the
 * second field because reminders need it. Rarely used fields hide under
 * "More details". A new customer can start with their old dues.
 */
export function PartyFormSheet({
  open,
  onClose,
  kind,
  party,
  onDelete,
  onMerge,
}: {
  open: boolean;
  onClose: () => void;
  kind: PartyKind;
  party?: Customer | Supplier;
  onDelete?: () => void;
  /** Editing only: join this khata into another one. */
  onMerge?: () => void;
}) {
  const tr = useTr();
  const navigate = useNavigate();
  const [busy, run] = useBusy();
  const editing = !!party;
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");
  const [notes, setNotes] = useState("");
  const [cnic, setCnic] = useState("");
  const [limit, setLimit] = useState("");
  const [wholesale, setWholesale] = useState(false);
  const pro = useFeature("wholesale");
  const [opening, setOpening] = useState("");
  const [since, setSince] = useState(() => todayLocal());
  const [showMore, setShowMore] = useState(false);
  const [nameError, setNameError] = useState("");
  const [dupe, setDupe] = useState("");

  useEffect(() => {
    if (!open) return;
    setName(party?.name ?? "");
    setPhone(party?.phone ?? "");
    setAddress(party?.address ?? "");
    setNotes(party?.notes ?? "");
    setCnic((party as Customer | undefined)?.cnic ?? "");
    const lim = (party as Customer | undefined)?.creditLimit;
    setLimit(lim ? String(lim) : "");
    setWholesale((party as Customer | undefined)?.priceList === "wholesale");
    const ob = (party as Supplier | undefined)?.openingBalance;
    setOpening(kind === "s" && ob ? ob.toLocaleString("en-PK") : "");
    setShowMore(false);
    setNameError("");
    setDupe("");
  }, [open, party, kind]);

  // Warn (not block) when the name is already used: two "Ali"s split one khata.
  const [sameName, setSameName] = useState("");
  useEffect(() => {
    const key = name.trim().replace(/\s+/g, " ").toLowerCase();
    if (key.length < 2) {
      setSameName("");
      return;
    }
    let alive = true;
    const table = kind === "c" ? db.customers : db.suppliers;
    void table.toArray().then((list) => {
      const hit = list.find((p) => p.id !== party?.id && p.name.trim().replace(/\s+/g, " ").toLowerCase() === key);
      if (alive) setSameName(hit ? tr("duplicate_name", { name: hit.name }) : "");
    });
    return () => {
      alive = false;
    };
  }, [name, kind, party?.id, tr]);

  // Warn (not block) when the phone already belongs to someone else.
  useEffect(() => {
    const digits = phone.replace(/\D/g, "");
    if (digits.length < 10) {
      setDupe("");
      return;
    }
    let alive = true;
    const table = kind === "c" ? db.customers : db.suppliers;
    void table.toArray().then((list) => {
      const hit = list.find((p) => p.id !== party?.id && p.phone.replace(/\D/g, "").endsWith(digits.slice(-10)));
      if (alive) setDupe(hit ? tr("duplicate_phone", { name: hit.name }) : "");
    });
    return () => {
      alive = false;
    };
  }, [phone, kind, party?.id, tr]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      setNameError(tr("name_required"));
      return;
    }
    let newId = "";
    const ok = await run(async () => {
      const base = { name: name.trim(), phone: phone.trim(), address: address.trim(), notes: notes.trim() };
      if (kind === "c") {
        const creditLimit = parseNonNegative(limit) ?? 0;
        const priceList = pro ? (wholesale ? ("wholesale" as const) : undefined) : (party as Customer | undefined)?.priceList;
        if (party) await updateCustomer(party.id, { ...base, cnic: cnic.trim(), creditLimit, priceList });
        else {
          const old = amountOf(opening);
          const c = await addCustomer(
            { ...base, cnic: cnic.trim(), email: "", isActive: true, creditLimit, priceList },
            old ? { amount: old, description: tr("opening_balance"), date: since < todayLocal() ? dateInputToISO(since) : undefined } : undefined,
          );
          newId = c.id;
        }
      } else {
        const openingBalance = opening.trim() ? amountOf(opening) ?? parseNonNegative(opening) ?? 0 : 0;
        if (party) await updateSupplier(party.id, { ...base, openingBalance });
        else newId = (await addSupplier({ ...base, isActive: true, openingBalance }, openingBalance && since < todayLocal() ? dateInputToISO(since) : undefined)).id;
      }
    });
    if (!ok) return;
    onClose();
    if (newId) {
      toast.success(tr(kind === "c" ? "customer_added" : "supplier_added"));
      navigate(`/khata/${kind}/${newId}`);
    } else toast.success(tr("saved"));
  }

  async function pickContact() {
    try {
      const nav = navigator as Navigator & {
        contacts?: { select(props: string[], opts?: { multiple?: boolean }): Promise<{ name?: string[]; tel?: string[] }[]> };
      };
      const [c] = (await nav.contacts?.select(["name", "tel"], { multiple: false })) ?? [];
      if (!c) return;
      if (c.name?.[0]) {
        setName(c.name[0]);
        setNameError("");
      }
      if (c.tel?.[0]) setPhone(c.tel[0].replace(/[^\d+]/g, ""));
    } catch {
      /* user closed the picker */
    }
  }

  const title = editing
    ? tr(kind === "c" ? "edit_customer" : "edit_supplier")
    : tr(kind === "c" ? "new_customer" : "new_supplier");

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={title}
      footer={
        <div className="flex gap-2">
          {editing && onDelete && (
            <Button variant="danger-ghost" size="lg" onClick={onDelete} aria-label={tr(kind === "c" ? "delete_customer" : "delete_supplier")}>
              <Trash2 className="w-5 h-5" />
            </Button>
          )}
          <Button type="submit" form="party-form" size="lg" block loading={busy}>
            {tr("save")}
          </Button>
        </div>
      }
    >
      <form id="party-form" onSubmit={submit} className="space-y-4 pt-1">
        {!editing && canPickContact && (
          <button
            type="button"
            onClick={pickContact}
            className="flex w-full items-center gap-3 rounded-xl border border-dashed border-primary/50 bg-accent/50 px-4 py-3 text-start text-sm font-medium text-accent-foreground hover:bg-accent"
          >
            <BookUser className="h-5 w-5" /> {tr("pick_contact")}
          </button>
        )}
        <Field
          label={tr("name")}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setNameError("");
          }}
          placeholder={tr(kind === "c" ? "customer_name_ph" : "supplier_name_ph")}
          autoComplete="off"
          autoCapitalize="words"
          data-autofocus=""
          error={nameError}
          hint={sameName || undefined}
        />
        <Field
          label={<>{tr("phone")} <span className="font-normal text-muted-foreground">· {tr("optional")}</span></>}
          type="tel"
          inputMode="tel"
          dir="ltr"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          placeholder={tr("phone_ph")}
          hint={dupe || undefined}
        />
        {(!editing || kind === "s") && (
          <AmountField
            label={`${tr("opening_balance")} · ${tr("optional")}`}
            value={opening}
            onChange={setOpening}
            tone={kind === "c" ? "gave" : "plain"}
          />
        )}
        {!editing && (amountOf(opening) ?? 0) > 0 && (
          <div>
            <label htmlFor="opening-since" className="mb-1.5 block text-sm font-medium text-muted-foreground">
              {tr("opening_since")}
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <input
                id="opening-since"
                type="date"
                value={since}
                max={todayLocal()}
                onChange={(e) => setSince(e.target.value || todayLocal())}
                className="h-11 min-w-0 rounded-xl border border-input bg-card px-3 text-base"
              />
              {[1, 3, 6].map((m) => {
                const d = toLocalDateInput(new Date(new Date().getFullYear(), new Date().getMonth() - m, new Date().getDate()));
                return (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setSince(d)}
                    className={cn("h-9 rounded-full border px-3 text-sm", since === d ? "border-primary bg-primary/10 text-primary" : "border-border")}
                  >
                    {tr("months_ago", { n: m })}
                  </button>
                );
              })}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">{tr("opening_since_hint")}</p>
          </div>
        )}

        <button
          type="button"
          onClick={() => setShowMore((v) => !v)}
          className="flex items-center gap-1 text-sm font-medium text-primary"
          aria-expanded={showMore}
        >
          {tr("more_details")}
          <ChevronDown className={`w-4 h-4 transition-transform ${showMore ? "rotate-180" : ""}`} />
        </button>
        {showMore && (
          <div className="space-y-4">
            {kind === "c" && (
              <Field
                label={tr("credit_limit")}
                inputMode="decimal"
                dir="ltr"
                value={limit}
                onChange={(e) => setLimit(digitsOnly(e.target.value))}
                hint={tr("limit_hint")}
                placeholder="0"
              />
            )}
            {kind === "c" && pro && (
              <div className="flex items-center gap-3 rounded-xl border border-border px-4 py-3">
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{tr("wholesale_buyer")}</span>
                  <span className="block text-sm text-muted-foreground">{tr("wholesale_buyer_hint")}</span>
                </span>
                <Switch on={wholesale} onChange={() => setWholesale((v) => !v)} label={tr("wholesale_buyer")} />
              </div>
            )}
            <Field label={tr("address")} value={address} onChange={(e) => setAddress(e.target.value)} />
            {kind === "c" && (
              <Field label={tr("cnic")} inputMode="numeric" dir="ltr" value={cnic} onChange={(e) => setCnic(e.target.value)} placeholder="XXXXX-XXXXXXX-X" />
            )}
            <TextAreaField label={tr("notes")} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
        )}
        {editing && onMerge && (
          <button
            type="button"
            onClick={onMerge}
            className="flex w-full items-center gap-3 rounded-xl border border-border px-4 py-3 text-start text-sm font-medium hover:bg-muted"
          >
            <GitMerge className="h-5 w-5 text-muted-foreground" /> {tr("merge_with")}
          </button>
        )}
      </form>
    </Sheet>
  );
}
