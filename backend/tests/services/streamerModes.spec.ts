// Les trois entrees du streamer qui demandent le moteur au mode lu en base
// (T63, rulesForStoredMode) : le lien d'overlay (streamerController), la
// connexion de l'overlay et celle de la page /live (streamerSockets). Plus la
// reponse de l'hote (handleStreamerGuess). Seule une salle streamer passe ;
// friends, event, un mode inconnu ou NULL gardent le refus d'avant. Aucune base.

jest.mock("../../src/config/db", () => ({ pool: { query: jest.fn() } }));
jest.mock("../../src/utils/session", () => ({ getSessionContext: jest.fn() }));
jest.mock("../../src/utils/logger", () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));
jest.mock("../../src/services/gamePersistence", () => ({
  markMultiplayerRoomFinished: jest.fn(async () => undefined),
  markStreamerSessionFinished: jest.fn(async () => undefined),
}));
jest.mock("../../src/services/streamerGame", () => ({
  ...jest.requireActual("../../src/services/streamerGame"),
  recordStreamerGuess: jest.fn(),
}));

import type { Request, Response } from "express";
import type { Server as IOServer } from "socket.io";
import { pool } from "../../src/config/db";
import { getSessionContext } from "../../src/utils/session";
import { streamerController } from "../../src/controllers/streamerController";
import { authorizeStreamerSocket, resetStreamerAttemptsForTests } from "../../src/services/streamerSockets";
import { handleStreamerGuess } from "../../src/services/streamerOrchestrator";
import { bootstrapStreamerGame, clearAllStreamerGamesForTests, recordStreamerGuess } from "../../src/services/streamerGame";
import { clearAllViewersForTests } from "../../src/services/streamerViewers";
import { signOverlayToken } from "../../src/services/overlayToken";
import type { GameMode } from "../../src/types/game";

const mockQuery = pool.query as jest.Mock;
const mockGetSessionContext = getSessionContext as jest.Mock;
const mockRecordGuess = recordStreamerGuess as jest.Mock;

const SECRET = "m".repeat(40);
const ROOM = "LIVE01";
const HOST = 7;
const env = { ...process.env };

// Le mode tel qu'il sort de multiplayer_rooms.mode (colonne sans CHECK).
const REFUSED: Array<[string, string | null]> = [
  ["friends", "friends"],
  ["event", "event"],
  ["un mode inconnu", "radio"],
  ["un mode NULL", null],
];

beforeEach(() => {
  jest.clearAllMocks();
  mockQuery.mockReset();
  mockGetSessionContext.mockResolvedValue({ user: { id: HOST, provider: "guest", username: "Lea" } });
  process.env.OVERLAY_SECRET = SECRET;
  delete process.env.STREAMER_MODE;
});

afterEach(() => {
  process.env = { ...env };
  clearAllViewersForTests();
  clearAllStreamerGamesForTests();
  resetStreamerAttemptsForTests();
});

type MockRes = Response & { status: jest.Mock; json: jest.Mock };

function mockRes(): MockRes {
  const res = { status: jest.fn(), json: jest.fn() };
  res.status.mockReturnValue(res);
  res.json.mockReturnValue(res);
  return res as unknown as MockRes;
}

const room = (mode: string | null) => ({ id: 41, host_user_id: HOST, mode, status: "waiting" });

describe("lien d'overlay (streamerController.overlay)", () => {
  async function overlayFor(mode: string | null) {
    mockQuery.mockResolvedValue({ rows: [room(mode)] });
    const res = mockRes();
    await streamerController.overlay({ params: { code: "live01" }, headers: {}, session: {} } as unknown as Request, res);
    return res;
  }

  it("salle streamer : le lien est rendu a l'hote", async () => {
    const res = await overlayFor("streamer");
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json.mock.calls[0][0].data.url).toContain(`salle=${ROOM}`);
  });

  it.each(REFUSED)("%s : salle introuvable (404), comme avant", async (_label, mode) => {
    const res = await overlayFor(mode);
    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json.mock.calls[0][0].error.code).toBe("room_not_found");
  });
});

describe("connexion de l'overlay (streamerSockets)", () => {
  const jeton = () => signOverlayToken({ roomCode: ROOM, roomId: 41, expiresAt: Date.now() + 60_000 }, SECRET);
  const connect = (mode: string | null) =>
    authorizeStreamerSocket({ kind: "overlay", salle: ROOM, jeton: jeton() }, "1.2.3.4", {
      findRoom: async () => room(mode) as { id: number; mode: string; status: string },
      overlaySecret: SECRET,
    });

  it("salle streamer : acceptee", async () => {
    expect(await connect("streamer")).toMatchObject({ ok: true, data: { kind: "overlay", roomCode: ROOM } });
  });

  it.each(REFUSED)("%s : overlay_refuse, comme avant", async (_label, mode) => {
    expect(await connect(mode)).toEqual({ ok: false, code: "overlay_refuse" });
  });
});

describe("connexion d'un viewer de /live (streamerSockets)", () => {
  const connect = (mode: string | null) =>
    authorizeStreamerSocket({ kind: "live", salle: ROOM, pseudo: "Lena", cle: undefined }, "1.2.3.4", {
      findRoom: async () => room(mode) as { id: number; mode: string; status: string },
    });

  it("salle streamer : acceptee", async () => {
    expect(await connect("streamer")).toMatchObject({ ok: true, data: { kind: "live", roomCode: ROOM } });
  });

  it.each(REFUSED)("%s : live_introuvable, comme avant", async (_label, mode) => {
    expect(await connect(mode)).toEqual({ ok: false, code: "live_introuvable" });
  });
});

describe("reponse de l'hote (handleStreamerGuess)", () => {
  const io = {} as IOServer;
  const guess = { title: "un titre", artist: "un artiste" };

  beforeEach(() => {
    bootstrapStreamerGame({ roomCode: ROOM, hostUserId: HOST, rounds: [], subMode: "viewers_only" });
  });

  it("mode streamer : la reponse est enregistree", () => {
    handleStreamerGuess(io, ROOM, HOST, guess, "streamer");
    expect(mockRecordGuess).toHaveBeenCalledWith(io, ROOM, HOST, guess);
  });

  it.each(REFUSED)("%s : ignoree", (_label, mode) => {
    handleStreamerGuess(io, ROOM, HOST, guess, mode as GameMode);
    expect(mockRecordGuess).not.toHaveBeenCalled();
  });

  it("mode streamer mais pas l'hote : ignoree", () => {
    handleStreamerGuess(io, ROOM, HOST + 1, guess, "streamer");
    expect(mockRecordGuess).not.toHaveBeenCalled();
  });
});
