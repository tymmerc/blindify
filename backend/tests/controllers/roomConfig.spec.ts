// Reglages de la partie (POST /api/rooms/:code/config), base remplacee par un
// faux. « On devine » (T55) : l'hote seul, salle en attente, et seulement
// l'une des trois valeurs.

// Le verrou du lancement (withStartLock) prend une connexion dediee.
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
const mockEmit = jest.fn();
jest.mock("../../src/socket", () => ({
  io: { to: jest.fn(() => ({ emit: mockEmit })) },
}));

import type { Request, Response } from "express";
import { roomsController } from "../../src/controllers/roomsController";
import { pool } from "../../src/config/db";
import { getSessionContext } from "../../src/utils/session";

const mockQuery = pool.query as jest.Mock;
const mockGetSessionContext = getSessionContext as jest.Mock;

const HOST = 7;

function mockReq(body: Record<string, unknown>): Request {
  return { params: { code: "abc123" }, body, headers: {}, session: {} } as unknown as Request;
}

type MockRes = Response & { status: jest.Mock; json: jest.Mock };

function mockRes(): MockRes {
  const res = { status: jest.fn(), json: jest.fn() };
  res.status.mockReturnValue(res);
  res.json.mockReturnValue(res);
  return res as unknown as MockRes;
}

function roomIs(status: string, hostUserId = HOST, mode = "friends") {
  mockQuery
    .mockResolvedValueOnce({ rows: [{ id: 41, host_user_id: hostUserId, status, mode }] })
    .mockResolvedValue({ rows: [], rowCount: 1 });
}

const updates = () => mockQuery.mock.calls.filter(([sql]) => /^UPDATE multiplayer_rooms/.test(sql));

beforeEach(() => {
  jest.clearAllMocks();
  mockQuery.mockReset();
  mockGetSessionContext.mockResolvedValue({ user: { id: HOST, provider: "guest", username: "Lea" } });
  mockLockQuery.mockReset();
  mockLockQuery.mockResolvedValue({ rows: [{ locked: true }] });
});

describe("roomsController.updateConfig : « On devine »", () => {
  it("l'hote regle l'artiste seul, en requete parametree", async () => {
    roomIs("waiting");
    const res = mockRes();
    await roomsController.updateConfig(mockReq({ guessMode: "artist" }), res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json.mock.calls[0][0].data).toEqual({ questionCount: null, roundSeconds: null, guessMode: "artist" });
    expect(updates()).toEqual([["UPDATE multiplayer_rooms SET guess_mode=$1 WHERE id=$2", ["artist", 41]]]);
  });

  it("« titre et artiste » remet la valeur par defaut (NULL)", async () => {
    roomIs("waiting");
    const res = mockRes();
    await roomsController.updateConfig(mockReq({ guessMode: "both", questionCount: 5 }), res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(updates()).toContainEqual(["UPDATE multiplayer_rooms SET guess_mode=$1 WHERE id=$2", [null, 41]]);
  });

  it("refuse une valeur hors liste, sans rien ecrire", async () => {
    for (const guessMode of ["titre", "TITLE", "", null, 3, ["title"], "both; DROP TABLE users"]) {
      mockQuery.mockReset();
      roomIs("waiting");
      const res = mockRes();
      await roomsController.updateConfig(mockReq({ guessMode, questionCount: 10 }), res);
      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json.mock.calls[0][0].error.code).toBe("invalid_config");
      expect(updates()).toEqual([]);
    }
  });

  it("refuse un joueur qui n'est pas l'hote", async () => {
    roomIs("waiting", 99);
    const res = mockRes();
    await roomsController.updateConfig(mockReq({ guessMode: "title" }), res);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(updates()).toEqual([]);
  });

  it("refuse une partie deja lancee", async () => {
    roomIs("in_progress");
    const res = mockRes();
    await roomsController.updateConfig(mockReq({ guessMode: "title" }), res);
    expect(res.status).toHaveBeenCalledWith(409);
    expect(updates()).toEqual([]);
  });

  it("sans guessMode, les autres reglages marchent comme avant", async () => {
    roomIs("waiting");
    const res = mockRes();
    await roomsController.updateConfig(mockReq({ roundSeconds: 20 }), res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(updates()).toEqual([["UPDATE multiplayer_rooms SET round_duration_ms=$1 WHERE id=$2", [20_000, 41]]]);
  });
});

// T58 : autour d'une table, l'hote qui presente avec un seul joueur en face ne
// peut pas lancer (2 joueurs qui repondent au minimum). Il passe joueur d'un clic.
describe("roomsController.updateConfig : l'hote passe joueur (T58)", () => {
  it("autour d'une table, l'hote presentateur devient joueur, en requete parametree", async () => {
    roomIs("waiting", HOST, "event");
    const res = mockRes();
    await roomsController.updateConfig(mockReq({ hostPlays: true }), res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json.mock.calls[0][0].data).toEqual({ questionCount: null, roundSeconds: null, guessMode: null, hostPlays: true });
    expect(updates()).toEqual([["UPDATE multiplayer_rooms SET host_plays=$1 WHERE id=$2 AND status='waiting'", [true, 41]]]);
    // Sous le verrou du lancement, rendu ensuite.
    expect(mockLockQuery.mock.calls.map(([sql]) => sql)).toEqual([
      "SELECT pg_try_advisory_lock($1, hashtext($2)) AS locked",
      "SELECT pg_advisory_unlock($1, hashtext($2))",
    ]);
    // Les telephones deja dans la salle relisent la salle (texte d'attente).
    expect(mockEmit).toHaveBeenCalledWith("player-joined", { userId: HOST, username: "Lea", roomCode: "ABC123" });
  });

  it("refuse hors d'une partie autour d'une table", async () => {
    for (const mode of ["friends", "streamer"]) {
      mockQuery.mockReset();
      roomIs("waiting", HOST, mode);
      const res = mockRes();
      await roomsController.updateConfig(mockReq({ hostPlays: true }), res);
      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json.mock.calls[0][0].error.code).toBe("invalid_config");
      expect(updates()).toEqual([]);
    }
  });

  it("refuse autre chose qu'un booleen, sans rien ecrire", async () => {
    for (const hostPlays of ["true", 1, null, {}]) {
      mockQuery.mockReset();
      roomIs("waiting", HOST, "event");
      const res = mockRes();
      await roomsController.updateConfig(mockReq({ hostPlays, roundSeconds: 20 }), res);
      expect(res.status).toHaveBeenCalledWith(400);
      expect(updates()).toEqual([]);
    }
  });

  it("refuse un joueur qui n'est pas l'hote, et une partie lancee", async () => {
    roomIs("waiting", 99, "event");
    const res = mockRes();
    await roomsController.updateConfig(mockReq({ hostPlays: true }), res);
    expect(res.status).toHaveBeenCalledWith(403);
    mockQuery.mockReset();
    roomIs("in_progress", HOST, "event");
    const res2 = mockRes();
    await roomsController.updateConfig(mockReq({ hostPlays: true }), res2);
    expect(res2.status).toHaveBeenCalledWith(409);
    expect(updates()).toEqual([]);
  });

  it("pendant un lancement (verrou pris) : 409, rien d'ecrit, aucun telephone prevenu", async () => {
    roomIs("waiting", HOST, "event");
    mockLockQuery.mockResolvedValueOnce({ rows: [{ locked: false }] });
    const res = mockRes();
    await roomsController.updateConfig(mockReq({ hostPlays: true }), res);
    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json.mock.calls[0][0].error.code).toBe("room_locked");
    expect(updates()).toEqual([]);
    expect(mockEmit).not.toHaveBeenCalled();
  });

  it("la partie est partie entre la lecture et le verrou : aucune ligne changee, 409", async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 41, host_user_id: HOST, status: "waiting", mode: "event" }] })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 });
    const res = mockRes();
    await roomsController.updateConfig(mockReq({ hostPlays: true }), res);
    expect(res.status).toHaveBeenCalledWith(409);
    expect(mockEmit).not.toHaveBeenCalled();
  });
});
