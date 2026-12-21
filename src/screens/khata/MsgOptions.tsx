import { useTr } from "@/lib/tr";
import { Chips } from "@/ui/Segmented";
import { Switch } from "@/ui/Switch";
import type { MsgLang } from "./messages";

/** Which language the message goes out in, and whether to add dates and recent entries. */
export function MsgOptions({
  value,
  onChange,
  details,
  onDetails,
}: {
  value: MsgLang;
  onChange: (l: MsgLang) => void;
  details?: boolean;
  onDetails?: (on: boolean) => void;
}) {
  const tr = useTr();
  return (
    <div className="space-y-3">
      <div>
        <p className="mb-2 text-sm font-medium text-muted-foreground">{tr("msg_language")}</p>
        <Chips
          value={value}
          onChange={onChange}
          options={[
            { value: "ur", label: <span lang="ur">اردو</span> },
            { value: "roman", label: tr("lang_roman") },
            { value: "en", label: "English" },
          ]}
        />
      </div>
      {onDetails && (
        <div className="flex items-center gap-3">
          <span className="flex-1 text-sm">{tr("add_details")}</span>
          <Switch on={!!details} onChange={() => onDetails(!details)} label={tr("add_details")} />
        </div>
      )}
    </div>
  );
}
