// Le mouchard du son (T57) : validation du rapport et ligne de journal, sans base.
import type { GameState } from "../../src/services/realtimeGame";
import { clientFamily, handleAudioReport, parseAudioReport, type AudioReportContext } from "../../src/services/audioReport";

const START = Date.UTC(2026, 11, 8, 20, 0);
const SAFARI_MAC =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15";
const EDGE_WIN =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0";

function game(over: Partial<GameState> = {}): GameState {
  return {
    roomCode: "AB12CD",
    hostUserId: 1,
    mode: "event",
    phase: "GUESSING",
    currentRound: 3,
    totalRounds: 10,
    currentTrack: null,
    timing: { startAt: START, revealAt: START + 20_000 },
    players: { 2: { userId: 2, username: "Pseudo-Secret", score: 0, hasAnswered: false, isReady: false } },
    config: { autoAdvance: false, roundDurationMs: 20_000 },
    ...over,
  } as GameState;
}

const report = (over: Record<string, unknown> = {}) => ({
  roomCode: "AB12CD",
  round: 3,
  result: "not_allowed",
  paused: true,
  advancing: false,
  volume: 0.35,
  muted: false,
  ...over,
});

function ctx(over: Partial<AudioReportContext> = {}) {
  const log = jest.fn();
  let state = game();
  const c: AudioReportContext = {
    userId: 1,
    socketRooms: new Set(["sock-id", "AB12CD"]),
    userAgent: SAFARI_MAC,
    seen: new Map(),
    getState: () => state,
    log,
    ...over,
  };
  return { c, log, setState: (s: GameState) => { state = s; } };
}

describe("parseAudioReport", () => {
  it("garde un rapport propre", () => {
    expect(parseAudioReport(report())).toEqual({ round: 3, result: "not_allowed", paused: true, advancing: false, volume: 0.35, muted: false });
  });

  it("refuse une valeur hors liste ou un nombre hors bornes", () => {
    expect(parseAudioReport(report({ result: "blocked" }))).toBeNull();
    expect(parseAudioReport(report({ result: "<script>" }))).toBeNull();
    expect(parseAudioReport(report({ volume: 2 }))).toBeNull();
    expect(parseAudioReport(report({ volume: -0.1 }))).toBeNull();
    expect(parseAudioReport(report({ volume: Number.NaN }))).toBeNull();
    expect(parseAudioReport(report({ round: 0 }))).toBeNull();
    expect(parseAudioReport(report({ round: 2.5 }))).toBeNull();
    expect(parseAudioReport(report({ round: "3" }))).toBeNull();
    expect(parseAudioReport(report({ paused: "true" }))).toBeNull();
    expect(parseAudioReport(null)).toBeNull();
    expect(parseAudioReport("ok")).toBeNull();
  });
});

describe("handleAudioReport", () => {
  it("ecrit une ligne audio_round, sans pseudo, sans IP, sans identifiant de joueur", () => {
    const { c, log } = ctx();
    expect(handleAudioReport("AB12CD", report(), c)).toBe("logged");
    expect(log).toHaveBeenCalledTimes(1);
    const [message, meta] = log.mock.calls[0];
    expect(message).toBe("audio_round");
    expect(meta).toEqual({
      roomCode: "AB12CD",
      round: 3,
      mode: "event",
      device: "ecran",
      result: "not_allowed",
      running: false,
      paused: true,
      advancing: false,
      volume: 0.35,
      muted: false,
      client: "Safari/Mac",
    });
    const line = JSON.stringify(meta);
    expect(line).not.toMatch(/Pseudo-Secret|userId|"1"|Mozilla|\d+\.\d+\.\d+\.\d+/);
  });

  it("un joueur qui diffuse (entre amis) : role joueur, navigateur deduit", () => {
    const { c, log, setState } = ctx({ userId: 2, userAgent: EDGE_WIN });
    setState(game({ mode: "friends" }));
    expect(handleAudioReport("AB12CD", report({ result: "ok", paused: false, advancing: true, volume: 1 }), c)).toBe("logged");
    expect(log.mock.calls[0][1]).toMatchObject({ device: "joueur", client: "Edge/Windows", running: true, volume: 1 });
  });

  it("refuse une valeur hors liste", () => {
    const { c, log } = ctx();
    expect(handleAudioReport("AB12CD", report({ result: "nope" }), c)).toBe("invalid");
    expect(log).not.toHaveBeenCalled();
  });

  it("ignore le deuxieme rapport de la meme manche", () => {
    const { c, log, setState } = ctx();
    expect(handleAudioReport("AB12CD", report(), c)).toBe("logged");
    expect(handleAudioReport("AB12CD", report({ result: "ok" }), c)).toBe("duplicate");
    expect(log).toHaveBeenCalledTimes(1);
    // Manche suivante : un nouveau rapport passe.
    setState(game({ currentRound: 4, timing: { startAt: START + 40_000, revealAt: START + 60_000 } }));
    expect(handleAudioReport("AB12CD", report({ round: 4 }), c)).toBe("logged");
    // Revanche : la manche 4 d'une nouvelle partie a un autre depart.
    setState(game({ currentRound: 4, timing: { startAt: START + 900_000, revealAt: START + 920_000 } }));
    expect(handleAudioReport("AB12CD", report({ round: 4 }), c)).toBe("logged");
    expect(log).toHaveBeenCalledTimes(3);
  });

  it("refuse un socket hors de la salle", () => {
    const { c, log } = ctx({ socketRooms: new Set(["sock-id", "ZZ99ZZ"]) });
    expect(handleAudioReport("AB12CD", report(), c)).toBe("not_member");
    expect(log).not.toHaveBeenCalled();
  });

  it("refuse un compte qui n'est ni l'hote ni un joueur de la partie", () => {
    const { c, log } = ctx({ userId: 99 });
    expect(handleAudioReport("AB12CD", report(), c)).toBe("not_member");
    expect(log).not.toHaveBeenCalled();
  });

  it("seulement pendant une partie en cours, pour la manche qui joue", () => {
    const { c, log, setState } = ctx();
    expect(handleAudioReport("AB12CD", report({ round: 2 }), c)).toBe("no_game");
    setState(game({ phase: "FINISHED" }));
    expect(handleAudioReport("AB12CD", report(), c)).toBe("no_game");
    const none = ctx({ getState: () => undefined });
    expect(handleAudioReport("AB12CD", report(), none.c)).toBe("no_game");
    expect(log).not.toHaveBeenCalled();
  });
});

describe("handleAudioReport : le role de l'appareil selon le mode (T63)", () => {
  // ecran : l'hote qui presente seulement (autour d'une table, sans « Je joue aussi »,
  // hostPlays absent compris) ; hote : l'hote qui joue ; joueur : tout autre membre.
  // Un mode inconnu (etat restaure) se joue comme friends, sans erreur.
  function deviceOf(userId: number, over: Partial<GameState>): unknown {
    const { c, log, setState } = ctx({ userId });
    setState(game(over));
    expect(handleAudioReport("AB12CD", report(), c)).toBe("logged");
    return log.mock.calls[0][1].device;
  }

  it.each([
    ["event", false, "ecran"],
    ["event", undefined, "ecran"],
    ["event", true, "hote"],
    ["friends", false, "hote"],
    ["friends", undefined, "hote"],
    ["streamer", false, "hote"],
    ["quiz", false, "hote"],
    ["quiz", undefined, "hote"],
  ] as const)("hote, mode %j, hostPlays %s : %s", (mode, hostPlays, expected) => {
    expect(deviceOf(1, { mode, hostPlays })).toBe(expected);
  });

  it.each(["event", "friends", "streamer", "quiz"])("un joueur, mode %j : joueur", mode => {
    expect(deviceOf(2, { mode, hostPlays: false })).toBe("joueur");
  });
});

describe("clientFamily", () => {
  it.each([
    [SAFARI_MAC, "Safari/Mac"],
    [EDGE_WIN, "Edge/Windows"],
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1", "Safari/iOS"],
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1", "Chrome/iOS"],
    ["Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36", "Chrome/Android"],
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0", "Firefox/Windows"],
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) discord/1.0.9175 Chrome/128.0 Electron/32.2.7 Safari/537.36", "Discord/Windows"],
    [undefined, "Autre/Autre"],
  ])("%s -> %s", (ua, expected) => {
    expect(clientFamily(ua)).toBe(expected);
  });
});
