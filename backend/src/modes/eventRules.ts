/**
 * Autour d'une table : l'hote presente sur un ecran partage, ou joue aussi
 * s'il l'a choisi (host_plays). Il reste le DJ dans les deux cas.
 */
import { GameMode } from "../types/game";
import type { MusicProvider } from "../types/user";
import type { ProviderFilter } from "../services/trackResolution";
import type { GameModeRules, ModeRefusal, MusicContributorsInput } from "./gameModeRules";

export class EventRules implements GameModeRules {
  readonly mode = GameMode.EVENT;
  readonly engine = "realtime" as const;
  readonly hostPlaysOption = true;
  readonly canReturnToLobby = true;
  readonly introOnFirstGame = true;
  readonly minRoomPlayers = 2;

  creationRefusal(): ModeRefusal | null {
    return null;
  }

  joinRefusal(_isHost: boolean): ModeRefusal | null {
    return null;
  }

  startRefusal(_roomCode: string): ModeRefusal | null {
    return null;
  }

  /** L'hote qui presente ne repond pas, sauf « Je joue aussi ». */
  hostAnswers(hostPlays: boolean): boolean {
    return hostPlays;
  }

  hostIsPresenterOnly(hostPlays: boolean): boolean {
    return !hostPlays;
  }

  /** Les bibliotheques de la table sont melangees : pas un seul fournisseur. */
  sessionProvider(preferred: MusicProvider): ProviderFilter {
    return preferred === "guest" ? "guest" : "any";
  }

  /** Toute la salle, hote presentateur compris : sa musique joue meme s'il ne joue pas. */
  musicContributors(input: MusicContributorsInput): number[] {
    // L'hote est le DJ : note absent comme joueur, sa musique joue quand meme.
    return Array.from(new Set([input.hostUserId, ...input.memberIds]))
      .filter(id => id === input.hostUserId || !input.sittingOut.has(id));
  }
}
