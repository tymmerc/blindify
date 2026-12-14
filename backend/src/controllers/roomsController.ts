import type { Request, Response } from "express";
import { pool } from "../config/db";
import { io } from "../socket";
import { getSessionContext } from "../utils/session";
import { ok, fail } from "../utils/response";
import { logger } from "../utils/logger";
import type { MusicProvider } from "../types/user";
import type { AudioSourceRow } from "../types/audio";
import {
  bootstrapGameState,
  getGameState,
  gameStateSnapshot,
  revealedRoundCeiling,
  clearGame,
  DEFAULT_LISTENING_MS,
  forgetRoomAbsence,
  roomAbsentUserIds,
  type GameState,
} from "../services/realtimeGame";
import { startRoundAndBroadcast, stopGameTimers } from "../services/realtimeOrchestrator";
import { firstRoundPrerollMs } from "../services/roundPacing";
import { GameMode, type RoundTrack } from "../types/game";
import { initStreamerGame } from "../services/streamerOrchestrator";
import { maxStreamerGames, streamerModeEnabled } from "../services/streamerConfig";
import { activeStreamerGames, clearStreamerGame, hostStreamerState } from "../services/streamerGame";
import { startTwitch } from "../services/streamerTwitch";
import { cleanChannel } from "../services/twitchChat";
import { streamerStartRefusal } from "./streamerController";
import { activeLinkIds } from "./linksController";
import { bySmallestLibrary, ownersAmong, PLAYS_TONIGHT } from "../services/userTracks";
import {
  hydrateWithinBudget,
  collectPlayableBatch,
  shuffle,
  type CollectOptions,
  type ProviderFilter,
} from "../services/trackResolution";
import { topUpPlayable } from "../services/roundTopUp";
import { alternateOwners, heardTonight } from "../services/roundOrder";
import { LOOKUPS_PER_ROUND, LookupGuard } from "../services/lookupGuard";

// Code de salle : utils/roomCode.ts (partage avec la salle d'un salon Discord).
import { generateRoomCode } from "../utils/roomCode";
import { validRoomCode } from "../utils/socketValidation";
import { announceGameStart } from "../services/gameStartAnnounce";
import { guessModeOrDefault, parseGuessMode } from "../services/guessMode";
export { generateRoomCode };

async function ensureRoomParticipantPrefs(): Promise<void> {
  await pool.query(`ALTER TABLE room_participants ADD COLUMN IF NOT EXISTS source_pref TEXT`);
  await pool.query(`ALTER TABLE room_participants ADD COLUMN IF NOT EXISTS playlist_pref TEXT`);
}

/** Colonnes de la salle reglables par l'hote. Aussi lance au demarrage (index.ts) : les SELECT de la salle les lisent. */
export async function ensureRoomFlags(): Promise<void> {
  await pool.query(`ALTER TABLE multiplayer_rooms ADD COLUMN IF NOT EXISTS auto_advance BOOLEAN DEFAULT FALSE`);
  await pool.query(`ALTER TABLE multiplayer_rooms ADD COLUMN IF NOT EXISTS mode TEXT DEFAULT 'friends'`);
  // Mode event : l'hote choisit de jouer (host_plays=true) ou de presenter seulement.
  await pool.query(`ALTER TABLE multiplayer_rooms ADD COLUMN IF NOT EXISTS host_plays BOOLEAN DEFAULT FALSE`);
  // Config de partie reglable par l'hote depuis le lobby (NULL = defaut du mode).
  await pool.query(`ALTER TABLE multiplayer_rooms ADD COLUMN IF NOT EXISTS round_duration_ms INTEGER`);
  // Ce qu'on devine (T55) : "title" ou "artist" ; NULL = titre et artiste.
  await pool.query(`ALTER TABLE multiplayer_rooms ADD COLUMN IF NOT EXISTS guess_mode TEXT`);
}

/**
 * Manche non revelee, telle qu'elle sort de l'API REST (/state, /start) : son
 * numero et son type, rien d'autre. Ni titre, ni artiste, ni qui-a-ajoute, ni
 * pochette, ni identifiant chez le fournisseur, ni meme l'extrait.
 */
function hiddenTrackRow(round: unknown, type: unknown) {
  return {
    round,
    audioSourceId: null,
    type,
    track_id: null,
    title: null,
    artist: null,
    album_cover: null,
    audio_url: null,
    metadata: { owner_user_id: null, owner_username: null },
  };
}

/**
 * Lignes game_rounds + audio_sources pretes a partir : caviardees au-dela de
 * revealedUpTo (voir revealedRoundCeiling). Pour les manches revelees, on
 * re-injecte l'attribution "qui a ajoute" dans metadata (perdue sinon : owner_*
 * n'est calcule qu'au lancement en memoire, jamais persiste dans
 * audio_sources.metadata).
 */
function publicTrackRows(rows: Array<Record<string, unknown>>, revealedUpTo: number) {
  return rows.map(row => {
    if (Number(row.round) > revealedUpTo) return hiddenTrackRow(row.round, row.type);
    return {
      ...row,
      metadata: {
        ...((row.metadata as Record<string, unknown> | null) ?? {}),
        owner_user_id: row.owner_user_id ?? null,
        owner_username: row.owner_username ?? null,
      },
    };
  });
}

/** Un autre lancement a pris la salle pendant le tirage. */
class StartConflictError extends Error {}

/** Texte montre a l'hote quand la partie n'a pas pu partir (a valider par Tym). */
const START_FAILED_MESSAGE = "La partie n'a pas pu démarrer. Relance-la, la salle reste ouverte.";

/**
 * Clot en base une partie qui ne tourne plus, sans toucher une partie finie.
 * `revealedRounds` : manches deja revelees quand l'hote arrete la partie (T42).
 * L'historique et le « deja entendu ce soir » s'arretent la ; sans valeur, 0.
 */
async function abandonSession(sessionId: number, revealedRounds?: number): Promise<void> {
  await pool.query(
    `UPDATE game_sessions SET state='abandoned', ended_at=COALESCE(ended_at, NOW()),
            current_round=COALESCE($2, current_round)
     WHERE id=$1 AND state='in_progress'`,
    [sessionId, revealedRounds ?? null]
  );
}

/**
 * Lancement rate APRES la creation de la partie en base (T27) : on defait
 * tout. La partie est close (« abandoned »), la salle repasse en attente et
 * l'hote peut relancer sans recreer de salle. Sans ca, la salle et la partie
 * restaient « in_progress » sans rien qui tourne, et attendre-parties.sh les
 * comptait comme une vraie partie.
 */
async function abortStartedGame(room: { id: number; room_code: string }, sessionId: number, streamer: boolean): Promise<void> {
  if (streamer) clearStreamerGame(room.room_code);
  else clearGame(room.room_code);
  try {
    await abandonSession(sessionId);
    await pool.query(
      `UPDATE multiplayer_rooms SET status='waiting', session_id=NULL, started_at=NULL
       WHERE id=$1 AND session_id=$2`,
      [room.id, sessionId]
    );
  } catch (err) {
    logger.error("start_abort_failed", { roomCode: room.room_code, sessionId, error: err });
  }
}

/**
 * Remet en attente une salle dont la partie est finie (ou ne tourne plus en
 * memoire) : meme code, memes joueurs, memes reglages. Sert a la relance (T27)
 * et au retour a la salle d'attente (T40). Rend false si la salle a change
 * entre la lecture et l'ecriture (deux clics, deux onglets). « finished » passe
 * aussi : l'ecriture de fin de la partie d'avant peut arriver entre les deux
 * (relance dans la seconde du game over).
 * completed_at = maintenant : le menage des salles en attente (index.ts) les
 * garde 30 min a partir de ce retour, pas de la derniere arrivee d'un joueur.
 */
async function resetRoomToWaiting(
  room: { id: number; room_code: string; status: string; session_id: number | null },
  revealedRounds?: number
): Promise<boolean> {
  const { rowCount } = await pool.query(
    `UPDATE multiplayer_rooms SET status='waiting', session_id=NULL, started_at=NULL, completed_at=NOW()
     WHERE id=$1 AND (status=$2 OR status='finished')`,
    [room.id, room.status]
  );
  // Salle modifiee entre-temps : la partie reste en memoire (le filet T27
  // repose ses minuteurs si elle tournait) ; on ne l'efface qu'une fois la
  // salle remise en attente.
  if (!rowCount) return false;
  clearGame(room.room_code);
  // La partie d'avant ne tourne plus en memoire : si elle est encore
  // « in_progress » en base (lancement casse, serveur redemarre), elle
  // est close ici. Une partie finie dont l'ecriture est en route passe
  // ensuite « finished » (persistGameResults), comme prevu.
  if (room.session_id) {
    await abandonSession(room.session_id, revealedRounds).catch(err =>
      logger.error("previous_session_abandon_failed", { roomCode: room.room_code, sessionId: room.session_id, error: err })
    );
  }
  return true;
}

type RunningRoom = { id: number; room_code: string; status: string; session_id: number | null };

/**
 * Arrete la partie en cours (T42) : plus aucun minuteur, plus de manche, plus
 * de reponse attendue. La salle repasse en attente et la partie est close
 * « abandoned » avec ses manches revelees (pas de podium, pas de stats de fin).
 * Sert a l'hote (« Arrêter la partie ») et a la veille des parties fantomes (T22).
 * Rend false si la salle a change entre-temps.
 */
async function stopRunningGame(room: RunningRoom, cause: "host" | "idle"): Promise<boolean> {
  const revealedRounds = revealedRoundCeiling(room.room_code, room.status);
  stopGameTimers(room.room_code);
  logger.info(cause === "host" ? "game_stopped_by_host" : "game_stopped_idle", { roomCode: room.room_code, sessionId: room.session_id, revealedRounds });
  return resetRoomToWaiting(room, revealedRounds);
}

// Verrou du lancement, par salle : un double clic, deux onglets ou deux
// requetes en meme temps ne tirent pas deux parties. Verrou consultatif de
// session Postgres sur une connexion dediee : il tombe tout seul si le
// processus meurt, et la salle reste « waiting » (relancable) si le lancement
// echoue. 5100 : espace de cles des lancements (5005 est la migration 005).
const START_LOCK_SPACE = 5100;

async function withStartLock(roomCode: string, run: () => Promise<void>): Promise<boolean> {
  const client = await pool.connect();
  let broken = false;
  try {
    const { rows } = await client.query<{ locked: boolean }>(
      `SELECT pg_try_advisory_lock($1, hashtext($2)) AS locked`,
      [START_LOCK_SPACE, roomCode]
    );
    if (!rows[0]?.locked) return false;
    try {
      await run();
    } finally {
      await client
        .query(`SELECT pg_advisory_unlock($1, hashtext($2))`, [START_LOCK_SPACE, roomCode])
        .catch(err => {
          // Verrou non rendu : on jette la connexion plutot que de la remettre au pool.
          broken = true;
          logger.error("start_lock_release_failed", { roomCode, error: err });
        });
    }
    return true;
  } finally {
    client.release(broken);
  }
}

/**
 * Partie fantome (T22) : en veille depuis IDLE_STOP_MS (plus aucun joueur,
 * ou personne ne repond), elle s'arrete comme si l'hote avait touche
 * « Arrêter la partie ». Seulement si la salle porte toujours CETTE partie :
 * une revanche lancee entre-temps continue. Les clients encore la
 * reviennent dans la salle d'attente (room:lobby, sans rechargement).
 */
export async function stopIdleGame(roomCode: string, state: GameState): Promise<boolean> {
  let stopped = false;
  await withStartLock(roomCode, async () => {
    const { rows } = await pool.query<RunningRoom>(
      `SELECT id, room_code, status, session_id FROM multiplayer_rooms WHERE room_code=$1 LIMIT 1`,
      [roomCode]
    );
    const room = rows[0];
    const live = getGameState(roomCode);
    if (!room || room.status === "waiting" || live !== state || live.phase === "FINISHED") return;
    // Un joueur a pu revenir (ou l'hote reprendre) pendant qu'on attendait le
    // verrou : la veille est levee, la partie continue.
    if (!live.idle || Date.now() < live.idle.stopAt) return;
    stopped = await stopRunningGame(room, "idle");
  });
  if (stopped) io.to(roomCode).emit("room:lobby", { roomCode, reason: "idle" });
  return stopped;
}

export const roomsController = {
  async createRoom(req: Request, res: Response): Promise<void> {
    const context = await getSessionContext(req, res);
    if (!context) return;

    await ensureRoomFlags();

    const { user } = context;
    const name = typeof req.body?.name === "string" ? req.body.name : null;
    const difficulty = typeof req.body?.difficulty === "string" ? req.body.difficulty : "normal";
    const modeInput = typeof req.body?.mode === "string" ? req.body.mode.toLowerCase() : null;
    const mode: GameMode =
      modeInput === GameMode.EVENT ? GameMode.EVENT : modeInput === GameMode.STREAMER ? GameMode.STREAMER : GameMode.FRIENDS;
    const autoAdvance = Boolean(req.body?.autoAdvance);
    const maxPlayers = Number.isFinite(Number(req.body?.maxPlayers))
      ? Math.min(Math.max(Number(req.body.maxPlayers), 2), 16)
      : 12;
    const questionCount = Number.isFinite(Number(req.body?.questionCount))
      ? Math.min(Math.max(Number(req.body.questionCount), 5), 25)
      : 10;

    // Interrupteur STREAMER_MODE=off (T5) : plus de nouvelle salle streamer.
    if (mode === GameMode.STREAMER && !streamerModeEnabled()) {
      fail(res, "streamer_off", "Le mode streamer est fermé pour le moment.", 403);
      return;
    }
    // Serveur plein (STREAMER_MAX_GAMES) : on le dit avant que le streamer
    // prepare son OBS, pas au clic sur Lancer.
    if (mode === GameMode.STREAMER && activeStreamerGames().length >= maxStreamerGames()) {
      fail(res, "streamer_full", "Trop de lives en même temps sur Blindz. Réessaie dans quelques minutes.", 503);
      return;
    }

    const nickname = typeof req.body?.nickname === "string" ? req.body.nickname.trim().slice(0, 30) || null : null;
    // Event uniquement : l'hote joue-t-il (true) ou presente-t-il seulement (false) ?
    const hostPlays = mode === GameMode.EVENT ? Boolean(req.body?.hostPlays) : false;

    const code = generateRoomCode();
    const { rows } = await pool.query(
      `INSERT INTO multiplayer_rooms (room_code, host_user_id, name, status, max_players, question_count, difficulty, mode, host_plays)
       VALUES ($1,$2,$3,'waiting',$4,$5,$6,$7,$8)
      RETURNING id, room_code, host_user_id, name, status, max_players, question_count, difficulty, mode, host_plays`,
      [code, user.id, name, maxPlayers, questionCount, difficulty, mode, hostPlays]
    );

    const room = rows[0];

    await pool.query(`UPDATE multiplayer_rooms SET auto_advance=$1 WHERE id=$2`, [autoAdvance, room.id]);
    room.auto_advance = autoAdvance;

    // Update user.username if nickname provided and user is a guest
    if (nickname && user.provider === "guest") {
      await pool.query(`UPDATE users SET username=$1 WHERE id=$2`, [nickname, user.id]);
    }

    await pool.query(
      `INSERT INTO room_participants (room_id, user_id, is_ready, nickname)
       VALUES ($1,$2,TRUE,$3)
       ON CONFLICT (room_id, user_id) DO UPDATE SET nickname=EXCLUDED.nickname`,
      [room.id, user.id, nickname]
    );

    ok(res, { room });
  },

  async joinRoom(req: Request, res: Response): Promise<void> {
    const context = await getSessionContext(req, res);
    if (!context) return;

    const { user } = context;
    const code = typeof req.params?.code === "string" ? req.params.code.toUpperCase() : "";

    if (!code) {
      fail(res, "room_code_missing", "Code de salle requis", 400);
      return;
    }

    const { rows } = await pool.query(
      `SELECT id, room_code, max_players, status, mode, host_user_id FROM multiplayer_rooms WHERE room_code=$1 LIMIT 1`,
      [code]
    );
    const room = rows[0];

    if (!room) {
      fail(res, "room_not_found", "Salle introuvable", 404);
      return;
    }

    // Salle streamer (T5) : son code est affiche sur le live. Le public joue
    // par /live ; personne d'autre que le streamer n'entre dans la salle (sa
    // musique alimenterait la partie, et la salle sert le corrige a ses membres).
    if (room.mode === GameMode.STREAMER && room.host_user_id !== user.id) {
      fail(res, "streamer_viewer", "Pour jouer pendant un live, passe par la page /live avec le code du stream.", 403);
      return;
    }

    // Partie en cours : on laisse revenir ceux qui en font DEJA partie (rechargement
    // de page, tunnel, appli fermee...). Avant, un simple F5 ejectait le joueur pour
    // toute la soiree.
    // Un nouveau venu entre aussi (T19, decision de Tym du 29/10/2026) : pendant
    // une manche, il regarde et joue a partir de la suivante (admitToGame, au
    // room:join). La reponse le dit (lateJoin) pour que le front affiche la vue
    // d'attente. Entre deux parties (etat FINISHED, ou pas d'etat en memoire), il
    // entre comme avant et sera de la prochaine partie.
    let lateJoin = false;
    if (room.status !== "waiting") {
      const { rows: already } = await pool.query(
        `SELECT 1 FROM room_participants WHERE room_id=$1 AND user_id=$2 LIMIT 1`,
        [room.id, user.id]
      );
      if (already.length) {
        const { rows: fullRoom } = await pool.query(
          `SELECT id, room_code, host_user_id, status, max_players, question_count, difficulty,
                  session_id, auto_advance, mode, host_plays, round_duration_ms, guess_mode
           FROM multiplayer_rooms WHERE id=$1 LIMIT 1`,
          [room.id]
        );
        ok(res, { room: fullRoom[0], rejoined: true });
        return;
      }
      const live = getGameState(room.room_code);
      lateJoin = Boolean(live) && (live?.phase === "GUESSING" || live?.phase === "REVEAL");
    }

    // Un joueur deja inscrit n'est jamais refuse pour "salle pleine" : il
    // renvoie le meme join (F5, ou relance du front quand la premiere reponse
    // n'est pas arrivee a temps). Le join reste ainsi rejouable sans risque.
    const participants = await pool.query<{ total: number; self: number }>(
      `SELECT COUNT(*)::INT AS total, COUNT(*) FILTER (WHERE user_id=$2)::INT AS self
       FROM room_participants WHERE room_id=$1`,
      [room.id, user.id]
    );
    const counts = participants.rows[0] ?? { total: 0, self: 0 };
    if (!counts.self && counts.total >= room.max_players) {
      fail(res, "room_full", "La salle est pleine", 409);
      return;
    }

    const nickname = typeof req.body?.nickname === "string" ? req.body.nickname.trim().slice(0, 30) || null : null;

    // Update user.username if nickname provided and user is a guest
    if (nickname && user.provider === "guest") {
      await pool.query(`UPDATE users SET username=$1 WHERE id=$2`, [nickname, user.id]);
    }

    // Un join rejoue sans pseudo (relance, F5) garde celui deja choisi.
    await pool.query(
      `INSERT INTO room_participants (room_id, user_id, nickname)
       VALUES ($1,$2,$3)
       ON CONFLICT (room_id, user_id) DO UPDATE SET nickname=COALESCE(EXCLUDED.nickname, room_participants.nickname)`,
      [room.id, user.id, nickname]
    );

    const displayName = nickname || user.username;
    io.to(room.room_code).emit("player-joined", {
      userId: user.id,
      username: displayName,
      roomCode: room.room_code,
    });

    ok(res, lateJoin ? { room, lateJoin: true } : { room });
  },

  async details(req: Request, res: Response): Promise<void> {
    const context = await getSessionContext(req, res);
    if (!context) return;

    await ensureRoomParticipantPrefs();

    const code = typeof req.params?.code === "string" ? req.params.code.toUpperCase() : "";
    if (!code) {
      fail(res, "room_code_missing", "Code de salle requis", 400);
      return;
    }

    const { rows: roomRows } = await pool.query(
      `SELECT id, room_code, host_user_id, status, max_players, question_count, difficulty, session_id, auto_advance, mode, host_plays, round_duration_ms, guess_mode
       FROM multiplayer_rooms WHERE room_code=$1 LIMIT 1`,
      [code]
    );
    const room = roomRows[0];
    if (!room) {
      fail(res, "room_not_found", "Salle introuvable", 404);
      return;
    }

    let participantRows: Array<{ user_id: number; username: string | null; avatar: string | null; track_count?: number }>;
    try {
      participantRows = (await pool.query(
        `SELECT rp.user_id, COALESCE(rp.nickname, u.username) AS username, u.avatar,
                (SELECT count(*) FROM user_audio_sources ua
                  WHERE ua.user_id = rp.user_id AND ${PLAYS_TONIGHT("ua", "rp.user_id")})::int AS track_count
         FROM room_participants rp
         JOIN users u ON u.id = rp.user_id
         WHERE rp.room_id=$1
         ORDER BY rp.joined_at ASC`,
        [room.id]
      )).rows;
    } catch (err) {
      // Table de bibliotheque absente (base fraiche) : on repond sans compteurs
      // plutot que d'echouer, le lobby polle cet endpoint en continu.
      logger.error("details_track_count_failed", { error: err });
      participantRows = (await pool.query(
        `SELECT rp.user_id, COALESCE(rp.nickname, u.username) AS username, u.avatar
         FROM room_participants rp
         JOIN users u ON u.id = rp.user_id
         WHERE rp.room_id=$1
         ORDER BY rp.joined_at ASC`,
        [room.id]
      )).rows;
    }

    const { rows: prefRows } = await pool.query<{ source_pref: string | null; playlist_pref: string | null }>(
      `SELECT source_pref, playlist_pref FROM room_participants WHERE room_id=$1 AND user_id=$2 LIMIT 1`,
      [room.id, context.user.id]
    );

    ok(res, { room, participants: participantRows, selfPreference: prefRows[0] ?? null });
  },

  async preferences(req: Request, res: Response): Promise<void> {
    const context = await getSessionContext(req, res);
    if (!context) return;

    await ensureRoomParticipantPrefs();

    const code = typeof req.params?.code === "string" ? req.params.code.toUpperCase() : "";
    if (!code) {
      fail(res, "room_code_missing", "Code de salle requis", 400);
      return;
    }

    const source = typeof req.body?.source === "string" ? req.body.source : null;
    // T15 : seule la bibliotheque reste. Likes, playlist du compte et tops
    // demandaient un compte Spotify connecte, retire.
    const playlistId = null;

    if (source !== "library") {
      fail(res, "invalid_source", "Source invalide", 400);
      return;
    }

    const { rows: roomRows } = await pool.query(
      `SELECT id FROM multiplayer_rooms WHERE room_code=$1 LIMIT 1`,
      [code]
    );
    const room = roomRows[0];
    if (!room) {
      fail(res, "room_not_found", "Salle introuvable", 404);
      return;
    }

    const membership = await pool.query(`SELECT 1 FROM room_participants WHERE room_id=$1 AND user_id=$2`, [room.id, context.user.id]);
    if (!membership.rows.length) {
      fail(res, "room_forbidden", "Tu n'es pas dans cette salle", 403);
      return;
    }

    await pool.query(
      `UPDATE room_participants
       SET source_pref=$3, playlist_pref=$4
       WHERE room_id=$1 AND user_id=$2`,
      [room.id, context.user.id, source, playlistId]
    );

    ok(res, { source, playlistId });
  },

  async state(req: Request, res: Response): Promise<void> {
    const context = await getSessionContext(req, res);
    if (!context) return;

    const code = typeof req.params?.code === "string" ? req.params.code.toUpperCase() : "";
    if (!code) {
      fail(res, "room_code_missing", "Code de salle requis", 400);
      return;
    }

    const { rows: roomRows } = await pool.query(
      `SELECT id, room_code, host_user_id, status, max_players, question_count, difficulty, session_id, auto_advance, mode, host_plays, round_duration_ms, guess_mode
       FROM multiplayer_rooms WHERE room_code=$1 LIMIT 1`,
      [code]
    );
    const room = roomRows[0];
    if (!room) {
      fail(res, "room_not_found", "Salle introuvable", 404);
      return;
    }

    const participant = await pool.query(
      `SELECT 1 FROM room_participants WHERE room_id=$1 AND user_id=$2 LIMIT 1`,
      [room.id, context.user.id]
    );
    if (!participant.rows.length) {
      fail(res, "room_forbidden", "Tu n'es pas dans cette salle", 403);
      return;
    }

    // "finished" sert aussi : l'ecran de resultats recharge la playlist
    // complete par ici une fois la partie terminee.
    if ((room.status !== "in_progress" && room.status !== "finished") || !room.session_id) {
      ok(res, { room, session: null, tracks: [] });
      return;
    }

    const { rows: sessions } = await pool.query(
      `SELECT id, mode, difficulty, source_provider, total_rounds, started_at
       FROM game_sessions WHERE id=$1 LIMIT 1`,
      [room.session_id]
    );
    const session = sessions[0];
    if (!session) {
      ok(res, { room, session: null, tracks: [] });
      return;
    }

    const { rows: trackRowsRaw } = await pool.query(
      `SELECT gr.round_index AS round,
              s.id AS "audioSourceId",
              s.provider AS type,
              COALESCE(s.external_id, s.id::text) AS track_id,
              s.title,
              s.artist,
              s.album_cover,
              s.audio_url,
              s.metadata,
              COALESCE(gr.owner_user_id, s.user_id) AS owner_user_id,
              u.username AS owner_username
       FROM game_rounds gr
       LEFT JOIN audio_sources s ON s.id = gr.audio_source_id
       LEFT JOIN users u ON u.id = COALESCE(gr.owner_user_id, s.user_id)
       WHERE gr.session_id=$1
       ORDER BY gr.round_index ASC`,
      [session.id]
    );
    const gameState = gameStateSnapshot(room.room_code) ?? null;

    // Caviardage anti-triche : la reponse d'une manche non revelee (titre,
    // artiste, qui-a-ajoute, pochette, et meme l'extrait des manches futures)
    // ne sort JAMAIS de l'API. Avant ce fix, ouvrir l'onglet Reseau au round 1
    // donnait le corrige complet de la partie.
    const revealedUpTo = revealedRoundCeiling(room.room_code, room.status);
    const trackRows = publicTrackRows(trackRowsRaw, revealedUpTo);

    ok(res, {
      room,
      session: {
        id: session.id,
        mode: session.mode,
        difficulty: session.difficulty,
        provider: session.source_provider,
        totalRounds: session.total_rounds,
        startedAt: session.started_at,
        roomCode: room.room_code,
        currentRound: gameState?.currentRound ?? null,
        autoAdvance: room.auto_advance ?? false,
      },
      tracks: trackRows,
      gameState,
    });
  },

  /**
   * Bilan manche par manche de la derniere partie de la salle : qui a trouve quoi.
   * Sert a l'ecran de fin ("le piege de la soiree" = le titre que personne n'a eu).
   */
  async roundsSummary(req: Request, res: Response): Promise<void> {
    const code = typeof req.params?.code === "string" ? req.params.code.toUpperCase() : "";
    if (!code) {
      fail(res, "room_code_missing", "Code de salle requis", 400);
      return;
    }
    const context = await getSessionContext(req, res);
    if (!context) return;

    const { rows: roomRows } = await pool.query<{ id: number; room_code: string; status: string; session_id: number | null }>(
      `SELECT id, room_code, status, session_id FROM multiplayer_rooms WHERE room_code=$1 LIMIT 1`,
      [code]
    );
    const roomRow = roomRows[0];
    const sessionId = roomRow?.session_id ?? null;
    if (!roomRow || !sessionId) {
      ok(res, { rounds: [] });
      return;
    }

    // Membership obligatoire : cet endpoint sert le corrige (titre/artiste par
    // manche), il ne doit repondre qu'aux joueurs DE la salle, pas a quiconque
    // connait le code affiche a l'ecran.
    const { rows: member } = await pool.query(
      `SELECT 1 FROM room_participants WHERE room_id=$1 AND user_id=$2 LIMIT 1`,
      [roomRow.id, context.user.id]
    );
    if (!member.length) {
      fail(res, "room_forbidden", "Tu n'es pas dans cette salle", 403);
      return;
    }

    // Caviardage : en pleine partie, on ne divulgue titre/artiste que des manches
    // deja revelees (meme regle que /state). L'ecran de fin ("piege de la soiree")
    // recoit tout car la partie est alors terminee.
    const revealedUpTo = revealedRoundCeiling(roomRow.room_code, roomRow.status);

    // ATTENTION : une ligne round_responses est creee meme pour un joueur qui n'a
    // rien tape (revealRound marque tout le monde "hasAnswered"). On ne compte donc
    // comme "reponse" que celles avec un texte, et comme "trouve" celles qui ont
    // rapporte au moins 1 point (is_correct exige titre ET artiste : trop strict
    // pour dire "personne ne l'a trouve").
    const { rows } = await pool.query<{
      round_index: number;
      correct_title: string | null;
      correct_artist: string | null;
      owner_user_id: number | null;
      answers: string;
      correct: string;
    }>(
      `SELECT gr.round_index,
              gr.correct_title,
              gr.correct_artist,
              gr.owner_user_id,
              COUNT(rr.id) FILTER (
                WHERE COALESCE(rr.guess_title, '') <> '' OR COALESCE(rr.guess_artist, '') <> ''
              )                                                   AS answers,
              COUNT(rr.id) FILTER (WHERE COALESCE(rr.score_delta, 0) > 0) AS correct
       FROM game_rounds gr
       LEFT JOIN round_responses rr ON rr.round_id = gr.id
       WHERE gr.session_id = $1
       GROUP BY gr.round_index, gr.correct_title, gr.correct_artist, gr.owner_user_id
       ORDER BY gr.round_index`,
      [sessionId]
    );

    // Temps de reponse REEL par joueur : moyenne sur les manches ou il a
    // vraiment repondu (avant, on divisait le temps total, penalites de
    // non-reponse comprises, par le nombre de reponses parfaites -> 40s
    // affiches sur une manche de 20s).
    const { rows: playerRows } = await pool.query<{
      user_id: number;
      answered: string;
      avg_ms: string | null;
    }>(
      `SELECT rr.user_id,
              COUNT(*)                  AS answered,
              AVG(rr.response_time_ms)  AS avg_ms
       FROM round_responses rr
       JOIN game_rounds gr ON gr.id = rr.round_id
       WHERE gr.session_id = $1
         AND (COALESCE(rr.guess_title, '') <> '' OR COALESCE(rr.guess_artist, '') <> '')
         AND rr.response_time_ms IS NOT NULL
       GROUP BY rr.user_id`,
      [sessionId]
    );

    // Ce que chacun a tape (T40, moments de la partie sur l'ecran de fin).
    // Seulement les manches deja revelees : ces reponses ont deja ete montrees
    // a toute la salle au reveal, rien de plus ne sort avant.
    const { rows: responseRows } = await pool.query<{
      round_index: number;
      user_id: number;
      guess_title: string | null;
      guess_artist: string | null;
      score_delta: number | null;
    }>(
      `SELECT gr.round_index, rr.user_id, rr.guess_title, rr.guess_artist, rr.score_delta
       FROM round_responses rr
       JOIN game_rounds gr ON gr.id = rr.round_id
       WHERE gr.session_id = $1 AND gr.round_index <= $2
       ORDER BY gr.round_index, rr.user_id`,
      // Plafond ramene dans un int4 : « tout revele » vaut MAX_SAFE_INTEGER.
      [sessionId, Math.min(revealedUpTo, 2_147_483_647)]
    );

    ok(res, {
      responses: responseRows.map(r => ({
        round: r.round_index,
        userId: r.user_id,
        guessTitle: r.guess_title ?? "",
        guessArtist: r.guess_artist ?? "",
        gained: Number(r.score_delta ?? 0),
      })),
      players: playerRows.map(p => ({
        userId: p.user_id,
        answered: Number(p.answered),
        avgMs: p.avg_ms === null ? null : Math.round(Number(p.avg_ms)),
      })),
      rounds: rows.map(r => {
        const revealed = r.round_index <= revealedUpTo;
        return {
          round: r.round_index,
          title: revealed ? r.correct_title : null,
          artist: revealed ? r.correct_artist : null,
          answers: Number(r.answers),
          correct: Number(r.correct),
          ownerUserId: revealed ? r.owner_user_id : null,
        };
      }),
    });
  },

  // Config de partie reglable par l'hote depuis le lobby (manches, duree de round, ce qu'on devine,
  // et autour d'une table : l'hote qui presentait passe joueur, T58).
  async updateConfig(req: Request, res: Response): Promise<void> {
    const code = typeof req.params?.code === "string" ? req.params.code.toUpperCase() : "";
    if (!code) {
      fail(res, "room_code_missing", "Code de salle requis", 400);
      return;
    }
    const context = await getSessionContext(req, res);
    if (!context) return;

    const { rows } = await pool.query(
      `SELECT id, host_user_id, status, mode FROM multiplayer_rooms WHERE room_code=$1 LIMIT 1`,
      [code]
    );
    const room = rows[0];
    if (!room) {
      fail(res, "room_not_found", "Salle introuvable", 404);
      return;
    }
    if (room.host_user_id !== context.user.id) {
      fail(res, "room_forbidden", "Seul l'hôte peut régler la partie", 403);
      return;
    }
    if (room.status !== "waiting") {
      fail(res, "room_locked", "Impossible de régler une partie déjà lancée", 409);
      return;
    }

    const questionCountRaw = Number(req.body?.questionCount);
    const roundSecondsRaw = Number(req.body?.roundSeconds);
    const questionCount = Number.isInteger(questionCountRaw) ? Math.min(30, Math.max(3, questionCountRaw)) : null;
    const roundSeconds = Number.isInteger(roundSecondsRaw) ? Math.min(60, Math.max(5, roundSecondsRaw)) : null;
    // Ce qu'on devine (T55) : liste blanche, une valeur inconnue est refusee.
    const guessModeGiven = req.body?.guessMode !== undefined;
    const guessMode = guessModeGiven ? parseGuessMode(req.body.guessMode) : null;
    if (guessModeGiven && guessMode === null) {
      fail(res, "invalid_config", "Ce choix n'existe pas : titre et artiste, le titre ou l'artiste.", 400);
      return;
    }
    // Autour d'une table a deux (T58) : l'hote qui presente n'a qu'un joueur en
    // face, le serveur refuse de lancer. Il peut passer joueur sans recreer la salle.
    const hostPlaysGiven = req.body?.hostPlays !== undefined;
    const hostPlays = typeof req.body?.hostPlays === "boolean" ? req.body.hostPlays : null;
    if (hostPlaysGiven && (hostPlays === null || room.mode !== GameMode.EVENT)) {
      fail(res, "invalid_config", "Ce réglage n'existe que pour une partie autour d'une table.", 400);
      return;
    }
    if (questionCount === null && roundSeconds === null && guessMode === null && hostPlays === null) {
      fail(res, "invalid_config", "Aucun réglage valide fourni", 400);
      return;
    }

    if (hostPlays !== null) {
      // Sous le verrou du lancement : un « Je joue aussi » pendant un lancement
      // (autre onglet) changerait la base apres que la partie a lu host_plays.
      // Le statut ne passe a in_progress qu'apres le tirage : on le reverifie ici.
      let changed = 0;
      const ran = await withStartLock(code, async () => {
        const result = await pool.query(
          `UPDATE multiplayer_rooms SET host_plays=$1 WHERE id=$2 AND status='waiting'`,
          [hostPlays, room.id]
        );
        changed = result.rowCount ?? 0;
      });
      if (!ran || changed === 0) {
        fail(res, "room_locked", "La partie est en train de se lancer.", 409);
        return;
      }
      // Les telephones deja dans la salle relisent la salle : leur texte d'attente suit.
      io.to(code).emit("player-joined", { userId: context.user.id, username: context.user.username, roomCode: code });
    }
    if (questionCount !== null) {
      await pool.query(`UPDATE multiplayer_rooms SET question_count=$1 WHERE id=$2`, [questionCount, room.id]);
    }
    if (roundSeconds !== null) {
      await pool.query(`UPDATE multiplayer_rooms SET round_duration_ms=$1 WHERE id=$2`, [roundSeconds * 1000, room.id]);
    }
    if (guessMode !== null) {
      // Le defaut reste NULL en base : une salle d'avant T55 et une salle reglee sur « les deux » se lisent pareil.
      await pool.query(`UPDATE multiplayer_rooms SET guess_mode=$1 WHERE id=$2`, [guessMode === "both" ? null : guessMode, room.id]);
    }
    ok(res, { questionCount, roundSeconds, guessMode, ...(hostPlays !== null ? { hostPlays } : {}) });
  },

  async startGame(req: Request, res: Response): Promise<void> {
    const code = typeof req.params?.code === "string" ? req.params.code.toUpperCase() : "";
    if (!code) {
      fail(res, "room_code_missing", "Code de salle requis", 400);
      return;
    }
    const ran = await withStartLock(code, () => roomsController.startGameLocked(req, res));
    if (!ran) fail(res, "room_locked", "La partie est en train de se lancer.", 409);
  },

  /**
   * « Revenir à la salle » (T40) : apres une partie, l'hote ramene TOUT le
   * monde dans la salle d'attente, sans relancer et sans repasser par le choix
   * des modes. Meme code, memes joueurs, reglages gardes. Les clients
   * l'apprennent par room:lobby et changent d'ecran sans recharger (Discord).
   * « Arrêter la partie » (T42, body.stop) : meme retour, en pleine partie.
   * Sans stop, une partie en cours reste refusee : un vieux clic sur l'ecran
   * de fin ne coupe jamais une revanche deja lancee.
   */
  async backToLobby(req: Request, res: Response): Promise<void> {
    const code = validRoomCode(req.params?.code)?.toUpperCase() ?? "";
    if (!code) {
      fail(res, "room_code_missing", "Code de salle requis", 400);
      return;
    }
    const context = await getSessionContext(req, res);
    if (!context) return;
    const ran = await withStartLock(code, async () => {
      const { rows } = await pool.query<{ id: number; room_code: string; host_user_id: number | null; status: string; session_id: number | null; mode: string }>(
        `SELECT id, room_code, host_user_id, status, session_id, mode FROM multiplayer_rooms WHERE room_code=$1 LIMIT 1`,
        [code]
      );
      const room = rows[0];
      if (!room) {
        fail(res, "room_not_found", "Salle introuvable", 404);
        return;
      }
      if (room.host_user_id !== context.user.id) {
        fail(res, "room_forbidden", "Seul l'hôte peut ramener tout le monde dans la salle.", 403);
        return;
      }
      if (room.mode === GameMode.STREAMER) {
        fail(res, "mode_unsupported", "Pas de salle d'attente à retrouver dans ce mode.", 400);
        return;
      }
      if (room.status !== "waiting") {
        const state = getGameState(room.room_code);
        const running = Boolean(state && state.phase !== "FINISHED");
        if (running && req.body?.stop !== true) {
          fail(res, "game_running", "La partie est encore en cours.", 409);
          return;
        }
        if (!(await (running ? stopRunningGame(room, "host") : resetRoomToWaiting(room)))) {
          fail(res, "room_conflict", "La salle a été modifiée par un autre joueur. Réessaie.", 409);
          return;
        }
      }
      io.to(room.room_code).emit("room:lobby", { roomCode: room.room_code });
      ok(res, { roomCode: room.room_code, status: "waiting" });
    });
    if (!ran) fail(res, "room_locked", "La partie est en train de se lancer.", 409);
  },

  /** Le lancement lui-meme, sous le verrou de la salle (voir withStartLock). */
  async startGameLocked(req: Request, res: Response): Promise<void> {
    const code = typeof req.params?.code === "string" ? req.params.code.toUpperCase() : "";

    // T15 : source et playlistId du body sont ignores (plus de connexion au
    // compte Spotify) : chaque joueur joue sa bibliotheque.
    const preferredProvider = req.body?.provider as MusicProvider | undefined;

    const { rows: roomRows } = await pool.query(
      `SELECT id, room_code, host_user_id, status, max_players, question_count, difficulty, mode, host_plays, auto_advance, session_id, round_duration_ms, guess_mode
       FROM multiplayer_rooms
       WHERE room_code=$1 LIMIT 1`,
      [code]
    );
    const room = roomRows[0];
    if (!room) {
      fail(res, "room_not_found", "Salle introuvable", 404);
      return;
    }

    const context = await getSessionContext(req, res);
    if (!context) return;

    if (room.host_user_id !== context.user.id) {
      fail(res, "room_forbidden", "Seul l'hôte peut démarrer la partie", 403);
      return;
    }

    // Chat Twitch (T5b) : facultatif, mais un nom donne doit etre valable.
    // Verifie avant tout tirage, pour ne rien laisser a moitie lance.
    const rawChannel = typeof req.body?.twitchChannel === "string" ? req.body.twitchChannel.trim() : "";
    const twitchChannel = rawChannel ? cleanChannel(rawChannel) : null;
    if (room.mode === GameMode.STREAMER) {
      const refusal = streamerStartRefusal(room.room_code);
      if (refusal) {
        fail(res, refusal.code, refusal.message, refusal.status);
        return;
      }
      if (rawChannel && !twitchChannel) {
        fail(res, "chaine_invalide", "Ce nom de chaîne Twitch n'est pas valable (3 à 25 lettres, chiffres ou _).", 400);
        return;
      }
    }

    if (room.status !== "waiting") {
      // Allow restart if the game is finished
      const existingState = getGameState(room.room_code);
      if (!existingState || existingState.phase === "FINISHED") {
        if (!(await resetRoomToWaiting(room))) {
          fail(res, "room_conflict", "La salle a été modifiée par un autre joueur. Réessaie.", 409);
          return;
        }
        room.status = "waiting";
        room.session_id = null;
      } else {
      // If a game is already running, return its state so the client can sync instead of failing hard
      const sessionId = room.session_id ?? null;
      if (!sessionId) {
        fail(res, "room_locked", "La partie a déjà démarré", 409);
        return;
      }

      const { rows: sessions } = await pool.query(
        `SELECT id, mode, difficulty, source_provider, total_rounds, started_at
         FROM game_sessions WHERE id=$1 LIMIT 1`,
        [sessionId]
      );
      const session = sessions[0];
      if (!session) {
        fail(res, "room_locked", "La partie a déjà démarré", 409);
        return;
      }

      const { rows: trackRowsRaw } = await pool.query(
        `SELECT gr.round_index AS round,
                s.id AS "audioSourceId",
                s.provider AS type,
                COALESCE(s.external_id, s.id::text) AS track_id,
                s.title,
                s.artist,
                s.album_cover,
                s.audio_url,
                s.metadata,
                COALESCE(gr.owner_user_id, s.user_id) AS owner_user_id,
                u.username AS owner_username
         FROM game_rounds gr
         LEFT JOIN audio_sources s ON s.id = gr.audio_source_id
         LEFT JOIN users u ON u.id = COALESCE(gr.owner_user_id, s.user_id)
         WHERE gr.session_id=$1
         ORDER BY gr.round_index ASC`,
        [session.id]
      );
      // Meme vue que /state : l'hote qui relance en pleine partie (double clic,
      // 2e onglet) ne recupere pas le corrige au passage.
      const trackRows = publicTrackRows(trackRowsRaw, revealedRoundCeiling(room.room_code, room.status));

      const gameState = gameStateSnapshot(room.room_code) ?? null;

      ok(res, {
        session: {
          id: session.id,
          mode: session.mode,
          difficulty: session.difficulty,
          provider: session.source_provider,
          totalRounds: session.total_rounds,
          startedAt: session.started_at,
          roomCode: room.room_code,
          autoAdvance: room.auto_advance ?? false,
        },
        tracks: trackRows,
        gameState,
      });
      return;
      } // end else (game in progress)
    }

    let provider: MusicProvider = preferredProvider ?? context.user.provider ?? "guest";
    if ((room.mode === GameMode.EVENT || room.mode === GameMode.STREAMER) && provider !== "guest") {
      // Host may be guest; fall back to pooled provider
      provider = "any" as MusicProvider;
    }
    const autoAdvanceFlag =
      typeof req.body?.autoAdvance === "boolean" ? req.body.autoAdvance : room.auto_advance ?? false;

    if (room.auto_advance !== autoAdvanceFlag) {
      await pool.query(`UPDATE multiplayer_rooms SET auto_advance=$1 WHERE id=$2`, [autoAdvanceFlag, room.id]);
      room.auto_advance = autoAdvanceFlag;
    }

    // Pour mélanger les bibliothèques de tous les joueurs, on ne filtre pas sur un provider spécifique
    const poolProvider: ProviderFilter = "any";

    await ensureRoomParticipantPrefs();

    const { rows: participantRows } = await pool.query<{ user_id: number }>(
      `SELECT user_id FROM room_participants WHERE room_id=$1`,
      [room.id]
    );
    // Joueurs qui REPONDENT : le presentateur (event sans host_plays) et l'hote streamer sont exclus.
    const allPlayerIds = participantRows
      .map(p => p.user_id)
      .filter(id => !((((room.mode === GameMode.EVENT && !room.host_plays) || room.mode === GameMode.STREAMER)) && id === room.host_user_id));
    // Absents de la partie d'avant (T22) : pas repris, ni comme joueurs ni pour
    // leur musique. Ils reviennent d'un clic (« Je reviens »). Sauf s'il ne
    // restait pas assez de joueurs sans eux : l'hote relance avec eux.
    const absentIds = new Set(roomAbsentUserIds(room.room_code));
    const presentIds = allPlayerIds.filter(id => !absentIds.has(id));
    const keepAbsentees = presentIds.length < 2;
    if (keepAbsentees) forgetRoomAbsence(room.room_code, allPlayerIds);
    const participantIds = keepAbsentees ? allPlayerIds : presentIds;
    const sittingOut = keepAbsentees ? new Set<number>() : absentIds;

    // Contributeurs MUSIQUE : qui peut ramener la playlist. Autour d'une table, l'hote
    // presentateur est le DJ : sa musique DOIT alimenter le pool meme s'il ne joue pas.
    // Tout le monde present dans la room peut contribuer.
    let musicContributorIds = room.mode === GameMode.EVENT
      ? Array.from(new Set(participantRows.map(p => p.user_id))).filter(id => !sittingOut.has(id))
      : participantIds;

    // Mode streamer (T5) : le public joue depuis /live, sans etre inscrit dans
    // la salle. Seul l'hote (et sa musique) compte : pas de minimum de joueurs.
    const isStreamerRoom = room.mode === GameMode.STREAMER;
    if (isStreamerRoom) musicContributorIds = [room.host_user_id];

    if (!participantIds.length && !isStreamerRoom) {
      fail(res, "no_participants", "Aucun joueur connecté pour lancer en mode événement", 400);
      return;
    }

    // Regle : au moins 1 playlist importee (par un joueur OU l'hote presentateur).
    const { rows: musicRows } = await pool.query<{ n: string }>(
      `SELECT COUNT(DISTINCT user_id) AS n FROM user_audio_sources WHERE user_id = ANY($1::int[])`,
      [musicContributorIds]
    );
    const playersWithMusic = Number(musicRows[0]?.n ?? 0);
    // Assoupli : 2 joueurs minimum + au moins 1 playlist importee. Une seule personne
    // peut ramener la musique (pratique pour une partie autour d'une table).
    if (participantIds.length < 2 && !isStreamerRoom) {
      fail(res, "need_more_players", "Il faut au moins 2 joueurs pour lancer la partie.", 400);
      return;
    }
    if (playersWithMusic < 1) {
      fail(res, "need_more_music", "Il faut au moins une playlist importée (par un joueur ou l'hôte) pour lancer.", 400, { playersWithMusic });
      return;
    }
    const singleContributor = playersWithMusic <= 1;

    const collected: AudioSourceRow[] = [];
    const seen = new Set<string>();

    const pushUnique = (list: AudioSourceRow[]) => {
      for (const src of list) {
        const key = src.external_id ?? String(src.id);
        if (seen.has(key)) continue;
        seen.add(key);
        collected.push(src);
        if (collected.length >= room.question_count) break;
      }
    };

    // Prélever un quota par joueur pour garantir la diversité
    const perUserCount = Math.max(1, Math.ceil(room.question_count / Math.max(1, musicContributorIds.length)));
    // Bibliotheque de liens : chaque joueur ne joue que ses cartes cochees.
    // null = jamais passe par la bibliotheque -> tout son fonds joue (legacy).
    const linkFilter = new Map<number, number[] | null>();
    for (const pid of musicContributorIds) {
      linkFilter.set(pid, await activeLinkIds(pid));
    }
    const linkOpts = (pid: number): { linkIds?: number[] } => {
      const ids = linkFilter.get(pid);
      return ids === null || ids === undefined ? {} : { linkIds: ids };
    };
    // Un titre sans extrait n'est cherche qu'une fois par lancement, et tout le
    // lancement est borne (lookupGuard.ts) : LOOKUPS_PER_ROUND recherches par
    // manche (ou par joueur s'ils sont plus nombreux), une echeance et un
    // disjoncteur si Deezer ne repond plus.
    const rejectedKeys = new Set<string>();
    const guard = new LookupGuard(Math.max(room.question_count, musicContributorIds.length) * LOOKUPS_PER_ROUND);
    // Deja joues ce soir devant quelqu'un de la salle : ils ne reviennent que
    // s'il ne reste pas assez de morceaux jamais joues (T37).
    const staleKeys = await heardTonight(Array.from(new Set([room.host_user_id, ...participantRows.map(p => p.user_id)])));
    const collect = async (pid: number, desired: number, opts: CollectOptions): Promise<AudioSourceRow[]> => {
      const batch = await collectPlayableBatch(pid, desired, {
        ...opts,
        excludeKeys: [...(opts.excludeKeys ?? []), ...rejectedKeys],
        guard,
        staleKeys,
      });
      batch.rejectedKeys.forEach(key => rejectedKeys.add(key));
      return batch.playable;
    };
    const contribution = new Map<number, number>();
    // Un morceau peut etre a plusieurs joueurs : chacun ne tire que ce qui
    // n'est pas deja pris (excludeKeys), et les plus petites bibliotheques
    // passent d'abord. Sans ca, un ami dont la playlist est deja chez l'hote
    // se faisait prendre ses morceaux et n'avait pas sa part du tourniquet.
    const quotaOrder = await bySmallestLibrary(musicContributorIds);
    for (const pid of quotaOrder) {
      // 1) D'abord les titres que CE joueur possede vraiment -> attribution "qui a ajoute" fiable.
      // On passe par collect pour HYDRATER les previews Deezer : les titres
      // importes ont audio_url NULL au depart et seraient sinon jetes par le filtre playable.
      const owned = await collect(pid, perUserCount, {
        provider: poolProvider,
        excludeKeys: [...seen],
        ...linkOpts(pid),
      });
      for (const s of owned) s.user_id = pid; // revendique la contribution pour cette partie
      pushUnique(owned);

      // 2) Complement, toujours dans la bibliotheque de CE joueur. On passe par
      // collect (collectPlayableBatch) pour hydrater les extraits et ecarter les titres
      // sans audio (fetchAudioSources brut en laissait passer : manche muette).
      const need = perUserCount - owned.length;
      let extra = 0;
      if (need > 0) {
        const slice = await collect(pid, need, {
          provider: poolProvider,
          excludeKeys: [...seen],
          ...linkOpts(pid),
        });
        extra = slice.length;
        pushUnique(slice);
      }
      contribution.set(pid, (contribution.get(pid) ?? 0) + owned.length + extra);
    }

    // Compléter si besoin : joueur par joueur, en respectant les cartes cochees
    // de chacun (l'ancien complement "pool commun" ignorait ces filtres).
    if (collected.length < room.question_count) {
      for (const pid of musicContributorIds) {
        if (collected.length >= room.question_count) break;
        const fill = await collect(pid, room.question_count - collected.length, {
          provider: poolProvider,
          excludeKeys: [...seen],
          ...linkOpts(pid),
        });
        pushUnique(fill);
      }
    }

    let sources = collected;

    // Toujours insuffisant : meme complement, tous providers confondus.
    if (sources.length < room.question_count) {
      const existingKeys = new Set(sources.map(src => src.external_id ?? String(src.id)));
      for (const pid of musicContributorIds) {
        if (sources.length >= room.question_count) break;
        const fallback = await collect(pid, room.question_count - sources.length, {
          provider: "any",
          excludeKeys: [...existingKeys],
          ...linkOpts(pid),
        });
        for (const candidate of fallback) {
          const key = candidate.external_id ?? String(candidate.id);
          if (existingKeys.has(key)) continue;
          sources.push(candidate);
          existingKeys.add(key);
          if (sources.length >= room.question_count) break;
        }
      }
    }

    // Garantir au moins une piste par contributeur, uniquement depuis SA bibliotheque.
    for (const pid of musicContributorIds) {
      const hasOne = sources.some(src => src.user_id === pid);
      if (hasOne) continue;
      const existingKeys = new Set(sources.map(src => src.external_id ?? String(src.id)));
      // collect (et pas fetchAudioSources brut) : il rafraichit les
      // extraits et jette ceux sans audio. Sinon on pouvait injecter ici un titre
      // muet et la table restait 10 secondes dans le silence.
      const personalPool = await collect(pid, 3, { provider: poolProvider, excludeKeys: [...existingKeys], ...linkOpts(pid) });
      for (const candidate of personalPool) {
        const key = candidate.external_id ?? String(candidate.id);
        if (existingKeys.has(key)) continue;
        sources.push(candidate);
        existingKeys.add(key);
        break;
      }
      // On NE complete PLUS avec la musique d'inconnus : on joue uniquement les
      // titres des joueurs presents, quitte a faire moins de manches.
      if (sources.length >= room.question_count) break;
    }

    // Plus de repli sur le fonds commun : la promesse produit, c'est "VOS musiques".
    // S'il manque des titres, la partie aura simplement moins de manches
    // (effectiveRounds s'ajuste plus bas sur sources.length) et l'ecran de jeu le dit.

    // Hydrate/rafraichit les previews via Deezer. On passe TOUS les titres (pas seulement ceux
    // sans URL) : une URL Deezer en cache peut etre EXPIREE (signature `exp=`) -> 403 -> pas de son.
    // hydratePreviewUrl renvoie l'URL cache si fraiche, re-fetch si manquante/expiree, null si injouable.
    // Meme plafond de recherches que le tirage, 6 a la fois : un titre qu'on ne
    // peut plus verifier est ecarte comme un titre sans extrait.
    const finalCheck = await hydrateWithinBudget(sources, guard);
    const checked = new Set(finalCheck.tried.filter(s => Boolean(s.audio_url)));
    for (const source of sources) {
      if (!checked.has(source)) rejectedKeys.add(source.external_id ?? String(source.id));
    }
    // Keep only tracks with a playable audio URL
    sources = sources.filter(s => checked.has(s));

    // Il manque des manches (titres sans extrait) : on retire dans les memes
    // bibliotheques, memes regles (choix du joueur, cartes cochees, titres deja
    // pris ou sans extrait exclus), borne a TOP_UP_MAX_PASSES passes de
    // 3 x le manque, sous le meme garde de recherches.
    if (sources.length < room.question_count) {
      const topUp = await topUpPlayable({
        current: sources,
        target: room.question_count,
        contributorIds: musicContributorIds,
        rejectedKeys,
        draw: (pid, drawLimit, excludeKeys, wanted) =>
          collectPlayableBatch(pid, wanted, {
            provider: "any",
            excludeKeys,
            drawLimit,
            guard,
            staleKeys,
            ...linkOpts(pid),
          }),
      });
      sources = topUp.sources;
    }

    // Moins de manches que demande : la raison, sans rien dire des titres.
    // "lookup" : des titres n'ont pas pu etre verifies (Deezer lent ou muet,
    // ou nos bornes) ; "library" : les playlists n'en avaient pas assez.
    const shortReason: "library" | "lookup" | null =
      sources.length >= room.question_count ? null : guard.limited ? "lookup" : "library";

    // Dernier filet : si rien du tout, on s'arrête avec un message explicite
    if (sources.length === 0) {
      fail(
        res,
        "insufficient_tracks",
        shortReason === "lookup"
          ? "Deezer n'a pas répondu à temps. Réessaie dans un instant."
          : "Pas assez de titres pour lancer la partie",
        400,
        { needed: room.question_count, available: 0, reason: shortReason }
      );
      return;
    }

    // Mélange final pour intercaler les sources entre joueurs (et accepter un nombre réduit si besoin)
    sources = shuffle(sources);

    const cappedCount = Math.max(1, Math.min(sources.length, room.question_count));
    // Equite entre joueurs : la coupe en fin de liste amputait au hasard la part
    // d'un contributeur (vu en vrai : 4/4/2 sur 10 manches a 3 joueurs). On
    // repartit en tourniquet : chacun place un titre a tour de role, ecart max 1.
    const byOwner = new Map<string, AudioSourceRow[]>();
    for (const src of sources) {
      const key = String(src.user_id ?? "commun");
      if (!byOwner.has(key)) byOwner.set(key, []);
      byOwner.get(key)!.push(src);
    }
    const buckets = shuffle(Array.from(byOwner.values()));
    const picked: AudioSourceRow[] = [];
    while (picked.length < cappedCount) {
      let progressed = false;
      for (const bucket of buckets) {
        if (picked.length >= cappedCount) break;
        const next = bucket.shift();
        if (next) { picked.push(next); progressed = true; }
      }
      if (!progressed) break;
    }
    // Ordre de passage : au hasard, mais jamais deux manches de suite du meme
    // joueur (T37 ; le re-melange d'avant en donnait 2 a 4 par partie).
    sources = alternateOwners(picked, src => String(src.user_id ?? "commun"));

    // Ajuster le nombre de rounds à ce qui est réellement disponible (borné par la demande)
    const effectiveRounds = Math.max(1, sources.length);

    // "joué N fois" sur les cartes de la bibliotheque : on ne compte que les
    // liens dont un titre part vraiment dans cette partie.
    const playedLinkIds = Array.from(new Set(sources.map(src => src.link_id).filter((v): v is number => typeof v === "number")));
    if (playedLinkIds.length) {
      pool.query(`UPDATE imported_links SET times_played = times_played + 1 WHERE id = ANY($1::int[])`, [playedLinkIds])
        .catch(err => logger.error("times_played_failed", { error: err }));
    }

    const { rows: participantUsers } = await pool.query<{ id: number; username: string | null; avatar: string | null }>(
      `SELECT id, username, avatar FROM users WHERE id = ANY($1::int[])`,
      [musicContributorIds]
    );
    const usernameMap = new Map<number, string | null>();
    const avatarMap = new Map<number, string | null>();
    participantUsers.forEach(u => {
      usernameMap.set(u.id, u.username);
      avatarMap.set(u.id, u.avatar);
    });

    // « Qui a mis quoi » : un morceau partage revient aussi aux autres joueurs
    // de la salle qui l'ont importe (roundOwners.ts).
    const coOwners = await ownersAmong(sources.map(src => src.id), musicContributorIds);
    const ownersOf = (src: AudioSourceRow): number[] => {
      const primary = src.user_id ?? null;
      const all = new Set([...(primary ? [primary] : []), ...(coOwners.get(src.id) ?? [])]);
      return Array.from(all).sort((a, b) => a - b);
    };

    // Wrap game creation in a transaction to ensure atomicity
    const client = await pool.connect();
    let session: any;
    let normalizedTracks: Array<{
      round: number; audioSourceId: string; type: string; track_id: string;
      title: string; artist: string; album: string | null; album_cover: string | null;
      audio_url: string | null; metadata: Record<string, any>;
    }>;
    // Autour d'une table, l'explication n'accompagne que la 1re partie de la
    // salle : une revanche part avec le 3-2-1 habituel. Lu en base, donc juste
    // apres un redemarrage ; created_at ecarte une ancienne salle au meme code.
    let tableIntro = false;
    try {
      await client.query("BEGIN");

      if (room.mode === GameMode.EVENT) {
        const { rows: prior } = await client.query<{ played: boolean }>(
          `SELECT EXISTS (
             SELECT 1 FROM game_sessions s JOIN multiplayer_rooms m ON m.room_code = s.room_code
             WHERE m.id = $1 AND s.started_at >= m.created_at
           ) AS played`,
          [room.id]
        );
        tableIntro = prior[0]?.played !== true;
      }

      const { rows: sessionRows } = await client.query(
        `INSERT INTO game_sessions (host_user_id, mode, difficulty, source_provider, total_rounds, state, room_code)
         VALUES ($1,$2,$3,$4,$5,'in_progress',$6)
         RETURNING id, mode, difficulty, source_provider, total_rounds, started_at`,
        [context.user.id, room.mode, room.difficulty, provider, effectiveRounds, room.room_code]
      );
      session = sessionRows[0];

      // Seule une salle encore en attente part : un autre lancement passe
      // entre-temps (autre serveur, verrou perdu) ne cree pas une 2e partie.
      const { rowCount: claimed } = await client.query(
        `UPDATE multiplayer_rooms
         SET status='in_progress', session_id=$2, started_at=NOW()
         WHERE id=$1 AND status='waiting'`,
        [room.id, session.id]
      );
      if (!claimed) throw new StartConflictError();

      for (const pid of participantIds) {
        await client.query(
          `INSERT INTO game_participants (session_id, user_id, score)
           VALUES ($1,$2,0)
           ON CONFLICT (session_id, user_id) DO NOTHING`,
          [session.id, pid]
        );
      }

    normalizedTracks = sources.map((source, index) => ({
      round: index + 1,
      audioSourceId: source.id,
      type: source.provider,
      track_id: source.external_id ?? source.id,
      title: source.title,
      artist: source.artist,
      album: (source.metadata as any)?.album ?? (source.metadata as any)?.album_name ?? null,
      album_cover: source.album_cover,
      audio_url: source.audio_url,
      metadata: {
        ...(source.metadata ?? {}),
        owner_user_id: (source as { user_id?: number | null }).user_id ?? null,
        owner_username: (source as { user_id?: number | null }).user_id
          ? usernameMap.get((source as { user_id?: number | null }).user_id ?? 0) ?? null
          : null,
        owner_avatar: (source as { user_id?: number | null }).user_id
          ? avatarMap.get((source as { user_id?: number | null }).user_id ?? 0) ?? null
          : null,
        owner_user_ids: ownersOf(source),
      },
    }));

    for (const track of normalizedTracks) {
      // owner_user_id : qui a apporte le morceau dans CETTE partie, pour le
      // recapitulatif (audio_sources.user_id n'est que le premier importeur).
      await client.query(
        `INSERT INTO game_rounds (session_id, round_index, audio_source_id, correct_title, correct_artist, owner_user_id)
         VALUES ($1,$2,$3,$4,$5,$6)
        ON CONFLICT (session_id, round_index) DO NOTHING`,
        [session.id, track.round, track.audioSourceId, track.title, track.artist, track.metadata.owner_user_id ?? null]
      );
    }

    await client.query("COMMIT");
    } catch (txErr) {
      await client.query("ROLLBACK");
      if (txErr instanceof StartConflictError) {
        fail(res, "room_locked", "La partie a déjà démarré", 409);
        return;
      }
      throw txErr;
    } finally {
      client.release();
    }

    // Duree configuree par l'hote dans le lobby, sinon 30 s (T42, tous les modes).
    const configuredMs = Number(room.round_duration_ms);
    const roundDurationMs =
      Number.isFinite(configuredMs) && configuredMs >= 5_000 && configuredMs <= 60_000
        ? configuredMs
        : DEFAULT_LISTENING_MS;

    const roundTracks: RoundTrack[] = normalizedTracks.map(t => ({
      round: t.round,
      trackId: String(t.track_id),
      audioSourceId: t.audioSourceId,
      title: t.title,
      artist: t.artist,
      album: t.album ?? null,
      previewUrl: t.audio_url,
      albumCover: t.album_cover,
      metadata: t.metadata ?? {},
      // Lien vers Spotify au reveal (guidelines Spotify) ; caviarde pendant la manche.
      provider: t.type ?? null,
    }));

    // Anti-triche : cette reponse part chez l'hote, qui joue souvent lui aussi
    // (a distance, "je joue aussi", streamer). Elle ne dit que le nombre de
    // manches ; chaque reponse sort a son reveal, par le socket. L'ecran de
    // resultats recharge la playlist complete par /state en fin de partie.
    const publicTracks = normalizedTracks.map(t => hiddenTrackRow(t.round, t.type));

    if (room.mode === GameMode.STREAMER) {
      const subModeRaw = typeof req.body?.subMode === "string" ? req.body.subMode.toLowerCase() : "viewers_only";
      const subMode =
        subModeRaw === "duo"
          ? ("duo" as const)
          : subModeRaw === "solo" || subModeRaw === "just_stream"
            ? ("solo" as const)
            : ("viewers_only" as const);

      // Plafond revu juste avant de creer la partie : le tirage des morceaux
      // ci-dessus prend plusieurs secondes, d'autres lancements ont pu passer.
      const lateRefusal = streamerStartRefusal(room.room_code);
      if (lateRefusal) {
        // La partie existe deja en base : on la defait, la salle reste ouverte.
        await abortStartedGame(room, session.id, true);
        fail(res, lateRefusal.code, lateRefusal.message, lateRefusal.status);
        return;
      }

      // Toute la musique vient du streamer : les viewers n'importent rien.
      const streamerRounds = normalizedTracks.map(t => ({
        round: t.round,
        trackId: String(t.track_id),
        audioSourceId: t.audioSourceId,
        title: t.title,
        artist: t.artist,
        album: t.album ?? null,
        previewUrl: t.audio_url,
        albumCover: t.album_cover,
        metadata: t.metadata ?? {},
        trackSource: "streamer" as const,
        provider: t.type ?? null,
      }));
      // En « Toi tout seul », le public ne repond pas : pas de chat a lire.
      const chatChannel = subMode === "solo" ? null : twitchChannel;
      let state: ReturnType<typeof initStreamerGame>;
      try {
        state = initStreamerGame(io, {
          roomCode: room.room_code,
          hostUserId: room.host_user_id,
          rounds: streamerRounds,
          subMode,
          requestedRounds: room.question_count,
          shortReason,
          sessionId: session.id,
          // « Temps pour repondre » du lobby : la phase du public.
          timings: { chatMs: roundDurationMs },
          twitchChannel: chatChannel,
        });
      } catch (err) {
        logger.error("streamer_start_failed", { roomCode: room.room_code, sessionId: session.id, error: err });
        await abortStartedGame(room, session.id, true);
        fail(res, "start_failed", START_FAILED_MESSAGE, 500);
        return;
      }
      if (chatChannel) {
        try {
          startTwitch(io, room.room_code, chatChannel);
        } catch (err) {
          // Le jeu tourne sans le chat : la page /live reste ouverte.
          logger.error("twitch_lecture_impossible", { roomCode: room.room_code, error: err });
        }
      }
      ok(res, {
        session: {
          id: session.id,
          mode: session.mode,
          difficulty: session.difficulty,
          provider: session.source_provider,
          totalRounds: session.total_rounds,
          requestedRounds: room.question_count,
          shortReason,
          startedAt: session.started_at,
          roomCode: room.room_code,
        },
        tracks: publicTracks,
        gameState: hostStreamerState(state),
      });
      return;
    }

    try {
      bootstrapGameState({
        roomCode: room.room_code,
        hostUserId: room.host_user_id,
        hostPlays: room.mode === GameMode.EVENT && room.host_plays === true,
        tableIntro,
        singleContributor,
        mode: session.mode as GameMode,
        tracks: roundTracks,
        requestedRounds: room.question_count,
        shortReason,
        participants: participantIds.map(id => ({
          userId: id,
          username: usernameMap.get(id) ?? null,
          avatar: avatarMap.get(id) ?? null,
        })),
        config: {
          autoAdvance: room.auto_advance ?? false,
          roundDurationMs,
          guessMode: guessModeOrDefault(room.guess_mode),
        },
        sessionId: session.id,
        roomId: room.id,
      });

      // Start round 1 immediately in a server-authoritative way
      // Pre-roll : la 1re manche demarre apres le decompte 3-2-1 (et
      // l'explication de la 1re partie autour d'une table). Le chrono et
      // l'audio partent ensemble, a la fin du decompte.
      const firstRound = startRoundAndBroadcast(io, room.room_code, {
        startAt: Date.now() + firstRoundPrerollMs(tableIntro),
      });
      // La manche 1 doit etre en jeu, chrono pose : sinon personne ne verrait
      // jamais de reveal (T27). On defait et l'hote relance.
      if (!firstRound || firstRound.phase !== "GUESSING" || !firstRound.timing.revealAt) {
        throw new Error("first_round_not_started");
      }
    } catch (err) {
      logger.error("game_start_failed", { roomCode: room.room_code, sessionId: session.id, error: err });
      await abortStartedGame(room, session.id, false);
      fail(res, "start_failed", START_FAILED_MESSAGE, 500);
      return;
    }

    // Mail a Tym si c'est une vraie partie a plusieurs (T18). Rend la main
    // tout de suite : rien ne ralentit ni ne bloque le lancement.
    const e2eKey = process.env.E2E_BYPASS_KEY;
    announceGameStart({
      roomId: room.id,
      roomCode: room.room_code,
      mode: room.mode,
      players: participantRows.map(p => ({ id: p.user_id, username: usernameMap.get(p.user_id) ?? null })),
      providers: normalizedTracks.map(t => t.type),
      e2e: Boolean(e2eKey) && req.headers["x-e2e-key"] === e2eKey,
    });

    ok(res, {
      session: {
        id: session.id,
        mode: session.mode,
        difficulty: session.difficulty,
        provider: session.source_provider,
        totalRounds: session.total_rounds,
        requestedRounds: room.question_count,
        shortReason,
        startedAt: session.started_at,
        roomCode: room.room_code,
      },
      tracks: publicTracks,
      // Vue publique, comme sur le socket : startRoundAndBroadcast rend l'etat
      // INTERNE, ou la manche 1 est en clair.
      gameState: gameStateSnapshot(room.room_code) ?? null,
    });
  },
};
