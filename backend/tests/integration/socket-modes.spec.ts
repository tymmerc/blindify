/**
 * socketHandlers lit le mode de la salle en base (T63, PR 3) : ce que chaque
 * mode change sur le vrai serveur socket.io.
 *
 * - room:join : l'hote presentateur (autour d'une table, sans « Je joue aussi »)
 *   ne prend pas de place dans la partie ; host_plays NULL compte comme « ne
 *   joue pas ». Entre amis, en streamer, ou avec un mode inconnu, il en prend une.
 * - room:join : seul l'hote d'une salle streamer rejoint le canal de l'extrait.
 * - room:leave : l'hote streamer qui part donne le podium tout de suite.
 * - game:answer : l'hote presentateur ne repond pas (presenter_only) ; il
 *   repond s'il joue aussi, entre amis, ou avec un mode inconnu ou absent.
 * - host:kick : n'exclut un viewer que dans une salle streamer.
 *
 * Un mode inconnu ou NULL en base (colonne sans CHECK) se joue comme friends.
 * Si un handler passait ce mode a modeRules, son erreur ne serait attrapee par
 * personne : jest la signale et la suite echoue.
 *
 * Requires Postgres (blindz_test) reachable. See tests/setup.ts.
 */
import { io as ClientIO, type Socket as ClientSocket } from "socket.io-client";
import {
  startTestServer,
  seedUsers,
  seedRoom,
  connectClient,
  joinRoom,
  cleanupGame,
  cleanupUsers,
  closePool,
  pool,
  waitFor,
  makeTracks,
  type TestServer,
  type TestUser,
  type GameClient,
} from "./helpers/socket-test-harness";
import { bootstrapGameState, getGameState } from "../../src/services/realtimeGame";
import { startRoundAndBroadcast } from "../../src/services/realtimeOrchestrator";
import { initStreamerGame } from "../../src/services/streamerOrchestrator";
import { clearStreamerGame, getStreamerState } from "../../src/services/streamerGame";
import { mediaRoom } from "../../src/services/streamerChannels";
import { resetStreamerAttemptsForTests } from "../../src/services/streamerSockets";
import type { StreamerRound } from "../../src/types/streamer";

jest.setTimeout(30000);

type StoredMode = string | null;

let server: TestServer;
let users: TestUser[] = [];
let roomCode = "";
const clients: GameClient[] = [];
const opened: ClientSocket[] = [];

beforeAll(async () => {
  process.env.OVERLAY_SECRET = "s".repeat(48);
  server = await startTestServer();
});

afterAll(async () => {
  delete process.env.OVERLAY_SECRET;
  await server.close();
  await closePool();
});

beforeEach(async () => {
  resetStreamerAttemptsForTests();
  users = await seedUsers(3, "SM");
  roomCode = await seedRoom(users, "in_progress");
});

afterEach(async () => {
  for (const c of clients.splice(0)) c.socket.close();
  for (const s of opened.splice(0)) s.close();
  cleanupGame(roomCode);
  clearStreamerGame(roomCode);
  await cleanupUsers(users);
});

async function setRoom(mode: StoredMode, hostPlays: boolean | null = false): Promise<void> {
  await pool.query(`UPDATE multiplayer_rooms SET mode=$2, host_plays=$3 WHERE room_code=$1`, [roomCode, mode, hostPlays]);
}

async function connect(user: TestUser): Promise<GameClient> {
  const c = await connectClient(server.port, user);
  clients.push(c);
  return c;
}

/** room:join, puis attend la fin du handler (« 👀 spectateurs » part apres tout le reste). */
async function joinAndSettle(c: GameClient): Promise<{ events: string[] }> {
  const events: string[] = [];
  c.socket.onAny((event: string) => events.push(event));
  c.socket.emit("room:join", { roomCode });
  await waitFor(() => events.includes("room:spectators"), 4000, `room:join de ${c.user.username}`);
  return { events };
}

/** Une manche en cours, sans l'hote parmi les joueurs (par defaut, les deux autres). */
function startRoundWithoutHost(players: TestUser[] = users.slice(1)): void {
  bootstrapGameState({
    roomCode,
    hostUserId: users[0].id,
    tracks: makeTracks(2),
    participants: players.map(u => ({ userId: u.id, username: u.username, avatar: null })),
    mode: "friends",
    config: { roundDurationMs: 8000, autoAdvance: false },
  });
  startRoundAndBroadcast(server.io, roomCode);
}

const waitingIds = () => (getGameState(roomCode)?.waiting ?? []).map(w => w.userId);

function streamerRounds(hostId: number): StreamerRound[] {
  return [{
    round: 1,
    trackId: "deezer-1",
    audioSourceId: "src-1",
    title: "Titre",
    artist: "Artiste",
    album: "Album",
    previewUrl: "https://extraits.test/1.mp3",
    albumCover: null,
    metadata: { owner_user_id: hostId },
    trackSource: "streamer",
  }];
}

describe("room:join : l'hote presentateur ne prend pas de place dans la partie", () => {
  it.each<[string, StoredMode, boolean | null, boolean]>([
    ["autour d'une table, host_plays false", "event", false, false],
    ["autour d'une table, host_plays NULL", "event", null, false],
    ["autour d'une table, host_plays true", "event", true, true],
    ["entre amis", "friends", false, true],
    ["streamer", "streamer", false, true],
    ["mode inconnu en base", "inconnu", false, true],
    ["mode NULL en base", null, false, true],
  ])("%s", async (_label, mode, hostPlays, admitted) => {
    await setRoom(mode, hostPlays);
    startRoundWithoutHost();
    const host = await connect(users[0]);
    await joinAndSettle(host);
    expect(waitingIds().includes(users[0].id)).toBe(admitted);
    expect(getGameState(roomCode)?.players[users[0].id]).toBeUndefined();
  });

  it("autour d'une table sans « Je joue aussi », un joueur qui n'est pas l'hote prend sa place", async () => {
    await setRoom("event", false);
    startRoundWithoutHost([users[1]]);
    await joinAndSettle(await connect(users[0]));
    await joinAndSettle(await connect(users[2]));
    expect(waitingIds()).toEqual([users[2].id]);
  });
});

describe("room:join : seul l'hote streamer rejoint le canal de l'extrait", () => {
  const inMedia = (c: GameClient) => Boolean(server.io.sockets.adapter.rooms.get(mediaRoom(roomCode))?.has(c.socket.id!));

  it.each<[string, StoredMode, boolean]>([
    ["streamer", "streamer", true],
    ["entre amis", "friends", false],
    ["autour d'une table", "event", false],
    ["mode inconnu en base", "inconnu", false],
    ["mode NULL en base", null, false],
  ])("hote, %s", async (_label, mode, joined) => {
    await setRoom(mode);
    const host = await connect(users[0]);
    const { events } = await joinAndSettle(host);
    expect(inMedia(host)).toBe(joined);
    expect(events.includes("streamer:viewers")).toBe(joined);
  });

  it("streamer, un participant qui n'est pas l'hote : non", async () => {
    await setRoom("streamer");
    const other = await connect(users[1]);
    const { events } = await joinAndSettle(other);
    expect(inMedia(other)).toBe(false);
    expect(events).not.toContain("streamer:viewers");
  });
});

describe("room:leave : l'hote streamer qui part donne le podium", () => {
  it.each<[string, StoredMode, boolean]>([
    ["streamer", "streamer", true],
    ["entre amis", "friends", false],
    ["mode inconnu en base", "inconnu", false],
    ["mode NULL en base", null, false],
  ])("%s", async (_label, mode, ended) => {
    await setRoom(mode);
    const host = await connect(users[0]);
    const other = await connect(users[1]);
    await joinRoom(server.io, roomCode, [host, other]);
    initStreamerGame(server.io, { roomCode, hostUserId: users[0].id, rounds: streamerRounds(users[0].id), subMode: "viewers_only" });
    expect(getStreamerState(roomCode)?.phase).not.toBe("GAME_OVER");

    const left: unknown[] = [];
    other.socket.on("room:presence", (p: { type: string }) => { if (p.type === "left") left.push(p); });
    host.socket.emit("room:leave", { roomCode });
    // Le podium est donne dans le meme passage que l'annonce du depart.
    await waitFor(() => left.length === 1, 4000, "depart de l'hote");
    expect(getStreamerState(roomCode)?.phase === "GAME_OVER").toBe(ended);
  });
});

describe("host:kick : un viewer n'est exclu que dans une salle streamer", () => {
  function connectViewer(pseudo: string): Promise<{ socket: ClientSocket; id: string; events: string[] }> {
    const socket = ClientIO(`http://127.0.0.1:${server.port}`, {
      auth: { live: { salle: roomCode, pseudo } },
      transports: ["websocket"],
      reconnection: false,
      forceNew: true,
    });
    opened.push(socket);
    const events: string[] = [];
    socket.onAny((event: string) => events.push(event));
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("live:init absent")), 4000);
      socket.on("live:init", (p: { me: { id: string } }) => { clearTimeout(t); resolve({ socket, id: p.me.id, events }); });
      socket.on("connect_error", err => { clearTimeout(t); reject(err); });
    });
  }

  it.each<[string, StoredMode, boolean]>([
    ["streamer", "streamer", true],
    ["entre amis", "friends", false],
    ["autour d'une table", "event", false],
    ["mode inconnu en base", "inconnu", false],
    ["mode NULL en base", null, false],
  ])("%s", async (_label, mode, kicked) => {
    // Le viewer n'entre que dans une salle streamer : le mode change apres.
    await setRoom("streamer");
    const host = await connect(users[0]);
    await joinRoom(server.io, roomCode, [host]);
    const viewer = await connectViewer("Lena");
    await setRoom(mode);

    host.socket.emit("host:kick", { roomCode, viewerId: viewer.id });
    if (kicked) {
      await waitFor(() => viewer.socket.disconnected, 4000, "viewer exclu");
      expect(viewer.events).toContain("live:error");
    } else {
      // Rien a attendre : on laisse au handler le temps de ses deux requetes.
      await new Promise(r => setTimeout(r, 500));
      expect(viewer.socket.connected).toBe(true);
      expect(viewer.events).not.toContain("live:error");
    }
  });
});

describe("game:answer : l'hote presentateur ne repond pas", () => {
  /** Une manche en cours avec l'hote parmi les joueurs : sans la regle, sa reponse serait notee. */
  function startRoundWithHost(mode: string | undefined, hostPlays: boolean): void {
    bootstrapGameState({
      roomCode,
      hostUserId: users[0].id,
      hostPlays,
      tracks: makeTracks(2),
      participants: users.map(u => ({ userId: u.id, username: u.username, avatar: null })),
      mode,
      config: { roundDurationMs: 8000, autoAdvance: false },
    });
    startRoundAndBroadcast(server.io, roomCode);
  }

  function answer(c: GameClient): Promise<{ ok: boolean; reason?: string }> {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("ack de game:answer absent")), 4000);
      c.socket.emit("game:answer", { roomCode, guessTitle: "Titre", guessArtist: "Artiste" }, (res: { ok: boolean; reason?: string }) => {
        clearTimeout(t);
        resolve(res);
      });
    });
  }

  it.each<[string, string | undefined, boolean, boolean]>([
    ["autour d'une table, sans « Je joue aussi »", "event", false, false],
    ["autour d'une table, avec « Je joue aussi »", "event", true, true],
    ["entre amis", "friends", false, true],
    ["mode inconnu", "inconnu", false, true],
    ["mode absent au demarrage", undefined, false, true],
  ])("%s", async (_label, mode, hostPlays, accepted) => {
    await setRoom(mode ?? null, hostPlays);
    startRoundWithHost(mode, hostPlays);
    const host = await connect(users[0]);
    const res = await answer(host);
    if (accepted) {
      expect(res).toEqual({ ok: true });
      expect(getGameState(roomCode)?.players[users[0].id]?.hasAnswered).toBe(true);
      expect(host.errors).toHaveLength(0);
    } else {
      expect(res).toEqual({ ok: false, reason: "presenter_only" });
      expect(getGameState(roomCode)?.players[users[0].id]?.hasAnswered).toBe(false);
      await waitFor(() => host.errors.length === 1, 4000, "room:error du presentateur");
    }
  });

  it("autour d'une table sans « Je joue aussi », un joueur qui n'est pas l'hote repond", async () => {
    await setRoom("event", false);
    startRoundWithHost("event", false);
    const other = await connect(users[1]);
    expect(await answer(other)).toEqual({ ok: true });
  });
});
