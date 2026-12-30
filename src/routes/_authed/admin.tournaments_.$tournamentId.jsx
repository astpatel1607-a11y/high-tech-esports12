import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ExternalLink, Swords } from "lucide-react";
import { base44 } from "@/api/base44Client";
import Panel from "@/components/common/Panel";
import SectionHeader from "@/components/common/SectionHeader";
import StatusBadge from "@/components/common/StatusBadge";
import QueryFeedback from "@/components/common/QueryFeedback";
import MatchAdminRow from "@/components/admin/MatchAdminRow";
import NewMatchForm from "@/components/admin/NewMatchForm";
import RegistrationRow from "@/components/admin/RegistrationRow";
import PaymentsSheetDownload from "@/components/admin/PaymentsSheetDownload";
import SlotListCard from "@/components/admin/SlotListCard";
import { fetchGames, gameFormat } from "@/lib/queries";
import { formatINR, formatSlotDate } from "@/lib/brand";

export const Route = createFileRoute("/_authed/admin/tournaments_/$tournamentId")({
  component: ManageTournament,
  head: () => ({ meta: [{ title: "Tournament control room · High Tech Esports" }] }),
});

const asArray = (page) => (Array.isArray(page) ? page : page?.items || []);

function ManageTournament() {
  const { tournamentId } = Route.useParams();

  const query = useQuery({
    queryKey: ["admin-tournament", tournamentId],
    queryFn: async () => {
      const [tournament, registrations, matches, rooms, results, stats, games] = await Promise.all([
        base44.entities.Tournament.get(tournamentId),
        base44.entities.Registration.filter({ tournament_id: tournamentId }, { sort: "slot_number", limit: 200 }),
        base44.entities.Match.filter({ tournament_id: tournamentId }, { sort: "match_number", limit: 100 }),
        base44.entities.MatchRoom.filter({ tournament_id: tournamentId }, { limit: 100 }),
        base44.entities.MatchResult.filter({ tournament_id: tournamentId }, { limit: 500 }),
        base44.entities.PlayerStat.filter({ tournament_id: tournamentId }, { limit: 500 }),
        fetchGames(),
      ]);
      return {
        tournament,
        registrations: asArray(registrations),
        matches: asArray(matches),
        rooms: asArray(rooms),
        results: asArray(results),
        stats: asArray(stats),
        games,
      };
    },
  });

  if (query.isPending || query.isError) return <QueryFeedback query={query} label="Loading tournament" />;

  const { tournament, registrations, matches, rooms, results, stats, games } = query.data;
  const type = gameFormat(games, tournament.game_slug);
  const approved = registrations.filter((row) => row.status === "approved");
  const nextNumber = matches.length ? Math.max(...matches.map((row) => Number(row.match_number) || 0)) + 1 : 1;

  return (
    <div className="space-y-6">
      <Link
        to="/admin/tournaments"
        className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.18em] text-muted-foreground hover:text-primary"
      >
        <ArrowLeft className="h-3.5 w-3.5" /> All tournaments
      </Link>

      <Panel glow className="p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-heading text-lg font-extrabold uppercase tracking-[0.05em] text-glow">{tournament.name}</h2>
            <p className="mt-1 font-mono text-[9px] uppercase tracking-[0.14em] text-muted-foreground">
              {tournament.game_name || tournament.game_slug} · {formatINR(tournament.prize_pool)} prize · entry{" "}
              {formatINR(tournament.entry_fee)} · {registrations.length}/{tournament.total_slots || 0} slots
            </p>
            <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-muted-foreground/70">
              Starts {tournament.start_time ? formatSlotDate(tournament.start_time) : "TBA"} · {approved.length} approved teams
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <StatusBadge status={tournament.status} />
            <ButtonLink tournamentId={tournament.id} />
          </div>
        </div>
      </Panel>

      <section>
        <SectionHeader title="Slot list" subtitle="Confirmed teams with their slot numbers · download as an image" />
        <SlotListCard tournament={tournament} registrations={registrations} />
      </section>

      <section>
        <SectionHeader title="Payments sheet" subtitle="Download this tournament's payments as a spreadsheet file" />
        <PaymentsSheetDownload tournament={tournament} />
      </section>

      <section>
        <SectionHeader title="Matches" subtitle={`${matches.length} matches · ${type === "tactical_fps" ? "series scoring" : "placement scoring"}`} />
        <NewMatchForm key={nextNumber} tournamentId={tournament.id} nextNumber={nextNumber} />
        <Panel className="mt-3 divide-y divide-white/5 p-2">
          {matches.length === 0 && (
            <p className="flex items-center gap-2 px-3 py-5 text-sm text-muted-foreground">
              <Swords className="h-3.5 w-3.5" /> No matches yet. Add the first one above.
            </p>
          )}
          {matches.map((match) => (
            <MatchAdminRow
              key={`${match.id}-${rooms.find((row) => row.match_id === match.id)?.updated_date || ""}`}
              match={match}
              room={rooms.find((row) => row.match_id === match.id)}
              registrations={registrations}
              results={results.filter((row) => row.match_id === match.id)}
              stats={stats.filter((row) => row.match_id === match.id)}
              type={type}
            />
          ))}
        </Panel>
      </section>

      <section>
        <SectionHeader title="Registrations" subtitle={`${registrations.length} teams registered`} actionTo="/admin/registrations" actionLabel="Queue" />
        <Panel className="divide-y divide-white/5 p-2">
          {registrations.length === 0 && <p className="px-3 py-5 text-sm text-muted-foreground">No teams registered yet.</p>}
          {registrations.map((row) => (
            <RegistrationRow key={row.id} registration={row} />
          ))}
        </Panel>
      </section>
    </div>
  );
}

function ButtonLink({ tournamentId }) {
  return (
    <Link
      to="/tournaments/$tournamentId"
      params={{ tournamentId }}
      className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2 py-1 font-mono text-[9px] uppercase tracking-[0.12em] text-muted-foreground hover:text-primary"
    >
      <ExternalLink className="h-3 w-3" /> Public page
    </Link>
  );
}