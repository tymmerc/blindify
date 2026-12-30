export type MusicProvider = "spotify" | "deezer" | "apple" | "local" | "guest" | "discord"

export type PresenceContext = { type: "room" | "event"; id: string }

export type FriendPresence = {
  online: boolean
  activity: "idle" | "playing" | "hosting" | "spectating"
  context?: PresenceContext | null
  status: "online" | "offline" | "playing" // legacy, derived server-side
  roomCode: string | null // legacy, derived from context
  updatedAt: number
}

export type UserSummary = {
  id: number
  provider: MusicProvider
  provider_id: string
  username: string | null
  email: string | null
  avatar: string | null
}

export type SoloTrack = {
  round: number
  audioSourceId: string
  type: MusicProvider
  track_id: string
  title: string
  artist: string
  album_cover: string | null
  audio_url: string | null
  /** Partie rapide seulement : sert a redemander un extrait expire. */
  deezer_id?: number
  metadata: Record<string, unknown>
}

export type SoloGameResponse = {
  session: {
    id: number
    mode: string
    difficulty: string
    provider: MusicProvider
    totalRounds: number
    startedAt: string
  }
  tracks: SoloTrack[]
}

export type GameHistoryTrack = {
  title: string
  artist: string
  album_cover: string | null
}

export type GameHistoryEntry = {
  id: number
  mode: string
  difficulty: string
  state: string
  totalRounds: number
  createdAt: string
  score: number
  correct: number
  bestStreak: number
  tracks: GameHistoryTrack[]
}

export type MultiplayerRoom = {
  id: number
  room_code: string
  host_user_id: number
  status: string
  max_players: number
  question_count: number
  difficulty: string
  session_id?: number | null
  auto_advance?: boolean
  host_plays?: boolean
  round_duration_ms?: number | null
  /** Ce qu'on devine (T55) ; null ou absent : titre et artiste. */
  guess_mode?: GuessMode | null
}

export type MultiplayerParticipant = {
  user_id: number
  username: string | null
  /** Photo de profil ou avatar Discord : adresse a passer a PlayerAvatar (T39). */
  avatar?: string | null
  status?: "active" | "away" | "disconnected"
  /** Nombre de titres que ce joueur amene (cartes actives de sa bibliotheque). */
  track_count?: number
}

/**
 * Detail des points d'une manche (T43), au reveal seulement : titre et/ou
 * artiste selon la rapidite, bonus de serie, bonus « qui a ajoute », et le
 * temps de reponse mesure par le serveur (ms, null sans reponse).
 */
export interface RoundPoints {
  answer: number
  streak: number
  owner: number
  ms: number | null
}

export type MultiplayerPlayerState = {
  userId: number
  username: string | null
  avatar?: string | null
  score: number
  hasAnswered: boolean
  isReady: boolean
  lastGuess?: string
  /** Au reveal : le titre et l'artiste tapes, et le pari « qui a ajoute ? » (userId). */
  lastGuessTitle?: string | null
  lastGuessArtist?: string | null
  lastSourceGuess?: number | null
  lastVerdict?: "correct" | "close" | "wrong"
  /** Au reveal (T38) : le titre, l'artiste, le « de qui » de sa reponse etaient-ils justes ? */
  lastTitleOk?: boolean
  lastArtistOk?: boolean
  lastOwnerOk?: boolean
  answerAt?: number | null
  lastGained?: number
  /** Detail des points de la manche (T43), au reveal seulement. */
  lastPoints?: RoundPoints
  totalReactionMs?: number
  accuracy?: number
  rounds?: number
  correct?: number
  streak?: number
  bestStreak?: number
  /** Le serveur a perdu la socket de ce joueur (onglet ferme, reseau coupe). */
  disconnected?: boolean
  /** Absent (T22) : aucune reponse depuis 3 manches. Reste au classement, marque. */
  absent?: boolean
  /** Manches ou il a vraiment repondu (« Je sais pas » compris). */
  answeredRounds?: number
}

/**
 * Joueur arrive pendant une partie (T19) : il regarde, puis joue a partir de
 * la manche suivante. Jamais dans `players` tant qu'il attend.
 */
export interface WaitingPlayer {
  userId: number
  username: string | null
}

/**
 * Partie en veille (T22) : plus aucun joueur connecte (« empty »), ou personne
 * n'a repondu depuis 3 manches (« silent »). En pause, elle s'arrete d'elle-meme
 * a `stopAt` (heure serveur, ms) si personne ne revient.
 */
export interface IdlePause {
  reason: "empty" | "silent"
  stopAt: number
}

export type MultiplayerGameState = {
  roomCode: string
  hostUserId: number | null
  hostPlays?: boolean
  /** Autour d'une table, 1re partie de la salle : explication avant la manche 1. */
  tableIntro?: boolean
  singleContributor?: boolean
  mode: "friends" | "event" | "streamer"
  phase: "LOBBY" | "GUESSING" | "REVEAL" | "FINISHED"
  currentRound: number
  totalRounds: number
  /** Manches demandees par l'hote ; plus que totalRounds s'il manquait des titres jouables. */
  requestedRounds?: number
  /** Pourquoi moins de manches : playlists trop courtes, ou recherches d'extraits Deezer limitees. */
  shortReason?: "library" | "lookup" | null
  currentTrack: {
    round: number
    trackId: string
    audioSourceId?: string | number
    title: string
    artist: string
    album?: string | null
    previewUrl: string | null
    albumCover?: string | null
    metadata?: Record<string, unknown> | null
    ownerChoices?: number[]
    /** false : pas de « qui a ajoute ? » cette manche (moins de 3 joueurs, T7). */
    ownerQuestion?: boolean
    /** « Le morceau de X » : le proprietaire qu'on pouvait designer cette manche (reveal seulement). */
    shownOwner?: { userId: number; username: string | null } | null
    /** Source du morceau : seulement au reveal (caviardee pendant la manche). */
    provider?: string | null
  } | null
  players: Record<number, MultiplayerPlayerState>
  /** Arrives en cours de partie, en attente de la manche suivante (T19). */
  waiting?: WaitingPlayer[]
  /** Partie mise en pause par l'hote. */
  paused?: boolean
  /** Pause de veille posee par le serveur (T22) ; null sinon. */
  idle?: IdlePause | null
  /** Absents de la partie d'avant, pas repris dans celle-ci (T22). */
  absentees?: WaitingPlayer[]
  /** Ecran en cours du reveal (T38) : la reponse puis le classement ; null hors REVEAL. */
  pacing?: RoundPacing | null
  /** L'hote (source audio en mode event) est-il toujours connecte ? */
  hostConnected?: boolean
  timing: {
    startAt: number | null
    revealAt: number | null
  }
  config: GameConfig
}

// =============================================================================
// Canonical game types (mirror of /opt/blindify/shared/src/game.ts).
// MultiplayerGameState / MultiplayerPlayerState above are legacy aliases — new
// code should use GameState / PlayerState below.
// =============================================================================

export type GameMode = "friends" | "event" | "streamer"
export type GamePhase = "LOBBY" | "GUESSING" | "REVEAL" | "FINISHED"
export type Verdict = "correct" | "close" | "wrong"

/**
 * Ce qu'on devine dans une partie entre amis ou autour d'une table (T55) :
 * le titre et l'artiste (defaut), le titre seul ou l'artiste seul.
 */
export type GuessMode = "both" | "title" | "artist"

export interface RoundTrack {
  round: number
  trackId: string
  audioSourceId?: string | number
  title: string
  artist: string
  album?: string | null
  previewUrl: string | null
  albumCover?: string | null
  metadata?: Record<string, unknown> | null
  ownerChoices?: number[]
  /** Source du morceau (spotify, deezer...). Absente pendant la manche : seulement au reveal. */
  provider?: string | null
}

export interface PlayerState {
  userId: number
  username: string | null
  avatar?: string | null
  score: number
  hasAnswered: boolean
  isReady: boolean
  disconnected?: boolean
  lastGuess?: string
  lastGuessTitle?: string | null
  lastGuessArtist?: string | null
  lastSourceGuess?: number | null
  lastVerdict?: Verdict
  /** Au reveal (T38) : le titre, l'artiste, le « de qui » de sa reponse etaient-ils justes ? */
  lastTitleOk?: boolean
  lastArtistOk?: boolean
  lastOwnerOk?: boolean
  answerAt?: number | null
  lastGained?: number
  /** Detail des points de la manche (T43), au reveal seulement. */
  lastPoints?: RoundPoints
  totalReactionMs?: number
  accuracy?: number
  rounds?: number
  correct?: number
  streak?: number
  bestStreak?: number
}

export interface GameTiming {
  startAt: number | null
  revealAt: number | null
}

export interface GameConfig {
  autoAdvance: boolean
  roundDurationMs: number
  /** Absent (partie d'avant T55, copie de secours ancienne) : "both". */
  guessMode?: GuessMode
}

/**
 * Les deux ecrans de la phase REVEAL (T38) : la reponse, puis le classement.
 * Le 3-2-1 qui suit est le debut de la manche suivante (startAt dans le futur).
 */
export type RevealStep = "answer" | "scores"

/** Ecran en cours du reveal et heure serveur (ms) de sa fin. */
export interface RoundPacing {
  step: RevealStep
  endsAt: number
  /** Duree de l'ecran (ms), pour la barre qui se vide. */
  ms: number
}

export interface GameState {
  roomCode: string
  hostUserId: number | null
  hostPlays?: boolean
  mode: GameMode
  phase: GamePhase
  currentRound: number
  totalRounds: number
  /** Manches demandees par l'hote ; plus que totalRounds s'il manquait des titres jouables. */
  requestedRounds?: number
  /** Pourquoi moins de manches : playlists trop courtes, ou recherches d'extraits Deezer limitees. */
  shortReason?: "library" | "lookup" | null
  currentTrack: RoundTrack | null
  players: Record<number, PlayerState>
  paused?: boolean
  /** Ecran en cours du reveal (T38) ; null hors REVEAL. */
  pacing?: RoundPacing | null
  timing: GameTiming
  config: GameConfig
}

// =============================================================================

export type StreamerPhase =
  | "LOBBY"
  | "STARTING_ROUND"
  | "GUESSING_CHAT"
  | "REVEAL_PARTIAL"
  | "GUESSING_STREAMER"
  | "REVEAL_FINAL"
  | "ROUND_ENDED"
  | "GAME_OVER"

export type StreamerSubMode = "viewers_only" | "duo" | "solo"
export type TrackSource = "streamer" | "chat"

export type StreamerRound = {
  round: number
  trackId: string
  audioSourceId?: string | number
  title: string
  artist: string
  album?: string | null
  previewUrl: string | null
  albumCover?: string | null
  metadata?: Record<string, unknown> | null
  trackSource: TrackSource
  provider?: string | null
}

/** D'ou vient un viewer du classement : la page /live, ou le chat Twitch. */
export type ViewerSource = "page" | "chat"

export type StreamerLeaderEntry = {
  id: string
  pseudo: string
  score: number
  source: ViewerSource
}

export type StreamerState = {
  roomCode: string
  hostUserId: number
  subMode: StreamerSubMode
  phase: StreamerPhase
  currentRound: number
  totalRounds: number
  requestedRounds?: number
  /** Pourquoi moins de manches : playlists trop courtes, ou recherches d'extraits Deezer limitees. */
  shortReason?: "library" | "lookup" | null
  currentTrack: StreamerRound | null
  timing: { startAt: number | null; endAt: number | null }
  chatScore: number
  chatStreak: number
  streamerScore: number
  streamerWins: number
  chatWins: number
  chatSnapshot?: { total: number; correct: number; percentCorrect: number } | null
  viewerCount?: number
  answersCount?: number
  leaderboard?: StreamerLeaderEntry[]
  twitchChannel?: string | null
}

export type ImportedLink = {
  id: number
  url: string
  provider: string | null
  kind: "user" | "playlist" | "legacy" | string | null
  label: string | null
  image_url: string | null
  active: boolean
  times_played: number
  last_import_at: string
  track_count: number
}

export type LinkDetails = {
  link: { id: number; label: string | null; provider: string | null; kind: string | null }
  stats: { total: string | number; playable: string | number; artists: string | number }
  decades: Array<{ decade: number; n: string | number }>
  covers: string[]
  tracks: Array<{ title: string; artist: string }>
}

export type RoomSelfPreference = {
  source_pref: string | null
  playlist_pref: string | null
} | null

export type FriendEntry = {
  id: number
  userId: number
  username: string | null
  avatar: string | null
  provider: MusicProvider
  status: "pending" | "accepted"
  direction: "incoming" | "outgoing" | "accepted"
  createdAt: string
  presence?: FriendPresence
}

export type RoomInvitation = {
  id: number
  roomId: number | null
  roomCode: string
  fromUser: number
  toUser: number
  status: "pending" | "accepted" | "declined" | "expired"
  expiresAt: string
  createdAt: string
  fromUsername?: string | null
  fromAvatar?: string | null
}
