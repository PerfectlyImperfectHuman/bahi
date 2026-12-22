import { useState } from "react";
import { Navigate, Link } from "react-router-dom";
import { useLiveQuery } from "dexie-react-hooks";
import { toast } from "sonner";
import { Check, Minus, Plus, UserCog, Users } from "lucide-react";
import type { Staff } from "@/types";
import { db, addStaff, updateStaff, deleteStaff, updateSettings, ValidationError } from "@/lib/db";
import { useTr, type TrKey } from "@/lib/tr";
import { useSettings } from "@/hooks/useData";
import { useFeature } from "@/contexts/ModeContext";
import { TopBar } from "@/ui/TopBar";
import { Group, Row } from "@/ui/List";
import { Button } from "@/ui/Button";
import { Field } from "@/ui/Field";
import { Sheet } from "@/ui/Sheet";
import { Switch } from "@/ui/Switch";
import { Avatar } from "@/ui/Avatar";
import { Segmented } from "@/ui/Segmented";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";

/** What each role may do, shown as a table (owner column is always yes). */
const ROWS: [TrKey, cashier: boolean, manager: boolean][] = [
  ["staff_can_sell", true, true],
  ["staff_can_khata", true, true],
  ["staff_can_price", false, true],
  ["staff_can_edit", false, true],
  ["staff_can_delete", false, true],
  ["staff_can_profit", false, true],
  ["staff_can_items", false, true],
  ["staff_can_cash", false, true],
  ["staff_can_settings", false, false],
];

export function StaffPage() {
  const tr = useTr();
  const on = useFeature("staff");
  const settings = useSettings();
  const staff = useLiveQuery(() => db.staff.toArray(), []);
  const [edit, setEdit] = useState<Staff | "new" | null>(null);

  if (!on) return <Navigate to="/more" replace />;
  const lockOn = !!settings?.pinEnabled && /^\d{4}$/.test(settings?.pinCode ?? "");
  const list = (staff ?? []).slice().sort((a, b) => Number(b.isActive) - Number(a.isActive) || a.name.localeCompare(b.name));

  async function toggleMode() {
    if (!settings) return;
    if (!settings.staffMode && !lockOn) return toast.error(tr("staff_need_lock"));
    if (!settings.staffMode && !list.some((m) => m.isActive)) return toast.error(tr("staff_need_one"));
    await updateSettings({ staffMode: !settings.staffMode });
    toast.success(tr(settings.staffMode ? "staff_mode_off" : "staff_mode_on"));
  }

  return (
    <>
      <TopBar title={tr("staff")} back="/more" />
      <div className="mx-auto w-full max-w-md space-y-6 px-4 pb-28 pt-4 lg:pb-10">
        <p className="text-sm text-muted-foreground">{tr("staff_page_body")}</p>

        {!lockOn && (
          <div className="rounded-2xl border border-warning/40 bg-warning/10 p-4 text-sm">
            <p className="font-medium">{tr("staff_need_lock")}</p>
            <Link to="/more/lock" className="mt-2 inline-block font-semibold text-primary hover:underline">
              {tr("staff_set_lock")}
            </Link>
          </div>
        )}

        <Group>
          <Row
            title={tr("staff_mode")}
            subtitle={tr("staff_mode_sub")}
            right={<Switch on={!!settings?.staffMode} onChange={() => void toggleMode()} label={tr("staff_mode")} />}
          />
        </Group>

        <Group title={tr("staff_people")}>
          {list.length === 0 && (
            <div className="flex flex-col items-center gap-2 px-6 py-8 text-center text-sm text-muted-foreground">
              <Users className="h-8 w-8" />
              {tr("staff_none")}
            </div>
          )}
          {list.map((m) => (
            <Row
              key={m.id}
              onClick={() => setEdit(m)}
              icon={<Avatar name={m.name} />}
              title={<span className={m.isActive ? "" : "text-muted-foreground line-through"}>{m.name}</span>}
              subtitle={tr(m.role === "manager" ? "role_manager" : "role_cashier") + (m.isActive ? "" : ` · ${tr("staff_off")}`)}
              chevron
            />
          ))}
        </Group>
        <Button block size="lg" icon={<Plus className="h-5 w-5" />} onClick={() => setEdit("new")}>
          {tr("staff_add")}
        </Button>

        <section>
          <h3 className="px-1 pb-2 text-sm font-semibold text-muted-foreground">{tr("staff_who_can")}</h3>
          <div className="overflow-hidden rounded-2xl border border-border bg-card">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-xs text-muted-foreground">
                  <th className="px-3 py-2 text-start font-medium" />
                  <th className="w-20 px-1 py-2 font-medium">{tr("role_cashier")}</th>
                  <th className="w-20 px-1 py-2 font-medium">{tr("role_manager")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {ROWS.map(([k, c, m]) => (
                  <tr key={k}>
                    <td className="px-3 py-2.5">{tr(k)}</td>
                    {[c, m].map((yes, i) => (
                      <td key={i} className="text-center">
                        {yes ? (
                          <Check className="mx-auto h-4 w-4 text-success" aria-label={tr("yes")} />
                        ) : (
                          <Minus className="mx-auto h-4 w-4 text-muted-foreground/60" aria-label={tr("no")} />
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 px-1 text-xs text-muted-foreground">{tr("staff_honest")}</p>
        </section>
      </div>
      {edit && <StaffForm key={edit === "new" ? "new" : edit.id} cur={edit === "new" ? null : edit} onClose={() => setEdit(null)} />}
    </>
  );
}

function StaffForm({ cur, onClose }: { cur: Staff | null; onClose: () => void }) {
  const tr = useTr();
  const [name, setName] = useState(cur?.name ?? "");
  const [role, setRole] = useState<Staff["role"]>(cur?.role ?? "cashier");
  const [pin, setPin] = useState("");
  const [pin2, setPin2] = useState("");
  const [active, setActive] = useState(cur?.isActive ?? true);
  const [busy, setBusy] = useState(false);
  const [del, setDel] = useState(false);
  const pinNeeded = !cur || pin.length > 0;
  const pinOk = !pinNeeded || (/^\d{4}$/.test(pin) && pin === pin2);
  const ok = name.trim().length > 0 && pinOk;

  async function save() {
    if (!ok || busy) return;
    setBusy(true);
    try {
      if (cur) await updateStaff(cur.id, { name, role, isActive: active, pin: pin || undefined });
      else await addStaff({ name, role, pin });
      toast.success(tr("saved"));
      onClose();
    } catch (e) {
      toast.error(e instanceof ValidationError && e.key ? tr(e.key, e.vars) : tr("error_generic"));
    } finally {
      setBusy(false);
    }
  }

  const digits = (v: string) => v.replace(/\D/g, "").slice(0, 4);
  return (
    <>
      <Sheet
        open
        onClose={onClose}
        title={cur ? cur.name : tr("staff_add")}
        footer={
          <div className="flex gap-2">
            {cur && (
              <Button variant="danger-ghost" size="lg" onClick={() => setDel(true)}>
                {tr("delete")}
              </Button>
            )}
            <Button size="lg" className="flex-1" disabled={!ok} loading={busy} onClick={() => void save()} icon={<UserCog className="h-5 w-5" />}>
              {tr("save")}
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <Field label={tr("name")} value={name} onChange={(e) => setName(e.target.value.slice(0, 80))} autoComplete="off" />
          <div className="space-y-1.5">
            <span className="block text-sm font-medium">{tr("staff_role")}</span>
            <Segmented
              value={role}
              onChange={setRole}
              options={[
                { value: "cashier", label: tr("role_cashier") },
                { value: "manager", label: tr("role_manager") },
              ]}
            />
            <p className="text-sm text-muted-foreground">{tr(role === "manager" ? "role_manager_sub" : "role_cashier_sub")}</p>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field
              label={cur ? tr("staff_new_pin") : tr("staff_pin")}
              value={pin}
              onChange={(e) => setPin(digits(e.target.value))}
              inputMode="numeric"
              type="password"
              autoComplete="off"
              className="num tracking-[0.4em]"
              dir="ltr"
            />
            <Field
              label={tr("staff_pin_again")}
              value={pin2}
              onChange={(e) => setPin2(digits(e.target.value))}
              inputMode="numeric"
              type="password"
              autoComplete="off"
              className="num tracking-[0.4em]"
              dir="ltr"
              error={pin2.length === 4 && pin !== pin2 ? tr("pin_mismatch") : undefined}
            />
          </div>
          <p className="text-sm text-muted-foreground">{tr("staff_pin_hint")}</p>
          {cur && (
            <div className="rounded-2xl border border-border">
              <Row title={tr("staff_active")} subtitle={tr("staff_active_sub")} right={<Switch on={active} onChange={() => setActive((a) => !a)} label={tr("staff_active")} />} />
            </div>
          )}
        </div>
      </Sheet>
      <ConfirmDialog
        open={del}
        onOpenChange={setDel}
        title={tr("staff_delete_q", { name: cur?.name ?? "" })}
        description={tr("staff_delete_body")}
        confirmLabel={tr("delete")}
        cancelLabel={tr("cancel")}
        confirmVariant="destructive"
        onConfirm={async () => {
          if (!cur) return;
          await deleteStaff(cur.id);
          toast.success(tr("deleted_to_bin"));
          onClose();
        }}
      />
    </>
  );
}
