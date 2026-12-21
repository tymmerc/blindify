/**
 * Une partie streamer est-elle permise ? Interrupteur STREAMER_MODE, partie
 * deja lancee dans la salle, plafond STREAMER_MAX_GAMES. Une seule fonction
 * pour la creation de la salle et pour le lancement (T63), pour qu'elles ne
 * puissent pas diverger. Avant T63, ce code etait dans streamerController.
 */
import { maxStreamerGames, streamerModeEnabled } from "./streamerConfig";
import { activeStreamerGames, getStreamerState } from "./streamerGame";

export type StreamerStartRefusal = { status: number; code: string; message: string };

/**
 * Null si la partie est permise. roomCode null : une salle pas encore creee,
 * donc ni partie deja lancee ni place a ne pas compter.
 */
function streamerRefusal(roomCode: string | null): StreamerStartRefusal | null {
  if (!streamerModeEnabled()) {
    return { status: 403, code: "streamer_off", message: "Le mode streamer est fermé pour le moment." };
  }
  const live = roomCode ? getStreamerState(roomCode) : undefined;
  if (live && live.phase !== "GAME_OVER") {
    return { status: 409, code: "room_locked", message: "La partie a déjà démarré" };
  }
  // La partie de la salle elle-meme ne compte pas : elle reprend sa place.
  const others = activeStreamerGames().filter(code => code !== roomCode);
  if (others.length >= maxStreamerGames()) {
    return {
      status: 503,
      code: "streamer_full",
      message: "Trop de lives en même temps sur Blindz. Réessaie dans quelques minutes.",
    };
  }
  return null;
}

/** Au lancement d'une partie streamer. */
export function streamerStartRefusal(roomCode: string): StreamerStartRefusal | null {
  return streamerRefusal(roomCode);
}

/** A la creation d'une salle streamer : on le dit avant que le streamer prepare son OBS. */
export function streamerCreationRefusal(): StreamerStartRefusal | null {
  return streamerRefusal(null);
}
