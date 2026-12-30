import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ImagePlus, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { base44 } from "@/api/base44Client";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Image } from "@/components/ui/image";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { updateRegistrationDetails } from "@/lib/fn-admin";

export default function EditRegistrationDialog({ registration, open, onOpenChange }) {
  const queryClient = useQueryClient();
  const save = useServerFn(updateRegistrationDetails);

  const [teamName, setTeamName] = useState("");
  const [teamTag, setTeamTag] = useState("");
  const [captainIgn, setCaptainIgn] = useState("");
  const [captainGameId, setCaptainGameId] = useState("");
  const [logoUrl, setLogoUrl] = useState("");
  const [logoBusy, setLogoBusy] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open || !registration) return;
    setTeamName(registration.team_name || "");
    setTeamTag(registration.team_tag || "");
    setCaptainIgn(registration.captain_ign || "");
    setCaptainGameId(registration.captain_game_id || "");
    setLogoUrl("");
    setLogoBusy(false);
    setSaving(false);
    if (!registration.team_id) return;
    base44.entities.Team.get(registration.team_id)
      .then((team) => setLogoUrl(team?.logo_url || ""))
      .catch(() => setLogoUrl(""));
  }, [open, registration]);

  async function pickLogo(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    setLogoBusy(true);
    try {
      const { file_url } = await base44.integrations.Core.UploadPublicFile({ file });
      setLogoUrl(file_url);
    } catch (error) {
      toast.error("Could not upload that picture. Try a smaller image.");
    } finally {
      setLogoBusy(false);
    }
  }

  async function submit(event) {
    event.preventDefault();
    if (!teamName.trim() || !captainIgn.trim()) {
      toast.error("Team name and captain IGN are required.");
      return;
    }
    setSaving(true);
    try {
      await save({
        data: {
          registrationId: registration.id,
          teamName: teamName.trim(),
          teamTag: teamTag.trim(),
          captainIgn: captainIgn.trim(),
          captainGameId: captainGameId.trim(),
          logoUrl,
        },
      });
      toast.success("Team details updated.");
      queryClient.invalidateQueries();
      onOpenChange(false);
    } catch (error) {
      toast.error(error?.message || "Could not update this team.");
    } finally {
      setSaving(false);
    }
  }

  if (!registration) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto border-white/10 bg-[hsl(220_46%_7%)] text-foreground sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="font-heading text-sm font-bold uppercase tracking-[0.12em]">
            Edit registered team
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            {registration.tournament_name} · slot {registration.slot_number || "unassigned"}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={submit} className="space-y-4">
          <div className="grid grid-cols-3 gap-2">
            <div className="col-span-2 space-y-1.5">
              <Label htmlFor="edit-team-name" className="text-[11px] uppercase tracking-wider text-muted-foreground">Team name</Label>
              <Input id="edit-team-name" value={teamName} onChange={(event) => setTeamName(event.target.value)} maxLength={40} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="edit-team-tag" className="text-[11px] uppercase tracking-wider text-muted-foreground">Tag</Label>
              <Input id="edit-team-tag" value={teamTag} onChange={(event) => setTeamTag(event.target.value)} maxLength={6} />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label className="text-[11px] uppercase tracking-wider text-muted-foreground">Team picture</Label>
            <div className="flex items-center gap-3">
              <label className="relative flex h-16 w-16 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-xl border border-dashed border-primary/40 bg-primary/5 text-primary">
                <input type="file" accept="image/*" onChange={pickLogo} className="absolute inset-0 cursor-pointer opacity-0" />
                {logoUrl ? (
                  <Image src={logoUrl} alt="Team picture" className="h-full w-full" />
                ) : logoBusy ? (
                  <Loader2 className="h-5 w-5 animate-spin" />
                ) : (
                  <ImagePlus className="h-5 w-5" />
                )}
              </label>
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                Upload or replace the team logo if the team did not send one. It appears on the slot list and team profile.
              </p>
            </div>
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="edit-captain-ign" className="text-[11px] uppercase tracking-wider text-muted-foreground">Captain IGN</Label>
              <Input id="edit-captain-ign" value={captainIgn} onChange={(event) => setCaptainIgn(event.target.value)} maxLength={24} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="edit-captain-id" className="text-[11px] uppercase tracking-wider text-muted-foreground">Captain game ID</Label>
              <Input id="edit-captain-id" value={captainGameId} onChange={(event) => setCaptainGameId(event.target.value)} maxLength={24} />
            </div>
          </div>

          <Button type="submit" disabled={saving || logoBusy} className="h-10 w-full font-heading text-[11px] font-bold uppercase tracking-[0.16em]">
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {saving ? "Saving..." : "Save changes"}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}