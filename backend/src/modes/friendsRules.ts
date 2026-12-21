/**
 * Entre amis : chacun sur son telephone, tout le monde joue, hote compris, et
 * chacun ramene sa musique.
 */
import { GameMode } from "../types/game";
import type { MusicProvider } from "../types/user";
import type { ProviderFilter } from "../services/trackResolution";
import type { GameModeRules, ModeRefusal, MusicContributorsInput } from "./gameModeRules";

export class FriendsRules implements GameModeRules {
  readonly mode = GameMode.FRIENDS;
  readonly engine = "realtime" as const;
  readonly hostPlaysOption = false;
  readonly canReturnToLobby = true;
  readonly introOnFirstGame = false;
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

  hostAnswers(_hostPlays: boolean): boolean {
    return true;
  }

  hostIsPresenterOnly(_hostPlays: boolean): boolean {
    return false;
  }

  sessionProvider(preferred: MusicProvider): ProviderFilter {
    return preferred;
  }

  musicContributors(input: MusicContributorsInput): number[] {
    return [...input.playerIds];
  }
}
