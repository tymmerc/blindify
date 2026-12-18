// L'hote seul dans sa salle d'attente (T62) : une ligne discrete lui propose
// un solo avec la musique qu'il a deja importee, sans recoller de lien.
// Logique pure, testee dans soloWhileWaiting.test.ts.

/**
 * Le solo sur la bibliotheque du joueur (source library, le defaut de
 * GameClient) : 10 titres, comme le classique propose par defaut. Le serveur
 * pioche dans ses morceaux importes (gamesController.startSoloGame).
 */
export const SOLO_WHILE_WAITING_HREF = "/solo/?source=library&count=10"

/**
 * Nombre de titres que le solo jouera : seulement les cartes cochees, comme le
 * tirage (userTracks PLAYS_TONIGHT) et le compteur du panneau MusicLibrary.
 * /api/links renvoie un count(*) de Postgres, donc une chaine ("24") : on convertit.
 */
export function libraryTrackCount(links: readonly { track_count: number | string; active: boolean }[]): number {
  return links.reduce((sum, l) => {
    if (!l.active) return sum
    const n = Number(l.track_count)
    return sum + (Number.isFinite(n) && n > 0 ? n : 0)
  }, 0)
}

export interface SoloWhileWaitingInput {
  isHost: boolean
  /** Joueurs dans la salle, l'hote compris. */
  players: number
  /** Activite Discord : pas de nouvel onglet dans l'iframe, et le salon vocal est la salle. */
  discord: boolean
  /** Titres importes par l'hote ; 0 tant que la bibliotheque n'est pas chargee. */
  libraryTracks: number
}

/**
 * La ligne s'affiche seulement chez l'hote, seul dans la salle, hors Discord,
 * avec de la musique deja importee. Sans musique, pas de ligne : le panneau
 * « Ta musique » et son champ d'import sont juste a cote.
 */
export function showSoloWhileWaiting({ isHost, players, discord, libraryTracks }: SoloWhileWaitingInput): boolean {
  return isHost && !discord && players <= 1 && libraryTracks > 0
}
