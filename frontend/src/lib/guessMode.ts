// « On devine » (T55) : l'hote choisit dans la salle d'attente ce que les
// joueurs devinent. Le serveur juge (backend/src/services/guessMode.ts) ; ici,
// seulement ce qu'on affiche.
import type { GuessMode } from "./types"

export const GUESS_MODE_CHOICES: ReadonlyArray<{ value: GuessMode; label: string }> = [
  { value: "both", label: "Titre et artiste" },
  { value: "title", label: "Le titre" },
  { value: "artist", label: "L'artiste" },
]

/** Valeur venue de la salle ou de l'etat de partie : vide ou inconnue = titre et artiste. */
export function toGuessMode(value: unknown): GuessMode {
  return value === "title" || value === "artist" ? value : "both"
}

/** Le champ titre s'affiche-t-il ? */
export function asksTitle(mode: GuessMode): boolean {
  return mode !== "artist"
}

/** Le champ artiste s'affiche-t-il ? */
export function asksArtist(mode: GuessMode): boolean {
  return mode !== "title"
}

/** Ce qu'on lit au-dessus des reponses a la revelation. */
export function answersCaption(mode: GuessMode): string {
  return mode === "title" ? "titre" : mode === "artist" ? "artiste" : "titre · artiste"
}
