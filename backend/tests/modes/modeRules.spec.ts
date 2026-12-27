// T63 : les regles de chaque mode et le registre. Aucune base.
// Chaque attente reprend ce que fait aujourd'hui la comparaison de mode
// correspondante (roomsController, socketHandlers, realtimeGame, audioReport).

jest.mock("../../src/services/gamePersistence", () => ({
  markMultiplayerRoomFinished: jest.fn(async () => undefined),
  markStreamerSessionFinished: jest.fn(async () => undefined),
}));

import { GameMode } from "../../src/types/game";
import { isKnownMode, modeRules, rulesForStoredMode, UnknownGameModeError } from "../../src/modes/registry";
import { bootstrapStreamerGame, clearAllStreamerGamesForTests } from "../../src/services/streamerGame";

const env = { ...process.env };

afterEach(() => {
  process.env = { ...env };
  clearAllStreamerGamesForTests();
});

const contributors = {
  hostUserId: 1,
  playerIds: [2, 3],
  memberIds: [1, 2, 3, 4, 2],
  sittingOut: new Set([4]),
};

describe("registre", () => {
  it("chaque mode du type partage a ses regles", () => {
    for (const mode of Object.values(GameMode)) {
      expect(modeRules(mode).mode).toBe(mode);
    }
  });

  it("un mode inconnu leve une erreur, sans retomber sur un autre mode", () => {
    expect(() => modeRules("radio")).toThrow(UnknownGameModeError);
    expect(() => modeRules("")).toThrow("Mode de jeu inconnu");
    // La casse compte : la creation d'une salle met le mode en minuscules avant.
    expect(() => modeRules("FRIENDS")).toThrow(UnknownGameModeError);
  });

  it("isKnownMode valide un mode recu de l'exterieur", () => {
    expect(isKnownMode("event")).toBe(true);
    expect(isKnownMode("radio")).toBe(false);
    expect(isKnownMode(null)).toBe(false);
    expect(isKnownMode(42)).toBe(false);
    expect(isKnownMode("__proto__")).toBe(false);
  });

  it("isKnownMode ne corrige ni la casse ni les espaces : l'appelant normalise avant", () => {
    expect(isKnownMode("Event")).toBe(false);
    expect(isKnownMode("STREAMER")).toBe(false);
    expect(isKnownMode(" event")).toBe(false);
    expect(isKnownMode("friends ")).toBe(false);
    expect(isKnownMode("")).toBe(false);
  });
});

describe("mode lu en base (rulesForStoredMode)", () => {
  it("un mode connu donne ses regles", () => {
    for (const mode of Object.values(GameMode)) expect(rulesForStoredMode(mode)).toBe(modeRules(mode));
  });

  it("une valeur ancienne ou NULL se joue comme friends, sans erreur", () => {
    for (const stored of ["radio", "", null, undefined, 3]) {
      expect(rulesForStoredMode(stored)).toBe(modeRules(GameMode.FRIENDS));
    }
  });
});

describe("entre amis", () => {
  const rules = modeRules(GameMode.FRIENDS);

  it("partie entre joueurs de la salle, retour en salle d'attente possible", () => {
    expect(rules.engine).toBe("realtime");
    expect(rules.canReturnToLobby).toBe(true);
    expect(rules.introOnFirstGame).toBe(false);
    expect(rules.minRoomPlayers).toBe(2);
  });

  it("ni la creation ni l'entree ne sont refusees par le mode", () => {
    expect(rules.creationRefusal()).toBeNull();
    expect(rules.joinRefusal(false)).toBeNull();
  });

  it("startRefusal vaut null, meme avec le mode streamer coupe", () => {
    expect(rules.startRefusal("AMIS01")).toBeNull();
    process.env.STREAMER_MODE = "off";
    expect(rules.startRefusal("AMIS01")).toBeNull();
  });

  it("l'hote joue toujours, sans reglage « Je joue aussi »", () => {
    expect(rules.hostPlaysOption).toBe(false);
    expect(rules.hostAnswers(false)).toBe(true);
    expect(rules.hostAnswers(true)).toBe(true);
    expect(rules.hostIsPresenterOnly(false)).toBe(false);
    expect(rules.hostIsPresenterOnly(true)).toBe(false);
  });

  it("garde le fournisseur de l'hote", () => {
    expect(rules.sessionProvider("spotify")).toBe("spotify");
    expect(rules.sessionProvider("guest")).toBe("guest");
  });

  it("la musique vient des joueurs de la partie", () => {
    expect(rules.musicContributors(contributors)).toEqual([2, 3]);
  });
});

describe("autour d'une table", () => {
  const rules = modeRules(GameMode.EVENT);

  it("partie entre joueurs de la salle, explication avant la 1re partie", () => {
    expect(rules.engine).toBe("realtime");
    expect(rules.canReturnToLobby).toBe(true);
    expect(rules.introOnFirstGame).toBe(true);
    expect(rules.minRoomPlayers).toBe(2);
  });

  it("ni la creation ni l'entree ne sont refusees par le mode", () => {
    expect(rules.creationRefusal()).toBeNull();
    expect(rules.joinRefusal(false)).toBeNull();
  });

  it("startRefusal vaut null, meme avec le mode streamer coupe", () => {
    expect(rules.startRefusal("TABL01")).toBeNull();
    process.env.STREAMER_MODE = "off";
    expect(rules.startRefusal("TABL01")).toBeNull();
  });

  it("l'hote qui presente ne repond pas, sauf « Je joue aussi »", () => {
    expect(rules.hostPlaysOption).toBe(true);
    expect(rules.hostAnswers(false)).toBe(false);
    expect(rules.hostAnswers(true)).toBe(true);
    expect(rules.hostIsPresenterOnly(false)).toBe(true);
    expect(rules.hostIsPresenterOnly(true)).toBe(false);
  });

  it("bibliotheques melangees : « any », sauf un hote invite", () => {
    expect(rules.sessionProvider("deezer")).toBe("any");
    expect(rules.sessionProvider("guest")).toBe("guest");
  });

  it("toute la salle ramene sa musique, hote compris, sans doublon ni absent", () => {
    expect(rules.musicContributors(contributors)).toEqual([1, 2, 3]);
  });

  it("l'hote note absent (« Je joue aussi » sans repondre) reste le DJ, les autres absents non", () => {
    const hoteAbsent = { ...contributors, sittingOut: new Set([1, 4]) };
    expect(rules.musicContributors(hoteAbsent)).toEqual([1, 2, 3]);
  });
});

describe("avec ta communaute (streamer)", () => {
  const rules = modeRules(GameMode.STREAMER);

  it("tourne sur le moteur streamer, sans salle d'attente ni minimum de joueurs", () => {
    expect(rules.engine).toBe("streamer");
    expect(rules.canReturnToLobby).toBe(false);
    expect(rules.introOnFirstGame).toBe(false);
    expect(rules.minRoomPlayers).toBe(0);
  });

  it("creation refusee quand STREAMER_MODE est coupe", () => {
    process.env.STREAMER_MODE = "off";
    expect(rules.creationRefusal()).toMatchObject({ status: 403, code: "streamer_off" });
  });

  it("creation refusee quand le serveur a deja STREAMER_MAX_GAMES lives", () => {
    process.env.STREAMER_MAX_GAMES = "2";
    bootstrapStreamerGame({ roomCode: "AAA111", hostUserId: 1, rounds: [], subMode: "viewers_only" });
    expect(rules.creationRefusal()).toBeNull();
    bootstrapStreamerGame({ roomCode: "BBB222", hostUserId: 2, rounds: [], subMode: "viewers_only" });
    expect(rules.creationRefusal()).toMatchObject({ status: 503, code: "streamer_full" });
  });

  it("le lancement refuse une salle deja en partie, ou le mode coupe", () => {
    expect(rules.startRefusal("LIVE01")).toBeNull();
    bootstrapStreamerGame({ roomCode: "LIVE01", hostUserId: 1, rounds: [], subMode: "viewers_only" });
    expect(rules.startRefusal("LIVE01")).toMatchObject({ status: 409, code: "room_locked" });
    process.env.STREAMER_MODE = "off";
    expect(rules.startRefusal("LIVE02")).toMatchObject({ status: 403, code: "streamer_off" });
  });

  it("seul le streamer entre dans la salle, le public passe par /live", () => {
    expect(rules.joinRefusal(true)).toBeNull();
    expect(rules.joinRefusal(false)).toMatchObject({ status: 403, code: "streamer_viewer" });
  });

  it("le streamer ne repond pas comme joueur de la salle", () => {
    expect(rules.hostPlaysOption).toBe(false);
    expect(rules.hostAnswers(true)).toBe(false);
    expect(rules.hostAnswers(false)).toBe(false);
  });

  // Aujourd'hui, socketHandlers:441, realtimeGame:435 et audioReport:100 ne
  // traitent l'hote en presentateur qu'en event : jamais l'hote streamer.
  it("le streamer n'est jamais un presentateur de table, alors qu'il ne repond pas comme joueur", () => {
    expect(rules.hostIsPresenterOnly(false)).toBe(false);
    expect(rules.hostIsPresenterOnly(true)).toBe(false);
    expect(rules.hostIsPresenterOnly(false)).not.toBe(!rules.hostAnswers(false));
  });

  it("creation et lancement d'une salle neuve donnent toujours le meme refus", () => {
    process.env.STREAMER_MAX_GAMES = "1";
    const same = () => expect(rules.creationRefusal()).toEqual(rules.startRefusal("NEUF01"));
    same(); // permis
    bootstrapStreamerGame({ roomCode: "AAA111", hostUserId: 1, rounds: [], subMode: "viewers_only" });
    same(); // plein
    expect(rules.creationRefusal()).toMatchObject({ code: "streamer_full" });
    process.env.STREAMER_MODE = "off";
    same(); // coupe
    expect(rules.creationRefusal()).toMatchObject({ code: "streamer_off" });
  });

  it("toute la musique vient du streamer", () => {
    expect(rules.sessionProvider("spotify")).toBe("any");
    expect(rules.sessionProvider("guest")).toBe("guest");
    expect(rules.musicContributors(contributors)).toEqual([1]);
  });
});
