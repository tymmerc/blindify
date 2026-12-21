import type { Server, Socket } from "socket.io";
import { pool } from "./config/db";
import {
  gameStateSnapshot,
  getGameState as getRealtimeState,
  markReady as markReadyState,
  recordAnswer,
  removePlayer,
  setHostConnected,
  pauseGame,
  resumeGame,
  markDisconnected,
  markReconnected,
  endReconnectGrace,
  startReconnectGrace,
  getGameMode,
  setHostUser,
  admitToGame,
  dropWaiting,
  isWaitingPlayer,
  markPresent,
  isPausedByIdle,
} from "./services/realtimeGame";
import { checkIdleGame } from "./services/idleGames";
import { handleAudioReport } from "./services/audioReport";
import * as lobbyRps from "./services/lobbyRps";
import { validRoomCode, clampText, toIntOrNull, MAX_GUESS_LEN, MAX_CHAT_LEN } from "./utils/socketValidation";
import {
  broadcastState,
  advanceRevealStep,
  clearPacingTimer,
  clearGraceTimer,
  clearRevealTimer,
  refreshRoundPreviews,
  rescheduleAfterResume,
  revealRoundNow,
  tryEarlyReveal,
} from "./services/realtimeOrchestrator";
import { getSessionContextFromToken, type SessionContext } from "./utils/session";
import {
  getPresence,
  getPresenceForUsers,
  emitToUser,
  registerSocket,
  recordHeartbeat,
  setPresence,
  unregisterSocket,
} from "./services/presence";
import * as roomPresence from "./services/roomPresence";
import { getAcceptedFriendIds } from "./services/social";
import {
  handleStreamerGuess,
  advanceStreamerRound,
  getStreamerSnapshot,
} from "./services/streamerOrchestrator";
import { endStreamerGame, hostBack, hostLeft, hostStreamerState, kickViewer } from "./services/streamerGame";
import { streamerModeEnabled } from "./services/streamerConfig";
import { mediaRoom } from "./services/streamerChannels";
import { viewerCount } from "./services/streamerViewers";
import {
  attachOverlay,
  attachViewer,
  authorizeStreamerSocket,
  readStreamerHandshake,
  streamerSocketOf,
} from "./services/streamerSockets";
import { GameMode } from "./types/game";
import { rulesForStoredMode } from "./modes/registry";
import { relayDiscordHost } from "./services/hostRelay";
import { logger } from "./utils/logger";
import {
  SPECTATORS_EVENT,
  attachSpectator,
  authorizeSpectator,
  handshakeIp,
  readSpectatorHandshake,
  spectatorCountPayload,
  spectatorOf,
} from "./services/spectators";

// ---------------------------------------------------------------------------
// Anti-flood par socket
// ---------------------------------------------------------------------------
// Fenetre glissante simple, en memoire. But : empecher un client (bugge ou
// malveillant) de marteler les events qui touchent la base ou qui broadcast
// a toute la salle. Les limites sont larges pour un humain, serrees pour un
// script.

type EventBucket = { count: number; windowStart: number };
const eventBuckets = new Map<string, EventBucket>();

function allowEvent(socketId: string, event: string, limit: number, windowMs: number): boolean {
  const key = `${socketId}:${event}`;
  const now = Date.now();
  const bucket = eventBuckets.get(key);
  if (!bucket || now - bucket.windowStart >= windowMs) {
    eventBuckets.set(key, { count: 1, windowStart: now });
    return true;
  }
  bucket.count += 1;
  return bucket.count <= limit;
}

// Balayage periodique des fenetres mortes (sockets partis, events calmes).
setInterval(() => {
  const cutoff = Date.now() - 60_000;
  for (const [key, bucket] of eventBuckets) {
    if (bucket.windowStart < cutoff) eventBuckets.delete(key);
  }
}, 60_000).unref?.();

// ---------------------------------------------------------------------------
// Cookie / Session helpers
// ---------------------------------------------------------------------------

export function parseCookies(header: string | string[] | undefined): Record<string, string> {
  if (!header) return {};
  const raw = Array.isArray(header) ? header.join(";") : header;
  return raw.split(";").reduce<Record<string, string>>((acc, part) => {
    const [key, ...rest] = part.trim().split("=");
    if (!key) return acc;
    const value = rest.join("=");
    try {
      acc[key] = decodeURIComponent(value || "");
    } catch {
      acc[key] = value || "";
    }
    return acc;
  }, {});
}

export function extractSessionToken(socket: Socket): string | null {
  const authToken = typeof socket.handshake.auth?.token === "string" ? socket.handshake.auth.token : null;
  const headerAuth = socket.handshake.headers.authorization;
  const bearer =
    typeof headerAuth === "string" && headerAuth.toLowerCase().startsWith("bearer ")
      ? headerAuth.slice(7).trim()
      : null;
  const cookies = parseCookies(socket.handshake.headers.cookie);
  const cookieToken = cookies["blindify_session_token"] ?? null;
  return authToken || bearer || cookieToken || null;
}

// ---------------------------------------------------------------------------
// Room access
// ---------------------------------------------------------------------------

export type RoomAccess = {
  id: number;
  room_code: string;
  host_user_id: number;
  status: string;
  session_id: number | null;
  mode: string;
  host_plays: boolean;
};

export async function requireRoomAccess(roomCode: string, userId: number): Promise<{ room: RoomAccess; isHost: boolean } | null> {
  const { rows: roomRows } = await pool.query<RoomAccess>(
    `SELECT id, room_code, host_user_id, status, session_id, mode, host_plays
     FROM multiplayer_rooms
     WHERE room_code=$1
     LIMIT 1`,
    [roomCode]
  );
  const room = roomRows[0];
  if (!room) return null;
  const membership = await pool.query(`SELECT 1 FROM room_participants WHERE room_id=$1 AND user_id=$2 LIMIT 1`, [
    room.id,
    userId,
  ]);
  if (!membership.rows.length) return null;
  return { room, isHost: room.host_user_id === userId };
}

/**
 * L'hote d'un salon Discord vient de partir (room:leave, ou fin de la grace de
 * reconnexion du lobby) : le plus ancien joueur encore present devient hote et
 * toute la salle l'apprend par room:host. Sans effet sur une salle du site ou
 * en pleine partie (voir services/hostRelay.ts).
 */
async function relayHostIfNeeded(io: Server, roomCode: string, leavingUserId: number): Promise<void> {
  const present = new Set<number>();
  // Lecture locale (meme avec l'adaptateur Redis) : seulement les sockets de ce serveur.
  for (const id of io.sockets.adapter.rooms.get(roomCode) ?? []) {
    const auth = (io.sockets.sockets.get(id)?.data as { auth?: SessionContext } | undefined)?.auth;
    if (auth?.user?.id && auth.user.id !== leavingUserId) present.add(auth.user.id);
  }
  try {
    const result = await relayDiscordHost(roomCode, leavingUserId, [...present]);
    if (!result.relayed) return;
    setHostUser(roomCode, result.to);
    io.to(roomCode).emit("room:host", { roomCode, hostUserId: result.to, serverTimestamp: Date.now() });
  } catch (err) {
    logger.error("discord_host_relay_failed", { roomCode, error: err });
  }
}

export function emitRoomError(socket: Socket, roomCode: string, message: string, code = "forbidden"): void {
  socket.emit("room:error", {
    roomCode,
    code,
    message,
    serverTimestamp: Date.now(),
  });
}

/**
 * Le joueur a-t-il un AUTRE socket encore dans la salle ? Cas reel : coupure
 * reseau franche, le client revient sur un nouveau socket, et le serveur ne
 * voit mourir l'ancien qu'apres le delai de ping (jusqu'a 25 s). Ce depart
 * tardif ne doit pas marquer absent un joueur deja revenu.
 */
function hasOtherSocketInRoom(io: Server, roomCode: string, userId: number, socketId: string): boolean {
  // Lecture locale (meme avec l'adaptateur Redis) : seulement les sockets de ce serveur.
  const ids = io.sockets.adapter.rooms.get(roomCode);
  if (!ids) return false;
  for (const id of ids) {
    if (id === socketId) continue;
    const other = io.sockets.sockets.get(id)?.data as { auth?: SessionContext } | undefined;
    if (other?.auth?.user?.id === userId) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Friend presence helpers
// ---------------------------------------------------------------------------

export async function broadcastFriendPresence(userId: number, username: string | null) {
  const friendIds = await getAcceptedFriendIds(userId);
  if (!friendIds.length) return;
  const state = getPresence(userId);
  const payload = {
    userId,
    username,
    online: state.online,
    activity: state.activity,
    context: state.context ?? null,
    roomCode: state.roomCode,
    status: state.status,
    updatedAt: state.updatedAt,
  };
  for (const fid of friendIds) {
    emitToUser(fid, "friends:status:update", payload);
  }
}

export async function pushFriendPresenceSnapshot(io: Server, userId: number, socketId: string) {
  const friendIds = await getAcceptedFriendIds(userId);
  if (!friendIds.length) return;
  const presence = getPresenceForUsers(friendIds);
  const { rows } = await pool.query<{ id: number; username: string | null }>(
    `SELECT id, username FROM users WHERE id = ANY($1::int[])`,
    [friendIds]
  );
  const nameMap = new Map<number, string | null>();
  rows.forEach(u => nameMap.set(u.id, u.username));
  const snapshot = friendIds.map(id => ({
    userId: id,
    username: nameMap.get(id) ?? null,
    online: presence[id]?.online ?? false,
    activity: presence[id]?.activity ?? "idle",
    context: presence[id]?.context ?? null,
    roomCode: presence[id]?.roomCode ?? null,
    status: presence[id]?.status ?? "offline",
    updatedAt: presence[id]?.updatedAt ?? Date.now(),
  }));
  io.to(socketId).emit("friends:status:init", snapshot);
}

// ---------------------------------------------------------------------------
// Main socket registration
// ---------------------------------------------------------------------------

export function registerSocketHandlers(io: Server, lastKnownUsername: Map<number, string | null>): void {
  io.use(async (socket, next) => {
    try {
      // Lien spectateur (T18) : jeton du lien verifie a chaque connexion, sans
      // session. Refus net si le jeton est expire, falsifie ou vise une autre salle.
      // Overlay OBS et viewers de /live (T5) : pas de session non plus.
      const streamerRequest = readStreamerHandshake(socket);
      if (streamerRequest) {
        const result = await authorizeStreamerSocket(streamerRequest, handshakeIp(socket));
        if (!result.ok) {
          logger.info("streamer_socket_refuse", { kind: streamerRequest.kind, code: result.code });
          // Interrupteur coupe pendant un live : la partie finit ici, proprement.
          const salle = validRoomCode(streamerRequest.salle)?.toUpperCase();
          if (result.code === "live_desactive" && salle) endStreamerGame(io, salle);
          return next(new Error(result.code));
        }
        (socket.data as { streamer?: unknown }).streamer = result.data;
        return next();
      }
      const spectatorRequest = readSpectatorHandshake(socket);
      if (spectatorRequest) {
        const result = await authorizeSpectator({ ...spectatorRequest, ip: handshakeIp(socket) });
        if (!result.ok) {
          logger.info("spectateur_refuse", { code: result.code });
          return next(new Error(result.code));
        }
        (socket.data as { spectator?: unknown }).spectator = result.data;
        return next();
      }
      const token = extractSessionToken(socket);
      if (!token) {
        logger.debug(`socket middleware: no token for ${socket.id}`);
        return next(new Error("unauthorized"));
      }
      const context = await getSessionContextFromToken(token, { autoExtend: true });
      if (!context) {
        logger.debug(`socket middleware: invalid token for ${socket.id}`);
        return next(new Error("unauthorized"));
      }
      (socket.data as { auth?: SessionContext }).auth = context;
      return next();
    } catch (err) {
      logger.debug(`socket middleware: error for ${socket.id}: ${err}`);
      return next(new Error("unauthorized"));
    }
  });

  io.on("connection", socket => {
    logger.debug(`socket connected: ${socket.id}`);
    // Spectateur : il regarde, rien d'autre. Aucun gestionnaire de joueur.
    const spectator = spectatorOf(socket);
    if (spectator) {
      attachSpectator(io, socket, spectator);
      return;
    }
    const streamerSocket = streamerSocketOf(socket);
    if (streamerSocket) {
      if (streamerSocket.kind === "overlay") attachOverlay(socket, streamerSocket);
      else attachViewer(io, socket, streamerSocket);
      return;
    }
    const auth = (socket.data as { auth?: SessionContext }).auth;
    if (!auth?.user) {
      logger.debug(`socket ${socket.id} rejected: no auth`);
      socket.emit("room:error", {
        code: "unauthorized",
        message: "Authentification requise",
        serverTimestamp: Date.now(),
      });
      socket.disconnect(true);
      return;
    }

    const currentUser = auth.user;
    logger.debug(`socket ${socket.id} authenticated as user ${currentUser.id} (${currentUser.username})`);
    lastKnownUsername.set(currentUser.id, currentUser.username ?? null);

    const beforePresence = getPresence(currentUser.id);
    const presence = registerSocket(currentUser.id, socket.id);
    const contextChanged =
      beforePresence.context?.id !== presence.context?.id || beforePresence.context?.type !== presence.context?.type;
    const stateChanged =
      beforePresence.status !== presence.status ||
      beforePresence.online !== presence.online ||
      beforePresence.activity !== presence.activity ||
      beforePresence.roomCode !== presence.roomCode;
    if (stateChanged || contextChanged) {
      broadcastFriendPresence(currentUser.id, currentUser.username ?? null).catch(() => {});
    }
    pushFriendPresenceSnapshot(io, currentUser.id, socket.id).catch(() => {});

    socket.on("presence:heartbeat", () => {
      const before = getPresence(currentUser.id);
      const after = recordHeartbeat(currentUser.id);
      const contextChanged =
        before.context?.id !== after.context?.id || before.context?.type !== after.context?.type;
      const stateChanged =
        before.status !== after.status ||
        before.online !== after.online ||
        before.activity !== after.activity ||
        before.roomCode !== after.roomCode;
      if (stateChanged || contextChanged) {
        broadcastFriendPresence(currentUser.id, currentUser.username ?? null).catch(() => {});
      }
    });

    // Onglet au premier plan ou non (Page Visibility) : met a jour le statut "absent".
    socket.on("presence:state", (payload: { roomCode?: unknown; state?: unknown }) => {
      const roomCode = validRoomCode(payload?.roomCode);
      const state = payload?.state;
      if (!roomCode || (state !== "active" && state !== "away")) return;
      if (!roomPresence.getMembers(roomCode).some(m => m.userId === currentUser.id)) return;
      roomPresence.setStatus(roomCode, currentUser.id, state);
      io.to(roomCode).emit("room:presence", {
        type: "members",
        roomCode,
        members: roomPresence.getMembers(roomCode),
        serverTimestamp: Date.now(),
      });
    });

    const sendStateToSocket = (roomCode: string) => {
      const snapshot = gameStateSnapshot(roomCode);
      if (snapshot) {
        socket.emit("game:state", snapshot);
      }
    };

    // Hote streamer (T5) : il recoit l'extrait avec l'overlay, et sa partie
    // ne s'arrete plus s'il revient dans la minute.
    const joinStreamerMedia = (roomCode: string) => {
      socket.join(mediaRoom(roomCode));
      hostBack(roomCode);
      const snapshot = getStreamerSnapshot(roomCode);
      if (snapshot) socket.emit("state:sync", hostStreamerState(snapshot));
      socket.emit("streamer:viewers", { roomCode, count: viewerCount(roomCode) });
    };

    socket.on("room:join", async (payload: { roomCode?: unknown }) => {
      const roomCode = validRoomCode(payload?.roomCode);
      logger.debug(`room:join request from user ${currentUser.id} (${currentUser.username}) for room ${roomCode}, socketId=${socket.id}`);
      if (!roomCode) return;
      if (!allowEvent(socket.id, "join", 6, 10_000)) return;
      const access = await requireRoomAccess(roomCode, currentUser.id);
      if (!access) {
        logger.debug(`room:join DENIED for user ${currentUser.id} - no access`);
        emitRoomError(socket, roomCode, "Accès refusé à cette salle.");
        return;
      }
      socket.join(roomCode);
      logger.debug(`user ${currentUser.id} joined socket room ${roomCode}, rooms now: ${Array.from(socket.rooms).join(", ")}`);
      // Le pseudo d'un invite peut etre renomme par joinRoom (REST) APRES la
      // connexion socket : sans relecture, la presence figerait "Joueur".
      try {
        const { rows: freshRows } = await pool.query<{ username: string | null }>(
          `SELECT username FROM users WHERE id=$1`,
          [currentUser.id]
        );
        const freshName = freshRows[0]?.username ?? currentUser.username ?? null;
        (currentUser as { username?: string | null }).username = freshName;
        lastKnownUsername.set(currentUser.id, freshName);
      } catch { /* pseudo de connexion conserve */ }
      // Clear disconnected flag when player reconnects
      markReconnected(roomCode, currentUser.id);
      // En mode event, l'hote est present-only SAUF s'il a choisi "je joue aussi".
      // host_plays peut etre NULL en base : `=== true` le compte comme « ne joue pas ».
      const roomRules = rulesForStoredMode(access.room.mode);
      const isEventPresenterOnly =
        roomRules.hostIsPresenterOnly(access.room.host_plays === true) && access.room.host_user_id === currentUser.id;
      if (access.isHost) setHostConnected(roomCode, true);
      if (!isEventPresenterOnly) {
        // Pendant une manche, un nouveau venu attend la suivante (T19) ; un
        // joueur deja dans la partie garde sa place et son score.
        const admission = admitToGame(roomCode, {
          userId: currentUser.id,
          username: currentUser.username ?? null,
          avatar: (currentUser as { avatar?: string | null }).avatar ?? null,
        });
        if (admission === "arrived") {
          // Tout le monde le voit arriver ; l'etat diffuse ensuite le range dans `waiting`.
          io.to(roomCode).emit("game:waiting", {
            roomCode,
            userId: currentUser.id,
            username: currentUser.username ?? null,
            serverTimestamp: Date.now(),
          });
          broadcastState(io, roomCode);
        }
      }
      io.to(roomCode).emit("room:presence", {
        type: "joined",
        roomCode,
        user: { id: currentUser.id, username: currentUser.username ?? undefined },
        serverTimestamp: Date.now(),
      });
      // Presence lobby : (re)devient actif, on annule une eventuelle grace de deconnexion.
      roomPresence.upsertMember(
        roomCode,
        currentUser.id,
        currentUser.username ?? null,
        "active",
        (currentUser as { avatar?: string | null }).avatar ?? null
      );
      roomPresence.cancelGrace(roomCode, currentUser.id);
      io.to(roomCode).emit("room:presence", {
        type: "members",
        roomCode,
        members: roomPresence.getMembers(roomCode),
        serverTimestamp: Date.now(),
      });
      // Un joueur revient dans une partie mise en veille faute de joueurs (T22) :
      // elle reprend tout de suite, sans attendre le prochain passage du filet.
      checkIdleGame(io, roomCode);
      sendStateToSocket(roomCode);
      if (roomRules.engine === "streamer" && access.isHost) joinStreamerMedia(roomCode);
      // « 👀 1 spectateur » : le joueur qui arrive (ou revient) sait tout de suite.
      socket.emit(SPECTATORS_EVENT, spectatorCountPayload(io, roomCode));

      setPresence(currentUser.id, { online: true, activity: "playing", context: { type: "room", id: roomCode } });
      broadcastFriendPresence(currentUser.id, currentUser.username ?? null).catch(() => {});
    });

    socket.on("room:leave", async ({ roomCode }: { roomCode: string }) => {
      if (!roomCode) return;
      socket.leave(roomCode);
      const access = await requireRoomAccess(roomCode, currentUser.id);
      if (!access) return;
      // Meme regle que game:leave : partir en pleine partie ne doit pas effacer
      // ses points du podium. Deconnecte pendant le jeu, supprime hors jeu.
      // Un retardataire qui repart ne sera pas promu a la manche suivante.
      dropWaiting(roomCode, currentUser.id);
      const liveRoomState = getRealtimeState(roomCode);
      if (liveRoomState && (liveRoomState.phase === "GUESSING" || liveRoomState.phase === "REVEAL")) {
        markDisconnected(roomCode, currentUser.id);
        if (liveRoomState.hostUserId === currentUser.id) setHostConnected(roomCode, false);
        // Depart volontaire : pas de grace de reconnexion (celle d'une coupure
        // de son ancien socket est levee), la manche est revelee tout de suite
        // si tous les autres ont repondu.
        endReconnectGrace(roomCode, currentUser.id);
        tryEarlyReveal(io, roomCode);
      } else {
        removePlayer(roomCode, currentUser.id);
      }
      io.to(roomCode).emit("room:presence", {
        type: "left",
        roomCode,
        userId: currentUser.id,
        serverTimestamp: Date.now(),
      });
      broadcastState(io, roomCode);
      if (access.isHost && rulesForStoredMode(access.room.mode).engine === "streamer") {
        // « Quitter » de l'hote streamer : podium tout de suite, pas d'attente.
        socket.leave(mediaRoom(roomCode));
        endStreamerGame(io, roomCode);
      }
      if (access.isHost) await relayHostIfNeeded(io, roomCode, currentUser.id);

      setPresence(currentUser.id, { online: true, activity: "idle", context: null });
      broadcastFriendPresence(currentUser.id, currentUser.username ?? null).catch(() => {});
    });

    socket.on(
      "game:answer",
      async (
        payload: {
          roomCode?: unknown;
          guess?: unknown;
          guessTitle?: unknown;
          guessArtist?: unknown;
          sourceUserId?: unknown;
          /** Manche visee par la reponse : protege contre une reponse en retard
              (relance apres coupure) qui serait comptee sur la chanson suivante. */
          round?: unknown;
        },
        // Accuse de reception : sans lui, le client ne sait pas si sa reponse est
        // arrivee (socket.io met ~20s a voir une coupure reseau, la reponse part
        // dans le vide et le joueur reste bloque a 0).
        ack?: (res: { ok: boolean; reason?: string }) => void
      ) => {
        const roomCode = validRoomCode(payload?.roomCode);
        if (!roomCode) {
          ack?.({ ok: false, reason: "invalid_room" });
          return;
        }
        if (!allowEvent(socket.id, "answer", 8, 2_000)) {
          ack?.({ ok: false, reason: "rate_limited" });
          return;
        }
        // Deja repondu cette manche : inutile de refaire tout le chemin
        // (2 requetes DB par emit sinon). On confirme, la reponse est notee.
        const earlyState = getRealtimeState(roomCode);
        if (earlyState?.phase === "GUESSING" && earlyState.players?.[currentUser.id]?.hasAnswered) {
          ack?.({ ok: true });
          return;
        }
        const guess = clampText(payload?.guess, MAX_GUESS_LEN);
        const guessTitle = clampText(payload?.guessTitle, MAX_GUESS_LEN);
        const guessArtist = clampText(payload?.guessArtist, MAX_GUESS_LEN);
        const sourceUserId = toIntOrNull(payload?.sourceUserId);
        logger.debug(`game:answer received from user ${currentUser.id} for room ${roomCode}`, { guess, guessTitle, guessArtist });
        const access = await requireRoomAccess(roomCode, currentUser.id);
        if (!access) {
          logger.debug(`game:answer DENIED - no access for user ${currentUser.id}`);
          emitRoomError(socket, roomCode, "Accès refusé à cette salle.");
          ack?.({ ok: false, reason: "forbidden" });
          return;
        }
        // Ensure this socket is still in the room (may have lost membership on reconnect)
        if (!socket.rooms.has(roomCode)) {
          logger.debug(`game:answer socket ${socket.id} not in room ${roomCode}, re-joining`);
          socket.join(roomCode);
        }
        // If this player was marked disconnected, clear it since they're clearly online
        markReconnected(roomCode, currentUser.id);
        const state = getRealtimeState(roomCode);
        // L'hote presentateur (event sans « je joue aussi ») ne repond pas.
        // Mode inconnu ou absent : regles de friends, l'hote repond.
        const gameMode = getGameMode(roomCode);
        if (state?.hostUserId === currentUser.id && rulesForStoredMode(gameMode).hostIsPresenterOnly(Boolean(state?.hostPlays))) {
          emitRoomError(socket, roomCode, "L'hôte présente seulement sur cette partie.");
          ack?.({ ok: false, reason: "presenter_only" });
          return;
        }
        if (!state) {
          logger.debug(`game:answer DENIED - no game state for room ${roomCode}`);
          emitRoomError(socket, roomCode, "Partie introuvable pour cette salle.");
          ack?.({ ok: false, reason: "no_game" });
          return;
        }
        // Arrive en cours de partie : il regarde la manche en cours (ou son
        // reveal), il joue la suivante. Toujours la meme raison, quelle que soit la phase.
        if (isWaitingPlayer(roomCode, currentUser.id)) {
          ack?.({ ok: false, reason: "waiting" });
          return;
        }
        // Reponse perimee : le client a vise une manche qui n'est plus celle en
        // cours (relance apres coupure reseau). On refuse, sinon elle serait
        // comptee sur la chanson suivante.
        const targetRound = toIntOrNull(payload?.round);
        if (targetRound !== null && targetRound !== state.currentRound) {
          logger.debug(`game:answer STALE (round ${targetRound} vs ${state.currentRound}) user ${currentUser.id}`);
          ack?.({ ok: false, reason: "stale_round" });
          return;
        }
        // Build combined guess for legacy compatibility
        const combinedGuess = guess ?? `${guessTitle ?? ""} ${guessArtist ?? ""}`.trim();
        logger.debug(`game:answer recording answer for user ${currentUser.id}: "${combinedGuess}"`);
        // La manche doit encore etre en cours, sinon recordAnswer jette la reponse
        // en silence (et on confirmait quand meme "c'est note" au joueur).
        if (state.phase !== "GUESSING") {
          logger.debug(`game:answer TOO LATE (phase ${state.phase}) user ${currentUser.id}`);
          ack?.({ ok: false, reason: "round_over" });
          return;
        }
        if (state.paused) {
          ack?.({ ok: false, reason: "paused" });
          return;
        }
        recordAnswer(roomCode, currentUser.id, combinedGuess, sourceUserId, guessTitle, guessArtist);
        // On confirme UNIQUEMENT si la reponse est reellement enregistree.
        const recorded = getRealtimeState(roomCode)?.players?.[currentUser.id]?.hasAnswered === true;
        ack?.({ ok: recorded, reason: recorded ? undefined : "not_recorded" });

        // Check if all answerable players have answered BEFORE broadcasting state,
        // so clients receive a single consistent state update instead of a GUESSING→REVEAL flicker.
        // Un joueur coupe sans reponse depuis moins de 5 s est encore attendu
        // (grace de reconnexion) : la revelation part alors a la fin de sa grace.
        tryEarlyReveal(io, roomCode);
        // Broadcast state AFTER the reveal decision so clients see the final phase.
        broadcastState(io, roomCode);
        // Also send directly to the answering socket as a fallback, in case
        // the socket temporarily lost room membership (brief reconnect).
        const snapshot = gameStateSnapshot(roomCode);
        if (snapshot) {
          socket.emit("game:state", snapshot);
        }
      });

    // « Pret » : depuis T38 il ne fait plus avancer la partie (le serveur
    // enchaine les ecrans, roundPacing.ts). Il sert encore a signaler qu'on est
    // la (markReconnected) et a recuperer l'ecran de fin.
    socket.on("game:ready", async (payload: { roomCode?: unknown }) => {
      const roomCode = validRoomCode(payload?.roomCode);
      if (!roomCode) return;
      if (!allowEvent(socket.id, "ready", 4, 2_000)) return;
      const access = await requireRoomAccess(roomCode, currentUser.id);
      if (!access) {
        emitRoomError(socket, roomCode, "Accès refusé à cette salle.");
        return;
      }
      if (!socket.rooms.has(roomCode)) socket.join(roomCode);
      markReconnected(roomCode, currentUser.id);
      const existing = getRealtimeState(roomCode);
      if (!existing) return;
      // Partie deja finie (l'etat FINISHED reste une minute en memoire) : il
      // recoit juste l'etat, jamais une seconde fin de partie.
      if (existing.phase === "FINISHED") {
        sendStateToSocket(roomCode);
        return;
      }
      markReadyState(roomCode, currentUser.id);
    });

    // « Suivant » (T38) : l'hote passe a l'ecran suivant du reveal sans
    // attendre (reponse -> classement -> manche suivante). `round` et `step`
    // disent ce qu'il voyait : un double clic ne saute pas deux ecrans.
    socket.on("game:next", async (payload: { roomCode?: unknown; round?: unknown; step?: unknown }) => {
      const roomCode = validRoomCode(payload?.roomCode);
      if (!roomCode) return;
      // Large : manche et ecran sont verifies juste apres, un double clic ne saute rien.
      if (!allowEvent(socket.id, "next", 10, 2_000)) return;
      const access = await requireRoomAccess(roomCode, currentUser.id);
      if (!access?.isHost) {
        emitRoomError(socket, roomCode, "Seul l'hôte peut passer à la suite.");
        return;
      }
      const state = getRealtimeState(roomCode);
      if (!state || state.phase !== "REVEAL" || state.paused) return;
      // Manche et ecran obligatoires : un onglet en retard ne saute jamais un ecran.
      if (toIntOrNull(payload?.round) !== state.currentRound) return;
      if (typeof payload?.step !== "string" || payload.step !== state.pacing?.step) return;
      advanceRevealStep(io, roomCode);
    });

    socket.on("game:sync", async (payload: { roomCode?: unknown }) => {
      const roomCode = validRoomCode(payload?.roomCode);
      if (!roomCode) return;
      if (!allowEvent(socket.id, "sync", 4, 5_000)) return;
      // Membres de la salle seulement, comme room:join : sans ce controle, un
      // compte qui connaissait le code rejoignait la room socket d'une partie en
      // cours (reveals avec la reponse, scores), pouvait forcer un reveal ou
      // solder la room (trouve le 05/10/2026). Refus muet : le client repond a
      // room:error par un room:join, inutile pour un non-membre.
      const access = await requireRoomAccess(roomCode, currentUser.id);
      if (!access) {
        logger.debug(`game:sync DENIED for user ${currentUser.id} - no access to ${roomCode}`);
        return;
      }
      const state = getRealtimeState(roomCode);
      if (!state) {
        // Une partie STREAMER vit dans une autre map memoire : si elle est
        // encore la, le backend n'a PAS redemarre, game:sync ne la concerne pas
        // (les clients streamer emettent quand meme game:sync a la reconnexion).
        // Sans ce garde, une simple reconnexion de viewer tuait la partie live.
        const streamerSnapshot = getStreamerSnapshot(roomCode);
        if (streamerSnapshot) {
          if (access.isHost) socket.emit("state:sync", hostStreamerState(streamerSnapshot));
          return;
        }
        // Sinon : backend redemarre en pleine partie, l'etat memoire est perdu
        // et les clients resteraient figes sur l'ecran de jeu pour toujours. On
        // leur signale la perte et on solde la room en base pour que la table
        // puisse relancer une partie proprement.
        try {
          const safeCode = validRoomCode(roomCode);
          if (!safeCode) return;
          // started_at > 15s : evite le faux positif de la fenetre de lancement
          // (la room passe 'in_progress' en base juste AVANT que l'etat memoire
          // soit cree ; un game:sync dans cet interstice ne doit pas tuer la
          // partie qui demarre). Un vrai redemarrage a un started_at ancien.
          const { rows } = await pool.query(
            `SELECT id, status FROM multiplayer_rooms
             WHERE room_code=$1
               AND status='in_progress'
               AND started_at < NOW() - INTERVAL '15 seconds'
             LIMIT 1`,
            [safeCode]
          );
          if (rows[0]) {
            await pool.query(
              `UPDATE multiplayer_rooms
               SET status='finished', completed_at=COALESCE(completed_at, NOW())
               WHERE id=$1 AND status='in_progress'`,
              [rows[0].id]
            );
            io.to(safeCode).emit("game:lost", { roomCode: safeCode });
            socket.emit("game:lost", { roomCode: safeCode });
            logger.info("game_lost_after_restart", { roomCode: safeCode });
          }
        } catch (err) {
          logger.error("game_sync_lost_check_failed", { error: err });
        }
        return;
      }
      // Ensure this socket is still in the room (may have lost membership on reconnect)
      if (!socket.rooms.has(roomCode)) {
        logger.debug(`game:sync socket ${socket.id} not in room ${roomCode}, re-joining`);
        socket.join(roomCode);
      }
      // If the game is stuck in GUESSING with an expired revealAt, trigger reveal now.
      // JAMAIS pendant une pause : revealAt y est fige dans le passe par design,
      // un simple resync de client aurait force le reveal a travers la pause.
      if (!state.paused && state.phase === "GUESSING" && state.timing.revealAt && state.timing.revealAt <= Date.now()) {
        logger.debug(`game:sync forcing reveal for ${roomCode} (revealAt was ${state.timing.revealAt}, now=${Date.now()})`);
        // Meme suite que les autres revelations : reponses de la manche ecrites,
        // filet anti-AFK, minuteur de manche annule (pas de seconde revelation).
        // Avant le 05/10/2026, ce chemin n'ecrivait pas les reponses.
        revealRoundNow(io, roomCode);
      }
      broadcastState(io, roomCode);
      // Also send directly to the requesting socket as a fallback
      const snapshot = gameStateSnapshot(roomCode);
      if (snapshot) {
        socket.emit("game:state", snapshot);
      }
    });

    // T35 : le navigateur n'arrive pas a jouer l'extrait de la manche (lien
    // Deezer expire, 403). Il le redemande une fois par manche : lien neuf
    // diffuse a toute la table si le sien mourait, sinon l'etat a jour pour
    // lui seul (il a pu manquer un lien deja rafraichi). Seulement pour un
    // socket deja dans la salle (room:join a verifie l'acces).
    socket.on("game:preview:refresh", async (payload: { roomCode?: unknown; round?: unknown }) => {
      const roomCode = validRoomCode(payload?.roomCode);
      const round = toIntOrNull(payload?.round);
      if (!roomCode || round === null || !socket.rooms.has(roomCode)) return;
      if (!allowEvent(socket.id, "preview", 3, 10_000)) return;
      const state = getRealtimeState(roomCode);
      if (!state || state.phase !== "GUESSING" || state.currentRound !== round) return;
      await refreshRoundPreviews(io, roomCode);
      const snapshot = gameStateSnapshot(roomCode);
      if (snapshot) socket.emit("game:state", snapshot);
    });

    // Le mouchard du son (T57) : l'appareil qui diffuse dit si l'extrait de la
    // manche tourne. Une ligne de journal, rien en base, jamais de pseudo.
    const audioReportsSeen = new Map<string, number>();
    socket.on("game:audio:report", (payload: { roomCode?: unknown }) => {
      const roomCode = validRoomCode(payload?.roomCode);
      if (!roomCode) return;
      if (!allowEvent(socket.id, "audio", 3, 10_000)) return;
      handleAudioReport(roomCode, payload, {
        userId: currentUser.id,
        socketRooms: socket.rooms,
        userAgent: socket.handshake.headers["user-agent"],
        seen: audioReportsSeen,
        getState: getRealtimeState,
        log: (message, meta) => logger.info(message, meta),
      });
    });

    // Compteur de spectateurs (T18), redemande par le client a l'abonnement.
    // Seulement pour un socket deja dans la salle (room:join a verifie l'acces).
    socket.on("room:spectators:get", (payload: { roomCode?: unknown }) => {
      const roomCode = validRoomCode(payload?.roomCode);
      if (!roomCode || !socket.rooms.has(roomCode)) return;
      if (!allowEvent(socket.id, "spectators", 4, 10_000)) return;
      socket.emit(SPECTATORS_EVENT, spectatorCountPayload(io, roomCode));
    });

    // Chat messages
    socket.on("room:chat", async (payload: { roomCode?: unknown; message?: unknown }) => {
      const roomCode = validRoomCode(payload?.roomCode);
      if (!roomCode) return;
      const text = clampText(payload?.message, MAX_CHAT_LEN);
      if (!text) return;
      if (!allowEvent(socket.id, "chat", 5, 3_000)) return;
      // Only members of the room may broadcast into it.
      const access = await requireRoomAccess(roomCode, currentUser.id);
      if (!access) return;
      io.to(roomCode).emit("room:chat", {
        userId: currentUser.id,
        username: currentUser.username ?? `Joueur ${currentUser.id}`,
        message: text,
        timestamp: Date.now(),
      });
    });

    // ─── Pierre-feuille-ciseaux de lobby (mini-jeu d'attente) ───
    // Tout est broadcaste a la salle : les clients filtrent selon leur userId.
    socket.on("lobby:rps:challenge", async (payload: { roomCode?: unknown; targetUserId?: unknown }) => {
      const roomCode = validRoomCode(payload?.roomCode);
      if (!roomCode) return;
      const targetUserId = toIntOrNull(payload?.targetUserId);
      if (!targetUserId || targetUserId === currentUser.id) return;
      if (!allowEvent(socket.id, "rps", 10, 5_000)) return;
      const access = await requireRoomAccess(roomCode, currentUser.id);
      if (!access) return;
      const match = lobbyRps.createMatch(
        roomCode,
        currentUser.id,
        currentUser.username ?? null,
        targetUserId,
        lastKnownUsername.get(targetUserId) ?? null,
        Date.now()
      );
      io.to(roomCode).emit("lobby:rps:challenge", {
        matchId: match.id,
        fromUserId: match.a,
        fromUsername: match.aName,
        targetUserId: match.b,
      });
    });

    socket.on("lobby:rps:accept", async (payload: { roomCode?: unknown; matchId?: unknown }) => {
      const roomCode = validRoomCode(payload?.roomCode);
      if (!roomCode || typeof payload?.matchId !== "string") return;
      const access = await requireRoomAccess(roomCode, currentUser.id);
      if (!access) return;
      const existing = lobbyRps.getMatch(roomCode, payload.matchId);
      // Seul le joueur defie peut accepter.
      if (!existing || existing.b !== currentUser.id) return;
      const match = lobbyRps.acceptMatch(roomCode, payload.matchId);
      if (!match) return;
      io.to(roomCode).emit("lobby:rps:start", {
        matchId: match.id,
        a: match.a,
        b: match.b,
        aName: match.aName,
        bName: match.bName,
      });
    });

    socket.on("lobby:rps:decline", async (payload: { roomCode?: unknown; matchId?: unknown }) => {
      const roomCode = validRoomCode(payload?.roomCode);
      if (!roomCode || typeof payload?.matchId !== "string") return;
      const access = await requireRoomAccess(roomCode, currentUser.id);
      if (!access) return;
      const existing = lobbyRps.getMatch(roomCode, payload.matchId);
      if (!existing || (existing.b !== currentUser.id && existing.a !== currentUser.id)) return;
      lobbyRps.removeMatch(roomCode, payload.matchId);
      io.to(roomCode).emit("lobby:rps:declined", { matchId: payload.matchId, byUserId: currentUser.id });
    });

    socket.on("lobby:rps:move", async (payload: { roomCode?: unknown; matchId?: unknown; move?: unknown }) => {
      const roomCode = validRoomCode(payload?.roomCode);
      if (!roomCode || typeof payload?.matchId !== "string") return;
      if (!lobbyRps.isValidMove(payload?.move)) return;
      if (!allowEvent(socket.id, "rps", 10, 5_000)) return;
      const access = await requireRoomAccess(roomCode, currentUser.id);
      if (!access) return;
      const res = lobbyRps.recordMove(roomCode, payload.matchId, currentUser.id, payload.move);
      if (!res) return;
      if (!res.done) return;
      const { match } = res;
      const winnerUserId = lobbyRps.resolveWinner(match);
      if (winnerUserId) {
        const winnerName = winnerUserId === match.a ? match.aName : match.bName;
        lobbyRps.bumpWin(roomCode, winnerUserId, winnerName);
      }
      io.to(roomCode).emit("lobby:rps:result", {
        matchId: match.id,
        a: match.a,
        b: match.b,
        aMove: match.moves[match.a],
        bMove: match.moves[match.b],
        winnerUserId,
      });
      io.to(roomCode).emit("lobby:rps:scoreboard", { scoreboard: lobbyRps.getScoreboard(roomCode) });
      lobbyRps.removeMatch(roomCode, match.id);
    });

    // Pause / reprise : reservee a l'hote. Pause = gel des timers serveur ;
    // reprise = decalage des horloges puis re-programmation du timer de la phase.
    socket.on("game:pause", async ({ roomCode }: { roomCode: string }) => {
      if (!roomCode) return;
      const access = await requireRoomAccess(roomCode, currentUser.id);
      if (!access?.isHost) {
        emitRoomError(socket, roomCode, "Seul l'hôte peut mettre en pause.");
        return;
      }
      const state = pauseGame(roomCode);
      if (!state?.paused) return;
      clearRevealTimer(roomCode);
      clearPacingTimer(roomCode);
      clearGraceTimer(roomCode);
      broadcastState(io, roomCode);
    });

    socket.on("game:resume", async ({ roomCode }: { roomCode: string }) => {
      if (!roomCode) return;
      const access = await requireRoomAccess(roomCode, currentUser.id);
      if (!access?.isHost) return;
      const state = resumeGame(roomCode);
      if (!state || state.paused) return;
      // Minuteur de la phase, revelation anticipee si personne n'est a attendre
      // (graces gelees avec le chrono), liens d'extraits rafraichis (T35).
      rescheduleAfterResume(io, roomCode);
      broadcastState(io, roomCode);
    });

    // « Je suis là » (T22) : un joueur note absent revient. Dans la partie, il
    // n'est plus absent et une partie en veille repart ; absent de la partie
    // d'avant, il entre et joue des la manche suivante (comme un retardataire).
    socket.on("game:present", async (payload: { roomCode?: unknown }) => {
      const roomCode = validRoomCode(payload?.roomCode);
      if (!roomCode || !allowEvent(socket.id, "present", 4, 5_000)) return;
      const access = await requireRoomAccess(roomCode, currentUser.id);
      if (!access) {
        emitRoomError(socket, roomCode, "Accès refusé à cette salle.");
        return;
      }
      if (!socket.rooms.has(roomCode)) socket.join(roomCode);
      markReconnected(roomCode, currentUser.id);
      const wasPaused = getRealtimeState(roomCode)?.paused === true;
      if (markPresent(roomCode, currentUser.id) === "back") {
        const admission = admitToGame(roomCode, {
          userId: currentUser.id,
          username: currentUser.username ?? null,
          avatar: (currentUser as { avatar?: string | null }).avatar ?? null,
        });
        if (admission === "arrived") {
          io.to(roomCode).emit("game:waiting", {
            roomCode,
            userId: currentUser.id,
            username: currentUser.username ?? null,
            serverTimestamp: Date.now(),
          });
        }
      }
      if (wasPaused && getRealtimeState(roomCode)?.paused === false) rescheduleAfterResume(io, roomCode);
      broadcastState(io, roomCode);
    });

    socket.on("game:leave", async ({ roomCode }: { roomCode: string }) => {
      if (!roomCode) return;
      socket.leave(roomCode);
      const liveState = getRealtimeState(roomCode);
      if (liveState?.hostUserId === currentUser.id) setHostConnected(roomCode, false);
      dropWaiting(roomCode, currentUser.id);
      // En pleine partie, on ne SUPPRIME pas le joueur : quelqu'un qui part a la
      // manche 8/10 garde ses points au podium final. Marque deconnecte, il sort
      // des compteurs "X/Y" mais reste au classement. Hors partie, on libere le slot.
      if (liveState && (liveState.phase === "GUESSING" || liveState.phase === "REVEAL")) {
        markDisconnected(roomCode, currentUser.id);
        // "Quitter" : pas de grace de reconnexion (celle d'une coupure de son
        // ancien socket est levee), la manche est revelee tout de suite si tous
        // les autres ont repondu.
        endReconnectGrace(roomCode, currentUser.id);
        tryEarlyReveal(io, roomCode);
      } else {
        removePlayer(roomCode, currentUser.id);
      }
      broadcastState(io, roomCode);
    });

    // Mode streamer : reponse de l'hote (duo, solo). Les viewers repondent par
    // leur propre socket (live:guess, streamerSockets.ts).
    socket.on("game:guess", async (payload: { roomCode?: unknown; guess?: unknown; title?: unknown; artist?: unknown }) => {
      const roomCode = validRoomCode(payload?.roomCode);
      if (!roomCode || !allowEvent(socket.id, "streamer_guess", 5, 10_000)) return;
      const title = clampText(payload?.title, MAX_GUESS_LEN) ?? clampText(payload?.guess, MAX_GUESS_LEN);
      const artist = clampText(payload?.artist, MAX_GUESS_LEN);
      if (!title && !artist) return;
      const access = await requireRoomAccess(roomCode, currentUser.id);
      if (!access?.isHost) return;
      if (!getStreamerSnapshot(roomCode)) {
        emitRoomError(socket, roomCode, "Partie streamer introuvable.");
        return;
      }
      handleStreamerGuess(io, roomCode, currentUser.id, { title, artist }, GameMode.STREAMER);
    });

    // Mode streamer : l'hote lance la manche suivante, ou finit la partie.
    const streamerHostAction = (event: "host:start" | "host:end") => async (payload: { roomCode?: unknown }) => {
      const roomCode = validRoomCode(payload?.roomCode);
      if (!roomCode || !allowEvent(socket.id, event, 6, 10_000)) return;
      const access = await requireRoomAccess(roomCode, currentUser.id);
      if (!access || !access.isHost) {
        emitRoomError(socket, roomCode, "Seul l'hôte peut piloter la partie.");
        return;
      }
      if (!getStreamerSnapshot(roomCode)) {
        emitRoomError(socket, roomCode, "Partie streamer introuvable.");
        return;
      }
      if (event === "host:start" && !streamerModeEnabled()) {
        // STREAMER_MODE=off pendant le live : podium, sans ouvrir de manche.
        endStreamerGame(io, roomCode);
        emitRoomError(socket, roomCode, "Le mode streamer vient d'être coupé sur le serveur : la partie s'arrête ici.", "streamer_off");
        return;
      }
      if (event === "host:start") advanceStreamerRound(io, roomCode);
      else endStreamerGame(io, roomCode);
    };
    socket.on("host:start", streamerHostAction("host:start"));
    socket.on("host:end", streamerHostAction("host:end"));

    // « Exclure » un viewer (pseudo offensant, triche) : hote seulement.
    socket.on("host:kick", async (payload: { roomCode?: unknown; viewerId?: unknown }) => {
      const roomCode = validRoomCode(payload?.roomCode);
      const viewerId = typeof payload?.viewerId === "string" && /^[A-Za-z0-9_-]{1,16}$/.test(payload.viewerId) ? payload.viewerId : null;
      if (!roomCode || !viewerId || !allowEvent(socket.id, "host:kick", 20, 10_000)) return;
      const access = await requireRoomAccess(roomCode, currentUser.id);
      if (!access?.isHost || rulesForStoredMode(access.room.mode).engine !== "streamer") return;
      if (kickViewer(io, roomCode, viewerId)) logger.info("streamer_viewer_exclu", { roomCode });
    });

    socket.on("disconnecting", () => {
      // Les rooms « stream:… » du mode streamer ne sont pas des salles.
      const rooms = Array.from(socket.rooms).filter(room => room !== socket.id && !room.startsWith("stream:"));
      for (const roomCode of rooms) {
        // Revenu sur un autre socket avant que celui-ci meure : pas un depart.
        if (hasOtherSocketInRoom(io, roomCode, currentUser.id, socket.id)) continue;
        const state = getRealtimeState(roomCode);
        // L'hote diffuse la musique pour toute la table : les autres doivent
        // savoir qu'il n'est plus la pour prendre le relais sur leur telephone.
        if (state && state.hostUserId === currentUser.id) {
          setHostConnected(roomCode, false);
          // Seul l'hote peut reprendre une pause : s'il disparait pendant une
          // pause, la table resterait gelee pour toujours. On reprend pour lui.
          // Une veille posee par le serveur (T22) n'est pas sa pause : elle a
          // son propre arret. Sa pause a lui, meme doublee d'une veille, est levee.
          if (state.paused && !isPausedByIdle(roomCode)) {
            const resumed = resumeGame(roomCode);
            if (resumed && !resumed.paused) rescheduleAfterResume(io, roomCode);
          }
        }
        if (state && state.phase === "GUESSING") {
          // Deja marque parti : "Quitter" depuis un nouveau socket, l'ancien ne
          // meurt qu'apres. Ce n'est pas une coupure, pas de grace a ouvrir.
          const alreadyLeft = state.players[currentUser.id]?.disconnected === true;
          // Mark the player as disconnected instead of recording an empty answer.
          // This way they are excluded from allAnswerablePlayers() and won't
          // trigger a premature reveal that steals time from other players.
          markDisconnected(roomCode, currentUser.id);
          // Coupure reseau (pas "Quitter") : s'il n'a pas repondu, il a 5 s pour
          // revenir avant une revelation anticipee (grace de reconnexion,
          // DISCONNECT_GRACE_MS). Le minuteur de manche, lui, ne l'attend pas.
          if (!alreadyLeft) startReconnectGrace(roomCode, currentUser.id);
          tryEarlyReveal(io, roomCode);
          broadcastState(io, roomCode);
        } else if (state && state.phase === "REVEAL") {
          // Pendant le reveal : marque parti (compteurs de la salle), sans
          // effet sur le rythme, decide par le serveur.
          markDisconnected(roomCode, currentUser.id);
          broadcastState(io, roomCode);
        } else {
          // Lobby (pas de partie active) : on garde le slot pendant la grace
          // (60s) pour permettre une reconnexion, puis on libere si pas de retour.
          roomPresence.scheduleGrace(roomCode, currentUser.id, () => {
            removePlayer(roomCode, currentUser.id);
            roomPresence.removeMember(roomCode, currentUser.id);
            io.to(roomCode).emit("room:presence", {
              type: "members",
              roomCode,
              members: roomPresence.getMembers(roomCode),
              serverTimestamp: Date.now(),
            });
            broadcastState(io, roomCode);
            // L'hote n'est pas revenu : le salon Discord ne doit pas rester sans hote.
            if (state?.hostUserId === currentUser.id || !state) void relayHostIfNeeded(io, roomCode, currentUser.id);
          });
        }
        roomPresence.setStatus(roomCode, currentUser.id, "disconnected");
        io.to(roomCode).emit("room:presence", {
        type: "members",
        roomCode,
        members: roomPresence.getMembers(roomCode),
        serverTimestamp: Date.now(),
      });

        // Hote streamer coupe (F5, wifi) : la partie l'attend une minute
        // (hostLeft), puis finit. Avant, la moindre coupure tuait le live.
        const streamerState = getStreamerSnapshot(roomCode);
        if (streamerState && streamerState.hostUserId === currentUser.id) hostLeft(io, roomCode);
      }
    });

    const tick = setInterval(() => {
      socket.emit("server:tick", { serverTimestamp: Date.now() });
    }, 5000);
    // A heartbeat must never keep the process alive on its own.
    tick.unref?.();

    socket.on("disconnect", () => {
      clearInterval(tick);
      const before = getPresence(currentUser.id);
      const state = unregisterSocket(currentUser.id, socket.id);
      const contextChanged =
        before.context?.id !== state.context?.id || before.context?.type !== state.context?.type || before.roomCode !== state.roomCode;
      const stateChanged =
        before.status !== state.status ||
        before.online !== state.online ||
        before.activity !== state.activity;
      if (stateChanged || contextChanged) {
        broadcastFriendPresence(currentUser.id, currentUser.username ?? null).catch(() => {});
      }
    });

    // Always publish the current server time to help clients sync timers
  });
}
