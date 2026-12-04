/**
 * « On devine » (T55) : le titre et l'artiste, le titre seul ou l'artiste seul.
 * Les regles seules, puis la partie : seul l'element demande est juge, et ce
 * qui est tape dans le champ non demande n'existe pas.
 */
import { answerForMode, guessModeOrDefault, judgeForMode, parseGuessMode } from "../../src/services/guessMode";
import {
  bootstrapGameState,
  clearGame,
  gameStateSnapshot,
  recordAnswer,
  revealRound,
  startNextRound,
  type RoundTrack,
} from "../../src/services/realtimeGame";
import type { GuessMode } from "../../src/types/game";

describe("parseGuessMode / guessModeOrDefault", () => {
  it("n'accepte que les trois valeurs", () => {
    expect(["both", "title", "artist"].map(parseGuessMode)).toEqual(["both", "title", "artist"]);
    for (const bad of ["TITLE", "titre", "", " title", null, undefined, 1, {}, ["title"]]) {
      expect(parseGuessMode(bad)).toBeNull();
    }
  });

  it("une salle d'avant (NULL) ou une valeur inconnue : titre et artiste", () => {
    expect(guessModeOrDefault(null)).toBe("both");
    expect(guessModeOrDefault(undefined)).toBe("both");
    expect(guessModeOrDefault("n'importe quoi")).toBe("both");
    expect(guessModeOrDefault("artist")).toBe("artist");
  });
});

describe("answerForMode", () => {
  const answer = { guess: "Song Artist", guessTitle: "Song", guessArtist: "Artist" };

  it("titre et artiste : la reponse telle quelle", () => {
    expect(answerForMode("both", answer)).toEqual({ guess: "Song Artist", guessTitle: "Song", guessArtist: "Artist" });
  });

  it("un seul element : seul le champ demande est garde", () => {
    expect(answerForMode("title", answer)).toEqual({ guess: "Song", guessTitle: "Song", guessArtist: null });
    expect(answerForMode("artist", answer)).toEqual({ guess: "Artist", guessTitle: null, guessArtist: "Artist" });
  });

  it("un seul element : le champ absent ou la saisie d'un bloc ne valent rien", () => {
    expect(answerForMode("artist", { guess: "Song Artist", guessTitle: "Artist" })).toEqual({ guess: "", guessTitle: null, guessArtist: null });
    expect(answerForMode("title", { guess: "Song Artist" })).toEqual({ guess: "", guessTitle: null, guessArtist: null });
  });
});

describe("judgeForMode", () => {
  const close = { verdict: "close" as const, matchedTitle: true, matchedArtist: false };

  it("titre et artiste : le verdict du juge, « Presque » compris", () => {
    expect(judgeForMode("both", close)).toEqual({ titleOk: true, artistOk: false, verdict: "close" });
  });

  it("un seul element : juste ou faux, jamais « Presque »", () => {
    expect(judgeForMode("title", close)).toEqual({ titleOk: true, artistOk: false, verdict: "correct" });
    expect(judgeForMode("artist", close)).toEqual({ titleOk: false, artistOk: false, verdict: "wrong" });
  });
});

describe("dans la partie (horloge serveur)", () => {
  const ROOM = "TEST_GUESS_MODE_ROOM";
  const DURATION = 20_000;
  let now = 0;
  const tracks: RoundTrack[] = Array.from({ length: 3 }, (_, i) => ({
    round: i + 1,
    trackId: `t${i + 1}`,
    title: `Mistral ${i + 1}`,
    artist: `Gagnant ${i + 1}`,
    previewUrl: null,
    metadata: { owner_user_id: 3 },
  }));

  function setup(guessMode?: GuessMode) {
    clearGame(ROOM);
    bootstrapGameState({
      roomCode: ROOM,
      hostUserId: 1,
      tracks,
      participants: [1, 2, 3].map(userId => ({ userId, username: `P${userId}` })),
      mode: "friends",
      config: { roundDurationMs: DURATION, guessMode },
    });
  }

  beforeEach(() => {
    now = 7_000_000;
    jest.spyOn(Date, "now").mockImplementation(() => now);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    clearGame(ROOM);
  });

  it("sans reglage, la partie reste en titre et artiste (Presque a moitie)", () => {
    setup();
    startNextRound(ROOM);
    recordAnswer(ROOM, 2, "", null, "Mistral 1", "");
    const p = revealRound(ROOM)!.players[2];
    expect(p.lastVerdict).toBe("close");
    expect(p.lastGained).toBe(500);
  });

  it("titre seul : le titre juste rapporte le plein, l'artiste tape est jete", () => {
    setup("title");
    startNextRound(ROOM);
    now += 5_000;
    recordAnswer(ROOM, 2, "Mistral 1 Gagnant 1", null, "Mistral 1", "Gagnant 1");
    recordAnswer(ROOM, 3, "", null, "nope", "Gagnant 1");
    const state = revealRound(ROOM)!;
    // 5 s sur 20 : 875, sans moitie.
    expect(state.players[2]).toEqual(expect.objectContaining({
      lastVerdict: "correct", lastGained: 875, lastTitleOk: true, lastArtistOk: false,
      lastGuessTitle: "Mistral 1", lastGuessArtist: null, correct: 1, streak: 1,
    }));
    // L'artiste juste ne compte pas quand on devine le titre.
    expect(state.players[3]).toEqual(expect.objectContaining({ lastVerdict: "wrong", lastGained: 0, lastGuessArtist: null }));
  });

  it("artiste seul : un titre envoye ne marque rien, meme l'artiste tape dans le champ titre", () => {
    setup("artist");
    startNextRound(ROOM);
    // Le juge croise les champs (« damso » dans le champ titre) : pas ici.
    recordAnswer(ROOM, 2, "Gagnant 1", null, "Gagnant 1", "");
    recordAnswer(ROOM, 3, "", null, "Mistral 1", "");
    recordAnswer(ROOM, 1, "", null, "", "gagnant 1");
    const state = revealRound(ROOM)!;
    expect(state.players[2]).toEqual(expect.objectContaining({ lastVerdict: "wrong", lastGained: 0, lastGuessTitle: null }));
    expect(state.players[3]).toEqual(expect.objectContaining({ lastVerdict: "wrong", lastGained: 0 }));
    expect(state.players[1]).toEqual(expect.objectContaining({ lastVerdict: "correct", lastGained: 1000, lastArtistOk: true, lastTitleOk: false }));
  });

  it("artiste seul : la serie se prolonge manche apres manche", () => {
    setup("artist");
    const gained: number[] = [];
    for (const round of [1, 2, 3]) {
      startNextRound(ROOM);
      recordAnswer(ROOM, 2, "", null, "", `Gagnant ${round}`);
      gained.push(revealRound(ROOM)!.players[2].lastGained ?? -1);
    }
    expect(gained).toEqual([1000, 1100, 1200]);
  });

  it("le mode est public, la reponse reste cachee pendant la manche", () => {
    setup("title");
    startNextRound(ROOM);
    recordAnswer(ROOM, 2, "", null, "Mistral 1", "");
    const snap = gameStateSnapshot(ROOM)!;
    expect(snap.config.guessMode).toBe("title");
    expect(snap.currentTrack?.title).toBe("");
    expect(snap.currentTrack?.artist).toBe("");
    expect(snap.players[2].lastGuessTitle).toBeNull();
    expect(snap.players[2].lastVerdict).toBeUndefined();
  });
});
