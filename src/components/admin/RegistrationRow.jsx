import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Check, Loader2, Pencil, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import StatusBadge from "@/components/common/StatusBadge";
import EditRegistrationDialog from "@/components/admin/EditRegistrationDialog";
import { formatSlotDate } from "@/lib/brand";
import { reviewRegistration } from "@/lib/fn-admin";

export default function RegistrationRow({ registration }) {
  const queryClient = useQueryClient();
  const review = useServerFn(reviewRegistration);
  const [slot, setSlot] = useState(registration.slot_number || "");
  const [busy, setBusy] = useState("");
  const [editing, setEditing] = useState(false);

  async function run(action, slotNumber) {
    setBusy(action);
    try {
      await review({ data: { registrationId: registration.id, action, slotNumber } });
      toast.success(action === "reject" ? "Registration rejected." : "Registration updated.");
      queryClient.invalidateQueries();
    } catch (error) {
      toast.error(error?.message || "Could not update this registration.");
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="space-y-2 px-3 py-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-heading text-[11px] font-bold uppercase tracking-[0.05em] text-foreground">
            {registration.team_name} <span className="text-muted-foreground">· {registration.team_tag}</span>
          </p>
          <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-muted-foreground">
            {registration.tournament_name} · captain {registration.captain_ign} · {(registration.members || []).length} players
          </p>
          <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-muted-foreground/70">
            {registration.captain_name} · {formatSlotDate(registration.created_date)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <StatusBadge status={registration.status} />
          {registration.entry_fee > 0 && <StatusBadge status={registration.payment_status} />}
        </div>
      </div>

      {Number(registration.entry_fee) > 0 && registration.payment_status !== "approved" && <p className="text-xs text-muted-foreground">Verify payment in Payments before approving this team.</p>}
      <details className="text-xs text-muted-foreground"><summary className="cursor-pointer">View roster</summary><ul className="mt-2 space-y-1">{(registration.members || []).map((member, index) => <li key={index}>{member.ign || member.name} · {member.game_id || "No game ID"}{member.is_captain ? " · Captain" : ""}</li>)}</ul></details>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          size="sm"
          disabled={Boolean(busy) || registration.status === "approved" || (Number(registration.entry_fee) > 0 && registration.payment_status !== "approved")}
          onClick={() => run("approve", slot ? Number(slot) : undefined)}
          className="h-8 bg-emerald-500/15 font-heading text-[10px] font-bold uppercase tracking-[0.12em] text-emerald-300 hover:bg-emerald-500/25"
        >
          {busy === "approve" ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <Check className="mr-1 h-3 w-3" />} Approve
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={Boolean(busy) || registration.status === "rejected"}
          onClick={() => run("reject")}
          className="h-8 border-red-500/30 bg-red-500/10 font-heading text-[10px] font-bold uppercase tracking-[0.12em] text-red-300 hover:bg-red-500/20"
        >
          {busy === "reject" ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <X className="mr-1 h-3 w-3" />} Reject
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => setEditing(true)}
          className="h-8 border-white/15 bg-white/5 font-heading text-[10px] font-bold uppercase tracking-[0.12em]"
        >
          <Pencil className="mr-1 h-3 w-3" /> Edit
        </Button>
        <div className="ml-auto flex items-center gap-1.5">
          <Input
            value={slot}
            onChange={(event) => setSlot(event.target.value.replace(/[^0-9]/g, ""))}
            placeholder="Slot"
            className="h-8 w-16 text-xs"
            inputMode="numeric"
          />
          <Button
            size="sm"
            variant="outline"
            disabled={Boolean(busy) || !slot || !["pending", "approved"].includes(registration.status)}
            onClick={() => run("assign_slot", Number(slot))}
            className="h-8 border-white/15 bg-white/5 font-heading text-[10px] font-bold uppercase tracking-[0.12em]"
          >
            {busy === "assign_slot" ? <Loader2 className="h-3 w-3 animate-spin" /> : "Set slot"}
          </Button>
        </div>
      </div>

      <EditRegistrationDialog registration={registration} open={editing} onOpenChange={setEditing} />
    </div>
  );
}