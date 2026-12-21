/**
 * Avec ta communaute (T5) : le streamer seul dans la salle, le public joue
 * depuis /live. Les regles delegent au moteur streamer existant
 * (streamerConfig, streamerGame, streamerStartRefusal), qui reste tel quel.
 */
import { GameMode } from "../types/game";
import type { MusicProvider } from "../types/user";
import type { ProviderFilter } from "../services/trackResolution";
import { maxStreamerGames, streamerModeEnabled } from "../services/streamerConfig";
import { activeStreamerGames } from "../services/streamerGame";
import { streamerStartRefusal } from "../controllers/streamerController";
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
    if (!streamerModeEnabled()) {
      return { status: 403, code: "streamer_off", message: "Le mode streamer est fermé pour le moment." };
    }
    if (activeStreamerGames().length >= maxStreamerGames()) {
      return {
        status: 503,
        code: "streamer_full",
        message: "Trop de lives en même temps sur Blindz. Réessaie dans quelques minutes.",
      };
    }
    return null;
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

  sessionProvider(preferred: MusicProvider): ProviderFilter {
    return preferred === "guest" ? "guest" : "any";
  }

  /** Toute la musique vient du streamer. */
  musicContributors(input: MusicContributorsInput): number[] {
    return [input.hostUserId];
  }
}
