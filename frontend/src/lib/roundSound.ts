// Le son de la manche (T57) : le calque « Touche l'écran », le volume de
// depart et le petit rapport envoye au serveur. Logique pure, testee seule.
import type { GameMode } from "./gameModes"

/** Le texte du calque, sur l'appareil qui diffuse. */
export const SOUND_UNLOCK_TEXT = "Touche l'écran pour lancer le son"

/** Rien ne tourne 2 s apres le depart : le calque s'affiche. */
export const SOUND_CHECK_MS = 2000
/** Le rapport part 3 s apres le depart. */
export const SOUND_REPORT_MS = 3000
/** Ecart entre les deux mesures qui disent si l'extrait avance. */
export const SOUND_SAMPLE_GAP_MS = 300

export type SoundPlayResult = "ok" | "not_allowed" | "error" | "pending"

export type SoundSample = { playing: boolean; position: number }

export type SoundReport = {
  round: number
  result: SoundPlayResult
  paused: boolean
  advancing: boolean
  volume: number
  muted: boolean
}

export function playResultOf(err: unknown): SoundPlayResult {
  return (err as { name?: unknown } | null)?.name === "NotAllowedError" ? "not_allowed" : "error"
}

/** Lecture interrompue (piste changee entre-temps) : pas un lien mort. */
export function isAbortError(err: unknown): boolean {
  return (err as { name?: unknown } | null)?.name === "AbortError"
}

/** L'extrait tourne vraiment : il joue, et sa position a bouge entre deux mesures. */
export function soundRunning(before: SoundSample, after: SoundSample): boolean {
  return after.playing && Number.isFinite(after.position) && after.position !== before.position
}

/**
 * Attente avant une mesure, comptee depuis le depart de l'extrait. Un ecran
 * arrive en cours de manche (ou qui vient de recevoir un lien neuf) laisse au
 * moins ce meme temps a sa propre lecture.
 */
export function soundDelay(startAt: number, now: number, afterMs: number): number {
  return Math.max(startAt + afterMs - now, afterMs)
}

/**
 * Volume de depart. Autour d'une table, l'appareil qui diffuse part a 100 %
 * (l'ecran central doit couvrir la piece), comme le telephone ou il n'y a pas
 * de curseur. Un volume regle a la main pendant la visite est garde.
 */
export function startVolume(opts: { mode: GameMode; narrowScreen: boolean; chosen: boolean; current: number }): number {
  if (opts.chosen) return opts.current
  if (opts.narrowScreen || opts.mode === "event") return 1
  return opts.current
}
