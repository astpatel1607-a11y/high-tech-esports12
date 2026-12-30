import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireUser } from "@/lib/auth-middleware";
import { buildStandings, pointsForResult } from "@/lib/scoring";
import { registrationPatch } from "@/lib/registration-review.server";

function requireAdmin(context) {
  if (context.user?.role !== "admin") {
    throw Object.assign(new Error("Administrators only."), { status: 403 });
  }
}

async function logAction(db, user, action, targetType, targetId, details) {
  await db.entities.ActivityLog.create({
    admin_id: user.id,
    admin_name: user.full_name || user.email,
    action,
    target_type: targetType,
    target_id: targetId || "",
    details: details || "",
  });
}

async function notifyUser(db, userId, title, message, type, link) {
  if (!userId) return;
  await db.entities.Notification.create({ user_id: userId, title, message, type, link, is_read: false });
}

export const getAdminOverview = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .handler(async ({ context }) => {
    requireAdmin(context);
    const db = context.getBase44().asServiceRole;

    const [users, teams, tournaments, liveMatches, completedMatches, bookings, pendingRegs, payments, totals] =
      await Promise.all([
        db.entities.User.list(),
        db.entities.Team.count({}),
        db.entities.Tournament.count({}),
        db.entities.Match.count({ status: "live" }),
        db.entities.Match.count({ status: "completed" }),
        db.entities.Registration.count({}),
        db.entities.Registration.count({ status: "pending" }),
        db.entities.Payment.list({ sort: "-created_date", limit: 5 }),
        db.entities.Payment.aggregate({ groupBy: "status", sum: ["amount"] }),
      ]);

    const approved = totals.rows.find((row) => row.status === "approved");
    const pendingPayments = totals.rows.find((row) => row.status === "pending");

    return {
      users: users.length,
      teams,
      tournaments,
      liveMatches,
      completedMatches,
      bookings,
      pendingRegistrations: pendingRegs,
      pendingPayments: pendingPayments?.count || 0,
      revenue: approved?.sum_amount || 0,
      recentPayments: payments.items.map((row) => ({
        id: row.id,
        team_name: row.team_name,
        tournament_name: row.tournament_name,
        amount: row.amount,
        status: row.status,
        created_date: row.created_date,
      })),
    };
  });

export const reviewRegistration = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(
    z.object({
      registrationId: z.string().min(1),
      action: z.enum(["approve", "reject", "assign_slot"]),
      slotNumber: z.number().int().min(1).max(200).optional(),
    }),
  )
  .handler(async ({ data, context }) => {
    requireAdmin(context);
    const db = context.getBase44().asServiceRole;

    const registration = await db.entities.Registration.get(data.registrationId);
    if (!registration) throw new Error("Registration not found.");

    const patch = await registrationPatch(db, registration, data);
    await db.entities.Registration.update(registration.id, patch);

    const active = await db.entities.Registration.count(
      { tournament_id: registration.tournament_id, status: { $in: ["pending", "approved"] } },
    );
    await db.entities.Tournament.update(registration.tournament_id, { slots_booked: active });

    const messages = {
      approve: `Your team ${registration.team_name} is approved for ${registration.tournament_name}. Slot #${patch.slot_number || registration.slot_number}.`,
      reject: `Your registration for ${registration.tournament_name} was rejected. You can start a fresh registration from the tournament page.`,
      assign_slot: `Your slot for ${registration.tournament_name} is now #${data.slotNumber}.`,
    };
    await notifyUser(
      db,
      registration.captain_user_id || registration.created_by_id,
      data.action === "reject" ? "Registration rejected" : "Registration updated",
      messages[data.action],
      "registration",
      `/tournaments/${registration.tournament_id}`,
    );

    await logAction(
      db,
      context.user,
      `registration_${data.action}`,
      "Registration",
      registration.id,
      `${registration.team_name} · ${registration.tournament_name}`,
    );

    return { ok: true };
  });

export const updateRegistrationDetails = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(
    z.object({
      registrationId: z.string().min(1),
      teamName: z.string().trim().min(1).max(40),
      teamTag: z.string().trim().max(6).optional().default(""),
      captainIgn: z.string().trim().min(1).max(24),
      captainGameId: z.string().trim().max(24).optional().default(""),
      logoUrl: z.string().trim().max(500).optional().default(""),
    }),
  )
  .handler(async ({ data, context }) => {
    requireAdmin(context);
    const db = context.getBase44().asServiceRole;

    const registration = await db.entities.Registration.get(data.registrationId);
    if (!registration) throw new Error("Registration not found.");

    const tag = (data.teamTag || data.teamName.slice(0, 4)).toUpperCase();
    const members = (registration.members || []).map((member, index) =>
      member.is_captain || index === 0
        ? {
            ...member,
            name: data.captainIgn,
            ign: data.captainIgn,
            ...(data.captainGameId ? { game_id: data.captainGameId } : {}),
          }
        : member,
    );

    await db.entities.Registration.update(registration.id, {
      team_name: data.teamName,
      team_tag: tag,
      captain_ign: data.captainIgn,
      captain_game_id: data.captainGameId || registration.captain_game_id || "",
      members,
    });

    if (registration.team_id) {
      const team = await db.entities.Team.get(registration.team_id).catch(() => null);
      if (team) {
        await db.entities.Team.update(team.id, {
          name: data.teamName,
          tag,
          members,
          ...(data.logoUrl ? { logo_url: data.logoUrl } : {}),
        });
      }
    }

    await db.entities.Payment.updateMany(
      { registration_id: registration.id },
      { $set: { team_name: data.teamName } },
    );

    await notifyUser(
      db,
      registration.captain_user_id || registration.created_by_id,
      "Team details updated",
      `An admin updated the team details for ${registration.tournament_name}.`,
      "registration",
      `/tournaments/${registration.tournament_id}`,
    );

    await logAction(
      db,
      context.user,
      "registration_updated",
      "Registration",
      registration.id,
      `${registration.team_name} → ${data.teamName}`,
    );

    return { ok: true };
  });

export const reviewPayment = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(
    z.object({
      paymentId: z.string().min(1),
      action: z.enum(["approve", "reject"]),
      note: z.string().trim().max(200).optional().default(""),
    }),
  )
  .handler(async ({ data, context }) => {
    requireAdmin(context);
    const db = context.getBase44().asServiceRole;

    const payment = await db.entities.Payment.get(data.paymentId);
    if (!payment) throw new Error("Payment not found.");

    const status = data.action === "approve" ? "approved" : "rejected";
    if (payment.status === status) return { ok: true };
    const registration = await db.entities.Registration.get(payment.registration_id);
    if (payment.tournament_id !== registration.tournament_id || Number(payment.amount) !== Number(registration.entry_fee)) throw new Error("Payment details do not match the registration.");
    if (data.action === "approve") {
      const duplicate = await db.entities.Payment.count({ registration_id: registration.id, status: "approved", id: { $ne: payment.id } });
      if (duplicate) throw new Error("This registration already has an approved payment.");
    }
    await db.entities.Payment.update(payment.id, {
      status,
      reviewed_by: context.user.full_name || context.user.email,
      reviewed_at: new Date().toISOString(),
      review_note: data.note,
    });

    const approvedPayments = await db.entities.Payment.count({ registration_id: registration.id, status: "approved" });
    await db.entities.Registration.update(registration.id, { payment_status: approvedPayments ? "approved" : status });

    await notifyUser(
      db,
      payment.user_id,
      status === "approved" ? "Payment verified" : "Payment rejected",
      status === "approved"
        ? `Your entry fee for ${payment.tournament_name} is verified. Good luck!`
        : `We could not verify the UTR you submitted for ${payment.tournament_name}.${data.note ? ` ${data.note}` : ""}`,
      "payment",
      "/profile",
    );

    await logAction(
      db,
      context.user,
      `payment_${status}`,
      "Payment",
      payment.id,
      `${payment.team_name} · ${payment.tournament_name} · ₹${payment.amount}`,
    );

    return { ok: true };
  });

export const saveMatch = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(
    z.object({
      id: z.string().optional(),
      tournamentId: z.string().min(1),
      matchNumber: z.number().int().min(1).max(50),
      map: z.string().trim().max(60).optional().default(""),
      scheduledTime: z.string().optional().default(""),
      notes: z.string().trim().max(500).optional().default(""),
      status: z.enum(["scheduled", "live", "completed"]).optional().default("scheduled"),
    }),
  )
  .handler(async ({ data, context }) => {
    requireAdmin(context);
    const db = context.getBase44().asServiceRole;
    const tournament = await db.entities.Tournament.get(data.tournamentId);
    if (!tournament) throw new Error("Tournament not found.");

    if (data.id) {
      const previous = await db.entities.Match.get(data.id);
      if (previous.tournament_id !== tournament.id) throw new Error("This match belongs to another tournament.");
    }
    const duplicate = await db.entities.Match.count({ tournament_id: tournament.id, match_number: data.matchNumber, ...(data.id ? { id: { $ne: data.id } } : {}) });
    if (duplicate) throw new Error("That match number already exists in this tournament.");
    const payload = {
      tournament_id: tournament.id,
      tournament_name: tournament.name,
      game_slug: tournament.game_slug,
      match_number: data.matchNumber,
      map: data.map,
      scheduled_time: data.scheduledTime,
      notes: data.notes,
      status: data.status,
    };

    const match = data.id
      ? await db.entities.Match.update(data.id, payload)
      : await db.entities.Match.create(payload);

    await logAction(db, context.user, data.id ? "match_updated" : "match_created", "Match", match.id, `${tournament.name} · M${data.matchNumber}`);

    return { id: match.id };
  });

export const deleteMatch = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ matchId: z.string().min(1) }))
  .handler(async ({ data, context }) => {
    requireAdmin(context);
    const db = context.getBase44().asServiceRole;
    await db.entities.MatchResult.deleteMany({ match_id: data.matchId });
    await db.entities.PlayerStat.deleteMany({ match_id: data.matchId });
    await db.entities.MatchRoom.deleteMany({ match_id: data.matchId });
    await db.entities.Match.delete(data.matchId);
    await logAction(db, context.user, "match_deleted", "Match", data.matchId, "");
    return { ok: true };
  });

export const saveMatchResults = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(
    z.object({
      matchId: z.string().min(1),
      type: z.enum(["battle_royale", "tactical_fps"]),
      publish: z.boolean().optional().default(false),
      rows: z
        .array(
          z.object({
            team_id: z.string().min(1),
            team_name: z.string().min(1),
            placement: z.number().int().min(1).max(64).optional(),
            kills: z.number().int().min(0).max(200).optional(),
            map_wins: z.number().int().min(0).max(5).optional(),
            map_losses: z.number().int().min(0).max(5).optional(),
            series_won: z.boolean().optional(),
            series_score: z.string().trim().max(12).optional().default(""),
          }),
        )
        .min(1)
        .max(64),
      playerStats: z
        .array(
          z.object({
            team_id: z.string().min(1),
            team_name: z.string().min(1),
            player_name: z.string().trim().min(1).max(24),
            kills: z.number().int().min(0).max(200).optional(),
            deaths: z.number().int().min(0).max(200).optional(),
            assists: z.number().int().min(0).max(200).optional(),
          }),
        )
        .max(300)
        .optional()
        .default([]),
    }),
  )
  .handler(async ({ data, context }) => {
    requireAdmin(context);
    const db = context.getBase44().asServiceRole;

    const match = await db.entities.Match.get(data.matchId);
    if (!match) throw new Error("Match not found.");
    const tournament = await db.entities.Tournament.get(match.tournament_id);
    if (!tournament) throw new Error("Tournament not found.");

    const { items: games } = await db.entities.Game.filter({ slug: tournament.game_slug }, { limit: 1 });
    if (!games[0] || games[0].format !== data.type) throw new Error("The scoring format does not match this game.");
    const teamIds = data.rows.map((row) => row.team_id);
    if (new Set(teamIds).size !== teamIds.length) throw new Error("Each team can appear only once.");
    const { items: eligible } = await db.entities.Registration.filter({ tournament_id: tournament.id, status: "approved", team_id: { $in: teamIds } }, { limit: 200 });
    const eligibleTeams = new Map(eligible.map((row) => [row.team_id, row]));
    if (teamIds.some((id) => !eligibleTeams.has(id))) throw new Error("Results can only be entered for approved teams.");
    data.rows = data.rows.map((row) => ({ ...row, team_name: eligibleTeams.get(row.team_id).team_name }));
    if (data.playerStats.some((row) => !eligibleTeams.has(row.team_id))) throw new Error("Player statistics must belong to a team in these results.");
    data.playerStats = data.playerStats.map((row) => ({ ...row, team_name: eligibleTeams.get(row.team_id).team_name }));

    if (data.type === "battle_royale") {
      const placements = data.rows.map((row) => Number(row.placement || 0));
      if (placements.some((value) => value < 1)) throw new Error("Every team needs a placement.");
      if (new Set(placements).size !== placements.length) {
        throw new Error("Two teams cannot share the same placement.");
      }
    }

    let config = null;
    if (tournament.scoring_config_id) {
      config = await db.entities.ScoringConfig.get(tournament.scoring_config_id).catch(() => null);
    }
    if (!config) {
      const { items } = await db.entities.ScoringConfig.filter(
        { game_slug: tournament.game_slug, is_default: true },
        { limit: 1 },
      );
      config = items[0] || null;
    }

    await db.entities.MatchResult.deleteMany({ match_id: match.id });
    await db.entities.PlayerStat.deleteMany({ match_id: match.id });

    const resultRows = data.rows.map((row) => {
      const points = pointsForResult(row, config, data.type);
      return {
        match_id: match.id,
        tournament_id: tournament.id,
        game_slug: tournament.game_slug,
        match_number: match.match_number,
        team_id: row.team_id,
        team_name: row.team_name,
        placement: data.type === "battle_royale" ? Number(row.placement || 0) : 0,
        kills: Number(row.kills || 0),
        booyah: data.type === "battle_royale" && Number(row.placement) === 1,
        map_wins: Number(row.map_wins || 0),
        map_losses: Number(row.map_losses || 0),
        series_won: Boolean(row.series_won),
        series_score: row.series_score || "",
        placement_points: points.placement_points,
        kill_points: points.kill_points,
        total_points: points.total_points,
        published: Boolean(data.publish),
      };
    });

    const created = await db.entities.MatchResult.bulkCreate(resultRows);

    if (data.playerStats.length) {
      const topKills = Math.max(...data.playerStats.map((row) => Number(row.kills || 0)));
      const mvp = data.playerStats.find((row) => Number(row.kills || 0) === topKills);
      await db.entities.PlayerStat.bulkCreate(
        data.playerStats.map((row) => ({
          match_id: match.id,
          tournament_id: tournament.id,
          game_slug: tournament.game_slug,
          team_id: row.team_id,
          team_name: row.team_name,
          player_name: row.player_name,
          kills: Number(row.kills || 0),
          deaths: Number(row.deaths || 0),
          assists: Number(row.assists || 0),
          is_mvp: Boolean(mvp && mvp.team_id === row.team_id && mvp.player_name === row.player_name),
          published: Boolean(data.publish),
        })),
      );
    }

    await db.entities.Match.update(match.id, {
      status: data.publish ? "completed" : "live",
      results_published: Boolean(data.publish),
    });

    if (data.publish) {
      const { items: registrations } = await db.entities.Registration.filter(
        { tournament_id: tournament.id, status: "approved" },
        { limit: 60 },
      );
      const captains = [...new Set(registrations.map((row) => row.captain_user_id).filter(Boolean))];
      await Promise.all(
        captains.slice(0, 40).map((userId) =>
          notifyUser(
            db,
            userId,
            "Match results published",
            `Match ${match.match_number} results for ${tournament.name} are live on the standings.`,
            "results",
            `/matches/${match.id}`,
          ),
        ),
      );
    }

    await logAction(
      db,
      context.user,
      data.publish ? "results_published" : "results_saved",
      "Match",
      match.id,
      `${tournament.name} · M${match.match_number} · ${data.rows.length} teams`,
    );

    return {
      standings: buildStandings({
        results: created,
        config,
        type: data.type,
        tieBreakers: tournament.tie_breaker ? [tournament.tie_breaker] : undefined,
      }),
    };
  });

export const setMatchState = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(
    z.object({
      matchId: z.string().min(1),
      status: z.enum(["scheduled", "live", "completed"]).optional(),
      publish: z.boolean().optional(),
    }),
  )
  .handler(async ({ data, context }) => {
    requireAdmin(context);
    const db = context.getBase44().asServiceRole;
    const patch = {};
    if (data.status) patch.status = data.status;
    if (typeof data.publish === "boolean") {
      const count = await db.entities.MatchResult.count({ match_id: data.matchId });
      if (data.publish && !count) throw new Error("Save match results before publishing.");
      for (const entity of [db.entities.MatchResult, db.entities.PlayerStat]) {
        let updated;
        do { updated = await entity.updateMany({ match_id: data.matchId, published: { $ne: data.publish } }, { $set: { published: data.publish } }); } while (updated.has_more);
      }
      patch.results_published = data.publish;
      if (data.publish) patch.status = "completed";
    }
    await db.entities.Match.update(data.matchId, patch);
    await logAction(db, context.user, "match_state", "Match", data.matchId, JSON.stringify(patch));
    return { ok: true };
  });

export const updateMatchRoom = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(
    z.object({
      matchId: z.string().min(1),
      roomId: z.string().trim().max(40).optional().default(""),
      roomPassword: z.string().trim().max(40).optional().default(""),
      revealAt: z.string().optional().default(""),
    }),
  )
  .handler(async ({ data, context }) => {
    requireAdmin(context);
    const db = context.getBase44().asServiceRole;
    const match = await db.entities.Match.get(data.matchId);
    if (!match) throw new Error("Match not found.");

    const { items } = await db.entities.MatchRoom.filter({ match_id: match.id }, { limit: 1 });
    const payload = {
      match_id: match.id,
      tournament_id: match.tournament_id,
      room_id: data.roomId,
      room_password: data.roomPassword,
      reveal_at: data.revealAt,
    };
    if (items[0]) await db.entities.MatchRoom.update(items[0].id, payload);
    else await db.entities.MatchRoom.create(payload);

    if (data.roomId) {
      // Only players who actually took part in this tournament (approved registrations).
      const { items: registrations } = await db.entities.Registration.filter(
        { tournament_id: match.tournament_id, status: "approved" },
        { limit: 60 },
      );
      const participants = [
        ...new Set(
          registrations
            .flatMap((row) => [
              row.captain_user_id,
              row.created_by_id,
              ...(row.members || []).map((member) => member.user_id),
            ])
            .filter(Boolean),
        ),
      ];

      const revealTime = data.revealAt ? new Date(data.revealAt).getTime() : 0;
      const revealed = !revealTime || revealTime <= Date.now();
      const credentials = [
        `Room ID: ${data.roomId}`,
        data.roomPassword ? `Password: ${data.roomPassword}` : "",
      ]
        .filter(Boolean)
        .join(" · ");
      const message = revealed
        ? `${match.tournament_name} · Match ${match.match_number} — ${credentials}`
        : `Room details for ${match.tournament_name} match ${match.match_number} unlock on ${data.revealAt}. The room ID and password will reach you here.`;

      await Promise.all(
        participants.slice(0, 60).map((userId) =>
          notifyUser(
            db,
            userId,
            revealed ? "Room ID & password" : "Room details updated",
            message,
            "room_details",
            `/matches/${match.id}`,
          ),
        ),
      );
    }

    await logAction(db, context.user, "room_updated", "Match", match.id, `Room ${data.roomId}`);
    return { ok: true };
  });

export const updateUserAccess = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(
    z.object({
      userId: z.string().min(1),
      suspended: z.boolean().optional(),
      role: z.enum(["user", "admin"]).optional(),
    }),
  )
  .handler(async ({ data, context }) => {
    requireAdmin(context);
    if (data.userId === context.user.id && ((data.role && data.role !== context.user.role) || data.suspended === true)) {
      throw new Error("You cannot remove your own admin access or suspend yourself.");
    }
    const db = context.getBase44().asServiceRole;
    const patch = {};
    if (typeof data.suspended === "boolean") patch.suspended = data.suspended;
    if (data.role) patch.role = data.role;
    await db.entities.User.update(data.userId, patch);

    if (typeof data.suspended === "boolean") {
      await notifyUser(
        db,
        data.userId,
        data.suspended ? "Account suspended" : "Account reactivated",
        data.suspended
          ? "Your account has been suspended. Contact the admin team."
          : "Your account is active again. Welcome back.",
        "account",
        "/profile",
      );
    }

    await logAction(db, context.user, "user_access", "User", data.userId, JSON.stringify(patch));
    return { ok: true };
  });

export const awardAchievement = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(
    z.object({
      userId: z.string().min(1),
      playerName: z.string().trim().max(40).optional().default(""),
      title: z.string().trim().min(3).max(60),
      description: z.string().trim().max(200).optional().default(""),
      gameSlug: z.string().trim().max(30).optional().default(""),
    }),
  )
  .handler(async ({ data, context }) => {
    requireAdmin(context);
    const db = context.getBase44().asServiceRole;
    await db.entities.Achievement.create({
      user_id: data.userId,
      player_name: data.playerName,
      title: data.title,
      description: data.description,
      game_slug: data.gameSlug,
      awarded_date: new Date().toISOString(),
    });
    await notifyUser(
      db,
      data.userId,
      "New achievement unlocked",
      `${data.title}${data.description ? ` — ${data.description}` : ""}`,
      "achievement",
      "/profile",
    );
    await logAction(db, context.user, "achievement_awarded", "User", data.userId, data.title);
    return { ok: true };
  });