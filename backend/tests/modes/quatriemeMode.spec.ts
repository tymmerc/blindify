// T63, le jalon : un 4e mode ajoute dans ce seul fichier passe par le registre.
//
// Le mode « radio » n'existe nulle part ailleurs : ni dans le type partage
// GameMode, ni dans le registre du jeu. Le test monte son propre registre avec
// la meme fonction que le jeu (createModeRegistry), a partir de la liste du jeu
// plus une ligne. Le registre du jeu n'est pas modifie : rien ne fuit vers les
// autres tests, et le code de production n'a pas de porte « pour les tests ».

import type { GameMode } from "../../src/types/game";
import type { MusicProvider } from "../../src/types/user";
import type { GameModeRules, ModeRefusal, MusicContributorsInput } from "../../src/modes/gameModeRules";
import { createModeRegistry, isKnownMode, MODE_RULES, modeRules } from "../../src/modes/registry";

/** Une radio : l'hote passe les morceaux, tout le monde devine, lui non plus. */
class RadioRules implements GameModeRules<"radio"> {
  readonly mode = "radio" as const;
  readonly engine = "realtime" as const;
  readonly hostPlaysOption = false;
  readonly canReturnToLobby = true;
  readonly introOnFirstGame = false;
  readonly minRoomPlayers = 1;

  creationRefusal(): ModeRefusal | null {
    return null;
  }

  joinRefusal(_isHost: boolean): ModeRefusal | null {
    return null;
  }

  startRefusal(_roomCode: string): ModeRefusal | null {
    return null;
  }

  hostAnswers(_hostPlays: boolean): boolean {
    return false;
  }

  hostIsPresenterOnly(_hostPlays: boolean): boolean {
    return false;
  }

  sessionProvider(_preferred: MusicProvider): "any" {
    return "any";
  }

  musicContributors(input: MusicContributorsInput): number[] {
    return [input.hostUserId];
  }
}

const registry = createModeRegistry<GameMode | "radio">([...MODE_RULES, new RadioRules()]);

/**
 * Un appelant tel qu'il sera apres la migration : il ne connait que
 * l'interface, jamais le nom d'un mode.
 */
function playersWhoAnswer(rules: GameModeRules<string>, memberIds: number[], hostUserId: number, hostPlays: boolean): number[] {
  return memberIds.filter(id => id !== hostUserId || rules.hostAnswers(hostPlays));
}

describe("un 4e mode en un seul fichier", () => {
  it("le registre trouve le mode ajoute", () => {
    expect(registry.isKnownMode("radio")).toBe(true);
    expect(registry.modeRules("radio")).toBeInstanceOf(RadioRules);
  });

  it("les trois modes du jeu restent les memes", () => {
    for (const mode of ["friends", "event", "streamer"]) {
      expect(registry.modeRules(mode)).toBe(modeRules(mode));
    }
  });

  it("le code ecrit pour l'interface marche avec le nouveau mode sans changer", () => {
    const radio = registry.modeRules("radio");
    expect(playersWhoAnswer(radio, [1, 2, 3], 1, true)).toEqual([2, 3]);
    expect(radio.musicContributors({ hostUserId: 1, playerIds: [2, 3], memberIds: [1, 2, 3], sittingOut: new Set() })).toEqual([1]);
    expect(playersWhoAnswer(registry.modeRules("friends"), [1, 2, 3], 1, false)).toEqual([1, 2, 3]);
  });

  it("le registre du jeu ne connait pas le mode du test", () => {
    expect(isKnownMode("radio")).toBe(false);
    expect(() => modeRules("radio")).toThrow("Mode de jeu inconnu : radio");
  });

  it("deux regles pour le meme mode sont refusees", () => {
    expect(() => createModeRegistry<GameMode | "radio">([...MODE_RULES, new RadioRules(), new RadioRules()])).toThrow("Mode en double");
  });
});
