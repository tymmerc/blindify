"use client"

import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import type { Socket } from "socket.io-client"
import { Loader2 } from "lucide-react"
import { getSocket, disconnectSocket, connectIfIdle } from "@/lib/socket"
import { api } from "@/lib/api"
import { ApiError } from "@/lib/apiClient"
import type { CurrentUserPayload } from "@/lib/api"
import { audioManager } from "@/lib/audioManager"
import { runExclusive } from "@/lib/runExclusive"
import type { MultiplayerGameState, MultiplayerParticipant, MultiplayerRoom, SoloTrack, StreamerState, StreamerSubMode } from "@/lib/types"
import { StreamerGameClient } from "@/components/game/StreamerGameClient"
import { MultiplayerGameClient } from "@/components/game/MultiplayerGameClient"
import { useRoomChat } from "./hooks/useRoomChat"
import { useSpectatorCount } from "./hooks/useSpectatorCount"
import { SpectatorBadge } from "@/components/game/SpectatorBadge"
import { ConnectionBanner } from "@/components/game/ConnectionBanner"
import { useLobbyRps } from "./hooks/useLobbyRps"
import { ProfileImportBlock } from "@/components/import/ProfileImportBlock"
import { MusicLibrary } from "@/components/import/MusicLibrary"
import { Button } from "@/components/ui/button"
import { useConnectionStatus } from "@/hooks/useConnectionStatus"
import { useServerTime } from "@/hooks/useServerTime"
import { useMode } from "@/contexts/ModeContext"
import type { GameMode, GameModeConfig } from "@/lib/gameModes"
import { modeDataAttrs } from "@/lib/uiTokens"
import { getOrCreateGuest } from "@/lib/guest"
import type { FriendEntry, RoomInvitation } from "@/lib/types"
import { LobbyShell } from "./LobbyShell"
import { FriendsLobbyView } from "./FriendsLobbyView"
import { EventLobbyView } from "./EventLobbyView"
import { StreamerLobbyView } from "./StreamerLobbyView"
import { ResultsView } from "./LobbyViews"
import { multiplayerFeedbackContext } from "@/lib/feedback"
import { ENTRY_ROUTE, HEADER_COPY } from "./lobbyCopy"
import { roomSeconds } from "./lobbyKit"
import { toGuessMode } from "@/lib/guessMode"
import type { LobbyRendererProps, LobbySurface, LobbyViewState } from "./lobbyTypes"
import { initialLobbyContext, lobbyReducer } from "./lobbyMachine"
import { RequestTimeoutError, withTimeoutRetry } from "@/lib/withTimeoutRetry"
import { LateJoinerView } from "@/components/game/LateJoinerView"
import { arrivalNotice, isLateJoiner } from "@/lib/lateJoin"
import { IDLE_STOP_NOTICE } from "@/lib/absence"
import { useLateArrivals } from "./hooks/useLateArrivals"
import { useStreamerFeed } from "./hooks/useStreamerFeed"
import { ExpiredRoomView } from "./ExpiredRoomView"
import { lobbyAddress } from "@/lib/roomAddress"
import { findHostedRoom, forgetHostedRoom, rememberHostedRoom, updateHostedRoom, type HostedRoom } from "@/lib/hostedRooms"

// Entree dans un salon : un essai sans reponse au bout de 8 s est abandonne et
// relance, trois essais en tout. Rejouer le join est sans risque (le backend
// fait un ON CONFLICT DO UPDATE). Filet de securite : sans lui, une requete
// perdue laissait le joueur sur "Preparation du lobby" pour toujours.
const JOIN_TIMEOUT_MS = 8000
const JOIN_ATTEMPTS = 3
// Lecture de la session a l'arrivee : un GET, rejouable, meme filet que le join.
const AUTH_TIMEOUT_MS = 8000
const AUTH_ATTEMPTS = 3
// Creation de l'invite : un seul essai, avec un delai. La relancer a l'aveugle
// pourrait creer un second invite si la premiere reponse s'est perdue en route ;
// le joueur relance lui-meme avec "Reessayer".
const GUEST_TIMEOUT_MS = 10000
const CONNECTION_ERROR = "Connexion impossible pour l’instant. Vérifie ta connexion et réessaie."

// Phases du mode streamer ou la partie est lancee (vue "en jeu").
const STREAMER_PLAYING_PHASES: readonly string[] = [
  "LOBBY", "STARTING_ROUND", "GUESSING_CHAT", "GUESSING_STREAMER", "REVEAL_PARTIAL", "REVEAL_FINAL", "ROUND_ENDED",
]

type RoomPresenceEvent =
  | {
      type: "joined"
      roomCode: string
      user?: { id?: number; username?: string }
      serverTimestamp: number
    }
  | {
      type: "left" | "disconnected"
      roomCode: string
      userId?: number
      serverTimestamp: number
    }

type ActiveFriend = {
  userId: number
  username: string | null
  roomCode: string
  state: string
  updatedAt: number
}

type ModeLobbyViewProps = {
  mode: GameMode
  modeConfig: GameModeConfig
  intent: string | null
  initialJoinCode?: string | null
  autojoin?: string | null
  initialProfileUrl?: string | null
  initialNickname?: string | null
  /** Activite Discord : le salon est la salle, pas de code a partager. */
  surface?: LobbySurface
  /** Remplace le retour au choix des modes (Quitter, Retour) : dans Discord, il n'y a pas de menu. */
  onLeave?: () => void
  /** Activite Discord : rouvrir l'ecran « Ta musique » par-dessus le lobby, sans quitter la salle. */
  onEditMusic?: () => void
  /** Remplace le rechargement de « Reessayer » : dans Discord, recharger l'iframe coupe la session. */
  onRetry?: () => void
}

function friendlyError(mode: GameMode, phase: "create" | "join" | "start" | "invite"): string {
  const base = {
    friends: {
      create: "Impossible d’ouvrir un duel pour l’instant. Réessaie.",
      join: "Ce code ou cette invitation ne fonctionne pas. Vérifie auprès de ton ami.",
      start: "Le duel ne peut pas démarrer. Vérifie tes titres ou réessaie.",
      invite: "Impossible d’envoyer l’invitation. Reviens plus tard.",
    },
    event: {
      create: "La projection ne peut pas démarrer maintenant. Réessaie dans un instant.",
      join: "Cette projection est verrouillée. Vérifie le dispositif principal.",
      start: "Démarrage impossible. Vérifie ta connexion et relance.",
      invite: "Inviter n’est pas disponible pour ce mode.",
    },
    streamer: {
      create: "Le flux streamer ne peut pas s'ouvrir. Patiente un instant.",
      join: "Rejoindre le flux a échoué. Relance et reste dans le chat.",
      start: "Le flux ne démarre pas. Réessaie.",
      invite: "Inviter n'est pas disponible pour ce mode.",
    },
  } as const
  return base[mode as keyof typeof base][phase]
}

export function ModeLobbyView({ mode, modeConfig, intent, initialJoinCode, autojoin, initialProfileUrl, initialNickname, surface = "web", onLeave, onEditMusic, onRetry }: ModeLobbyViewProps) {
  const router = useRouter()
  const { accentColor, isGuest, setGuest } = useMode()
  const [userPayload, setUserPayload] = useState<CurrentUserPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [errorAction, setErrorAction] = useState<{ label: string; onClick: () => void } | null>(null)
  const [showMusicImport, setShowMusicImport] = useState(false)
  const [musicRefresh, setMusicRefresh] = useState(0)
  const [view, setView] = useState<LobbyViewState>("landing")
  // Deja entre dans la salle : un retour a "landing" (partie perdue cote
  // serveur, Rejouer en echec) n'a pas d'ecran d'entree dans Discord.
  const enteredRef = useRef(false)
  const [lobby, dispatchLobby] = useReducer(lobbyReducer, initialLobbyContext)
  const [flowStarted, setFlowStarted] = useState<boolean>(Boolean(initialJoinCode || autojoin))
  const [hasPendingAuthRestore, setHasPendingAuthRestore] = useState<boolean>(() => {
    if (typeof window === "undefined") return false
    try {
      return Boolean(
        window.localStorage.getItem("blindify:post_auth_redirect") ||
        window.localStorage.getItem("blindify:pending_event_code")
      )
    } catch {
      return false
    }
  })

  const [room, setRoom] = useState<MultiplayerRoom | null>(null)
  const [participants, setParticipants] = useState<MultiplayerParticipant[]>([])

  // Debloque l'autoplay des le lobby : le premier clic (pseudo, chat, copier
  // le code...) suffit. Sans ca, les non-hosts devaient cliquer sur "play"
  // au round 1 parce que le navigateur bloquait l'audio sans geste prealable.
  useEffect(() => {
    const unlock = () => {
      audioManager.warmup()
      document.removeEventListener("pointerdown", unlock)
    }
    document.addEventListener("pointerdown", unlock)
    return () => document.removeEventListener("pointerdown", unlock)
  }, [])

  const [tracks, setTracks] = useState<SoloTrack[]>([])
  const [gameState, setGameState] = useState<MultiplayerGameState | StreamerState | null>(null)
  const [starting, setStarting] = useState(false)
  const [joining, setJoining] = useState(false)
  // Le join en cours a deja depasse son delai au moins une fois (relance visible).
  const [joinRetrying, setJoinRetrying] = useState(false)
  // Code d'erreur structure du dernier join (ex: "room_in_progress") : les vues
  // s'en servent pour afficher un ecran adapte plutot qu'un bandeau generique.
  const [errorCode, setErrorCode] = useState<string | null>(null)
  // Salle effacee par le serveur (404 au join, T7) : on l'explique au lieu d'un bandeau sec.
  const [expiredCode, setExpiredCode] = useState<string | null>(null)
  const autoJoinedCodesRef = useRef<Set<string>>(new Set())
  const [importing, setImporting] = useState(false)
  // Bandeau d'erreur transitoire (room:error socket, resync...) - auto-efface.
  const [socketNotice, setSocketNotice] = useState<string | null>(null)
  // Ton du bandeau : "alert" pour un refus ou une erreur, "info" pour une
  // simple nouvelle (quelqu'un arrive en pleine partie).
  const [noticeTone, setNoticeTone] = useState<"alert" | "info">("alert")
  // Signal incrementiel : un refus serveur d'une reponse doit sortir l'UI de
  // l'etat optimiste "Envoyee" (sinon le joueur croit avoir repondu).
  const [answerRejectSignal, setAnswerRejectSignal] = useState(0)
  // Bootstrap rate-limite (429) : message au lieu d'un spinner infini.
  const [rateLimited, setRateLimited] = useState(false)
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const showNotice = useCallback((msg: string, isAnswerReject = false, tone: "alert" | "info" = "alert") => {
    setSocketNotice(msg)
    setNoticeTone(tone)
    if (isAnswerReject) setAnswerRejectSignal(x => x + 1)
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current)
    noticeTimerRef.current = setTimeout(() => setSocketNotice(null), 6000)
  }, [])
  const [streamerMode, setStreamerMode] = useState<StreamerSubMode>("viewers_only")
  // Chat Twitch (T5b) : la chaine du streamer, gardee pour son prochain live.
  const [twitchChannel, setTwitchChannelState] = useState("")
  useEffect(() => {
    try {
      setTwitchChannelState(window.localStorage.getItem("blindz_twitch_channel") ?? "")
    } catch {
      // Stockage bloque : le champ reste vide.
    }
  }, [])
  const setTwitchChannel = useCallback((value: string) => {
    setTwitchChannelState(value)
    try {
      window.localStorage.setItem("blindz_twitch_channel", value)
    } catch {
      // Stockage bloque : la valeur vaut pour cette page seulement.
    }
  }, [])
  const abortFlowRef = useRef(false)
  // Join en cours, relances comprises : coupe quand le joueur repart (page
  // quittee, "Retour au menu"). Aucun essai ne part apres son depart, et une
  // reponse tardive ne touche plus ni l'ecran ni le socket.
  const joinAbortRef = useRef<AbortController | null>(null)

  // Invitations / amis désactivés : on reste sur le code de room uniquement.
  const friends: FriendEntry[] = []
  const friendsLoading = false
  const friendsError: string | null = null
  const activeFriends: ActiveFriend[] = []
  const invites: RoomInvitation[] = []

  const socketRef = useRef<Socket | null>(null)
  const [socketConnected, setSocketConnected] = useState(false)

  // Room chat (listener + send). Hook attaches when socket+roomCode ready.
  const { messages: chatMessages, sendChat } = useRoomChat(
    socketConnected ? socketRef.current : null,
    room?.room_code ?? null
  )
  // « 👀 1 spectateur » : l'editeur regarde la partie (T18).
  const spectators = useSpectatorCount(
    socketConnected ? socketRef.current : null,
    room?.room_code ?? null
  )
  // Pierre-feuille-ciseaux de lobby (mini-jeu d'attente).
  const rps = useLobbyRps(
    socketConnected ? socketRef.current : null,
    room?.room_code ?? null,
    userPayload?.user.id ?? 0
  )
  const PENDING_EVENT_CODE_KEY = "blindify:pending_event_code"
  const PENDING_AUTH_REDIRECT_KEY = "blindify:post_auth_redirect"
  const handlersRef = useRef<{
    connect?: () => void
    presence?: (payload: RoomPresenceEvent) => void
    playerJoined?: (payload: { userId: number; username?: string | null; roomCode: string }) => void
    gameState?: (payload: MultiplayerGameState | StreamerState) => void
    roundStart?: (payload: { roomCode: string; round: number; track: MultiplayerGameState["currentTrack"]; timing: { startAt: number | null; revealAt: number | null } }) => void
    roundReveal?: (payload: { roomCode: string; round: number; players: MultiplayerGameState["players"]; timing: { startAt: number | null; revealAt: number | null }; track?: MultiplayerGameState["currentTrack"] }) => void
    gameOver?: (payload: { roomCode: string; players: MultiplayerGameState["players"] }) => void
    gameLost?: (payload: { roomCode: string }) => void
    backToLobby?: (payload: { roomCode: string }) => void
    roomError?: (payload: { code?: string; message?: string }) => void
    hostChange?: (payload: { roomCode: string; hostUserId: number }) => void
  }>({})
  const roomRef = useRef<MultiplayerRoom | null>(null)
  const gameStateRef = useRef<MultiplayerGameState | StreamerState | null>(null)
  // Reference vers ensureSocket (declare plus bas) pour les filets anti-gel.
  const ensureSocketRef = useRef<(() => Socket) | null>(null)
  // Reponse qui n'a pas pu partir (socket coupe) : renvoyee a la reconnexion.
  const pendingAnswerRef = useRef<{
    roomCode: string
    round: number
    payload: { roomCode: string; guessTitle: string; guessArtist: string; sourceUserId?: number | null; round: number }
  } | null>(null)
  // Numero de la partie cote client : change a chaque retour a la salle (T42).
  // Un accuse de reponse qui arrive apres l'arret ne remet rien en attente.
  const gameGenRef = useRef(0)
  const userRef = useRef<CurrentUserPayload | null>(null)
  const currentUserId = userPayload?.user.id ?? 0

  const [joinCode, setJoinCode] = useState(initialJoinCode?.toUpperCase() ?? "")
  const serverNow = useServerTime(socketRef.current)
  // « Connexion perdue, on se reconnecte… » pendant une coupure (redemarrage du
  // serveur : la partie reprend depuis Redis apres quelques secondes).
  const connection = useConnectionStatus(socketRef.current)
  // Quelqu'un arrive en pleine partie (T19) : les autres le voient arriver.
  const streamerFeed = useStreamerFeed(socketConnected ? socketRef.current : null, room?.room_code ?? null, mode === "streamer")
  useLateArrivals(
    socketConnected ? socketRef.current : null,
    room?.room_code ?? null,
    userPayload?.user.id ?? null,
    arrival => showNotice(arrivalNotice(arrival.username, gameStateRef.current as MultiplayerGameState | null), false, "info")
  )
  const autoHostTriggered = useRef(false)
  const autoStartGameRef = useRef(false)
  // « Revanche » et « Rejouer » : un double clic ne relance pas deux fois.
  const restartingRef = useRef(false)
  const canHostNow = lobby.status === "idle" || lobby.status === "error"
  const isHost = useMemo(() => (room && userPayload ? room.host_user_id === userPayload.user.id : false), [room, userPayload])
  const activeParticipants = useMemo(
    () => {
      const hostId = room?.host_user_id ?? null
      // En event "je joue aussi", l'hote est un joueur : on le garde dans la liste.
      const hostIsPlayer = mode === "event" && room?.host_plays === true
      if ((mode === "event" || mode === "streamer") && !hostIsPlayer) {
        return participants.filter(p => p.user_id !== hostId)
      }
      return participants
    },
    [participants, mode, room?.host_user_id, room?.host_plays]
  )
  // Streamer (T5) : le public arrive par /live, pas dans la salle. Pas de minimum.
  const canStartGame =
    isHost &&
    (lobby.status === "hosting" || lobby.status === "waiting") &&
    (mode === "streamer" || activeParticipants.length >= modeConfig.lobby.minPlayers) &&
    !starting &&
    !importing

  useEffect(() => {
    if (initialJoinCode) setJoinCode(initialJoinCode.toUpperCase())
  }, [initialJoinCode])

  useEffect(() => {
    let active = true
    let retryTimer: ReturnType<typeof setTimeout> | null = null
    // Coupe les lectures de session encore en vol quand le composant disparait.
    const boot = new AbortController()
    async function bootstrap() {
      try {
        setRateLimited(false)
        // Session existante ? Sans delai, une requete perdue laissait un spinner nu.
        const existing = await withTimeoutRetry(
          signal => api.checkAuth({ signal }),
          { timeoutMs: AUTH_TIMEOUT_MS, attempts: AUTH_ATTEMPTS, signal: boot.signal }
        )
        if (!active) return

        if (existing) {
          setGuest(existing.user.provider === "guest")
          setUserPayload(existing)
        } else {
          // Pas de session : on cree un invite automatiquement (guest-first).
          // Le login n'est JAMAIS un barrage : si la creation echoue (429, reseau),
          // on reessaie tout seul au lieu de rediriger vers /auth/login.
          try {
            const guest = await withTimeoutRetry(
              signal => api.ensureUserSession(initialNickname?.trim() || undefined, { signal }),
              { timeoutMs: GUEST_TIMEOUT_MS, attempts: 1, signal: boot.signal }
            )
            if (!active) return
            if (guest) {
              setGuest(true)
              setUserPayload(guest)
            } else {
              setRateLimited(true)
              retryTimer = setTimeout(() => { if (active) bootstrap() }, 4000)
              return
            }
          } catch (guestErr) {
            if (!active) return
            if (guestErr instanceof RequestTimeoutError) {
              // Pas de relance automatique (voir GUEST_TIMEOUT_MS) : bouton "Reessayer".
              setRateLimited(false)
              setError(CONNECTION_ERROR)
              setErrorAction(null)
              return
            }
            const gstatus = (guestErr as { status?: number })?.status
            setRateLimited(gstatus === 429)
            retryTimer = setTimeout(() => { if (active) bootstrap() }, 4000)
            return
          }
        }
      } catch (err) {
        if (!active) return
        const status = (err as { status?: number })?.status
        if (status === 429) {
          // Trop de requetes : message + retry auto (au lieu d'un spinner infini).
          setRateLimited(true)
          retryTimer = setTimeout(() => { if (active) bootstrap() }, 4000)
          return
        }
        // Autre erreur reseau : laisser l'utilisateur reessayer manuellement.
        setRateLimited(false)
        setError(CONNECTION_ERROR)
        setErrorAction(null)
      } finally {
        if (active) setLoading(false)
      }
    }
    bootstrap()

    return () => {
      active = false
      if (retryTimer) clearTimeout(retryTimer)
      boot.abort()
      joinAbortRef.current?.abort()
      joinAbortRef.current = null
      const latestRoom = roomRef.current
      const latestUser = userRef.current
      if (latestRoom && latestUser) {
        const socket = socketRef.current
        socket?.emit("room:leave", { roomCode: latestRoom.room_code, userId: latestUser.user.id })
      }
      const socket = socketRef.current
      if (socket && handlersRef.current) {
        if (handlersRef.current.connect) socket.off("connect", handlersRef.current.connect)
        if (handlersRef.current.presence) socket.off("room:presence", handlersRef.current.presence)
        if (handlersRef.current.playerJoined) socket.off("player-joined", handlersRef.current.playerJoined)
        if (handlersRef.current.gameState) socket.off("game:state", handlersRef.current.gameState)
        if (handlersRef.current.roundStart) socket.off("game:round:start", handlersRef.current.roundStart)
        if (handlersRef.current.roundReveal) socket.off("game:round:reveal", handlersRef.current.roundReveal)
        if (handlersRef.current.gameOver) {
          socket.off("game:over", handlersRef.current.gameOver)
          socket.off("game:game:over", handlersRef.current.gameOver)
        }
        if (handlersRef.current.gameLost) socket.off("game:lost", handlersRef.current.gameLost)
        if (handlersRef.current.backToLobby) socket.off("room:lobby", handlersRef.current.backToLobby)
        if (handlersRef.current.roomError) socket.off("room:error", handlersRef.current.roomError)
        if (handlersRef.current.hostChange) socket.off("room:host", handlersRef.current.hostChange)
      }
      disconnectSocket()
    }
    // Pas isGuest dans les dependances : l'effet ne le lit pas, et le premier
    // setGuest(true) d'un invite relancait tout (nettoyage avec room:leave et
    // disconnectSocket, second /api/auth/me, nouvel objet utilisateur pendant
    // la poignee de main du socket).
  }, [router, setGuest])

  useEffect(() => {
    roomRef.current = room
  }, [room])

  // Filet anti-gel : le serveur fait avancer les ecrans entre les manches (T38).
  // Si on reste en REVEAL bien plus longtemps que prevu (evenement perdu), on
  // resynchronise une fois via game:sync. Borne a un seul declenchement par phase.
  useEffect(() => {
    const gs = gameState as MultiplayerGameState | null
    if (!gs || gs.phase !== "REVEAL" || !room) return
    const round = gs.currentRound
    const t = setTimeout(() => {
      const socket = socketRef.current
      if (!socket?.connected) return
      const still = gameStateRef.current as MultiplayerGameState | null
      if (still?.phase === "REVEAL" && still.currentRound === round) {
        socket.emit("game:sync", { roomCode: room.room_code })
        showNotice("Resynchronisation de la partie…")
      }
    }, 25000)
    return () => clearTimeout(t)
  }, [gameState, room, showNotice])

  // Filet du retour a la salle (T40) : un joueur dont le socket a rate
  // room:lobby (coupure, iframe Discord en arriere-plan) resterait sur l'ecran
  // de fin. Toutes les 5 s sur cet ecran, on regarde si la salle est repassee
  // en attente sans partie : alors meme bascule que room:lobby.
  useEffect(() => {
    if (view !== "results" || mode === "streamer" || !room?.room_code) return
    const code = room.room_code
    const id = setInterval(() => {
      api.roomState(code)
        .then(latest => {
          if (latest.room?.status === "waiting" && !latest.gameState) handlersRef.current.backToLobby?.({ roomCode: code })
        })
        .catch(() => { /* reseau : on reessaie au tour suivant */ })
    }, 5000)
    return () => clearInterval(id)
  }, [view, mode, room?.room_code])

  // Filet anti-gel GUESSING : si le temps de la manche est ecoule depuis longtemps
  // et qu'on est toujours en train de "deviner", c'est qu'on a rate le reveal
  // (socket coupe pendant la manche). On resynchronise au lieu de rester fige.
  useEffect(() => {
    const gs = gameState as MultiplayerGameState | null
    if (!gs || gs.phase !== "GUESSING" || !room) return
    const revealAt = gs.timing?.revealAt
    if (!revealAt) return
    const delay = Math.max(5000, revealAt - Date.now() + 8000)
    const round = gs.currentRound
    const t = setTimeout(() => {
      const still = gameStateRef.current as MultiplayerGameState | null
      if (still?.phase !== "GUESSING" || still.currentRound !== round) return
      if (still.paused) return // pause volontaire : rien a resynchroniser
      const socket = socketRef.current
      if (!socket?.connected) {
        ensureSocketRef.current?.()
        return
      }
      socket.emit("room:join", { roomCode: room.room_code })
      socket.emit("game:sync", { roomCode: room.room_code })
      showNotice("Resynchronisation de la partie…")
    }, delay)
    return () => clearTimeout(t)
  }, [gameState, room, showNotice])

  // Relance d'une reponse restee en attente. On ne peut PAS se reposer sur
  // l'evenement "connect" : lors d'une coupure courte, socket.io ne se
  // deconnecte jamais vraiment, donc aucune reconnexion n'est signalee.
  // On retente donc periodiquement tant que la manche est en cours.
  useEffect(() => {
    const gs = gameState as MultiplayerGameState | null
    if (!gs || gs.phase !== "GUESSING" || !room) return
    const id = setInterval(() => {
      const pending = pendingAnswerRef.current
      if (!pending || pending.roomCode !== room.room_code) return
      // Manche depassee : la reponse n'a plus de sens, on l'abandonne au lieu de
      // la faire compter sur la chanson suivante.
      if (pending.round !== gs.currentRound) { pendingAnswerRef.current = null; return }
      if (gs.paused) return
      const socket = socketRef.current
      if (!socket) return
      socket.timeout(4000).emit("game:answer", pending.payload, (err: unknown, res?: { ok?: boolean; reason?: string }) => {
        if (pendingAnswerRef.current !== pending) return
        if (!err && res?.ok) {
          pendingAnswerRef.current = null
          showNotice("Ta réponse a bien été envoyée.")
          return
        }
        // Inutile d'insister si la manche est passee.
        if (!err && (res?.reason === "round_over" || res?.reason === "stale_round")) {
          pendingAnswerRef.current = null
        }
      })
    }, 3000)
    return () => clearInterval(id)
  }, [gameState, room, showNotice])

  // La manche est finie : une reponse en attente n'a plus de sens.
  useEffect(() => {
    const gs = gameState as MultiplayerGameState | null
    if (gs && gs.phase !== "GUESSING") pendingAnswerRef.current = null
  }, [gameState])

  useEffect(() => {
    gameStateRef.current = gameState
  }, [gameState])

  useEffect(() => {
    userRef.current = userPayload
    // Don't automatically set guest mode based on provider
    // Guest mode is now explicitly controlled by user choice
  }, [userPayload, setGuest])

  // Phase 3 of refactor: stuck-state safety nets removed.
  // Previously two useEffect hooks polled `serverNow` and re-emitted
  // game:sync / game:ready when the phase appeared frozen. Those were patches
  // for socket reliability issues that have since been fixed (autoConnect:false,
  // markReconnected on every event, disconnected flag persistence).
  // If a "stuck" state appears now, it's a real bug — fix it server-side.

  // Safety net: ensure socket joins the room whenever we have a room and socket is connected
  // Track the last socket ID + room combo to re-emit on reconnect
  const lastJoinKeyRef = useRef<string | null>(null)
  // Re-join bulletproof : peu importe l'ordre (connect avant que la room
  // existe — cas HOST qui cree la room — ou room avant connect), on (re)joint
  // la room COURANTE (via roomRef) a chaque connexion. Sans ca, le socket du
  // host pouvait connecter avant la creation de la room et ne jamais rejoindre
  // la io room -> ne recevait aucun broadcast (jamais de reveal). Idempotent
  // cote backend.
  useEffect(() => {
    const socket = socketRef.current
    if (!socket || !userPayload?.user) return
    const user = userPayload.user
    const joinCurrentRoom = () => {
      const rc = roomRef.current?.room_code
      if (!rc) return
      const joinKey = `${socket.id ?? "?"}:${rc}`
      if (lastJoinKeyRef.current === joinKey) return
      lastJoinKeyRef.current = joinKey
      socket.emit("room:join", { roomCode: rc, user: { id: user.id, username: user.username ?? undefined } })
    }
    socket.on("connect", joinCurrentRoom)
    if (socket.connected) joinCurrentRoom()
    return () => { socket.off("connect", joinCurrentRoom) }
  }, [room?.room_code, userPayload?.user, socketConnected])

  const ensureSocket = useCallback((): Socket => {
    if (!socketRef.current) {
      socketRef.current = getSocket()
      // Track connection status
      socketRef.current.on("connect", () => {
        setSocketConnected(true)
      })
      socketRef.current.on("disconnect", () => {
        setSocketConnected(false)
        // Reset join key to force re-join on reconnect
        lastJoinKeyRef.current = null
      })
    }
    // autoConnect est coupe : on connecte ici, mais seulement un socket au repos.
    // ensureSocket est appele a chaque nouvel utilisateur et a chaque entree en
    // salle, souvent pendant la poignee de main : un connect() de plus a ce
    // moment faisait fermer la connexion par le serveur (voir connectIfIdle).
    connectIfIdle(socketRef.current)
    if (socketRef.current.connected) {
      setSocketConnected(true)
    }
    return socketRef.current
  }, [])

  // Initialize socket early when user is available
  useEffect(() => {
    if (!userPayload?.user) return
    ensureSocket()
  }, [userPayload?.user, ensureSocket])

  const syncParticipants = useCallback((list: MultiplayerParticipant[]) => {
    // Preserve le statut de presence (active/away/disconnected) lors d'un refresh API.
    setParticipants(prev => {
      const statusBy = new Map(prev.map(p => [p.user_id, p.status]))
      return list.map(p => ({ ...p, status: p.status ?? statusBy.get(p.user_id) ?? "active" as const }))
    })
  }, [])

  // Expose ensureSocket aux effets declares plus haut (filets anti-gel).
  ensureSocketRef.current = ensureSocket

  const refreshParticipants = useCallback(
    async (roomCode: string) => {
      try {
        const details = await api.roomDetails(roomCode)
        setRoom(details.room)
        syncParticipants(details.participants)
      } catch (err) {
        // Room not found → expired or deleted
        if (err instanceof ApiError && (err.status === 404 || err.status === 410)) {
          setError("La salle a expiré ou a été fermée. Crée-en une nouvelle.")
          setErrorAction(null)
          dispatchLobby({ type: "error", message: "room_expired" })
          setRoom(null)
        }
        // ignore other transient errors
      }
    },
    [syncParticipants]
  )

  // Presence : signale "absent" quand l'onglet passe en arriere-plan (alt-tab / minimise).
  useEffect(() => {
    if (!room?.room_code || !socketConnected) return
    const socket = socketRef.current
    if (!socket) return
    const send = () => socket.emit("presence:state", { roomCode: room.room_code, state: document.hidden ? "away" : "active" })
    document.addEventListener("visibilitychange", send)
    send()
    return () => document.removeEventListener("visibilitychange", send)
  }, [room?.room_code, socketConnected])

  useEffect(() => {
    if (!room?.room_code) return
    if (view !== "hosting" && view !== "waiting") return
    // Refresh immediat (et re-sync a chaque (re)connexion socket).
    refreshParticipants(room.room_code)
    // Socket connecte = il pousse les presences en temps reel -> AUCUN polling.
    // Socket tombe = polling de secours toutes les 4s seulement.
    if (socketConnected) return
    const interval = setInterval(() => refreshParticipants(room.room_code), 4000)
    return () => clearInterval(interval)
  }, [room?.room_code, view, socketConnected, refreshParticipants])

  const requireSession = useCallback(
    (): boolean => {
      if (loading) return false
      // Guest-first : pas encore de session invite (creation en cours / retry),
      // le bootstrap la fournit. On ne redirige jamais vers le login.
      return Boolean(userPayload)
    },
    [loading, userPayload]
  )

  const resolveViewFromState = useCallback(
    (state: MultiplayerGameState | StreamerState): LobbyViewState => {
      const isStreamer = mode === "streamer"
      const basePhase = state.phase
      const isFinished = isStreamer ? basePhase === "GAME_OVER" : basePhase === "FINISHED"
      const isPlaying = isStreamer
        ? STREAMER_PLAYING_PHASES.includes(basePhase)
        : basePhase === "GUESSING" ||
          basePhase === "REVEAL" ||
          (basePhase === "LOBBY" && (state as MultiplayerGameState).currentRound > 0)
      return isFinished ? "results" : isPlaying ? "playing" : "waiting"
    },
    [mode]
  )

  // "results" est collant : une fois l'ecran de classement affiche, un broadcast
  // d'etat de fond (presence, sync post-clearGame qui renvoie l'etat lobby) ne
  // doit PAS l'ejecter vers la salle "dans la seconde". On ne quitte l'ecran de
  // fin que pour une vraie nouvelle partie (playing) ou via action utilisateur
  // (Rejouer / Retour, qui posent le view explicitement).
  const viewRef = useRef<LobbyViewState>("landing")
  const stickyResults = useCallback(
    (next: LobbyViewState): LobbyViewState =>
      viewRef.current === "results" && next !== "playing" ? "results" : next,
    []
  )

  type LobbyActionType = "reset" | "hosting" | "waiting" | "playing" | "results"

  const viewToLobbyAction = useCallback((state: LobbyViewState): LobbyActionType => {
    switch (state) {
      case "landing":
        return "reset"
      case "hosting":
        return "hosting"
      case "waiting":
        return "waiting"
      case "playing":
        return "playing"
      case "results":
        return "results"
      default:
        return "reset"
    }
  }, [])

  // Garde viewRef synchro avec le view courant pour que stickyResults lise l'etat commit.
  viewRef.current = view

  const attachSocketListeners = useCallback(
    (roomCode: string) => {
      const socket = ensureSocket()

      if (handlersRef.current.connect) socket.off("connect", handlersRef.current.connect)
      if (handlersRef.current.presence) socket.off("room:presence", handlersRef.current.presence)
      if (handlersRef.current.playerJoined) socket.off("player-joined", handlersRef.current.playerJoined)
      if (handlersRef.current.gameState) socket.off("game:state", handlersRef.current.gameState)
      if (handlersRef.current.roundStart) socket.off("game:round:start", handlersRef.current.roundStart)
      if (handlersRef.current.roundReveal) socket.off("game:round:reveal", handlersRef.current.roundReveal)
      if (handlersRef.current.gameOver) {
        socket.off("game:over", handlersRef.current.gameOver)
        socket.off("game:game:over", handlersRef.current.gameOver)
      }
      if (handlersRef.current.gameLost) socket.off("game:lost", handlersRef.current.gameLost)
      if (handlersRef.current.backToLobby) socket.off("room:lobby", handlersRef.current.backToLobby)
      if (handlersRef.current.roomError) socket.off("room:error", handlersRef.current.roomError)
      if (handlersRef.current.hostChange) socket.off("room:host", handlersRef.current.hostChange)

      // Relais de l'hote (salon Discord) : l'hote est parti, le serveur a nomme
      // le plus ancien joueur present. La salle suit sans recharger ; le nouvel
      // hote recoit la regie (vue hosting) et un mot pour le lui dire.
      const hostChangeHandler = (payload: { roomCode: string; hostUserId: number }) => {
        if (payload.roomCode !== roomCode || typeof payload.hostUserId !== "number") return
        setRoom(prev => (prev ? { ...prev, host_user_id: payload.hostUserId } : prev))
        if (payload.hostUserId !== userRef.current?.user.id) return
        showNotice("L'hôte est parti : c'est toi qui lances la partie maintenant.")
        if (viewRef.current === "waiting") {
          setView("hosting")
          dispatchLobby({ type: "hosting" })
        }
      }

      const presenceHandler = (payload: RoomPresenceEvent) => {
        if (payload.roomCode !== roomCode) return
        if ((payload as { type?: string }).type === "members") {
          const members = (payload as unknown as { members?: Array<{ userId: number; username: string | null; status: "active" | "away" | "disconnected"; avatar?: string | null }> }).members ?? []
          setParticipants(members.map(m => ({ user_id: m.userId, username: m.username ?? null, status: m.status, avatar: m.avatar ?? null })))
          return
        }
        if (payload.type === "joined") {
          const userId = payload.user?.id
          if (!userId) return
          setParticipants(prev => {
            if (prev.find(p => p.user_id === userId)) return prev
            return [...prev, { user_id: userId, username: payload.user?.username ?? null }]
          })
          refreshParticipants(roomCode)
        } else if ((payload.type === "left" || payload.type === "disconnected") && payload.userId) {
          // En pleine partie, un depart doit se VOIR : sans annonce, les autres
          // jouaient sans savoir qu'ils attendaient quelqu'un de parti.
          const leaverId = payload.userId
          setParticipants(prev => {
            const leaver = prev.find(p => p.user_id === leaverId)
            const gs = gameStateRef.current as MultiplayerGameState | null
            if (gs && gs.phase !== "FINISHED" && leaver && payload.type === "left") {
              showNotice(`${leaver.username ?? "Un joueur"} a quitté la partie.`)
            }
            return prev.filter(p => p.user_id !== leaverId)
          })
        }
      }

      const playerJoinedHandler = (payload: { userId: number; username?: string | null; roomCode: string }) => {
        if (payload.roomCode !== roomCode) return
        setParticipants(prev => {
          if (prev.find(p => p.user_id === payload.userId)) return prev
          return [...prev, { user_id: payload.userId, username: payload.username ?? null }]
        })
        ;(async () => {
          try {
            const updated = await api.roomDetails(payload.roomCode)
            setParticipants(updated.participants)
            // L'hote qui presentait peut passer joueur (T58) : seul ce champ suit.
            setRoom(cur => (cur && cur.room_code === updated.room.room_code ? { ...cur, host_plays: updated.room.host_plays } : cur))
          } catch (err) {
            console.error("sync_participants_after_join_failed", err)
          }
        })()
      }

      const gameStateHandler = (payload: MultiplayerGameState | StreamerState) => {
        if (payload.roomCode !== roomCode) return
        setGameState(prev => {
          // Prevent a stale GUESSING broadcast from overwriting a REVEAL state
          // within the same round (race condition when both players answer near-simultaneously)
          if (prev && "phase" in prev && "phase" in payload) {
            const prevMulti = prev as MultiplayerGameState
            const newMulti = payload as MultiplayerGameState
            if (
              prevMulti.phase === "REVEAL" &&
              newMulti.phase === "GUESSING" &&
              newMulti.currentRound === prevMulti.currentRound
            ) {
              return prev
            }
          }
          return payload
        })
        const nextView = stickyResults(resolveViewFromState(payload))
        setView(nextView)
        dispatchLobby({ type: viewToLobbyAction(nextView) })
      }

      const roundStartHandler = (payload: {
        roomCode: string
        round: number
        track: MultiplayerGameState["currentTrack"]
        timing: { startAt: number | null; revealAt: number | null }
      }) => {
        if (payload.roomCode !== roomCode) return
        if (mode === "streamer") return
        // The backend now emits `game:state` BEFORE `game:round:start`, so we
        // can trust that gameState is already set with the correct round data.
        // This handler only triggers UI transitions (no state reconstruction).
        setGameState(prev => {
          if (!prev) return prev // ignore round:start before game:state arrives
          const multi = prev as MultiplayerGameState
          // Defensive: if state.currentRound is behind, sync from the trigger event.
          if (multi.currentRound !== payload.round) {
            return {
              ...multi,
              phase: "GUESSING",
              currentRound: payload.round,
              currentTrack: payload.track,
              timing: payload.timing,
            }
          }
          return multi
        })
        setView("playing")
        dispatchLobby({ type: "playing" })
      }

      const roundRevealHandler = (payload: {
        roomCode: string
        round: number
        players: MultiplayerGameState["players"]
        timing: { startAt: number | null; revealAt: number | null }
        // Ecran entre deux manches et son echeance (T38), decides par le serveur.
        pacing?: MultiplayerGameState["pacing"]
        // Le serveur caviarde la piste pendant la manche (anti-triche) :
        // la version complete (titre/artiste/pochette) arrive AVEC le reveal.
        track?: MultiplayerGameState["currentTrack"]
      }) => {
        if (payload.roomCode !== roomCode) {
          return
        }
        if (mode === "streamer") {
          return
        }
        setGameState(prev => {
          if (!prev) return null
          const multi = prev as MultiplayerGameState
          return {
            ...multi,
            phase: "REVEAL",
            currentRound: payload.round,
            currentTrack: payload.track ?? multi.currentTrack,
            players: payload.players,
            timing: payload.timing,
            pacing: payload.pacing ?? null,
          }
        })
      }

      const gameOverHandler = async (payload: { roomCode: string; players: MultiplayerGameState["players"] }) => {
        if (payload.roomCode !== roomCode) return
        setGameState(prev => {
          if (!prev) return null
          if (mode === "streamer") {
            const st = prev as StreamerState
            return { ...st, phase: "GAME_OVER" }
          }
          const multi = prev as MultiplayerGameState
          return { ...multi, phase: "FINISHED", players: payload.players }
        })
        try {
          const latest = await api.roomState(payload.roomCode)
          if (latest.tracks?.length) {
            setTracks(latest.tracks)
          }
        } catch (err) {
          console.error("room_state_results_sync_failed", err)
        }
        setView("results")
        dispatchLobby({ type: "results" })
      }

      // Le serveur a perdu la partie en memoire (redemarrage en pleine soiree).
      // Sans ce signal, tout le monde restait fige sur l'ecran de jeu.
      const gameLostHandler = (payload: { roomCode: string }) => {
        if (payload.roomCode !== roomCode) return
        showNotice("La partie a été interrompue côté serveur. L'hôte peut en relancer une.")
        setGameState(null)
        setView("landing")
        dispatchLobby({ type: viewToLobbyAction("landing") })
      }

      // « Revenir à la salle » (T40) : l'hote a ramene tout le monde dans la salle
      // d'attente. Meme salle, memes joueurs : on change d'ecran sans recharger
      // (activite Discord), l'hote retrouve sa vue avec le bouton lancer.
      const backToLobbyHandler = (payload: { roomCode: string; reason?: string }) => {
        if (payload?.roomCode !== roomCode) return
        // Partie arretee toute seule (T22) : plus personne ne jouait.
        if (payload.reason === "idle") showNotice(IDLE_STOP_NOTICE, false, "info")
        const host = roomRef.current?.host_user_id != null && roomRef.current.host_user_id === userRef.current?.user?.id
        // Partie arretee en pleine manche (T42) : une reponse en attente ne
        // doit jamais repartir sur la manche 1 de la partie suivante.
        pendingAnswerRef.current = null
        gameGenRef.current += 1
        setGameState(null)
        setError(null)
        setErrorAction(null)
        setView(host ? "hosting" : "waiting")
        dispatchLobby({ type: host ? "hosting" : "waiting" })
      }

      // Chat listener is owned by the useRoomChat hook at component top-level.

      socket.on("room:presence", presenceHandler)
      socket.on("player-joined", playerJoinedHandler)
      socket.on("game:state", gameStateHandler)
      socket.on("state:sync", gameStateHandler)
      socket.on("game:round:start", roundStartHandler)
      socket.on("game:round:reveal", roundRevealHandler)
      socket.on("game:over", gameOverHandler)
      socket.on("game:game:over", gameOverHandler)
      socket.on("game:lost", gameLostHandler)
      socket.on("room:lobby", backToLobbyHandler)

      const roomErrorHandler = (payload: { code?: string; message?: string }) => {
        const msg = payload?.message || "Une action a ete refusee par le serveur."
        // Un refus d'acces a la salle = on a probablement perdu notre place :
        // re-emettre room:join pour se reinscrire au lieu de rester muet.
        if (payload?.code === "forbidden" || /acc[eè]s/i.test(msg)) {
          socket.emit("room:join", {
            roomCode,
            user: userPayload?.user ? { id: userPayload.user.id, username: userPayload.user.username ?? undefined } : undefined,
          })
        }
        // Messages benins (fin de partie / room nettoyee) : l'auto-ready peut
        // emettre game:ready apres la fin -> "Aucune partie en cours". Ne pas
        // alarmer le joueur avec ca.
        if (/aucune partie|introuvable/i.test(msg)) return
        // Si c'est un refus de reponse, sortir l'UI de l'etat "Envoyee".
        const isAnswerReject = /r[eé]ponse|acc[eè]s/i.test(msg)
        showNotice(msg, isAnswerReject)
      }
      socket.on("room:error", roomErrorHandler)
      socket.on("room:host", hostChangeHandler)

      handlersRef.current = {
        connect: undefined,
        presence: presenceHandler,
        playerJoined: playerJoinedHandler,
        gameState: gameStateHandler,
        roundStart: roundStartHandler,
        roundReveal: roundRevealHandler,
        gameOver: gameOverHandler,
        gameLost: gameLostHandler,
        backToLobby: backToLobbyHandler,
        roomError: roomErrorHandler,
        hostChange: hostChangeHandler,
      }

      const emitJoin = () => {
        if (!userPayload?.user) return
        socket.emit("room:join", {
          roomCode,
          user: { id: userPayload.user.id, username: userPayload.user.username ?? undefined },
        })
      }

      // Reconnexion : on rejoint, on force une resynchro de l'etat de jeu (sinon
      // l'ecran reste fige sur la manche d'avant), et on renvoie la reponse qui
      // n'etait pas partie a cause de la coupure.
      const connectHandler = () => {
        emitJoin()
        socket.emit("game:sync", { roomCode })
        const pending = pendingAnswerRef.current
        const liveRound = (gameStateRef.current as MultiplayerGameState | null)?.currentRound ?? -1
        if (pending && pending.roomCode === roomCode && pending.round === liveRound) {
          pendingAnswerRef.current = null
          socket.emit("game:answer", pending.payload)
          showNotice("Reconnecté, ta réponse a bien été envoyée.")
        } else if (pending) {
          // La manche est passee pendant la coupure : on n'envoie rien.
          pendingAnswerRef.current = null
        }
      }
      socket.on("connect", connectHandler)
      handlersRef.current.connect = connectHandler

      if (socket.connected) {
        emitJoin()
      }

      refreshParticipants(roomCode)

      ;(async () => {
        try {
          const latest = await api.roomState(roomCode)
          if (latest.tracks?.length) setTracks(latest.tracks)
          if (latest.gameState) {
            const gs = latest.gameState
            setGameState(gs)
            const nextView = stickyResults(resolveViewFromState(gs))
            setView(nextView)
            dispatchLobby({ type: viewToLobbyAction(nextView) })
          }
        } catch (err) {
          console.error("room_state_sync_failed", err)
        }
      })()
    },
    [ensureSocket, userPayload, refreshParticipants, resolveViewFromState, viewToLobbyAction, tracks.length, gameState, room?.host_user_id, showNotice]
  )

  // Autour d'une table a deux (T58) : l'hote qui presente n'a qu'un joueur en
  // face, le serveur refuse de lancer. Il passe joueur sans recreer la salle.
  const handleHostJoinsIn = useCallback(async () => {
    if (!room || !isHost || mode !== "event" || room.host_plays === true) return
    try {
      setError(null)
      await api.updateRoomConfig(room.room_code, { hostPlays: true })
      updateHostedRoom(room.room_code, { hostPlays: true })
      setRoom(current => (current && current.room_code === room.room_code ? { ...current, host_plays: true } : current))
    } catch (err) {
      console.error("host_joins_in_failed", err)
      setError(err instanceof ApiError && err.message ? err.message : "Impossible de changer de rôle. Réessaie.")
    }
  }, [room, isHost, mode])

  const handleCreateRoom = useCallback(
    async (hostPlays?: boolean, preset?: Pick<HostedRoom, "questionCount" | "roundSeconds" | "guessMode">) => {
      if (!requireSession()) return
      if (!canHostNow && lobby.status !== "waiting") return
      if (lobby.status === "creating") return
      try {
        setError(null)
        dispatchLobby({ type: "creating" })
        setFlowStarted(true)
        autoStartGameRef.current = false
        const questionCount = preset?.questionCount ?? 10
        const { room: fresh } = await api.createRoom({ questionCount, nickname: initialNickname || undefined, mode, hostPlays })
        let created = fresh
        // Salle rouverte apres expiration : meme temps de reponse et meme « On devine »
        // que l'ancienne. Applique AVANT d'afficher le lobby (les reglages lisent la salle au montage).
        const roundSeconds = preset?.roundSeconds
        const guessMode = preset?.guessMode && preset.guessMode !== "both" ? preset.guessMode : undefined
        if (roundSeconds || guessMode) {
          try {
            await api.updateRoomConfig(fresh.room_code, { ...(roundSeconds ? { roundSeconds } : {}), ...(guessMode ? { guessMode } : {}) })
            created = {
              ...fresh,
              ...(roundSeconds ? { round_duration_ms: roundSeconds * 1000 } : {}),
              ...(guessMode ? { guess_mode: guessMode } : {}),
            }
          } catch (cfgErr) {
            console.error("recreate_config_failed", cfgErr)
          }
        }
        rememberHostedRoom({
          code: created.room_code,
          mode,
          hostPlays: created.host_plays === true,
          questionCount: created.question_count ?? questionCount,
          roundSeconds: roomSeconds(created),
          guessMode: toGuessMode(created.guess_mode),
        })
        setExpiredCode(null)
        setErrorCode(null)
        // Le code dans l'URL : un F5 de l'hote passe alors par le flux de rejoin
        // au lieu de le renvoyer au choix de role en perdant sa salle.
        // Sans le role ni le pseudo (T7) : recopiee par un ami, elle le fait entrer comme invite.
        try {
          window.history.replaceState(null, "", lobbyAddress(window.location.href, created.room_code))
        } catch { /* URL API indisponible : tant pis, pas bloquant */ }
        setRoom(created)
        setGameState(null)
        setView("hosting")
        dispatchLobby({ type: "created" })
        attachSocketListeners(created.room_code)
        const details = await api.roomDetails(created.room_code)
        setRoom(details.room)
        syncParticipants(details.participants)
      } catch (err) {
        console.error("create_room_failed", err)
        autoHostTriggered.current = false
        const message = err instanceof ApiError && err.message ? err.message : friendlyError(mode, "create")
        setError(message)
        dispatchLobby({ type: "error", message })
        setFlowStarted(false)
      }
    },
    [attachSocketListeners, syncParticipants, mode, canHostNow, lobby.status, requireSession]
  )

  useEffect(() => {
    if (abortFlowRef.current) return
    if (loading) return
    // Don't redirect here — the bootstrap effect already handles auth redirect
    // Just wait for userPayload to be available before auto-creating
    if (!userPayload) return
    if (intent === "host" && mode !== "event" && !autoHostTriggered.current && view === "landing" && !room && (lobby.status === "idle" || lobby.status === "error")) {
      autoHostTriggered.current = true
      handleCreateRoom()
    }
  }, [intent, view, room, handleCreateRoom, lobby.status, loading, userPayload])

  useEffect(() => {
    if (abortFlowRef.current) return
    if (!modeConfig.lobby.autoStart) return
    if (!autojoin) return
    if (autoHostTriggered.current) return
    if (!flowStarted) return
    if (view === "landing" && !room && (lobby.status === "idle" || lobby.status === "error")) {
      autoHostTriggered.current = true
      handleCreateRoom()
    }
  }, [modeConfig.lobby.autoStart, view, room, handleCreateRoom, lobby.status, flowStarted, autojoin])

  const joinRoomCode = useCallback(
    async (code: string) => {
      const normalizedCode = code.toUpperCase().replace(/[^A-Z0-9]/g, "")
      if (!requireSession()) {
        setJoinCode(normalizedCode)
        return
      }
      if (joining || lobby.status === "joining") return
      if (!normalizedCode) {
        const message = friendlyError(mode, "join")
        setError(message)
        dispatchLobby({ type: "error", message })
        return
      }
      joinAbortRef.current?.abort()
      const controller = new AbortController()
      joinAbortRef.current = controller
      const { signal } = controller
      try {
        setJoining(true)
        setError(null)
        dispatchLobby({ type: "joining" })
        setFlowStarted(true)
        const { room: joined } = await withTimeoutRetry(
          attemptSignal => api.joinRoom(normalizedCode, initialNickname || undefined, { signal: attemptSignal }),
          { timeoutMs: JOIN_TIMEOUT_MS, attempts: JOIN_ATTEMPTS, onRetry: () => setJoinRetrying(true), signal }
        )
        if (signal.aborted) return
        setErrorCode(null)
        if (surface !== "discord") {
          try {
            window.history.replaceState(null, "", lobbyAddress(window.location.href, joined.room_code))
          } catch { /* pas bloquant */ }
        }
        setRoom(joined)
        setGameState(null)
        setView("waiting")
        dispatchLobby({ type: "joined" })
        attachSocketListeners(joined.room_code)
        const details = await api.roomDetails(joined.room_code)
        if (signal.aborted) return
        setRoom(details.room)
        syncParticipants(details.participants)
        // L'hote qui revient par le flux de join (F5) retrouve SA vue, avec le
        // QR et le bouton lancer, pas l'ecran d'attente des participants.
        const myId = userRef.current?.user?.id
        if (myId && details.room?.host_user_id === myId) {
          setView("hosting")
          dispatchLobby({ type: "hosting" })
        }
        // Retour en cours de partie (rechargement de page, appli fermee) : on
        // remet le joueur directement dans la manche au lieu du salon d'attente.
        if (details.room?.status === "in_progress") {
          try {
            const latest = await api.roomState(joined.room_code)
            if (signal.aborted) return
            if (latest.gameState) {
              setGameState(latest.gameState)
              const nextView = stickyResults(resolveViewFromState(latest.gameState))
              setView(nextView)
              dispatchLobby({ type: viewToLobbyAction(nextView) })
              if (latest.tracks?.length) setTracks(latest.tracks)
            }
          } catch (err) {
            console.error("rejoin_state_failed", err)
          }
        }
      } catch (err) {
        // Joueur reparti : plus rien a afficher, l'ecran n'est plus le sien.
        if (signal.aborted) return
        console.error("join_room_failed", err)
        const code = err instanceof ApiError ? err.code ?? null : null
        setErrorCode(code)
        // Salle effacee : un ecran qui l'explique (et qui propose d'en rouvrir une), pas un bandeau.
        if (code === "room_not_found") {
          setExpiredCode(normalizedCode)
          setError(null)
          // "reset" et non "error" : le bandeau d'erreur reprendrait lobby.message.
          dispatchLobby({ type: "reset" })
          setFlowStarted(false)
          return
        }
        const message = err instanceof RequestTimeoutError
          ? "Le serveur ne répond pas. Vérifie ton réseau, puis appuie sur « Rejoindre la partie »."
          : err instanceof ApiError && err.message ? err.message : friendlyError(mode, "join")
        // "Partie en cours" a son propre ecran d'attente : pas de bandeau en double.
        setError(code === "room_in_progress" ? null : message)
        dispatchLobby({ type: "error", message })
        setFlowStarted(false)
      } finally {
        if (!signal.aborted) {
          setJoining(false)
          setJoinRetrying(false)
        }
        if (joinAbortRef.current === controller) joinAbortRef.current = null
      }
    },
    [
      attachSocketListeners,
      joining,
      lobby.status,
      syncParticipants,
      mode,
      requireSession,
      resolveViewFromState,
      stickyResults,
      viewToLobbyAction,
      surface,
    ]
  )

  // Retardataire face a un ANCIEN backend (avant T19, qui refusait en pleine
  // partie avec room_in_progress) : on retente le join en douceur. Le backend
  // actuel ne renvoie plus ce code ; garde tant que front et backend peuvent
  // partir en prod a des moments differents.
  useEffect(() => {
    if (errorCode !== "room_in_progress" || room) return
    const code = joinCode.trim().toUpperCase()
    if (!code) return
    const id = setInterval(() => { joinRoomCode(code) }, 10_000)
    return () => clearInterval(id)
  }, [errorCode, room, joinCode, joinRoomCode])

  const handleJoinRoom = useCallback(
    async (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault()
      joinRoomCode(joinCode)
    },
    [joinCode, joinRoomCode]
  )

  const handleAcceptInvite = useCallback(
    async (_invitationId: number) => {
      // Invitations désactivées : tout passe par un code.
      setError("Les invitations sont désactivées. Rejoins avec un code.")
      dispatchLobby({ type: "error", message: "Les invitations sont désactivées. Rejoins avec un code." })
      return
    },
    [dispatchLobby, setError]
  )

  const handleStartGame = useCallback(
    async (opts?: { restart?: boolean }) => {
      if (!room) return
      // "Rejouer" depuis l'ecran de fin : le lobby est en status playing/results,
      // canStartGame est faux, mais le backend accepte le restart quand la partie est finie.
      if (!opts?.restart && !canStartGame) return
      try {
        setStarting(true)
        setError(null)
        setErrorAction(null)
        dispatchLobby({ type: "starting" })
        // Pre-warm the audio element during this user interaction (click).
        // This unlocks autoplay so the round start audio plays without manual click.
        audioManager.warmup()
        const payload: { source?: string; playlistId?: string; subMode?: string; twitchChannel?: string } = {
          source: "library",
        }
        if (mode === "streamer") {
          payload.subMode = streamerMode
          // En « Toi tout seul », le public ne repond pas : pas de chat a lire.
          if (twitchChannel.trim() && streamerMode !== "solo") payload.twitchChannel = twitchChannel.trim()
        }
        const { tracks: generatedTracks, gameState: initialState } = await api.startMultiplayerGame(room.room_code, payload)
        setTracks(generatedTracks)
        if (initialState) {
          setGameState(initialState)
        } else {
          try {
            const latest = await api.roomState(room.room_code)
            if (latest.tracks?.length) setTracks(latest.tracks)
            if (latest.gameState) setGameState(latest.gameState)
          } catch (err) {
            console.error("start_game_resync_failed", err)
          }
        }
        setView("playing")
        dispatchLobby({ type: "playing" })
      } catch (err) {
        console.error("start_multiplayer_failed", err)
        const status = (err as { status?: number })?.status
        // Le code d'erreur API vit sur ApiError.code (l'enveloppe {error:{code}} est consommee par apiClient).
        const code = err instanceof ApiError ? err.code : (err as { error?: { code?: string } })?.error?.code
        if (status === 409 && code === "room_locked") {
          try {
            const latest = await api.roomState(room.room_code)
            if (latest.gameState) {
              const nextView = resolveViewFromState(latest.gameState)
              setGameState(latest.gameState)
              setView(nextView)
              dispatchLobby({ type: viewToLobbyAction(nextView) })
              return
            }
          } catch (syncErr) {
            console.error("start_game_resync_on_lock_failed", syncErr)
          }
        }
        const message =
          err instanceof ApiError && err.message
            ? err.message
            : friendlyError(mode, "start")
        setError(message)
        // Manque de musique : au lieu de laisser l'hote recreer une salle, on lui
        // propose d'aller directement au bloc d'import musique du lobby.
        if (code === "need_more_music") {
          setErrorAction({
            label: "Ajouter de la musique",
            onClick: () => setShowMusicImport(true),
          })
        } else {
          setErrorAction(null)
        }
        // NE PAS passer le lobby en status "error" : ca desactive canStartGame pour
        // toujours et l'hote ne peut plus relancer (il devait recreer une salle).
        // Le bandeau est deja porte par setError ; on revient a l'etat relancable.
        dispatchLobby({ type: "hosting" })
      } finally {
        setStarting(false)
      }
    },
    [room, canStartGame, mode, resolveViewFromState, viewToLobbyAction, streamerMode, twitchChannel]
  )

  useEffect(() => {
    if (abortFlowRef.current) return
    if (!modeConfig.lobby.autoStart) return
    if (!autojoin) return
    if (!room) return
    if (!isHost) return
    if (lobby.status !== "hosting" && lobby.status !== "waiting") return
    if (starting) return
    const enoughPlayers = participants.length >= modeConfig.lobby.minPlayers
    if (enoughPlayers && !autoStartGameRef.current) {
      autoStartGameRef.current = true
      handleStartGame()
    }
  }, [modeConfig.lobby.autoStart, modeConfig.lobby.minPlayers, room, lobby.status, participants.length, starting, handleStartGame, isHost, autojoin])

  const handleInviteFriendToRoom = useCallback(async (_userId?: number) => {
    // Invitations suspendues : le flux passe uniquement par les codes de room.
    return Promise.resolve()
  }, [])

  // Reprise apres l'ancien retour de connexion Spotify (retiree, T15) : plus
  // rien n'ecrit ces cles, l'effet ne fait que vider celles d'un vieux navigateur.
  useEffect(() => {
    if (room) {
      setHasPendingAuthRestore(false)
      return
    }
    if (loading) return
    if (!userPayload) return

    try {
      // Check for pending auth redirect first
      const pendingRedirect = window.localStorage.getItem(PENDING_AUTH_REDIRECT_KEY)
      const pendingCode = window.localStorage.getItem(PENDING_EVENT_CODE_KEY)

      if (pendingRedirect || pendingCode) {
        // Clear storage immediately to prevent re-triggers
        window.localStorage.removeItem(PENDING_AUTH_REDIRECT_KEY)
        window.localStorage.removeItem(PENDING_EVENT_CODE_KEY)

        // Parse the pending redirect URL to determine intent
        if (pendingRedirect) {
          const url = new URL(pendingRedirect, window.location.origin)
          const pendingIntent = url.searchParams.get("intent")
          const pendingJoinCode = url.searchParams.get("code")

          if (pendingIntent === "host") {
            // User was trying to host before auth
            setFlowStarted(true)
            handleCreateRoom()
            return
          } else if (pendingJoinCode) {
            // User was trying to join with a code
            setJoinCode(pendingJoinCode.toUpperCase())
            setFlowStarted(true)
            joinRoomCode(pendingJoinCode)
            return
          }
        }

        // Fallback to legacy code-only storage
        if (pendingCode) {
          setJoinCode(pendingCode.toUpperCase())
          setFlowStarted(true)
          joinRoomCode(pendingCode)
          return
        }
      }
      // No pending data found, clear the flag
      setHasPendingAuthRestore(false)
    } catch {
      setHasPendingAuthRestore(false)
    }
  }, [room, loading, userPayload, handleCreateRoom, joinRoomCode])

  // HTTP polling fallback: only runs when the socket is NOT connected.
  // With a healthy socket, `game:state` events deliver updates in real time —
  // polling becomes a network-failure safety net rather than the primary path.
  useEffect(() => {
    if (!room?.room_code) return
    const shouldPoll = view !== "results" && (view !== "playing" || !gameState)
    if (!shouldPoll) return
    if (socketConnected) return // socket carries state updates; no need to poll
    const interval = setInterval(async () => {
      try {
        const latest = await api.roomState(room.room_code)
        if (latest.gameState) {
          const gs = latest.gameState
          setGameState(gs)
          const nextView = stickyResults(resolveViewFromState(gs))
          setView(nextView)
          dispatchLobby({ type: viewToLobbyAction(nextView) })
        }
        if (latest.tracks?.length) setTracks(latest.tracks)
      } catch (err) {
        console.error("lobby_state_poll_failed", err)
      }
    }, 2500)
    return () => clearInterval(interval)
  }, [room?.room_code, view, gameState, socketConnected, resolveViewFromState, viewToLobbyAction])

  useEffect(() => {
    if (!gameState) return
    const next = stickyResults(resolveViewFromState(gameState))
    if (next !== view) {
      setView(next)
      dispatchLobby({ type: viewToLobbyAction(next) })
    }
  }, [gameState, resolveViewFromState, viewToLobbyAction, view, stickyResults])

  const scores = useMemo(() => {
    if (mode === "streamer") return {}
    const next: Record<number, { username: string | null; score: number; accuracy: number }> = {}
    for (const participant of activeParticipants) {
      const snapshot = (gameState as MultiplayerGameState | null | undefined)?.players?.[participant.user_id]
      next[participant.user_id] = {
        username: participant.username,
        score: snapshot?.score ?? 0,
        accuracy: snapshot?.accuracy ?? 0,
      }
    }
    return next
  }, [activeParticipants, gameState, mode])

  const leaderboard = useMemo(() => {
    if (mode === "streamer") return []
    const state = gameState as MultiplayerGameState | null | undefined
    if (!state?.players) return []
    return Object.values(state.players)
      .map(p => ({
        userId: p.userId,
        username: p.username,
        score: p.score,
        accuracy: p.accuracy ?? 0,
        avatar: p.avatar,
        // Sert aux "titres de la soiree" sur l'ecran de fin (rapidite, serie).
        bestStreak: p.bestStreak ?? 0,
        totalReactionMs: p.totalReactionMs ?? 0,
        correct: p.correct ?? 0,
        absent: p.absent === true,
      }))
      .sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score
        return b.accuracy - a.accuracy
      })
  }, [gameState, mode])

  const handleLeaveRoom = useCallback(() => {
    abortFlowRef.current = true
    joinAbortRef.current?.abort()
    joinAbortRef.current = null
    setJoining(false)
    setJoinRetrying(false)
    autoHostTriggered.current = false
    setGuest(false)
    if (room && userPayload) {
      socketRef.current?.emit("room:leave", { roomCode: room.room_code, userId: userPayload.user.id })
      socketRef.current?.emit("game:leave", { roomCode: room.room_code })
    }
    autoStartGameRef.current = false
    autoHostTriggered.current = false
    setRoom(null)
    setParticipants([])
    setTracks([])
    setGameState(null)
    setView("landing")
    setFlowStarted(false)
    dispatchLobby({ type: "reset" })
    // Retour au CHOIX DES MODES, pas au tout debut du wizard : le nom et la musique
    // sont deja poses, revenir a la saisie du nom etait percu comme "tout recommencer".
    // Dans Discord, c'est l'Activite qui decide (retour a « Ta musique », sans recharger).
    enteredRef.current = false
    if (onLeave) onLeave()
    else router.replace("/modes")
  }, [room, userPayload, router, mode, onLeave])

  useEffect(() => {
    if (view !== "landing") {
      enteredRef.current = true
      return
    }
    // Dans Discord, l'ecran d'entree du site (code a taper, lien « Retour »)
    // sortirait de l'Activite : on rend la main a l'Activite.
    if (surface === "discord" && enteredRef.current) handleLeaveRoom()
  }, [view, surface, handleLeaveRoom])

  useEffect(() => {
    const hasCode = Boolean(initialJoinCode)
    if (!modeConfig || !mode) return
    if (roomRef.current || room || autojoin || flowStarted) return
    if (loading) return
    // Check if there's pending auth data before redirecting
    try {
      const hasPendingAuth = window.localStorage.getItem(PENDING_AUTH_REDIRECT_KEY) ||
                             window.localStorage.getItem(PENDING_EVENT_CODE_KEY)
      if (hasPendingAuth) return // Don't redirect, let the auth restoration effect handle it
    } catch {
      // ignore
    }
    if (!intent && !hasCode) {
      router.replace(ENTRY_ROUTE[mode])
    }
  }, [modeConfig, mode, intent, room, autojoin, initialJoinCode, router, loading, flowStarted])

  useEffect(() => {
    if (abortFlowRef.current) return
    if (!initialJoinCode && !autojoin) return
    if (room) return
    const code = initialJoinCode ?? autojoin
    if (!code) return
    if (!requireSession()) {
      setJoinCode(code.toUpperCase())
      return
    }
    // Un seul essai automatique par code. Sans ce garde-fou, un join en echec
    // faisait basculer lobby.status en "error", ce qui recreait joinRoomCode,
    // ce qui relancait l'effet : ~17 requetes/seconde depuis un seul telephone.
    const normalized = code.trim().toUpperCase()
    if (autoJoinedCodesRef.current.has(normalized)) return
    autoJoinedCodesRef.current.add(normalized)
    // Plus d'obligation Spotify : la musique vient de l'import par lien de profil.
    joinRoomCode(code)
  }, [initialJoinCode, autojoin, room, joinRoomCode, mode, requireSession])

  const dataAttrs = modeDataAttrs(mode)
  const headerCopy = HEADER_COPY[mode]

  // Guest-first : pas de gate login. Si userPayload est encore null apres le
  // chargement, c'est que la creation d'invite est en cours (le bootstrap
  // reessaie) et l'ecran d'attente s'affiche. On ne redirige jamais vers /auth/login.

  if (loading || !userPayload) {
    return (
      <div className="grid min-h-screen place-items-center px-6 text-center">
        {rateLimited ? (
          <div className="max-w-sm space-y-3">
            <p className="font-display text-xl font-semibold text-ink">Un instant…</p>
            <p className="text-sm text-ink-2">Beaucoup de monde se connecte en même temps. On réessaie tout seul dans quelques secondes.</p>
            <Loader2 className="mx-auto h-6 w-6 animate-spin text-terra-txt" />
          </div>
        ) : error ? (
          <div className="max-w-sm space-y-3">
            <p className="text-sm font-semibold text-rouge-txt">{error}</p>
            <button
              type="button"
              onClick={() => (onRetry ? onRetry() : window.location.reload())}
              className="rounded-md border-2 border-line bg-terra px-5 py-2.5 text-sm font-bold text-on-ink shadow-[4px_4px_0_rgb(var(--c-shadow))]"
            >
              Réessayer
            </button>
          </div>
        ) : (
          <Loader2 className="h-8 w-8 animate-spin text-terra-txt" />
        )}
      </div>
    )
  }

  const isPendingIntent =
    ((intent === "host" || Boolean(initialJoinCode) || Boolean(autojoin) || hasPendingAuthRestore) &&
    !room &&
    lobby.status !== "error" &&
    (lobby.status === "creating" || lobby.status === "joining" || flowStarted || hasPendingAuthRestore))

  if (isPendingIntent) {
    return (
      <div className="grid min-h-screen place-items-center px-6 text-ink-2">
        <div className="space-y-3 text-center">
          <Loader2 className="mx-auto h-8 w-8 animate-spin text-terra-txt" />
          <p className="text-sm">Préparation du lobby…</p>
          <p className="text-xs text-sourd">
            {joinRetrying ? "Le réseau traîne, on réessaie tout seul…" : "Si l’attente dure, reviens au menu et relance."}
          </p>
          <button
            type="button"
            onClick={handleLeaveRoom}
            className="rounded-full border-[1.5px] border-line bg-transparent px-4 py-2 text-sm font-bold text-ink hover:bg-ink-block hover:text-on-ink"
          >
            Retour au menu
          </button>
        </div>
      </div>
    )
  }

  // Discord a son propre ecran « Ta musique » ; ailleurs, la fenetre ci-dessous.
  const openMusic = onEditMusic ?? (() => setShowMusicImport(true))

  // L'hote revient sur une salle effacee qu'il avait creee ici : on la rouvre pareille.
  const expiredHosted = expiredCode ? findHostedRoom(expiredCode) : null
  const reopenable = expiredHosted && expiredHosted.mode === mode ? expiredHosted : null
  const handleRecreate = () => {
    if (!reopenable || !expiredCode) return
    const oldCode = expiredCode
    void handleCreateRoom(reopenable.hostPlays, reopenable).then(() => forgetHostedRoom(oldCode))
  }

  const lobbyProps: LobbyRendererProps = {
    mode,
    modeConfig,
    view,
    surface,
    onEditMusic,
    intent,
    lobbyStatus: lobby.status,
    errorCode,
    joinCode,
    setJoinCode,
    joining,
    onHost: (hostPlays?: boolean) => handleCreateRoom(hostPlays),
    onHostJoinsIn: handleHostJoinsIn,
    onJoinSubmit: handleJoinRoom,
    room,
    participants: activeParticipants,
    scores,
    friends,
    friendsLoading,
    friendsError,
    activeFriends,
    onQuickJoin: joinRoomCode,
    onInviteFriend: handleInviteFriendToRoom,
    onStart: handleStartGame,
    starting,
    invites,
    onAcceptInvite: handleAcceptInvite,
    canStart: canStartGame,
    isHost,
    isGuest,
    initialProfileUrl,
    currentUserId,
    importing,
    onImportingChange: setImporting,
    chatMessages,
    onSendChat: room ? sendChat : undefined,
    rps: room ? rps : undefined,
    streamer: mode === "streamer"
      ? { subMode: streamerMode, setSubMode: setStreamerMode, viewerCount: streamerFeed.viewerCount, twitchChannel, setTwitchChannel }
      : undefined,
  }

  const selectedLobby = (() => {
    switch (mode) {
      case "friends":
        return <FriendsLobbyView {...lobbyProps} />
      case "event":
        return <EventLobbyView {...lobbyProps} />
      case "streamer":
        return <StreamerLobbyView {...lobbyProps} />
      default:
        return null
    }
  })()

  const stage: "entry" | "lobby" | "game" | "results" =
    view === "playing" ? "game" : view === "results" ? "results" : view === "landing" ? "entry" : "lobby"


  const loadingGame =
    view === "playing" && room && !gameState ? (
      <div className="grid min-h-[50vh] place-items-center text-center text-sm text-ink-2">
        <div className="space-y-3">
          <Loader2 className="mx-auto h-8 w-8 animate-spin text-terra-txt" />
          <p>Synchronisation de la partie…</p>
          <p className="text-xs text-sourd">Si rien ne se passe, reste sur cette page quelques secondes.</p>
        </div>
      </div>
    ) : null

  // « Revenir à la salle » (T40, ecran de fin) et « Arrêter la partie » (T42,
  // en pleine partie) : le meme retour, pour tout le monde, sans recharger.
  const returnToLobby = (stop: boolean) => runExclusive(restartingRef, async () => {
    if (!room) return
    try {
      setError(null)
      await api.backToLobby(room.room_code, { stop })
      // Les autres changent d'ecran a la reception de room:lobby ; l'hote
      // tout de suite, meme si son socket vient de couper.
      pendingAnswerRef.current = null
      gameGenRef.current += 1
      setGameState(null)
      setView("hosting")
      dispatchLobby({ type: "hosting" })
    } catch (err) {
      console.error(stop ? "stop_game_failed" : "back_to_lobby_failed", err)
      setError(err instanceof ApiError && err.message
        ? err.message
        : stop ? "Impossible d'arrêter la partie. Réessaie." : "Impossible de revenir à la salle. Réessaie.")
    }
  })

  const content =
    // Streamer : l'ecran de fin (podium du chat) reste celui de la partie.
    (view === "playing" || (view === "results" && mode === "streamer")) && gameState && room ? (
      mode === "streamer" ? (
        <StreamerGameClient
          userId={userPayload.user.id}
          state={gameState as StreamerState}
          serverNow={serverNow}
          viewerCount={streamerFeed.viewerCount}
          answers={streamerFeed.answers}
          twitch={streamerFeed.twitch}
          onHostGuess={guess => socketRef.current?.emit("game:guess", { roomCode: room.room_code, ...guess })}
          onHostStart={() => socketRef.current?.emit("host:start", { roomCode: room.room_code })}
          onHostEnd={() => socketRef.current?.emit("host:end", { roomCode: room.room_code })}
          onKick={viewerId => socketRef.current?.emit("host:kick", { roomCode: room.room_code, viewerId })}
          onReplay={isHost ? () => void handleStartGame({ restart: true }) : undefined}
          onExit={handleLeaveRoom}
          accent={accentColor}
        />
      ) : isLateJoiner(gameState as MultiplayerGameState, userPayload.user.id) ? (
        // Arrive en cours de partie (T19) : il regarde, puis joue a la manche
        // suivante. L'ecran de jeu prend la place tout seul, sans rechargement.
        <LateJoinerView
          state={gameState as MultiplayerGameState}
          currentUserId={userPayload.user.id}
          serverNow={serverNow}
          chatMessages={chatMessages}
          onSendChat={sendChat}
          onExit={handleLeaveRoom}
          onRejoin={() => socketRef.current?.emit("room:join", { roomCode: room.room_code })}
          onComeBack={() => socketRef.current?.emit("game:present", { roomCode: room.room_code })}
          accentColor={accentColor}
        />
      ) : (
        <MultiplayerGameClient
          user={userPayload.user}
          state={gameState as MultiplayerGameState}
          serverNow={serverNow}
          answerRejectSignal={answerRejectSignal}
          onAnswer={(guessTitle, guessArtist, sourceUserId) => {
            // La manche est collee a la reponse : une relance apres coupure ne doit
            // JAMAIS etre comptee sur la chanson suivante.
            const answerRound = (gameStateRef.current as MultiplayerGameState | null)?.currentRound ?? 0
            const payload = { roomCode: room.room_code, guessTitle, guessArtist, sourceUserId, round: answerRound }
            const socket = socketRef.current
            if (!socket || !socket.connected) {
              // On NE PERD PAS la reponse : elle part des que la connexion revient.
              pendingAnswerRef.current = { roomCode: room.room_code, round: answerRound, payload }
              showNotice("Connexion perdue. Ta réponse part dès la reconnexion…", true)
              ensureSocket()
              return true
            }
            // On attend la CONFIRMATION du serveur. Sans ca, une coupure reseau
            // silencieuse (socket.io met ~20s a la detecter) laisse la reponse
            // partir dans le vide et le joueur bloque a 0.
            const answerGen = gameGenRef.current
            socket.timeout(4000).emit("game:answer", payload, (err: unknown, res?: { ok?: boolean; reason?: string }) => {
              if (!err && res?.ok) return
              // Partie arretee entre-temps (T42) : rien a renvoyer.
              if (gameGenRef.current !== answerGen) return
              // Manche deja terminee : reessayer ne servirait qu'a faire compter
              // la reponse sur la chanson suivante. On le dit franchement.
              if (!err && (res?.reason === "round_over" || res?.reason === "stale_round")) {
                pendingAnswerRef.current = null
                showNotice("Trop tard, la manche était finie. Ta réponse n'a pas compté.", true)
                return
              }
              // Partie en pause : on garde la reponse au chaud, elle repartira a
              // la reprise via la relance periodique. Pas de message anxiogene.
              if (!err && res?.reason === "paused") {
                pendingAnswerRef.current = { roomCode: room.room_code, round: answerRound, payload }
                return
              }
              pendingAnswerRef.current = { roomCode: room.room_code, round: answerRound, payload }
              showNotice("Ta réponse n'est pas passée. Nouvel essai dès que le réseau revient…", true)
              ensureSocket()
            })
            return true
          }}
          onNext={(round, step) => {
            const socket = socketRef.current
            if (!socket || !socket.connected) {
              showNotice("Connexion perdue. Reconnexion…")
              ensureSocket()
              return
            }
            socket.emit("game:next", { roomCode: room.room_code, round, step })
          }}
          onStop={isHost ? () => returnToLobby(true) : undefined}
          onPresent={() => socketRef.current?.emit("game:present", { roomCode: room.room_code })}
          onPauseToggle={() => {
            const socket = socketRef.current
            if (!socket || !room) return
            const paused = (gameStateRef.current as MultiplayerGameState | null)?.paused === true
            socket.emit(paused ? "game:resume" : "game:pause", { roomCode: room.room_code })
          }}
          mode={mode}
          modeConfig={modeConfig}
          accentColor={accentColor}
          onExit={handleLeaveRoom}
          chatMessages={chatMessages}
          spectators={spectators}
          onSendChat={sendChat}
          onPreviewBroken={round => socketRef.current?.emit("game:preview:refresh", { roomCode: room.room_code, round })}
          // Rapport du son (T57) : autour d'une table seulement.
          onSoundReport={mode === "event" ? report => socketRef.current?.emit("game:audio:report", { roomCode: room.room_code, ...report }) : undefined}
        />
      )
    ) : view === "results" ? (
      <ResultsView
        leaderboard={leaderboard}
        tracks={tracks}
        roomCode={room?.room_code}
        currentUserId={currentUserId}
        accentColor={accentColor}
        isHost={isHost}
        isGuest={isGuest}
        feedback={multiplayerFeedbackContext({
          mode,
          roomCode: room?.room_code,
          isHost,
          // Sans etat de partie, l'hote d'un event est traite en presentateur : pas de bloc.
          hostPlays: (gameState as MultiplayerGameState | null)?.hostPlays === true,
        })}
        // Dans Discord (onLeave), pas de « Retour modes » : recharger ramenait
        // sur ce meme podium (la partie est finie, l'etat le dit). On y reste
        // jusqu'au Rejouer de l'hote, le bouton grise le dit deja.
        onReturn={onLeave ? undefined : () => router.replace("/modes")}
        onEditMusic={openMusic}
        onBackToLobby={isHost ? () => returnToLobby(false) : undefined}
        onReplay={() => runExclusive(restartingRef, async () => {
          if (!room || !isHost) return
          // Les resultats d'avant, pour y revenir si la revanche ne part pas.
          const previousTracks = tracks
          const previousState = gameState
          try {
            setError(null)
            setErrorAction(null)
            setView("playing")
            dispatchLobby({ type: "playing" })
            const { tracks: newTracks, gameState: newState } = await api.startMultiplayerGame(room.room_code, { source: "library" })
            setTracks(newTracks)
            if (newState) setGameState(newState)
          } catch (err) {
            console.error("replay_failed", err)
            // T27 : on reste dans la salle. Avant, un echec renvoyait l'hote a
            // l'accueil sans sa salle, et tout le monde devait en recreer une.
            // Le serveur a remis la salle en attente : « Rejouer » relance.
            setTracks(previousTracks)
            setGameState(previousState)
            setError(err instanceof ApiError && err.message ? err.message : friendlyError(mode, "start"))
            setView("results")
            dispatchLobby({ type: "results" })
          }
        })}
      />
    ) : loadingGame ? (
      loadingGame
    ) : view === "landing" && expiredCode && surface !== "discord" ? (
      <ExpiredRoomView
        code={expiredCode}
        hosted={reopenable}
        recreating={lobby.status === "creating"}
        onRecreate={handleRecreate}
      />
    ) : (
      <>
        {selectedLobby}
      </>
    )

  return (
    <LobbyShell
      mode={mode}
      title={headerCopy.title}
      subtitle={headerCopy.subtitle}
      onLeave={handleLeaveRoom}
      hideHeader={view === "results" || view === "playing"}
      aside={<SpectatorBadge count={spectators} />}
      error={error || lobby.message}
      errorAction={error ? errorAction : null}
      dataAttrs={dataAttrs}
      stage={stage}
      isGuest={isGuest}
    >
      <ConnectionBanner status={connection} />
      <div className="flex flex-col gap-4">
        {socketNotice ? (
          <div
            role={noticeTone === "alert" ? "alert" : "status"}
            className={`flex items-center justify-between gap-3 rounded-md border-2 bg-well px-4 py-3 text-sm font-semibold shadow-[4px_4px_0_rgb(var(--c-shadow)/.18)] ${
              noticeTone === "alert" ? "border-rouge-txt text-rouge-txt" : "border-line text-ink"
            }`}
          >
            <span>{socketNotice}</span>
            <button type="button" onClick={() => setSocketNotice(null)} className="shrink-0 text-xs font-bold uppercase tracking-[0.14em] underline">Fermer</button>
          </div>
        ) : null}
        {content}
      </div>

      {/* « Ta musique » par-dessus la salle (T7) : le 01/11, pour changer de
          musique entre deux parties, une bande a quitte sa salle, importe dans
          /jouer/, puis recree une salle. Ici on importe ou on coche, la salle et
          les joueurs restent, la partie suivante prend la nouvelle musique. Sert
          aussi quand le lancement bloque faute de musique. */}
      {showMusicImport ? (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-scrim/40 p-4"
          onClick={() => setShowMusicImport(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Ta musique"
            data-testid="musique-salle"
            className="max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-md border-2 border-line bg-paper p-5 shadow-[6px_6px_0_rgb(var(--c-shadow)/.25)]"
            onClick={e => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between">
              <h3 className="m-0 font-display text-lg font-semibold text-ink">Ta musique</h3>
              <button
                type="button"
                onClick={() => setShowMusicImport(false)}
                aria-label="Fermer"
                className="flex h-8 w-8 items-center justify-center rounded-full border-[1.5px] border-line text-ink transition hover:bg-ink-block hover:text-on-ink"
              >
                ✕
              </button>
            </div>
            <p className="mb-4 text-sm text-ink-2">
              Colle un lien Spotify, Deezer, YouTube ou Apple Music, ou choisis la playlist qui doit passer. Tu restes dans la salle avec les autres : la prochaine partie prendra ta nouvelle musique.
            </p>
            <div className="max-h-[220px] overflow-y-auto pr-1">
              <MusicLibrary accent={accentColor ?? "#c65133"} refreshSignal={musicRefresh} />
            </div>
            <div className="mt-4 border-t-2 border-dotted border-[rgb(var(--c-line)/.35)] pt-4">
              <ProfileImportBlock
                accent={mode === "event" ? "#e0a32e" : mode === "streamer" ? "#7d9471" : "#c65133"}
                initialUrl={initialProfileUrl ?? undefined}
                onImportingChange={setImporting}
                onImported={() => setMusicRefresh(x => x + 1)}
                hideHeader
              />
            </div>
            <button
              type="button"
              onClick={() => { setShowMusicImport(false); setError(null); setErrorAction(null) }}
              className="mt-4 w-full rounded-md border-2 border-line bg-paper-deep px-4 py-2.5 text-sm font-bold text-ink transition hover:bg-paper-strong"
            >
              C'est bon, revenir à la salle
            </button>
          </div>
        </div>
      ) : null}
    </LobbyShell>
  )
}
