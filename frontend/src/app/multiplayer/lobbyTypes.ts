import type React from "react"
import type { GameMode, GameModeConfig } from "@/lib/gameModes"
import type { FriendEntry, MultiplayerParticipant, MultiplayerRoom, RoomInvitation, StreamerSubMode } from "@/lib/types"
import type { LobbyStatus } from "./lobbyMachine"
import type { RpsMove, RpsScoreEntry, RpsIncoming, RpsActive, RpsResult } from "./hooks/useLobbyRps"

export type LobbyViewState = "landing" | "hosting" | "waiting" | "playing" | "results"

/** Ou le lobby s'affiche : le site, ou l'iframe d'une Activite Discord (le salon est la salle, pas de code a partager). */
export type LobbySurface = "web" | "discord"

export type LobbyRpsState = {
  scoreboard: RpsScoreEntry[]
  incoming: RpsIncoming | null
  active: RpsActive | null
  pendingTargetId: number | null
  result: RpsResult | null
  challenge: (targetUserId: number) => void
  accept: () => void
  decline: () => void
  play: (move: RpsMove) => void
}

export type LobbyChatMessage = {
  userId: number
  username: string
  message: string
  timestamp: number
}

/** Mode streamer (T5) : format choisi par l'hote et public deja arrive sur /live. */
export type StreamerLobbyExtras = {
  subMode: StreamerSubMode
  setSubMode: (mode: StreamerSubMode) => void
  viewerCount: number
  /** Chat Twitch (T5b) : chaine dont le chat sera lu, vide si aucune. */
  twitchChannel: string
  setTwitchChannel: (channel: string) => void
}

export type LobbyRendererProps = {
  mode: GameMode
  modeConfig: GameModeConfig
  view: LobbyViewState
  surface?: LobbySurface
  /** Activite Discord : la musique se choisit au lancement ; le lobby rouvre cet ecran par-dessus. */
  onEditMusic?: () => void
  intent?: string | null
  lobbyStatus: LobbyStatus
  /** Code d'erreur structure du dernier join (ex: "room_in_progress"). */
  errorCode?: string | null
  joinCode: string
  setJoinCode: (value: string) => void
  joining: boolean
  onHost: (hostPlays?: boolean) => void
  /** Autour d'une table (T58) : l'hote qui presente passe joueur, dans la meme salle. */
  onHostJoinsIn?: () => Promise<void> | void
  onJoinSubmit: (event: React.FormEvent<HTMLFormElement>) => void
  participants: MultiplayerParticipant[]
  scores: Record<number, { username: string | null; score: number; accuracy: number }>
  friends: FriendEntry[]
  friendsLoading: boolean
  friendsError: string | null
  activeFriends: Array<{ userId: number; username: string | null; roomCode: string; state: string; updatedAt: number }>
  onQuickJoin: (code: string) => void
  onInviteFriend: (userId: number) => Promise<void> | void
  onStart: () => void
  starting: boolean
  invites: RoomInvitation[]
  onAcceptInvite: (invitationId: number) => void
  canStart: boolean
  isHost: boolean
  isGuest: boolean
  /** URL de profil musical collee dans le wizard - a consommer (auto-import) en arrivant au lobby */
  initialProfileUrl?: string | null
  importing: boolean
  onImportingChange: (importing: boolean) => void
  currentUserId: number
  room: MultiplayerRoom | null
  hostUser?: { user_id: number; username: string | null } | null
  chatMessages?: LobbyChatMessage[]
  onSendChat?: (message: string) => void
  rps?: LobbyRpsState
  streamer?: StreamerLobbyExtras
}
