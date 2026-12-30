import { useQuery } from "@tanstack/react-query";
import { Download, ListOrdered } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { base44 } from "@/api/base44Client";
import EmptyState from "@/components/common/EmptyState";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Image } from "@/components/ui/image";
import { LOGO_URL, formatSlotDate, initials } from "@/lib/brand";

const asArray = (page) => (Array.isArray(page) ? page : page?.items || []);

export default function SlotListCard({ tournament, registrations = [] }) {
  const cardRef = useRef(null);
  const [busy, setBusy] = useState(false);

  const teams = registrations
    .filter((row) => row.status === "approved")
    .sort((a, b) => (Number(a.slot_number) || 999) - (Number(b.slot_number) || 999));

  const teamIds = teams.map((row) => row.team_id).filter(Boolean);
  const teamsQuery = useQuery({
    queryKey: ["slot-list-teams", tournament?.id, teamIds.join(",")],
    enabled: teamIds.length > 0,
    queryFn: async () => asArray(await base44.entities.Team.filter({ id: { $in: teamIds } }, { limit: 200 })),
  });

  const logoFor = (teamId) => teamsQuery.data?.find((team) => team.id === teamId)?.logo_url || "";

  async function download(format) {
    if (!cardRef.current) return;
    setBusy(true);
    try {
      const html2canvas = (await import("html2canvas")).default;
      const canvas = await html2canvas(cardRef.current, {
        backgroundColor: "#0a1020",
        scale: 2,
        useCORS: true,
      });
      const isJpg = format === "jpg";
      const dataUrl = canvas.toDataURL(isJpg ? "image/jpeg" : "image/png", 0.95);
      const name = (tournament?.name || "slot-list")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");
      const link = document.createElement("a");
      link.href = dataUrl;
      link.download = `high-tech-esports-${name}-slot-list.${format}`;
      link.click();
      toast.success(`Slot list downloaded as ${isJpg ? "JPG" : "PNG"}.`);
    } catch (error) {
      toast.error("Could not create the image. Try again.");
    } finally {
      setBusy(false);
    }
  }

  if (!teams.length) {
    return (
      <EmptyState
        icon={ListOrdered}
        title="No confirmed slots yet"
        description="Approve teams to build this tournament's slot list."
      />
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex justify-end">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              className="h-8 border-primary/30 bg-primary/10 font-heading text-[10px] font-bold uppercase tracking-[0.12em] text-primary"
            >
              <Download className="mr-1 h-3.5 w-3.5" />
              {busy ? "Preparing" : "Download"}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => download("png")}>Download PNG</DropdownMenuItem>
            <DropdownMenuItem onClick={() => download("jpg")}>Download JPG</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div ref={cardRef} className="overflow-hidden rounded-2xl border border-primary/25 bg-[#0a1020]">
        <div className="space-y-3 border-b border-white/10 bg-gradient-to-br from-primary/10 via-transparent to-accent/10 px-4 py-4">
          <div className="flex items-center gap-2.5">
            <Image
              src={LOGO_URL}
              alt="High Tech Esports"
              fittingType="fit"
              className="h-11 w-11 shrink-0 rounded-lg ring-1 ring-primary/30"
            />
            <div className="min-w-0">
              <p className="font-heading text-[11px] font-extrabold uppercase tracking-[0.16em] text-foreground">
                High Tech Esports
              </p>
              <p className="font-mono text-[9px] uppercase tracking-[0.18em] text-primary/80">Slot list</p>
            </div>
          </div>
          <div className="text-center">
            <h3 className="font-heading text-base font-extrabold uppercase leading-tight tracking-[0.04em] text-foreground">
              {tournament?.name || "Tournament"}
            </h3>
            <p className="mt-1.5 font-mono text-[9px] uppercase tracking-[0.16em] text-muted-foreground">
              {tournament?.game_name || tournament?.game_slug || "Game"} ·{" "}
              {tournament?.start_time ? formatSlotDate(tournament.start_time) : "Schedule TBA"}
            </p>
            <span className="mt-2 inline-block rounded-md border border-primary/40 bg-primary/15 px-3 py-0.5 font-heading text-[10px] font-bold uppercase tracking-[0.2em] text-primary">
              {teams.length} teams
            </span>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 px-3 py-3 sm:grid-cols-3">
          {teams.map((row) => {
            const logo = logoFor(row.team_id);
            return (
              <div
                key={row.id}
                className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-2 py-2"
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-primary/30 bg-primary/10">
                  {logo ? (
                    <Image src={logo} alt={row.team_name} className="h-full w-full" />
                  ) : (
                    <span className="font-heading text-[9px] font-bold text-primary">{initials(row.team_name)}</span>
                  )}
                </span>
                <div className="min-w-0">
                  <p className="font-mono text-[8px] uppercase tracking-[0.16em] text-primary/80">
                    Slot {row.slot_number || "-"}
                  </p>
                  <p className="truncate font-heading text-[10px] font-bold uppercase tracking-[0.04em] text-foreground">
                    {row.team_name}
                  </p>
                  {row.team_tag && (
                    <p className="truncate font-mono text-[8px] uppercase tracking-[0.14em] text-muted-foreground">
                      {row.team_tag}
                    </p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}