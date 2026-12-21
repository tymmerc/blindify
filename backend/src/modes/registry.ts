/**
 * Le registre des modes (T63) : un mode inconnu leve une erreur au lieu de
 * retomber en silence sur un autre mode.
 *
 * Ajouter un mode cote backend : son fichier de regles, puis une ligne dans
 * MODE_RULES. Un vrai 4e mode demande aussi le type partage (shared/src/game.ts
 * et ses deux copies), le front et la contrainte CHECK de game_feedback.mode.
 */
import { GameMode } from "../types/game";
import type { GameModeRules } from "./gameModeRules";
import { EventRules } from "./eventRules";
import { FriendsRules } from "./friendsRules";
import { StreamerRules } from "./streamerRules";

export class UnknownGameModeError extends Error {
  constructor(readonly mode: string) {
    super(`Mode de jeu inconnu : ${mode}`);
    this.name = "UnknownGameModeError";
  }
}

export type ModeRegistry<M extends string> = {
  /** Les regles du mode ; leve UnknownGameModeError si le mode n'est pas enregistre. */
  modeRules(mode: string): GameModeRules<M>;
  /** Pour valider un mode recu de l'exterieur (creation d'une salle). */
  isKnownMode(value: unknown): value is M;
};

/**
 * Construit un registre a partir d'une liste de regles. Exporte pour qu'un
 * test monte son propre registre avec un mode factice, sans modifier celui du
 * jeu.
 */
export function createModeRegistry<M extends string>(all: readonly GameModeRules<M>[]): ModeRegistry<M> {
  const byMode = new Map<string, GameModeRules<M>>();
  for (const rules of all) {
    if (byMode.has(rules.mode)) throw new Error(`Mode en double dans le registre : ${rules.mode}`);
    byMode.set(rules.mode, rules);
  }
  return {
    modeRules(mode: string): GameModeRules<M> {
      const rules = byMode.get(mode);
      if (!rules) throw new UnknownGameModeError(mode);
      return rules;
    },
    isKnownMode(value: unknown): value is M {
      return typeof value === "string" && byMode.has(value);
    },
  };
}

/** Les modes du jeu : une ligne par mode. */
export const MODE_RULES: readonly GameModeRules[] = [
  new FriendsRules(),
  new EventRules(),
  new StreamerRules(),
];

const registry = createModeRegistry<GameMode>(MODE_RULES);

export const modeRules = registry.modeRules;
export const isKnownMode = registry.isKnownMode;

/**
 * Les regles d'un mode lu en base (multiplayer_rooms.mode, sans CHECK). Une
 * valeur ancienne ou NULL se jouait comme friends avant T63 : on garde ce repli.
 */
export function rulesForStoredMode(mode: unknown): GameModeRules {
  return modeRules(isKnownMode(mode) ? mode : GameMode.FRIENDS);
}
