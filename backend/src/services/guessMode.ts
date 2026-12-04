/**
 * « On devine » (T55) : l'hote choisit dans la salle d'attente ce que les
 * joueurs devinent, le titre et l'artiste (defaut), le titre seul ou
 * l'artiste seul. Le serveur seul tranche : ce qui est tape dans le champ
 * qui n'est pas demande n'existe pas, et un seul element demande se juge
 * juste ou faux (pas de « Presque »).
 */
import type { GuessMode } from "../types/game";
import type { GuessDetail, Verdict } from "./guessMatching";

export type { GuessMode };

export const GUESS_MODES: readonly GuessMode[] = ["both", "title", "artist"];

/** Valeur recue d'un client : une des trois, sinon null (a refuser). */
export function parseGuessMode(value: unknown): GuessMode | null {
  return typeof value === "string" && (GUESS_MODES as readonly string[]).includes(value) ? (value as GuessMode) : null;
}

/** Valeur lue en base ou dans une copie de secours : vide ou inconnue = "both". */
export function guessModeOrDefault(value: unknown): GuessMode {
  return parseGuessMode(value) ?? "both";
}

export type RecordedAnswer = { guess: string; guessTitle: string | null; guessArtist: string | null };

/**
 * Ce qu'on garde d'une reponse. En titre seul ou artiste seul, seul le champ
 * demande compte : l'autre champ et la saisie d'un seul bloc (ancien client)
 * sont jetes, pour qu'un titre envoye en mode « artiste » ne rapporte rien,
 * meme par le jugement croise des champs (guessMatching).
 */
export function answerForMode(
  mode: GuessMode,
  answer: { guess: string; guessTitle?: string | null; guessArtist?: string | null },
): RecordedAnswer {
  if (mode === "both") {
    return { guess: answer.guess, guessTitle: answer.guessTitle ?? null, guessArtist: answer.guessArtist ?? null };
  }
  const asked = ((mode === "title" ? answer.guessTitle : answer.guessArtist) ?? "").trim();
  return {
    guess: asked,
    guessTitle: mode === "title" && asked ? asked : null,
    guessArtist: mode === "artist" && asked ? asked : null,
  };
}

/** Le verdict selon ce qui est demande : l'element non demande n'est jamais juste. */
export function judgeForMode(
  mode: GuessMode,
  detail: Pick<GuessDetail, "verdict" | "matchedTitle" | "matchedArtist">,
): { titleOk: boolean; artistOk: boolean; verdict: Verdict } {
  if (mode === "both") {
    return { titleOk: detail.matchedTitle, artistOk: detail.matchedArtist, verdict: detail.verdict };
  }
  const titleOk = mode === "title" && detail.matchedTitle;
  const artistOk = mode === "artist" && detail.matchedArtist;
  return { titleOk, artistOk, verdict: titleOk || artistOk ? "correct" : "wrong" };
}
