/**
 * T27 : relancer une partie dans la meme salle, contre une vraie base de test.
 *
 * Vu en vrai le 06/11 (salle 9SXZ6U) : la partie 777, relancee 3 s apres la
 * fin de la 776, a cree ses 10 manches puis n'a jamais bouge ; la salle et la
 * partie sont restees « in_progress » en base. Ce qui est verifie ici :
 * - une relance dans la seconde qui suit le game over part, et l'ecriture de
 *   fin de l'ancienne partie ne fait pas passer la salle « finie » ;
 * - une relance par-dessus une partie qui ne tourne plus la close en base ;
 * - un lancement qui casse apres la creation des manches ne laisse rien
 *   « in_progress » : salle en attente, partie close, et on peut relancer.
 *
 * Deezer n'est jamais appele (extraits simules, comme room-rounds-topup).
 * Base : TEST_DATABASE_URL (voir tests/testDatabase.ts), jamais la prod.
 */
jest.mock("../../src/utils/logger", () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));
jest.mock("../../src/utils/session", () => ({
  ...jest.requireActual("../../src/utils/session"),
  getSessionContext: jest.fn(),
}));
jest.mock("../../src/services/deezerPreviewService", () => {
  const lookup = async (title: string) =>
    title.includes("jouable") ? { preview: `https://extraits.test/${encodeURIComponent(title)}.mp3` } : null;
  return {
    deezerPreviewService: {
      searchTrack: lookup,
      resolvePreview: (query: { title: string }) => lookup(query.title),
      resolvePreviewOutcome: async (query: { title: string }, hooks?: { onStart?: () => void }) => {
        hooks?.onStart?.();
        const track = await lookup(query.title);
        return track ? { status: "found", track } : { status: "none" };
      },
    },
  };
});
jest.mock("axios", () => ({ __esModule: true, default: { get: jest.fn(async () => ({ data: {} })) } }));

import http from "http";
import crypto from "crypto";
import type { Request, Response } from "express";
import type { Server } from "socket.io";
import { resolveTestDatabaseUrl } from "../testDatabase";
import { pool } from "../../src/config/db";
import { initSocket } from "../../src/socket";
import { getSessionContext } from "../../src/utils/session";
import { ensureLinksSchema } from "../../src/controllers/linksController";
import { ensureUserTracksSchema, linkTrackToUser } from "../../src/services/userTracks";
import { roomsController, stopIdleGame } from "../../src/controllers/roomsController";
import { gamesController } from "../../src/controllers/gamesController";
import { heardTonight } from "../../src/services/roundOrder";
import { EMPTY_PAUSE_MS, IDLE_STOP_MS, clearGame, forgetRoomAbsence, getGameState, idleCheck, markPresent, recordAnswer } from "../../src/services/realtimeGame";
import * as orchestrator from "../../src/services/realtimeOrchestrator";
import { firstRoundPrerollMs } from "../../src/services/roundPacing";

resolveTestDatabaseUrl(process.env.TEST_DATABASE_URL);
jest.setTimeout(30000);

const RUN = crypto.randomUUID().slice(0, 8);

type Envelope = { success: boolean; data: Record<string, unknown> | null; error: { code: string; message?: string } | null };
type Reply = { status: number; body: Envelope };

async function call(
  handler: (req: Request, res: Response) => Promise<void>,
  userId: number,
  req: { body?: unknown; params?: Record<string, string> } = {},
): Promise<Reply> {
  (getSessionContext as jest.Mock).mockResolvedValue({
    user: { id: userId, provider: "guest", provider_id: `invite-${userId}`, username: `joueur${userId}` },
    connection: null,
    sessionToken: null,
  });
  const reply: Reply = { status: 200, body: { success: false, data: null, error: null } };
  const res = {
    status(code: number) { reply.status = code; return res; },
    json(body: Envelope) { reply.body = body; return res; },
    setHeader() { return res; },
    cookie() { return res; },
    clearCookie() { return res; },
  };
  await handler({ body: req.body ?? {}, params: req.params ?? {}, query: {}, headers: {}, session: {} } as unknown as Request, res as unknown as Response);
  return reply;
}

async function newGuest(name: string): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO users (provider, provider_id, username) VALUES ('guest', $1, $2) RETURNING id`,
    [crypto.randomUUID(), `${name}_${RUN}`],
  );
  return rows[0].id;
}

let seq = 0;
async function giveLibrary(userId: number, total: number): Promise<void> {
  for (let i = 0; i < total; i++) {
    seq += 1;
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO audio_sources (provider, external_id, title, artist, audio_url, metadata)
       VALUES ('deezer', $1, $2, 'Artiste', NULL, '{}') RETURNING id`,
      [`relance-${RUN}-${seq}`, `Titre jouable relance ${RUN} ${seq}`],
    );
    await linkTrackToUser(userId, rows[0].id, null);
  }
}

const rooms: string[] = [];

async function newRoom(players: number[]): Promise<string> {
  const code = crypto.randomUUID().replace(/[^A-Z0-9]/gi, "").slice(0, 6).toUpperCase();
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO multiplayer_rooms (room_code, host_user_id, status, max_players, question_count, mode)
     VALUES ($1, $2, 'waiting', 10, 3, 'friends') RETURNING id`,
    [code, players[0]],
  );
  for (const userId of players) {
    await pool.query(`INSERT INTO room_participants (room_id, user_id) VALUES ($1, $2)`, [rows[0].id, userId]);
  }
  rooms.push(code);
  return code;
}

const start = (code: string, hostId: number) => call(roomsController.startGame, hostId, { params: { code } });

async function room(code: string): Promise<{ status: string; session_id: number | null }> {
  const { rows } = await pool.query(`SELECT status, session_id FROM multiplayer_rooms WHERE room_code = $1`, [code]);
  return rows[0];
}

async function sessionState(id: number): Promise<string> {
  const { rows } = await pool.query<{ state: string }>(`SELECT state FROM game_sessions WHERE id = $1`, [id]);
  return rows[0]?.state;
}

/** Joue la partie jusqu'au game over, comme le font les minuteurs. */
function playToTheEnd(io: Server, code: string): void {
  for (let guard = 0; guard < 10 && getGameState(code)?.phase !== "FINISHED"; guard++) {
    orchestrator.revealRoundNow(io, code);
    orchestrator.startRoundAndBroadcast(io, code);
  }
  expect(getGameState(code)?.phase).toBe("FINISHED");
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

let io: Server;
let hote: number;
let invite: number;

beforeAll(async () => {
  io = initSocket(http.createServer(), ["*"]);
  await ensureLinksSchema();
  await ensureUserTracksSchema();
  hote = await newGuest("relance_hote");
  invite = await newGuest("relance_invite");
  await giveLibrary(hote, 30);
});

afterEach(() => {
  jest.restoreAllMocks();
  for (const code of rooms.splice(0)) {
    orchestrator.clearRevealTimer(code);
    orchestrator.clearPacingTimer(code);
    orchestrator.clearGraceTimer(code);
    clearGame(code);
  }
});

afterAll(async () => {
  await pool.end();
});

describe("relancer dans la meme salle (T27)", () => {
  it("juste apres le game over : la revanche part et la salle reste « en cours »", async () => {
    const code = await newRoom([hote, invite]);
    expect((await start(code, hote)).status).toBe(200);
    const first = (await room(code)).session_id!;
    playToTheEnd(io, code);

    // Relance immediate, pendant que la fin de la premiere s'ecrit en base.
    const relaunch = await start(code, hote);
    expect(relaunch.status).toBe(200);
    const state = getGameState(code);
    expect(state?.phase).toBe("GUESSING");
    expect(state?.currentRound).toBe(1);
    expect(state?.timing.revealAt).toBeTruthy();

    await sleep(500); // l'ecriture de fin de la premiere partie est passee
    const after = await room(code);
    expect(after.status).toBe("in_progress");
    expect(after.session_id).not.toBe(first);
    expect(await sessionState(first)).toBe("finished");
    expect(await sessionState(after.session_id!)).toBe("in_progress");
  });

  it("par-dessus une partie qui ne tourne plus : elle est close en base", async () => {
    const code = await newRoom([hote, invite]);
    expect((await start(code, hote)).status).toBe(200);
    const stuck = (await room(code)).session_id!;
    // La partie disparait de la memoire (redemarrage, plantage) : la base
    // dit encore « in_progress ».
    orchestrator.clearRevealTimer(code);
    clearGame(code);

    const relaunch = await start(code, hote);
    expect(relaunch.status).toBe(200);
    expect(await sessionState(stuck)).toBe("abandoned");
    expect((await room(code)).session_id).not.toBe(stuck);
  });

  it("un lancement qui casse apres la creation des manches ne laisse rien « en cours »", async () => {
    const code = await newRoom([hote, invite]);
    jest.spyOn(orchestrator, "startRoundAndBroadcast").mockImplementationOnce(() => {
      throw new Error("panne simulee");
    });

    const failed = await start(code, hote);
    expect(failed.status).toBe(500);
    expect(failed.body.error?.code).toBe("start_failed");
    const { rows } = await pool.query<{ id: number; state: string }>(
      `SELECT id, state FROM game_sessions WHERE room_code = $1`,
      [code],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].state).toBe("abandoned");
    expect(await room(code)).toEqual({ status: "waiting", session_id: null });
    expect(getGameState(code)).toBeUndefined();

    // L'hote relance sans recreer de salle.
    const retry = await start(code, hote);
    expect(retry.status).toBe(200);
    expect(getGameState(code)?.phase).toBe("GUESSING");
    expect((await room(code)).status).toBe("in_progress");
  });
});

describe("explication autour d'une table : 1re partie de la salle seulement (24/11)", () => {
  async function setMode(code: string, mode: string): Promise<void> {
    // L'hote joue aussi : deux joueurs suffisent pour lancer.
    await pool.query(`UPDATE multiplayer_rooms SET mode = $2, host_plays = TRUE WHERE room_code = $1`, [code, mode]);
  }

  /** Lance, et rend l'attente avant la manche 1 telle que le controleur l'a posee. */
  async function launch(code: string): Promise<{ preroll: number; tableIntro: boolean | undefined }> {
    const before = Date.now();
    expect((await start(code, hote)).status).toBe(200);
    const after = Date.now();
    const state = getGameState(code)!;
    const startAt = state.timing.startAt!;
    const preroll = [firstRoundPrerollMs(true), firstRoundPrerollMs(false)].find(p => startAt >= before + p && startAt <= after + p);
    expect(preroll).toBeDefined();
    return { preroll: preroll!, tableIntro: state.tableIntro };
  }

  it("1re partie : explication (10 s), revanche dans la meme salle : 3-2-1 seul", async () => {
    const code = await newRoom([hote, invite]);
    await setMode(code, "event");
    expect(await launch(code)).toEqual({ preroll: firstRoundPrerollMs(true), tableIntro: true });
    playToTheEnd(io, code);
    expect(await launch(code)).toEqual({ preroll: firstRoundPrerollMs(false), tableIntro: false });
  });

  it("revanche apres un redemarrage (partie oubliee en memoire) : toujours sans explication", async () => {
    const code = await newRoom([hote, invite]);
    await setMode(code, "event");
    expect((await launch(code)).tableIntro).toBe(true);
    orchestrator.clearRevealTimer(code);
    clearGame(code);
    expect(await launch(code)).toEqual({ preroll: firstRoundPrerollMs(false), tableIntro: false });
  });

  it("une ancienne salle au meme code ne compte pas : explication", async () => {
    const code = await newRoom([hote, invite]);
    await setMode(code, "event");
    await pool.query(
      `INSERT INTO game_sessions (host_user_id, mode, total_rounds, state, room_code, started_at)
       VALUES ($1, 'event', 3, 'finished', $2, NOW() - INTERVAL '2 days')`,
      [hote, code],
    );
    expect(await launch(code)).toEqual({ preroll: firstRoundPrerollMs(true), tableIntro: true });
  });

  it("entre amis : jamais d'explication", async () => {
    const code = await newRoom([hote, invite]);
    expect(await launch(code)).toEqual({ preroll: firstRoundPrerollMs(false), tableIntro: false });
  });
});

// T63 : le fournisseur note sur la partie vient des regles du mode
// (sessionProvider). Autour d'une table, les bibliotheques sont melangees.
describe("fournisseur note sur la partie (T63)", () => {
  async function sessionProvider(code: string): Promise<string | null> {
    const { rows } = await pool.query<{ source_provider: string | null }>(
      `SELECT s.source_provider FROM game_sessions s JOIN multiplayer_rooms m ON m.session_id = s.id WHERE m.room_code = $1`,
      [code],
    );
    return rows[0]?.source_provider ?? null;
  }

  it.each([
    ["friends", "deezer", "deezer"],
    ["event", "deezer", "any"],
    ["event", "guest", "guest"],
  ])("%s, hote %s : %s", async (mode, provider, expected) => {
    const code = await newRoom([hote, invite]);
    // L'hote joue aussi : deux joueurs suffisent pour lancer autour d'une table.
    await pool.query(`UPDATE multiplayer_rooms SET mode = $2, host_plays = TRUE WHERE room_code = $1`, [code, mode]);
    const reply = await call(roomsController.startGame, hote, { params: { code }, body: { provider } });
    expect(reply.status).toBe(200);
    expect(await sessionProvider(code)).toBe(expected);
  });
});

describe("revenir a la salle apres une partie (T40)", () => {
  const backToLobby = (code: string, userId: number, body?: unknown) => call(roomsController.backToLobby, userId, { params: { code }, body });

  it("fin, retour salle, relance : meme code, memes joueurs, reglages gardes", async () => {
    const code = await newRoom([hote, invite]);
    expect((await start(code, hote)).status).toBe(200);
    const first = (await room(code)).session_id!;
    playToTheEnd(io, code);
    await sleep(300); // l'ecriture de fin de partie est passee

    const emit = jest.fn();
    jest.spyOn(io, "to").mockReturnValue({ emit } as unknown as ReturnType<Server["to"]>);
    const back = await backToLobby(code, hote);
    expect(back.status).toBe(200);
    expect(emit).toHaveBeenCalledWith("room:lobby", { roomCode: code });
    jest.restoreAllMocks();

    expect(await room(code)).toEqual({ status: "waiting", session_id: null });
    expect(getGameState(code)).toBeUndefined();
    expect(await sessionState(first)).toBe("finished");
    const { rows } = await pool.query(
      `SELECT r.question_count, r.completed_at > NOW() - INTERVAL '1 minute' AS recent,
              (SELECT count(*)::int FROM room_participants p WHERE p.room_id = r.id) AS players
       FROM multiplayer_rooms r WHERE r.room_code = $1`,
      [code],
    );
    // completed_at recent : le menage des salles en attente la laisse tranquille.
    expect(rows[0]).toEqual({ question_count: 3, recent: true, players: 2 });

    // Un deuxieme clic ne casse rien.
    expect((await backToLobby(code, hote)).status).toBe(200);

    const relaunch = await start(code, hote);
    expect(relaunch.status).toBe(200);
    expect(getGameState(code)?.phase).toBe("GUESSING");
    expect((await room(code)).status).toBe("in_progress");
  });

  it("seul l'hote ramene tout le monde, et jamais pendant une partie", async () => {
    const code = await newRoom([hote, invite]);
    expect((await start(code, hote)).status).toBe(200);
    expect((await backToLobby(code, hote)).status).toBe(409);
    playToTheEnd(io, code);
    expect((await backToLobby(code, invite)).status).toBe(403);
    expect(getGameState(code)?.phase).toBe("FINISHED");
  });
});

describe("arreter la partie en cours (T42)", () => {
  const stop = (code: string, userId: number) => call(roomsController.backToLobby, userId, { params: { code }, body: { stop: true } });

  async function totalGames(userId: number): Promise<number> {
    const { rows } = await pool.query<{ total_games: number }>(`SELECT total_games FROM user_stats WHERE user_id = $1`, [userId]);
    return rows[0]?.total_games ?? 0;
  }

  async function sessionRow(id: number): Promise<{ state: string; current_round: number }> {
    const { rows } = await pool.query(`SELECT state, current_round FROM game_sessions WHERE id = $1`, [id]);
    return rows[0];
  }

  it("30 s pour repondre quand l'hote n'a rien regle", async () => {
    const code = await newRoom([hote, invite]);
    expect((await start(code, hote)).status).toBe(200);
    expect(getGameState(code)?.config.roundDurationMs).toBe(30_000);
  });

  it("arret par l'hote, retour salle, relance : meme salle, reglages gardes, partie interrompue", async () => {
    // Joueurs neufs : le « deja entendu ce soir » ne voit que cette partie.
    const hote = await newGuest("arret_hote");
    const invite = await newGuest("arret_invite");
    await giveLibrary(hote, 9);
    const code = await newRoom([hote, invite]);
    expect((await call(roomsController.updateConfig, hote, { params: { code }, body: { roundSeconds: 15 } })).status).toBe(200);
    expect((await start(code, hote)).status).toBe(200);
    const first = (await room(code)).session_id!;
    // Manche 1 revelee, manche 2 en jeu : c'est la qu'on arrete.
    orchestrator.revealRoundNow(io, code);
    orchestrator.startRoundAndBroadcast(io, code);
    expect(getGameState(code)?.currentRound).toBe(2);
    expect(getGameState(code)?.phase).toBe("GUESSING");
    const gamesBefore = await totalGames(invite);

    const emit = jest.fn();
    jest.spyOn(io, "to").mockReturnValue({ emit } as unknown as ReturnType<Server["to"]>);
    const stopped = await stop(code, hote);
    expect(stopped.status).toBe(200);
    expect(emit).toHaveBeenCalledWith("room:lobby", { roomCode: code });
    // Rien de la manche en cours ne part : seul le retour a la salle est diffuse.
    expect(emit.mock.calls.map(c => c[0])).toEqual(["room:lobby"]);
    jest.restoreAllMocks();

    expect(getGameState(code)).toBeUndefined();
    expect(await room(code)).toEqual({ status: "waiting", session_id: null });
    // Interrompue : pas de podium ni de stats de fin, seule la manche revelee compte.
    expect(await sessionRow(first)).toEqual({ state: "abandoned", current_round: 1 });
    await sleep(200);
    expect(await totalGames(invite)).toBe(gamesBefore);

    // Historique : la manche 2 (jamais revelee) ne sort pas, et elle n'est pas
    // « deja entendue » : elle peut revenir a la relance.
    const history = await call(gamesController.history, invite);
    const entry = (history.body.data?.games as Array<{ id: number; state: string; tracks: unknown[] }>).find(g => g.id === first);
    expect(entry?.state).toBe("abandoned");
    expect(entry?.tracks).toHaveLength(1);
    const { rows: rounds } = await pool.query<{ round_index: number; key: string }>(
      `SELECT gr.round_index, COALESCE(s.external_id, s.id::text) AS key
       FROM game_rounds gr JOIN audio_sources s ON s.id = gr.audio_source_id WHERE gr.session_id = $1`,
      [first],
    );
    const heard = new Set(await heardTonight([invite]));
    expect(heard.has(rounds.find(r => r.round_index === 1)!.key)).toBe(true);
    expect(heard.has(rounds.find(r => r.round_index === 2)!.key)).toBe(false);

    const relaunch = await start(code, hote);
    expect(relaunch.status).toBe(200);
    const fresh = getGameState(code);
    expect(fresh?.phase).toBe("GUESSING");
    expect(fresh?.currentRound).toBe(1);
    expect(fresh?.config.roundDurationMs).toBe(15_000);
    const after = await room(code);
    expect(after.status).toBe("in_progress");
    expect(after.session_id).not.toBe(first);
  });

  it("refuse pour un joueur qui n'est pas l'hote, la partie continue", async () => {
    const code = await newRoom([hote, invite]);
    expect((await start(code, hote)).status).toBe(200);
    const refused = await stop(code, invite);
    expect(refused.status).toBe(403);
    expect(getGameState(code)?.phase).toBe("GUESSING");
    expect((await room(code)).status).toBe("in_progress");
  });
});

describe("parties fantomes et joueurs absents (T22)", () => {
  async function sessionRow(id: number): Promise<{ state: string; current_round: number }> {
    const { rows } = await pool.query(`SELECT state, current_round FROM game_sessions WHERE id = $1`, [id]);
    return rows[0];
  }

  async function totalGames(userId: number): Promise<number> {
    const { rows } = await pool.query<{ total_games: number }>(`SELECT total_games FROM user_stats WHERE user_id = $1`, [userId]);
    return rows[0]?.total_games ?? 0;
  }

  async function participants(sessionId: number): Promise<number[]> {
    const { rows } = await pool.query<{ user_id: number }>(
      `SELECT user_id FROM game_participants WHERE session_id = $1 ORDER BY user_id`,
      [sessionId],
    );
    return rows.map(r => r.user_id);
  }

  /** Une manche ou seuls `answering` repondent, puis la suivante (comme les minuteurs). */
  function playRound(code: string, answering: number[]): void {
    for (const id of answering) recordAnswer(code, id, "une reponse");
    orchestrator.revealRoundNow(io, code);
    orchestrator.startRoundAndBroadcast(io, code);
  }

  /** Plus personne depuis assez longtemps : veille posee, heure d'arret deja passee. */
  function idleLongEnough(code: string): void {
    const t0 = Date.now() - EMPTY_PAUSE_MS - IDLE_STOP_MS - 1_000;
    idleCheck(code, () => false, t0);
    expect(idleCheck(code, () => false, t0 + EMPTY_PAUSE_MS)).toBe("pause");
  }

  it("tout le monde part : la partie s'arrete toute seule, comme « Arrêter la partie »", async () => {
    const code = await newRoom([hote, invite]);
    expect((await start(code, hote)).status).toBe(200);
    const first = (await room(code)).session_id!;
    playRound(code, [hote, invite]);
    expect(getGameState(code)?.currentRound).toBe(2);
    const gamesBefore = await totalGames(invite);
    idleLongEnough(code);

    const emit = jest.fn();
    jest.spyOn(io, "to").mockReturnValue({ emit } as unknown as ReturnType<Server["to"]>);
    expect(await stopIdleGame(code, getGameState(code)!)).toBe(true);
    expect(emit.mock.calls).toEqual([["room:lobby", { roomCode: code, reason: "idle" }]]);
    jest.restoreAllMocks();

    expect(getGameState(code)).toBeUndefined();
    expect(await room(code)).toEqual({ status: "waiting", session_id: null });
    // Meme fin que l'arret par l'hote (T42) : interrompue, seule la manche revelee compte.
    expect(await sessionRow(first)).toEqual({ state: "abandoned", current_round: 1 });
    await sleep(200);
    expect(await totalGames(invite)).toBe(gamesBefore);
    // L'hote relance dans la meme salle.
    expect((await start(code, hote)).status).toBe(200);
    expect(getGameState(code)?.currentRound).toBe(1);
  });

  it("un joueur revenu juste avant l'arret : la partie continue", async () => {
    const code = await newRoom([hote, invite]);
    expect((await start(code, hote)).status).toBe(200);
    idleLongEnough(code);
    const state = getGameState(code)!;
    // Il revient entre la decision du filet et le verrou de la salle.
    expect(idleCheck(code, () => true)).toBe("resume");
    expect(await stopIdleGame(code, state)).toBe(false);
    expect(getGameState(code)?.phase).toBe("GUESSING");
    expect((await room(code)).status).toBe("in_progress");
  });

  it("n'arrete jamais une revanche lancee entre-temps", async () => {
    const code = await newRoom([hote, invite]);
    expect((await start(code, hote)).status).toBe(200);
    const old = getGameState(code)!;
    playToTheEnd(io, code);
    expect((await start(code, hote)).status).toBe(200);
    expect(await stopIdleGame(code, old)).toBe(false);
    expect(getGameState(code)?.phase).toBe("GUESSING");
    expect((await room(code)).status).toBe("in_progress");
  });

  it("un joueur qui n'a rien repondu : pas de ligne a 0 point ni de partie dans ses stats, et Rejouer le laisse de cote", async () => {
    const hote = await newGuest("absent_hote");
    const invite = await newGuest("absent_invite");
    const parti = await newGuest("absent_parti");
    await giveLibrary(hote, 12);
    const code = await newRoom([hote, invite, parti]);
    try {
      expect((await start(code, hote)).status).toBe(200);
      const first = (await room(code)).session_id!;
      expect(await participants(first)).toEqual([hote, invite, parti].sort((a, b) => a - b));
      for (let r = 0; r < 3; r++) playRound(code, [hote, invite]);
      const finished = getGameState(code)!;
      expect(finished.phase).toBe("FINISHED");
      // Au classement de fin, marque absent.
      expect(finished.players[parti].absent).toBe(true);
      expect(finished.players[parti].score).toBe(0);

      for (let i = 0; i < 20 && (await sessionState(first)) !== "finished"; i++) await sleep(100);
      expect(await sessionState(first)).toBe("finished");
      expect(await participants(first)).toEqual([hote, invite].sort((a, b) => a - b));
      expect(await totalGames(parti)).toBe(0);
      expect(await totalGames(invite)).toBe(1);

      // Rejouer : la nouvelle partie part sans lui.
      expect((await start(code, hote)).status).toBe(200);
      const second = (await room(code)).session_id!;
      const replay = getGameState(code)!;
      expect(Object.keys(replay.players).map(Number).sort((a, b) => a - b)).toEqual([hote, invite].sort((a, b) => a - b));
      expect(replay.absentees?.map(a => a.userId)).toEqual([parti]);
      expect(await participants(second)).toEqual([hote, invite].sort((a, b) => a - b));

      // Il touche « Je reviens » : il joue des la manche suivante.
      expect(markPresent(code, parti)).toBe("back");
      expect(getGameState(code)!.absentees).toEqual([]);
    } finally {
      forgetRoomAbsence(code, [parti]);
    }
  });

  it("a deux, Rejouer reprend l'absent : sans lui, il n'y aurait plus de partie", async () => {
    const code = await newRoom([hote, invite]);
    expect((await start(code, hote)).status).toBe(200);
    for (let r = 0; r < 3; r++) playRound(code, [hote]);
    expect(getGameState(code)!.players[invite].absent).toBe(true);
    const replay = await start(code, hote);
    expect(replay.status).toBe(200);
    const state = getGameState(code)!;
    expect(state.players[invite]).toBeDefined();
    expect(state.players[invite].absent).toBeFalsy();
    expect(state.absentees).toEqual([]);
  });
});
