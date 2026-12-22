import { useEffect, useState } from "react";
import { Navigate } from "react-router-dom";
import { useLiveQuery } from "dexie-react-hooks";
import { toast } from "sonner";
import { CheckCircle2, CircleAlert, Clock, Send, ShieldCheck } from "lucide-react";
import { Capacitor } from "@capacitor/core";
import type { FbrConfig } from "@/types";
import { db, updateSettings } from "@/lib/db";
import { useTr } from "@/lib/tr";
import { useLanguage } from "@/contexts/LanguageContext";
import { useFeature } from "@/contexts/ModeContext";
import { useSettings } from "@/hooks/useData";
import { TopBar } from "@/ui/TopBar";
import { Group, Row } from "@/ui/List";
import { Button } from "@/ui/Button";
import { Field } from "@/ui/Field";
import { Segmented } from "@/ui/Segmented";
import { Switch } from "@/ui/Switch";
import { cn } from "@/lib/utils";
import { DEFAULT_FBR, FbrError, buildFbrInvoice, fbrProblems, postFbrInvoice, sendFbrQueue } from "@/lib/fbr";

export function FbrPage() {
  const tr = useTr();
  const { lang } = useLanguage();
  const on = useFeature("fbr");
  const settings = useSettings();
  const [cfg, setCfg] = useState<FbrConfig>(DEFAULT_FBR);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [answer, setAnswer] = useState<{ ok: boolean; text: string } | null>(null);
  const queue = useLiveQuery(() => db.fbrQueue.orderBy("createdAt").reverse().limit(200).toArray(), []);

  useEffect(() => {
    if (settings && !loaded) {
      setCfg({ ...DEFAULT_FBR, ...(settings.fbr ?? {}) });
      setLoaded(true);
    }
  }, [settings, loaded]);

  if (!on) return <Navigate to="/more" replace />;

  const problems = fbrProblems(cfg);
  const dirty = loaded && JSON.stringify({ ...DEFAULT_FBR, ...(settings?.fbr ?? {}) }) !== JSON.stringify(cfg);
  const set = <K extends keyof FbrConfig>(k: K, v: FbrConfig[K]) => setCfg((c) => ({ ...c, [k]: v }));
  const web = !Capacitor.isNativePlatform();
  const pending = (queue ?? []).filter((q) => q.status === "pending");
  const failed = (queue ?? []).filter((q) => q.status === "failed");
  const done = (queue ?? []).filter((q) => q.status === "done");

  async function save(next = cfg) {
    if (next.enabled && fbrProblems(next).length) {
      toast.error(tr("fbr_fill_first"));
      return false;
    }
    await updateSettings({ fbr: { ...next, posId: next.posId.trim(), token: next.token.trim(), pct: next.pct.trim() } });
    toast.success(tr("saved"));
    return true;
  }

  async function test() {
    setBusy("test");
    setAnswer(null);
    const now = new Date().toISOString();
    const inv = buildFbrInvoice(
      {
        receiptNo: `TEST-${Date.now().toString(36).toUpperCase()}`,
        at: now,
        lines: [{ key: "t", productId: "TEST1", name: "Test item", unit: "pcs", qty: 1, unitPrice: 100, costPrice: 0 }],
        totals: { subtotal: 100, discount: 0, tax: 0, total: 100, count: 1 },
        mode: "cash",
        cashGiven: 100,
        change: 0,
        paidNow: 100,
        customerName: "",
        customerPhone: "",
        balanceAfter: 0,
        shopName: settings?.shopName ?? "",
        shopPhone: "",
        shopAddress: "",
        footer: "",
        paymentInfo: "",
        taxRate: 0,
      },
      { ...cfg, inclusiveRate: cfg.inclusiveRate || 18 },
    );
    try {
      const no = await postFbrInvoice(inv, cfg);
      setAnswer({ ok: true, text: tr("fbr_test_ok", { no }) });
    } catch (e) {
      const err = e as FbrError;
      setAnswer({ ok: false, text: err.kind === "blocked" ? tr("fbr_err_blocked") : err.kind === "network" ? tr("fbr_err_network") : `${tr("fbr_err_rejected")} ${err.message}` });
    } finally {
      setBusy(null);
    }
  }

  async function sendNow(id?: string) {
    setBusy(id ?? "all");
    try {
      const n = await sendFbrQueue(settings?.fbr, id);
      toast(n ? tr("fbr_sent_n", { n }) : tr("fbr_sent_none"));
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <TopBar title={tr("fbr")} back="/more" />
      <div className="mx-auto w-full max-w-md space-y-6 px-4 pb-28 pt-4 lg:pb-10">
        <p className="text-sm text-muted-foreground">{tr("fbr_page_body")}</p>

        <Group>
          <Row
            icon={<ShieldCheck className="h-5 w-5 text-muted-foreground" />}
            title={tr("fbr_enable")}
            subtitle={tr("fbr_enable_sub")}
            right={
              <Switch
                on={cfg.enabled}
                label={tr("fbr_enable")}
                onChange={() => {
                  const next = { ...cfg, enabled: !cfg.enabled };
                  if (next.enabled && fbrProblems(next).length) return toast.error(tr("fbr_fill_first"));
                  setCfg(next);
                  void save(next);
                }}
              />
            }
          />
        </Group>

        <section className="space-y-4 rounded-2xl border border-border bg-card p-4">
          <div className="space-y-1.5">
            <span className="block text-sm font-medium">{tr("fbr_env")}</span>
            <Segmented
              value={cfg.env}
              onChange={(v) => set("env", v)}
              options={[
                { value: "sandbox", label: tr("fbr_sandbox") },
                { value: "live", label: tr("fbr_live") },
              ]}
            />
          </div>
          <div className="space-y-1.5">
            <span className="block text-sm font-medium">{tr("fbr_via")}</span>
            <Segmented
              value={cfg.via}
              onChange={(v) => set("via", v)}
              options={[
                { value: "cloud", label: tr("fbr_via_cloud") },
                { value: "local", label: tr("fbr_via_local") },
              ]}
            />
            <p className="text-sm text-muted-foreground">{tr(cfg.via === "cloud" ? "fbr_via_cloud_sub" : "fbr_via_local_sub")}</p>
          </div>
          <Field
            label={tr("fbr_pos_id")}
            value={cfg.posId}
            onChange={(e) => set("posId", e.target.value.replace(/\D/g, "").slice(0, 10))}
            inputMode="numeric"
            dir="ltr"
            className="num"
            error={cfg.posId && problems.includes("posId") ? tr("fbr_pos_id_bad") : undefined}
          />
          {cfg.via === "cloud" && (
            <Field
              label={tr("fbr_token")}
              value={cfg.token}
              onChange={(e) => set("token", e.target.value.slice(0, 200))}
              type="password"
              autoComplete="off"
              dir="ltr"
              hint={tr("fbr_token_hint")}
            />
          )}
          <Field
            label={tr("fbr_pct")}
            value={cfg.pct}
            onChange={(e) => set("pct", e.target.value.replace(/[^\d.]/g, "").slice(0, 9))}
            placeholder="0000.0000"
            inputMode="decimal"
            dir="ltr"
            className="num"
            hint={tr("fbr_pct_hint")}
            error={problems.includes("pct") ? tr("fbr_pct_bad") : undefined}
          />
          <Field
            label={tr("fbr_incl")}
            value={cfg.inclusiveRate ? String(cfg.inclusiveRate) : ""}
            onChange={(e) => set("inclusiveRate", Math.min(100, Number(e.target.value.replace(/[^\d.]/g, "")) || 0))}
            placeholder="18"
            inputMode="decimal"
            dir="ltr"
            className="num"
            hint={tr(Number(settings?.taxRate) > 0 ? "fbr_incl_off" : "fbr_incl_hint")}
          />
          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" disabled={problems.length > 0} loading={busy === "test"} onClick={() => void test()} icon={<Send className="h-4 w-4" />}>
              {tr("fbr_test")}
            </Button>
            <Button disabled={!dirty} onClick={() => void save()}>
              {tr("save")}
            </Button>
          </div>
          {answer && (
            <p className={cn("rounded-xl p-3 text-sm", answer.ok ? "bg-success/10 text-success" : "bg-destructive/10 text-destructive")} role="status">
              {answer.text}
            </p>
          )}
          {web && cfg.via === "cloud" && <p className="rounded-xl bg-warning/10 p-3 text-sm text-warning">{tr("fbr_web_note")}</p>}
        </section>

        <section className="space-y-2">
          <div className="flex items-center justify-between gap-2 px-1">
            <h3 className="text-sm font-semibold text-muted-foreground">{tr("fbr_bills")}</h3>
            {(pending.length > 0 || failed.length > 0) && (
              <Button size="sm" variant="ghost" loading={busy === "all"} onClick={() => void sendNow()} icon={<Send className="h-4 w-4" />}>
                {tr("fbr_send_now")}
              </Button>
            )}
          </div>
          <div className="grid grid-cols-3 gap-2 text-center">
            {[
              { n: done.length, k: "fbr_done" as const, cls: "text-success" },
              { n: pending.length, k: "fbr_waiting" as const, cls: pending.length ? "text-warning" : "" },
              { n: failed.length, k: "fbr_failed" as const, cls: failed.length ? "text-destructive" : "" },
            ].map((x) => (
              <div key={x.k} className="rounded-2xl border border-border bg-card p-3">
                <p className={cn("num text-2xl font-bold", x.cls)}>{x.n}</p>
                <p className="text-xs text-muted-foreground">{tr(x.k)}</p>
              </div>
            ))}
          </div>
          {(queue ?? []).length > 0 && (
            <Group>
              {(queue ?? []).slice(0, 30).map((q) => (
                <Row
                  key={q.id}
                  icon={
                    q.status === "done" ? (
                      <CheckCircle2 className="h-5 w-5 text-success" />
                    ) : q.status === "failed" ? (
                      <CircleAlert className="h-5 w-5 text-destructive" />
                    ) : (
                      <Clock className="h-5 w-5 text-warning" />
                    )
                  }
                  title={
                    <span dir="ltr" className="num">
                      {q.id}
                    </span>
                  }
                  subtitle={
                    q.status === "done" ? (
                      <span dir="ltr">{q.fbrNo}</span>
                    ) : (
                      <span className="whitespace-normal">{q.error || new Date(q.createdAt).toLocaleString(lang === "ur" ? "ur-PK" : "en-PK")}</span>
                    )
                  }
                  right={
                    q.status === "failed" ? (
                      <Button size="sm" variant="secondary" loading={busy === q.id} onClick={() => void sendNow(q.id)}>
                        {tr("retry")}
                      </Button>
                    ) : undefined
                  }
                />
              ))}
            </Group>
          )}
        </section>
        <p className="px-1 text-xs text-muted-foreground">{tr("fbr_honest")}</p>
      </div>
    </>
  );
}
