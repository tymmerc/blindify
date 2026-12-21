/**
 * Avec ta communaute (T5) : le streamer seul dans la salle, le public joue
 * depuis /live. Les regles delegent au moteur streamer existant : la creation
 * et le lancement passent par la meme fonction (services/streamerAdmission.ts).
 */
import { GameMode } from "../types/game";
import type { MusicProvider } from "../types/user";
import type { ProviderFilter } from "../services/trackResolution";
import { streamerCreationRefusal, streamerStartRefusal } from "../services/streamerAdmission";
import type { GameModeRules, ModeRefusal, MusicContributorsInput } from "./gameModeRules";

export class StreamerRules implements GameModeRules {
  readonly mode = GameMode.STREAMER;
  readonly engine = "streamer" as const;
  readonly hostPlaysOption = false;
  readonly canReturnToLobby = false;
  readonly introOnFirstGame = false;
  readonly minRoomPlayers = 0;

  /** Interrupteur STREAMER_MODE, puis plafond STREAMER_MAX_GAMES, avant que le streamer prepare son OBS. */
  creationRefusal(): ModeRefusal | null {
    return streamerCreationRefusal();
  }

  /** Le public passe par /live : sa musique alimenterait la partie, et la salle sert le corrige. */
  joinRefusal(isHost: boolean): ModeRefusal | null {
    if (isHost) return null;
    return {
      status: 403,
      code: "streamer_viewer",
      message: "Pour jouer pendant un live, passe par la page /live avec le code du stream.",
    };
  }

  startRefusal(roomCode: string): ModeRefusal | null {
    return streamerStartRefusal(roomCode);
  }

  /** Le streamer repond par son propre chemin (game:guess), pas comme joueur de la salle. */
  hostAnswers(_hostPlays: boolean): boolean {
    return false;
  }

  /** Le streamer n'est pas un presentateur de table : il joue sur son live. */
  hostIsPresenterOnly(_hostPlays: boolean): boolean {
    return false;
  }

  sessionProvider(preferred: MusicProvider): ProviderFilter {
    return preferred === "guest" ? "guest" : "any";
  }

  /** Toute la musique vient du streamer. */
  musicContributors(input: MusicContributorsInput): number[] {
    return [input.hostUserId];
  }
}
