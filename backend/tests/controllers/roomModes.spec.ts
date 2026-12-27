// Les chemins de roomsController qui demandent leurs regles au mode (T63,
// modes/registry.ts) : creation, entree, retour a la salle, lancement. Base
// remplacee par un faux. Le lancement s'arrete avant le tirage des morceaux :
// la requete qui compte la musique dit deja qui joue et qui ramene sa musique.

// Le verrou de la salle (withStartLock) prend une connexion dediee.
const mockLockQuery = jest.fn();
jest.mock("../../src/config/db", () => ({
  pool: { query: jest.fn(), connect: jest.fn(async () => ({ query: mockLockQuery, release: jest.fn() })) },
}));
jest.mock("../../src/utils/session", () => ({
  getSessionContext: jest.fn(),
}));
jest.mock("../../src/utils/logger", () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));
jest.mock("../../src/socket", () => ({
  io: { to: jest.fn(() => ({ emit: jest.fn() })) },
}));
jest.mock("../../src/services/gamePersistence", () => ({
  ...jest.requireActual("../../src/services/gamePersistence"),
  markMultiplayerRoomFinished: jest.fn(async () => undefined),
  markStreamerSessionFinished: jest.fn(async () => undefined),
}));

import type { Request, Response } from "express";
import { roomsController } from "../../src/controllers/roomsController";
import { pool } from "../../src/config/db";
import { getSessionContext } from "../../src/utils/session";
import { bootstrapStreamerGame, clearAllStreamerGamesForTests } from "../../src/services/streamerGame";
import {
  ABSENT_AFTER_MISSED_ROUNDS,
  bootstrapGameState,
  clearGame,
  forgetRoomAbsence,
  getGameState,
  recordAnswer,
  revealRound,
  roomAbsentUserIds,
  startNextRound,
} from "../../src/services/realtimeGame";

const mockQuery = pool.query as jest.Mock;
const mockGetSessionContext = getSessionContext as jest.Mock;

const HOST = 7;
const env = { ...process.env };

type MockRes = Response & { status: jest.Mock; json: jest.Mock };

function mockRes(): MockRes {
  const res = { status: jest.fn(), json: jest.fn() };
  res.status.mockReturnValue(res);
  res.json.mockReturnValue(res);
  return res as unknown as MockRes;
}

function mockReq(body: Record<string, unknown> = {}): Request {
  return { params: { code: "abc123" }, body, headers: {}, session: {} } as unknown as Request;
}

const errorCode = (res: MockRes) => res.json.mock.calls[0][0].error?.code;
const callsTo = (pattern: RegExp) => mockQuery.mock.calls.filter(([sql]) => pattern.test(String(sql)));

beforeEach(() => {
  jest.clearAllMocks();
  mockQuery.mockReset();
  mockQuery.mockResolvedValue({ rows: [], rowCount: 1 });
  mockGetSessionContext.mockResolvedValue({ user: { id: HOST, provider: "guest", username: "Lea" } });
  mockLockQuery.mockReset();
  mockLockQuery.mockResolvedValue({ rows: [{ locked: true }] });
});

afterEach(() => {
  process.env = { ...env };
  clearAllStreamerGamesForTests();
});

describe("creation d'une salle", () => {
  function roomInserted() {
    mockQuery.mockImplementation(async (sql: string, params: unknown[]) => {
      if (/^\s*INSERT INTO multiplayer_rooms/.test(sql)) {
        return { rows: [{ id: 41, room_code: params[0], host_user_id: HOST, mode: params[6], host_plays: params[7] }] };
      }
      return { rows: [], rowCount: 1 };
    });
  }
  const inserted = () => callsTo(/^\s*INSERT INTO multiplayer_rooms/)[0]?.[1] as unknown[] | undefined;

  it("un mode inconnu donne une partie entre amis, sans erreur (exception gardee)", async () => {
    roomInserted();
    for (const mode of ["radio", "", "EVENTS", 3]) {
      mockQuery.mockClear();
      const res = mockRes();
      await roomsController.createRoom(mockReq({ mode, hostPlays: true }), res);
      expect(res.status).toHaveBeenCalledWith(200);
      expect(inserted()?.[6]).toBe("friends");
      // « Je joue aussi » n'existe pas entre amis.
      expect(inserted()?.[7]).toBe(false);
    }
  });

  it("le mode est lu sans tenir compte de la casse", async () => {
    roomInserted();
    const res = mockRes();
    await roomsController.createRoom(mockReq({ mode: "Event" }), res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(inserted()?.[6]).toBe("event");
  });

  it("autour d'une table, l'hote garde son choix « Je joue aussi »", async () => {
    roomInserted();
    await roomsController.createRoom(mockReq({ mode: "event", hostPlays: true }), mockRes());
    expect(inserted()?.slice(6)).toEqual(["event", true]);
    mockQuery.mockClear();
    await roomsController.createRoom(mockReq({ mode: "event" }), mockRes());
    expect(inserted()?.slice(6)).toEqual(["event", false]);
  });

  it("en streamer, hostPlays est ignore", async () => {
    roomInserted();
    await roomsController.createRoom(mockReq({ mode: "streamer", hostPlays: true }), mockRes());
    expect(inserted()?.slice(6)).toEqual(["streamer", false]);
  });

  it("streamer refuse quand le mode est coupe, sans rien ecrire", async () => {
    process.env.STREAMER_MODE = "off";
    roomInserted();
    const res = mockRes();
    await roomsController.createRoom(mockReq({ mode: "streamer" }), res);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(errorCode(res)).toBe("streamer_off");
    expect(inserted()).toBeUndefined();
  });

  it("streamer refuse quand le serveur est plein, les autres modes passent", async () => {
    process.env.STREAMER_MAX_GAMES = "1";
    bootstrapStreamerGame({ roomCode: "LIVE01", hostUserId: 1, rounds: [], subMode: "viewers_only" });
    roomInserted();
    const res = mockRes();
    await roomsController.createRoom(mockReq({ mode: "streamer" }), res);
    expect(res.status).toHaveBeenCalledWith(503);
    expect(errorCode(res)).toBe("streamer_full");
    expect(inserted()).toBeUndefined();

    const friends = mockRes();
    await roomsController.createRoom(mockReq({ mode: "friends" }), friends);
    expect(friends.status).toHaveBeenCalledWith(200);
  });
});

describe("entree dans une salle streamer", () => {
  function streamerRoom() {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 41, room_code: "ABC123", max_players: 12, status: "waiting", mode: "streamer", host_user_id: HOST }] })
      .mockResolvedValueOnce({ rows: [{ total: 1, self: 1 }] })
      .mockResolvedValue({ rows: [] });
  }

  it("le public est renvoye vers /live, rien n'est ecrit", async () => {
    streamerRoom();
    mockGetSessionContext.mockResolvedValue({ user: { id: 99, provider: "guest", username: "Viewer" } });
    const res = mockRes();
    await roomsController.joinRoom(mockReq(), res);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(errorCode(res)).toBe("streamer_viewer");
    expect(callsTo(/INSERT INTO room_participants/)).toEqual([]);
  });

  it.each(["radio", null])("mode %s lu en base : le public entre, comme entre amis", async mode => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 41, room_code: "ABC123", max_players: 12, status: "waiting", mode, host_user_id: HOST }] })
      .mockResolvedValueOnce({ rows: [{ total: 1, self: 0 }] })
      .mockResolvedValue({ rows: [] });
    mockGetSessionContext.mockResolvedValue({ user: { id: 99, provider: "guest", username: "Ami" } });
    const res = mockRes();
    await roomsController.joinRoom(mockReq(), res);
    expect(res.status).toHaveBeenCalledWith(200);
  });

  it("le streamer lui-meme entre", async () => {
    streamerRoom();
    const res = mockRes();
    await roomsController.joinRoom(mockReq(), res);
    expect(res.status).toHaveBeenCalledWith(200);
  });
});

describe("retour a la salle d'attente", () => {
  function roomIs(mode: string | null) {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 41, room_code: "ABC123", host_user_id: HOST, status: "waiting", session_id: null, mode }] })
      .mockResolvedValue({ rows: [], rowCount: 1 });
  }

  it("refuse en streamer", async () => {
    roomIs("streamer");
    const res = mockRes();
    await roomsController.backToLobby(mockReq(), res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(errorCode(res)).toBe("mode_unsupported");
  });

  it.each(["friends", "event", "radio", null])("accepte en %s", async mode => {
    roomIs(mode);
    const res = mockRes();
    await roomsController.backToLobby(mockReq(), res);
    expect(res.status).toHaveBeenCalledWith(200);
  });
});

describe("reglage « Je joue aussi » dans la salle d'attente", () => {
  function roomIs(mode: string | null) {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 41, host_user_id: HOST, status: "waiting", mode }] })
      .mockResolvedValue({ rows: [], rowCount: 1 });
  }
  const hostPlaysUpdates = () => callsTo(/SET host_plays/);

  it("accepte autour d'une table", async () => {
    roomIs("event");
    const res = mockRes();
    await roomsController.updateConfig(mockReq({ hostPlays: true }), res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(hostPlaysUpdates()).toHaveLength(1);
  });

  it.each(["friends", "streamer", "radio", null])("refuse en %s, sans rien ecrire", async mode => {
    roomIs(mode);
    const res = mockRes();
    await roomsController.updateConfig(mockReq({ hostPlays: true }), res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(errorCode(res)).toBe("invalid_config");
    expect(hostPlaysUpdates()).toEqual([]);
  });
});

describe("lancement : qui joue, qui ramene sa musique", () => {
  type Room = { mode: string | null; host_plays?: boolean | null };

  /**
   * Salle en attente, ces membres inscrits, une playlist pour ceux de
   * `withMusic` (aucune par defaut) : sans musique, le lancement s'arrete au
   * plus tard sur need_more_music, apres avoir compte la musique.
   */
  function launch(room: Room, members: number[], withMusic: number[] = []) {
    mockQuery.mockImplementation(async (sql: string, params?: unknown[]) => {
      if (/FROM multiplayer_rooms\s+WHERE room_code/.test(sql)) {
        return {
          rows: [{
            id: 41, room_code: "ABC123", host_user_id: HOST, status: "waiting", max_players: 12,
            question_count: 10, difficulty: "normal", auto_advance: false, session_id: null,
            round_duration_ms: null, guess_mode: null, host_plays: null, ...room,
          }],
        };
      }
      if (/SELECT user_id FROM room_participants/.test(sql)) return { rows: members.map(user_id => ({ user_id })) };
      if (/COUNT\(DISTINCT user_id\)/.test(sql)) {
        const ids = (params?.[0] as number[] | undefined) ?? [];
        return { rows: [{ n: String(ids.filter(id => withMusic.includes(id)).length) }] };
      }
      return { rows: [], rowCount: 1 };
    });
  }

  /** Les ids dont on a compte la musique : les contributeurs. */
  const contributors = () => callsTo(/COUNT\(DISTINCT user_id\)/)[0]?.[1]?.[0];

  async function start(body: Record<string, unknown> = {}): Promise<MockRes> {
    const res = mockRes();
    await roomsController.startGameLocked(mockReq(body), res);
    return res;
  }

  it("entre amis : l'hote joue, les joueurs ramenent leur musique", async () => {
    launch({ mode: "friends" }, [HOST, 8]);
    const res = await start();
    expect(errorCode(res)).toBe("need_more_music");
    expect(contributors()).toEqual([HOST, 8]);
  });

  it("entre amis, host_plays NULL : l'hote joue quand meme", async () => {
    launch({ mode: "friends", host_plays: null }, [HOST, 8]);
    const res = await start();
    expect(errorCode(res)).toBe("need_more_music");
    expect(contributors()).toEqual([HOST, 8]);
  });

  it.each(["radio", null])("mode %s lu en base : lance comme entre amis", async mode => {
    launch({ mode, host_plays: null }, [HOST, 8]);
    const res = await start({ provider: "deezer" });
    expect(errorCode(res)).toBe("need_more_music");
    expect(contributors()).toEqual([HOST, 8]);

    mockQuery.mockClear();
    launch({ mode }, [HOST]);
    expect(errorCode(await start())).toBe("need_more_players");
  });

  it("entre amis seul : il faut 2 joueurs", async () => {
    launch({ mode: "friends" }, [HOST]);
    const res = await start();
    expect(res.status).toHaveBeenCalledWith(400);
    expect(errorCode(res)).toBe("need_more_players");
  });

  it("salle vide hors streamer : aucun joueur", async () => {
    launch({ mode: "event" }, []);
    const res = await start();
    expect(errorCode(res)).toBe("no_participants");
  });

  it.each([null, false])("autour d'une table, l'hote qui presente (host_plays %s) est exclu des joueurs", async hostPlays => {
    launch({ mode: "event", host_plays: hostPlays }, [HOST, 8]);
    const res = await start();
    // Un seul joueur en face : refuse.
    expect(errorCode(res)).toBe("need_more_players");
    // Sa musique compte quand meme : il est le DJ.
    expect(contributors()).toEqual([HOST, 8]);
  });

  it("autour d'une table, l'hote qui joue aussi compte parmi les joueurs", async () => {
    launch({ mode: "event", host_plays: true }, [HOST, 8]);
    const res = await start();
    expect(errorCode(res)).toBe("need_more_music");
    expect(contributors()).toEqual([HOST, 8]);
  });

  it("autour d'une table, l'hote « Je joue aussi » note absent garde sa musique au lancement suivant", async () => {
    // Vu en prod les 26 et 27/12 : l'hote joue aussi mais ne repond jamais, il
    // passe absent apres 3 manches, et Rejouer etait refuse (need_more_music)
    // car il etait le seul a avoir importe des playlists.
    const ROOM = "ABC123";
    clearGame(ROOM);
    bootstrapGameState({
      roomCode: ROOM,
      hostUserId: HOST,
      hostPlays: true,
      tracks: Array.from({ length: 10 }, (_, i) => ({
        round: i + 1, trackId: `t${i + 1}`, title: `Titre ${i + 1}`, artist: `Artiste ${i + 1}`,
        previewUrl: `https://example.com/${i + 1}.mp3`,
      })),
      participants: [HOST, 8, 9].map(userId => ({ userId, username: `J${userId}` })),
      mode: "event",
      config: { roundDurationMs: 20_000 },
    });
    startNextRound(ROOM);
    for (let i = 0; i < ABSENT_AFTER_MISSED_ROUNDS; i++) {
      recordAnswer(ROOM, 8, "une reponse");
      recordAnswer(ROOM, 9, "une reponse");
      revealRound(ROOM);
      if (!getGameState(ROOM)?.paused) startNextRound(ROOM);
    }
    clearGame(ROOM);
    expect(roomAbsentUserIds(ROOM)).toEqual([HOST]);

    try {
      launch({ mode: "event", host_plays: true }, [HOST, 8, 9], [HOST]);
      const res = await start();
      // Sa musique est comptee : le lancement va plus loin que need_more_music.
      expect(errorCode(res)).not.toBe("need_more_music");
      expect(contributors()).toEqual([HOST, 8, 9]);
      // Absent comme joueur : il reste hors de la partie (T22).
      expect(roomAbsentUserIds(ROOM)).toEqual([HOST]);
    } finally {
      forgetRoomAbsence(ROOM, [HOST, 8, 9]);
    }
  });

  it("en streamer : pas de minimum de joueurs, la musique vient du streamer seul", async () => {
    launch({ mode: "streamer" }, [HOST]);
    const res = await start();
    expect(errorCode(res)).toBe("need_more_music");
    expect(contributors()).toEqual([HOST]);
  });

  it("en streamer : refuse quand le mode est coupe, avant tout tirage", async () => {
    process.env.STREAMER_MODE = "off";
    launch({ mode: "streamer" }, [HOST]);
    const res = await start();
    expect(res.status).toHaveBeenCalledWith(403);
    expect(errorCode(res)).toBe("streamer_off");
    expect(callsTo(/FROM room_participants/)).toEqual([]);
  });

  it("le mode streamer coupe ne gene pas une partie entre amis", async () => {
    process.env.STREAMER_MODE = "off";
    launch({ mode: "friends" }, [HOST, 8]);
    const res = await start();
    expect(errorCode(res)).toBe("need_more_music");
  });

  it("une chaine Twitch invalide est refusee en streamer, ignoree ailleurs", async () => {
    launch({ mode: "streamer" }, [HOST]);
    const streamer = await start({ twitchChannel: "a b" });
    expect(errorCode(streamer)).toBe("chaine_invalide");

    mockQuery.mockClear();
    launch({ mode: "friends" }, [HOST, 8]);
    const friends = await start({ twitchChannel: "a b" });
    expect(errorCode(friends)).toBe("need_more_music");
  });
});
