/**
 * Pro: the customer's balance link on their page — make it, send it on
 * WhatsApp, copy it, or stop it. The page itself refreshes after each entry
 * (lib/shareSync.ts).
 */
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Copy, Link2, MessageCircle } from "lucide-react";
import { newShareToken, shareUrl, updateCustomer } from "@/lib/db";
import { useTr } from "@/lib/tr";
import { useBusy } from "@/hooks/useBusy";
import { useSettings } from "@/hooks/useData";
import { shareOnWhatsApp } from "@/lib/utils";
import { loadCloud, watchAuth } from "@/lib/cloud";
import { forgetSignature, publishCustomerPage } from "@/lib/shareSync";
import { Button } from "@/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import type { Customer } from "@/types";

export function PartyLink({ customer }: { customer: Customer }) {
  const tr = useTr();
  const settings = useSettings();
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [stopping, setStopping] = useState(false);
  const [busy, run] = useBusy();
  useEffect(() => watchAuth((u) => setSignedIn(!!u)), []);
  const token = customer.shareToken;
  const url = token ? shareUrl(token) : "";

  const send = (u: string) =>
    shareOnWhatsApp(tr("link_msg", { name: customer.name, shop: settings?.shopName || tr("app_name"), url: u }), customer.phone || undefined);

  async function make() {
    await run(async () => {
      const t = newShareToken();
      await updateCustomer(customer.id, { shareToken: t });
      try {
        await publishCustomerPage(customer.id);
      } catch {
        // Not sent: take the link back so the customer never gets a dead link.
        await updateCustomer(customer.id, { shareToken: undefined });
        toast.error(tr("link_offline"));
        return;
      }
      send(shareUrl(t));
    });
  }
  async function stop() {
    if (!token) return;
    await run(async () => {
      const cloud = await loadCloud();
      try {
        await cloud.deleteSharedPage(token);
      } catch {
        toast.error(tr("link_offline"));
        return;
      }
      forgetSignature(token);
      await updateCustomer(customer.id, { shareToken: undefined });
      toast.success(tr("link_stopped"));
    });
  }

  return (
    <div className="mt-4 rounded-2xl border border-border bg-card px-4 py-3">
      <div className="flex items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-muted">
          <Link2 className="h-5 w-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-medium">{tr("link_title")}</span>
          <span className="block text-sm text-muted-foreground">
            {signedIn === false ? tr("link_need_account") : tr(token ? "link_on_hint" : "link_off_hint", { name: customer.name })}
          </span>
          {token && (
            <span className="num mt-1 block truncate text-xs text-muted-foreground" dir="ltr">
              {url}
            </span>
          )}
        </span>
      </div>
      {signedIn && (
        <div className="mt-3 flex flex-wrap gap-2">
          {token ? (
            <>
              <Button size="sm" variant="got" icon={<MessageCircle className="h-4 w-4" />} onClick={() => send(url)}>
                {tr("link_send")}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                icon={<Copy className="h-4 w-4" />}
                onClick={() => void navigator.clipboard?.writeText(url).then(() => toast.success(tr("link_copied")), () => {})}
              >
                {tr("link_copy")}
              </Button>
              <Button size="sm" variant="danger-ghost" onClick={() => setStopping(true)}>
                {tr("link_stop")}
              </Button>
            </>
          ) : (
            <Button size="sm" variant="got" loading={busy} icon={<MessageCircle className="h-4 w-4" />} onClick={() => void make()}>
              {tr("link_make")}
            </Button>
          )}
        </div>
      )}
      <ConfirmDialog
        open={stopping}
        onOpenChange={setStopping}
        title={tr("link_stop_q")}
        description={tr("link_stop_body")}
        confirmLabel={tr("link_stop")}
        cancelLabel={tr("cancel")}
        onConfirm={() => {
          setStopping(false);
          void stop();
        }}
      />
    </div>
  );
}
