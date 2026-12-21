/**
 * Les regles d'un mode de jeu (T63, patron Strategy).
 *
 * Chaque question que le code se pose aujourd'hui avec `mode === ...` devient
 * une methode ici. Une implementation par mode (friendsRules.ts, eventRules.ts,
 * streamerRules.ts), choisie par le registre (registry.ts). La liste vient des
 * 26 comparaisons mesurees le 21/12 sur main b8a14eee : chaque membre sert au
 * moins une de ces lignes, rien de plus. Les lignes qui ne demandent que le
 * moteur liront `engine` ; deux restent des exceptions (le repli sur friends a
 * la creation d'une salle, la constante passee a handleStreamerGuess).
 *
 * hostAnswers et hostIsPresenterOnly ne sont pas l'inverse l'un de l'autre :
 * l'hote streamer ne repond pas comme joueur de la salle (hostAnswers faux),
 * sans etre pour autant un presentateur de table (hostIsPresenterOnly faux).
 *
 * Le parametre M laisse un test enregistrer un mode factice sans toucher au
 * type partage GameMode (voir tests/modes/quatriemeMode.spec.ts).
 */
import type { GameMode } from "../types/game";
import type { MusicProvider } from "../types/user";
import type { ProviderFilter } from "../services/trackResolution";

/** Un refus a renvoyer tel quel au client (statut HTTP, code, phrase). */
export type ModeRefusal = { status: number; code: string; message: string };

/**
 * Le moteur qui fait tourner la partie : realtimeGame.ts (manches entre
 * joueurs de la salle) ou streamerGame.ts (le public d'un live, overlay, chat).
 */
export type GameEngine = "realtime" | "streamer";

/** Ce que le lancement sait au moment de choisir qui ramene la musique. */
export type MusicContributorsInput = {
  hostUserId: number;
  /** Les joueurs qui repondent a cette partie, absents (T22) deja retires. */
  playerIds: readonly number[];
  /** Tous les membres de la salle, hote compris. */
  memberIds: readonly number[];
  /** Les absents de la partie d'avant (T22) : leur musique ne joue pas. */
  sittingOut: ReadonlySet<number>;
};

export interface GameModeRules<M extends string = GameMode> {
  readonly mode: M;

  /** Quel moteur fait tourner la partie, et donc qui a un public en direct. */
  readonly engine: GameEngine;

  /** L'hote peut-il choisir de jouer aussi (« Je joue aussi », host_plays) ? */
  readonly hostPlaysOption: boolean;

  /** L'hote peut-il ramener tout le monde dans la salle d'attente ? */
  readonly canReturnToLobby: boolean;

  /** L'explication de la table avant la 1re partie de la salle. */
  readonly introOnFirstGame: boolean;

  /** Joueurs de la salle qu'il faut au moins pour lancer (0 : le public joue ailleurs). */
  readonly minRoomPlayers: number;

  /** Peut-on creer une salle de ce mode maintenant ? Null si oui. */
  creationRefusal(): ModeRefusal | null;

  /** Cette personne peut-elle entrer dans la salle ? Null si oui. */
  joinRefusal(isHost: boolean): ModeRefusal | null;

  /** Peut-on lancer la partie de cette salle maintenant ? Null si oui. */
  startRefusal(roomCode: string): ModeRefusal | null;

  /** L'hote est-il un des joueurs qui repondent aux manches de la salle ? (tirage des joueurs au lancement) */
  hostAnswers(hostPlays: boolean): boolean;

  /** L'hote presente-t-il sans jouer (ecran de table) ? Vrai seulement en event sans « Je joue aussi ». */
  hostIsPresenterOnly(hostPlays: boolean): boolean;

  /** Le fournisseur note sur la partie, a partir de celui de l'hote. */
  sessionProvider(preferred: MusicProvider): ProviderFilter;

  /** Les joueurs dont la musique alimente la partie. */
  musicContributors(input: MusicContributorsInput): number[];
}
