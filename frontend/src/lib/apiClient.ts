import { API_BASE_URL } from "./config"
import type { FeedbackPayload } from "./feedback"
import type { YoutubeImportReport } from "./youtubeImport"
import type {
  GameHistoryEntry,
  GuessMode,
  MultiplayerParticipant,
  MultiplayerRoom,
  RoomInvitation,
  RoomSelfPreference,
  SoloGameResponse,
  SoloTrack,
  UserSummary,
  ImportedLink,
  LinkDetails,
} from "./types"


/** Bilan manche par manche d'une partie (ecran de fin). `responses` et `ownerUserId` : T40. */
export interface RoomRoundsSummary {
  rounds: Array<{ round: number; title: string | null; artist: string | null; answers: number; correct: number; ownerUserId?: number | null }>
  players: Array<{ userId: number; answered: number; avgMs: number | null }>
  responses?: Array<{ round: number; userId: number; guessTitle: string; guessArtist: string; gained: number }>
}
export class ApiError extends Error {
  constructor(readonly status: number, message: string, readonly code?: string) {
    super(message)
    this.name = "ApiError"
  }
}

function buildUrl(path: string): string {
  if (!path.startsWith("/")) {
    return `${API_BASE_URL}/${path}`
  }
  return `${API_BASE_URL}${path}`
}

// Activite Discord : la page vit a l'origine du proxy de Discord, le cookie de
// session ne la suit pas. La session voyage alors en Authorization: Bearer,
// que l'API et le handshake du socket acceptent deja. Nulle part ailleurs : sur
// le site, rien ne change (aucun jeton pose).
let bearerToken: string | null = null

export function setApiBearerToken(token: string | null): void {
  bearerToken = token
}

export function getApiBearerToken(): string | null {
  return bearerToken
}

type ApiEnvelope<T> = {
  success: boolean
  data: T | null
  error: { code: string; message: string; details?: unknown } | null
}

type RawInvitation = {
  id: number
  room_id?: number | null
  roomId?: number | null
  room_code?: string
  roomCode?: string
  from_user?: number
  fromUser?: number
  to_user?: number
  toUser?: number
  status: RoomInvitation["status"]
  expires_at?: string
  expiresAt?: string
  created_at?: string
  createdAt?: string
  from_username?: string | null
  fromUsername?: string | null
  from_avatar?: string | null
  fromAvatar?: string | null
}

async function parseJson<T>(response: Response): Promise<T> {
  const text = await response.text()
  if (!text) {
    return {} as T
  }
  try {
    return JSON.parse(text) as T
  } catch {
    throw new ApiError(response.status, "Invalid JSON response")
  }
}

function normalizeInvitation(raw: RawInvitation): RoomInvitation {
  return {
    id: raw.id,
    roomId: raw.room_id ?? raw.roomId ?? null,
    roomCode: raw.room_code ?? raw.roomCode ?? "",
    fromUser: raw.from_user ?? raw.fromUser ?? 0,
    toUser: raw.to_user ?? raw.toUser ?? 0,
    status: raw.status,
    expiresAt: raw.expires_at ?? raw.expiresAt ?? new Date().toISOString(),
    createdAt: raw.created_at ?? raw.createdAt ?? new Date().toISOString(),
    fromUsername: raw.from_username ?? raw.fromUsername ?? null,
    fromAvatar: raw.from_avatar ?? raw.fromAvatar ?? null,
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(buildUrl(path), {
    ...init,
    credentials: "include",
    headers: {
      Accept: "application/json",
      ...(bearerToken ? { Authorization: `Bearer ${bearerToken}` } : {}),
      ...init?.headers,
    },
  })

  if (!response.ok) {
    let message = response.statusText || "API request failed"
    let code: string | undefined
    try {
      const errorPayload = await response.json() as ApiEnvelope<unknown>
      if (errorPayload && errorPayload.error) {
        message = errorPayload.error.message || message
        code = errorPayload.error.code
        if (errorPayload.error.details && typeof errorPayload.error.details === "string") {
          message = `${message}: ${errorPayload.error.details}`
        }
      }
    } catch {
      // ignore json parsing issue, keep default message
    }
    throw new ApiError(response.status, message, code)
  }

  if (response.status === 204) {
    return undefined as T
  }

  const payload = await parseJson<ApiEnvelope<T>>(response)

  if (!payload.success) {
    const message = payload.error?.message ?? "API request failed"
    throw new ApiError(response.status, message, payload.error?.code)
  }

  return (payload.data ?? ({} as T))
}

export const clientApi = {
  async register(username: string, password: string): Promise<{ user: UserSummary; sessionToken: string }> {
    return request("/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    })
  },
  async login(username: string, password: string): Promise<{ user: UserSummary; sessionToken: string }> {
    return request("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    })
  },
  async currentUser(opts?: { signal?: AbortSignal }): Promise<{ user: UserSummary } | null> {
    try {
      return await request<{ user: UserSummary }>(
        "/api/auth/me",
        { cache: "no-store", signal: opts?.signal }
      )
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        return null
      }
      throw err
    }
  },
  /** Activite Discord : l'identifiant public de l'appli, ou enabled: false. */
  async discordConfig(): Promise<{ enabled: boolean; clientId: string | null }> {
    return request("/api/discord/config", { cache: "no-store" })
  },
  /** Le code OAuth2 du SDK devient une session Blindz ; le jeton Discord repart pour authenticate(). */
  async discordAuth(code: string): Promise<{ discordAccessToken: string; sessionToken: string; user: UserSummary }> {
    return request("/api/auth/discord", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
    })
  },
  /** La salle du salon Discord (retrouvee ou creee), puis le join habituel. */
  async discordRoom(instanceId: string, nickname?: string): Promise<{ room: MultiplayerRoom; rejoined?: boolean }> {
    return request("/api/discord/room", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ instanceId, nickname }),
    })
  },
  async startSoloGame(options: {
    difficulty?: "easy" | "normal" | "hard"
    source?: string
    count?: number
  } = {}): Promise<SoloGameResponse> {
    return request<SoloGameResponse>("/api/games/solo", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        difficulty: options.difficulty ?? "normal",
        source: options.source ?? "library",
        count: options.count ?? 10,
      }),
    })
  },
  async recordSoloResult(payload: { sessionId: number; rounds: number; correct: number; bestStreak: number }) {
    await request("/api/games/solo/complete", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    })
  },
  /** T35 : lien neuf pour une manche solo dont l'extrait n'a pas pu jouer (lien Deezer expire). */
  async refreshSoloPreview(payload: { sessionId: number; round: number }): Promise<string> {
    const data = await request<{ audioUrl: string }>("/api/games/solo/preview", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    })
    return data.audioUrl
  },
  /** T68 : meme chose en partie rapide, sans session : on designe le morceau Deezer. */
  async refreshQuickPreview(deezerId: number): Promise<string> {
    const data = await request<{ audioUrl: string }>("/api/quick-play/preview", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ deezerId }),
    })
    return data.audioUrl
  },
  async addLike(audioSourceId: string): Promise<void> {
    await request("/api/likes", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ audio_source_id: audioSourceId }),
    })
  },
  async createRoom(options: {
    name?: string
    difficulty?: "easy" | "normal" | "hard"
    maxPlayers?: number
    questionCount?: number
    autoAdvance?: boolean
    nickname?: string
    mode?: "friends" | "event" | "streamer"
    hostPlays?: boolean
  } = {}): Promise<{ room: MultiplayerRoom }> {
    return request<{ room: MultiplayerRoom }>("/api/rooms/create", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(options),
    })
  },
  async joinRoom(code: string, nickname?: string, opts?: { signal?: AbortSignal }): Promise<{ room: MultiplayerRoom }> {
    return request<{ room: MultiplayerRoom }>(`/api/rooms/${code}/join`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ nickname }),
      signal: opts?.signal,
    })
  },
  async roomDetails(code: string): Promise<{ room: MultiplayerRoom; participants: MultiplayerParticipant[]; selfPreference: RoomSelfPreference }> {
    return request<{ room: MultiplayerRoom; participants: MultiplayerParticipant[]; selfPreference: RoomSelfPreference }>(`/api/rooms/${code}`, {
      method: "GET",
    })
  },
  async roomState(code: string): Promise<{
    room: MultiplayerRoom
    session: {
      id: number
      mode: string
      difficulty: string
      provider: string
      totalRounds: number
      startedAt: string
      roomCode: string
      requestedRounds?: number
      shortReason?: "library" | "lookup" | null
      currentRound?: number | null
      autoAdvance?: boolean
    } | null
    tracks: SoloTrack[]
    gameState?: unknown
  }> {
    return request(`/api/rooms/${code}/state`, { method: "GET" })
  },
  async startMultiplayerGame(
    code: string,
    payload: { provider?: string; source?: string; autoAdvance?: boolean } = {}
  ): Promise<{
    session: {
      id: number
      mode: string
      difficulty: string
      provider: string
      totalRounds: number
      startedAt: string
      roomCode: string
      requestedRounds?: number
      shortReason?: "library" | "lookup" | null
      autoAdvance?: boolean
    }
    tracks: SoloTrack[]
    gameState?: unknown
  }> {
    return request<{
      session: {
        id: number
        mode: string
        difficulty: string
        provider: string
        totalRounds: number
        startedAt: string
        roomCode: string
        requestedRounds?: number
        shortReason?: "library" | "lookup" | null
        autoAdvance?: boolean
      }
      tracks: SoloTrack[]
      gameState?: unknown
    }>(`/api/rooms/${code}/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    })
  },
  async roomRounds(code: string): Promise<RoomRoundsSummary> {
    return request<RoomRoundsSummary>(`/api/rooms/${code}/rounds`, { method: "GET", cache: "no-store" })
  },
  /** « Revenir à la salle » (T40) : l'hote ramene tout le monde dans la salle d'attente. */
  /** `stop` (T42) : arrete aussi une partie en cours (hote seulement, verifie par le serveur). */
  async backToLobby(code: string, opts?: { stop?: boolean }): Promise<{ roomCode: string; status: "waiting" }> {
    return request(`/api/rooms/${encodeURIComponent(code)}/lobby`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ stop: opts?.stop === true }),
    })
  },
  async updateRoomConfig(
    code: string,
    payload: { questionCount?: number; roundSeconds?: number; guessMode?: GuessMode; hostPlays?: boolean }
  ): Promise<{ questionCount: number | null; roundSeconds: number | null; guessMode?: GuessMode | null; hostPlays?: boolean }> {
    return request<{ questionCount: number | null; roundSeconds: number | null; guessMode?: GuessMode | null; hostPlays?: boolean }>(`/api/rooms/${code}/config`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    })
  },
  /** Mode streamer (T5) : interrupteur STREAMER_MODE et lien d'overlay configure. */
  async streamerStatus(): Promise<{ enabled: boolean; overlay: boolean; maxViewers: number }> {
    return request("/api/streamer/status", { method: "GET" })
  },
  /** Lien d'overlay OBS signe, pour l'hote de la salle. */
  async streamerOverlay(code: string): Promise<{ url: string; expiresAt: number }> {
    return request(`/api/rooms/${encodeURIComponent(code)}/overlay`, { method: "POST" })
  },
  async friends(): Promise<{
    friends: import("./types").FriendEntry[]
    incoming: import("./types").FriendEntry[]
    outgoing: import("./types").FriendEntry[]
  }> {
    return request("/api/friends", { method: "GET" })
  },
  async requestFriend(username: string): Promise<{ friendship: import("./types").FriendEntry; autoAccepted?: boolean }> {
    return request("/api/friends/request", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username }),
    })
  },
  async acceptFriend(userId: number): Promise<{ friendship: import("./types").FriendEntry }> {
    return request(`/api/friends/accept`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId }),
    })
  },
  async removeFriend(userId: number): Promise<{ removed: boolean }> {
    return request(`/api/friends/${userId}`, { method: "DELETE" })
  },
  async declineFriend(userId: number): Promise<{ declined: boolean }> {
    return request("/api/friends/decline", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId }),
    })
  },
  async friendsActivity(): Promise<{
    friends: Array<{
      userId: number
      username: string | null
      online: boolean
      activity: "idle" | "playing" | "hosting" | "spectating"
      context?: { type: "room" | "event"; id: string } | null
      roomCode: string | null
      state: string
      updatedAt: number
    }>
  }> {
    return request("/api/friends/activity", { cache: "no-store" })
  },
  async recentPlayers(): Promise<{ players: Array<{ userId: number; username: string | null; lastPlayed: string }> }> {
    return request<{ players: Array<{ userId: number; username: string | null; lastPlayed: string }> }>(
      "/api/invitations/recent-players",
      { method: "GET", cache: "no-store" }
    )
  },
  async pendingInvitations(): Promise<{ invitations: RoomInvitation[] }> {
    const res = await request<{ invitations: RawInvitation[] }>("/api/invitations/pending", {
      method: "GET",
      cache: "no-store",
    })
    return { invitations: (res.invitations ?? []).map(normalizeInvitation) }
  },
  async sendInvitation(toUserId: number, roomCode: string): Promise<{ invitation: RoomInvitation }> {
    const res = await request<{ invitation: RawInvitation }>("/api/invitations/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ toUserId, roomCode }),
    })
    return { invitation: normalizeInvitation(res.invitation) }
  },
  async acceptInvitation(
    invitationId: number
  ): Promise<{ invitation: RoomInvitation; room: MultiplayerRoom; joined: boolean }> {
    const res = await request<{ invitation: RawInvitation; room: MultiplayerRoom; joined: boolean }>(
      "/api/invitations/accept",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ invitationId }),
      }
    )
    return {
      invitation: normalizeInvitation(res.invitation),
      room: res.room,
      joined: res.joined,
    }
  },
  async declineInvitation(invitationId: number): Promise<{ declined: boolean }> {
    return request("/api/invitations/decline", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ invitationId }),
    })
  },
  async logout(): Promise<void> {
    await request("/api/auth/logout", {
      method: "POST",
    })
  },
  async deleteAccount(): Promise<void> {
    await request("/api/auth/account", {
      method: "DELETE",
    })
  },
  // Photo de profil (T39) : les octets bruts de l'image. Le serveur verifie le
  // format sur le contenu, recadre et reencode ; il rend l'adresse a afficher.
  async uploadPhoto(image: Blob): Promise<{ avatar: string }> {
    return request<{ avatar: string }>("/api/photos", {
      method: "POST",
      headers: { "Content-Type": image.type || "application/octet-stream" },
      body: image,
    })
  },
  async deletePhoto(): Promise<{ avatar: null }> {
    return request<{ avatar: null }>("/api/photos", { method: "DELETE" })
  },
  async createGuestSession(nickname?: string, opts?: { signal?: AbortSignal }): Promise<{ sessionToken: string }> {
    return request<{ sessionToken: string }>("/api/auth/guest", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ nickname }),
      signal: opts?.signal,
    })
  },
  async reportBug(message: string, pageUrl?: string): Promise<{ received: boolean }> {
    return request<{ received: boolean }>("/api/reports", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message, pageUrl }),
    })
  },
  /** Retour de fin de partie (avis rapide ou bug), voir lib/feedback.ts. */
  async sendFeedback(payload: FeedbackPayload, signal?: AbortSignal): Promise<{ received: boolean; followUp?: string }> {
    return request<{ received: boolean; followUp?: string }>("/api/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal,
    })
  },
  /** Le mot ajoute apres Oui ou Pas trop, sur le meme avis (T32). */
  async sendFeedbackFollowUp(token: string, message: string, signal?: AbortSignal): Promise<{ received: boolean }> {
    return request<{ received: boolean }>("/api/feedback/suite", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, message }),
      signal,
    })
  },
  async detailedStats(): Promise<{
    stats: {
      totalGames: number
      accuracyRate: number
      averageReactionTime: number
      bestStreak: number
      totalXp: number
      lastPlayedAt: string | null
    }
  }> {
    return request("/api/stats/detailed")
  },
  async gameHistoryDetailed(): Promise<{ games: GameHistoryEntry[] }> {
    return request("/api/games/history")
  },
  async importPlaylists(url: string): Promise<{
    provider: "spotify" | "deezer" | "youtube" | "apple"
    type: "user" | "playlist"
    linkId: number | null
    playlists: Array<{ id: string; name: string; trackCount: number; cover: string | null }>
    notice: string
  }> {
    return request("/api/import/playlists", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
    })
  },
  async importSync(provider: string, playlistId: string, linkId?: number | null): Promise<{ synced: number; failed: number }> {
    return request("/api/import/sync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider, playlistId, linkId }),
    })
  },
  async importSyncAll(provider: string, playlistIds: string[], maxTracksPerPlaylist?: number, linkId?: number | null): Promise<{ synced: number; failed: number; total: number; youtube?: YoutubeImportReport }> {
    return request("/api/import/sync-all", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider, playlistIds, maxTracksPerPlaylist, linkId }),
    })
  },

  // ---- Bibliotheque de liens ----
  async getLinks(): Promise<{ links: ImportedLink[] }> {
    return request("/api/links", { method: "GET" })
  },
  async toggleLink(id: number, active: boolean): Promise<{ id: number; active: boolean }> {
    return request(`/api/links/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ active }),
    })
  },
  async deleteLink(id: number): Promise<{ deleted: number }> {
    return request(`/api/links/${id}`, { method: "DELETE" })
  },
  async linkDetails(id: number): Promise<LinkDetails> {
    return request(`/api/links/${id}/details`, { method: "GET" })
  },
  async createChallenge(data: {
    tracks: import("./types").SoloTrack[]
    creatorName: string
    score: number
    correct: number
    total: number
    bestStreak: number
  }): Promise<{ code: string }> {
    return request("/api/challenges", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    })
  },
  async getChallenge(code: string): Promise<{
    code: string
    creatorName: string
    creatorScore: number
    creatorCorrect: number
    creatorTotal: number
    creatorBestStreak: number
    trackCount: number
    tracks: Array<{
      title: string
      artist: string
      album_cover: string | null
      audio_url: string | null
      audioSourceId: string | null
      track_id: string | null
      type: string
    }>
    createdAt: string
    attempts: Array<{
      playerName: string
      score: number
      correct: number
      total: number
      bestStreak: number
      completedAt: string
    }>
  }> {
    return request(`/api/challenges/${encodeURIComponent(code)}`)
  },
  async completeChallenge(code: string, data: {
    playerName: string
    score: number
    correct: number
    total: number
    bestStreak: number
  }): Promise<{
    leaderboard: Array<{
      playerName: string
      score: number
      correct: number
      total: number
      bestStreak: number
      completedAt: string
    }>
  }> {
    return request(`/api/challenges/${encodeURIComponent(code)}/complete`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    })
  },
  async quickPlay(url: string, count?: number): Promise<{
    session: { id: number; mode: string; difficulty: string; provider: string; totalRounds: number; startedAt: string }
    tracks: Array<{ round: number; audioSourceId: string; type: string; track_id: string; title: string; artist: string; album_cover: string | null; audio_url: string; deezer_id?: number; metadata: Record<string, unknown> }>
    profileInfo: { provider: string; playlistCount: number; totalTracks: number }
  }> {
    return request("/api/quick-play", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url, count }),
    })
  },
}

export type ClientApi = typeof clientApi
