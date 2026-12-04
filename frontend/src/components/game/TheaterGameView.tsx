"use client"

import { useMemo, type CSSProperties, type ReactNode, type RefObject } from "react"
import { avatarSrc } from "@/lib/photo"
import { showOwnerQuestion } from "@/lib/ownerQuestion"
import { motion, AnimatePresence } from "framer-motion"
import { Pause, Square, Volume2, VolumeX, X } from "lucide-react"
import type { MultiplayerGameState, UserSummary } from "@/lib/types"
import { shortGameNotice } from "@/lib/roundCount"
import { DeezerCredit } from "./SourceCredits"
import { SpectatorBadge } from "./SpectatorBadge"
import { StopGameButton } from "./StopGameButton"
import { ANSWER_INPUT_PROPS } from "@/lib/answerInput"
import { formatPoints, VERDICT_LABEL } from "@/lib/roundPacing"
import { ABSENT_LABEL } from "@/lib/absence"
import { asksArtist, asksTitle, toGuessMode } from "@/lib/guessMode"

type ChatMessage = {
  userId: number
  username: string
  message: string
  timestamp: number
}

type PlayerRow = {
  userId: number
  username?: string | null
  score: number
  accuracy?: number | null
  avatar?: string | null
  hasAnswered: boolean
  lastGuess?: string | null
  lastVerdict?: string | null
  lastGained?: number
  isReady: boolean
  streak?: number
  bestStreak?: number
  totalReactionMs?: number
  disconnected?: boolean
  /** Absent (T22) : aucune reponse depuis 3 manches. */
  absent?: boolean
}

type UiPhase = "guessing" | "locked" | "reveal"

type Props = {
  user: UserSummary
  state: MultiplayerGameState | null
  uiPhase: UiPhase
  isPlaying: boolean
  /** Sequence platine : le vinyle ne tourne que bras pose ("down"). */
  needleStage?: "raised" | "dropping" | "down"
  isHost?: boolean
  onPauseToggle?: () => void
  /** « Arrêter la partie » (T42) : fourni chez l'hote seulement. */
  onStop?: () => Promise<unknown> | void
  isLocked: boolean
  isRevealed: boolean
  remaining: number
  totalSeconds: number
  sortedPlayers: PlayerRow[]
  answeredCount: number
  displayAnsweredCount: number
  playerCount: number
  guessTitle: string
  setGuessTitle: (s: string) => void
  guessArtist: string
  setGuessArtist: (s: string) => void
  sourceGuess: number | null
  setSourceGuess: (id: number | null) => void
  localHasAnswered: boolean
  onSubmit: () => void
  /** "Je sais pas" : reponse vide -> reveal anticipe quand tout le monde a tranche. */
  onPass: () => void
  disabled?: boolean
  muted: boolean
  volume: number
  onToggleMute: () => void
  onVolumeChange: (v: number) => void
  manualPlayRequired: boolean
  isAudioPhase: boolean
  onManualPlay: () => void
  currentTrack: MultiplayerGameState["currentTrack"] | null
  /** Les ecrans entre deux manches (T38) : reponse puis classement, rythmes par le serveur. */
  revealPanel: ReactNode
  onExit?: () => void
  chatMessages: ChatMessage[]
  chatInput: string
  setChatInput: (s: string) => void
  onSendChat?: (s: string) => void
  chatScrollRef: RefObject<HTMLDivElement | null>
  /** Spectateurs de la salle (T18) : « 👀 1 spectateur » en haut. */
  spectators?: number
}

const TERRA = "#c65133"
const GOLD = "#e0a32e"
const SAGE = "#7d9471"
const BLUEGRAY = "#a8b8c8"
const INK = "#2e2014"
const PAPER = "#f4ecdb"

const playerColor = (idx: number) => [TERRA, GOLD, SAGE, BLUEGRAY][idx % 4]

const initial = (name: string | null | undefined) =>
  (name && name.trim()[0]?.toUpperCase()) || "?"

export function TheaterGameView(props: Props) {
  const {
    user, state, uiPhase, isPlaying, needleStage = "down", isHost, onPauseToggle, onStop, isLocked, isRevealed,
    remaining, totalSeconds, sortedPlayers, displayAnsweredCount, playerCount,
    guessTitle, setGuessTitle, guessArtist, setGuessArtist, sourceGuess, setSourceGuess,
    localHasAnswered, onSubmit, onPass, disabled,
    muted, volume, onToggleMute, onVolumeChange,
    manualPlayRequired, isAudioPhase, onManualPlay,
    currentTrack, revealPanel, onExit,
    chatMessages, chatInput, setChatInput, onSendChat, chatScrollRef,
    spectators = 0,
  } = props

  const currentRound = state?.currentRound ?? 0
  const totalRounds = state?.totalRounds ?? 10
  // « On devine » (T55) : un seul champ quand l'hote ne demande que le titre ou l'artiste.
  const guessMode = toGuessMode(state?.config?.guessMode)
  const single = guessMode !== "both"
  const isFinished = state?.phase === "FINISHED"
  const shortNotice = shortGameNotice(state)

  // Picker "qui a ajoute ?" : 3 candidats max (le bon + 2 leurres) fournis par le
  // serveur via ownerChoices ; fallback sur tous les joueurs si absent (< 3 joueurs).
  const pickerPlayers = useMemo<PlayerRow[]>(() => {
    const choices = currentTrack?.ownerChoices
    if (!choices || choices.length === 0) return sortedPlayers
    return choices.map(
      id => sortedPlayers.find(p => p.userId === id) ?? ({ userId: id, username: null, avatar: null } as PlayerRow)
    )
  }, [currentTrack?.ownerChoices, sortedPlayers])

  const dots = useMemo(
    () => Array.from({ length: Math.max(1, totalRounds) }, (_, i) => i + 1),
    [totalRounds]
  )

  const timerUrgent = isPlaying && remaining <= 10 && remaining > 0
  const timerLabel = isPlaying ? String(remaining).padStart(2, "0") : isLocked || isRevealed || isFinished ? "--" : "GO"


  const me = user.id


  return (
    <div className="theater-root relative min-h-screen overflow-hidden" style={{ background: "transparent", color: "rgb(var(--c-ink))" }}>
      <style jsx global>{theaterStyles}</style>

      {/* minmax(0, 1fr) : sans ca, la colonne unique de la grille prend la
          largeur minimale de son contenu le plus large (l'en-tete sur
          telephone) et TOUT l'ecran deborde a droite, carte de reponse comprise. */}
      <div className="theater-stage relative z-[3] grid h-screen px-6 pt-4 pb-5 gap-2" style={{ gridTemplateRows: "auto 1fr auto", gridTemplateColumns: "minmax(0, 1fr)" }}>

        {/* ====================== TOP BAR ====================== */}
        <div className="grid items-center gap-4 theater-topbar" style={{ gridTemplateColumns: "1fr auto 1fr" }}>
          <div className="theater-brand">
            <b>BLIND</b>Z
            <small>À DISTANCE · LIVE</small>
          </div>

          <div className="flex flex-col items-center gap-2">
            <div className="theater-pill">
              <span className="theater-round"><span className="theater-round-word">ROUND</span> <b>{String(currentRound).padStart(2, "0")} / {String(totalRounds).padStart(2, "0")}</b></span>
              <span className="theater-sep" />
              <span className={`theater-timer ${timerUrgent ? "urgent" : ""}`}>{timerLabel}</span>
            </div>
            <div className="theater-rdots">
              {dots.map(n => (
                <span
                  key={n}
                  className={`theater-rdot ${n < currentRound ? "done" : n === currentRound ? "current" : ""}`}
                />
              ))}
            </div>
            {shortNotice && (
              <p
                className={`theater-short ${shortNotice.visible ? "" : "is-gone"}`}
                role={shortNotice.visible ? "status" : undefined}
                aria-hidden={!shortNotice.visible}
              >
                {shortNotice.text}
              </p>
            )}
          </div>

          {/* Sur telephone, Pause, Arreter et Quitter passent en icones carrees comme le
              bouton du son ; leur nom accessible ne change pas (aria-label). */}
          <div className="theater-controls flex items-center justify-end gap-2">
            <SpectatorBadge count={spectators} />
            <button className="theater-vol" onClick={onToggleMute} title={muted ? "Activer le son" : "Couper le son"}>
              {muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
            </button>
            <input
              type="range"
              min={0}
              max={100}
              value={muted ? 0 : Math.round(volume * 100)}
              onChange={e => onVolumeChange(Number(e.target.value) / 100)}
              className="theater-volume-slider"
              aria-label="Volume"
            />
            {isHost && onPauseToggle && (
              <button className="theater-quit" onClick={onPauseToggle} aria-label="Pause">
                <Pause className="theater-quit-icon" aria-hidden />
                <span className="theater-quit-text">Pause</span>
              </button>
            )}
            {onStop && (
              <StopGameButton onStop={onStop} className="theater-quit">
                <Square className="theater-quit-icon" aria-hidden />
                <span className="theater-quit-text">Arrêter</span>
              </StopGameButton>
            )}
            {onExit && (
              <button className="theater-quit" onClick={onExit} aria-label="Quitter">
                <X className="theater-quit-icon" aria-hidden />
                <span className="theater-quit-text">Quitter</span>
              </button>
            )}
          </div>
        </div>

        {/* ====================== CENTER ====================== */}
        <div className="grid items-center gap-9 min-h-0" style={{ gridTemplateColumns: "minmax(0, 1fr) 320px" }}>
          <AnimatePresence mode="wait">
            {isRevealed || isFinished ? (
              <motion.div
                key="reveal"
                initial={{ opacity: 0, scale: 0.98 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.98 }}
                transition={{ duration: 0.3 }}
                className="h-full min-h-0 self-stretch"
              >
                {revealPanel}
              </motion.div>
            ) : (
              <GuessingStage
                needleStage={needleStage}
                isRevealed={isRevealed}
                key="guessing"
                isAudioPhase={isAudioPhase}
                manualPlayRequired={manualPlayRequired}
                onManualPlay={onManualPlay}
                isLocked={isLocked}
                displayAnsweredCount={displayAnsweredCount}
                playerCount={playerCount}
                remaining={remaining}
              />
            )}
          </AnimatePresence>

          {/* Scoreboard column */}
          <div className="theater-score-col">
            <div className="theater-col-title">
              <span className="head">Face B · Classement</span>
              <span className="live"><span className="dot" />Live</span>
            </div>
            <div className="flex flex-col gap-1">
              {sortedPlayers.map((p, idx) => {
                const color = playerColor(idx)
                const isMe = p.userId === me
                const isLead = idx === 0
                const statusText = p.disconnected
                  ? "Parti"
                  : p.absent
                    ? ABSENT_LABEL
                  : isRevealed || isFinished
                    ? VERDICT_LABEL[p.lastVerdict === "correct" || p.lastVerdict === "close" ? p.lastVerdict : "wrong"]
                    : (p.hasAnswered ? "A répondu" : (isMe && (guessTitle || guessArtist) ? "Écrit..." : "Attend"))
                const statusCls = p.disconnected || p.absent ? "gone"
                  : (isRevealed || isFinished) && p.lastVerdict === "correct" ? "locked"
                  : !isRevealed && p.hasAnswered ? "locked"
                  : isMe && !p.hasAnswered && (guessTitle || guessArtist) ? "typing"
                  : ""
                return (
                  <motion.div
                    key={p.userId}
                    layout
                    transition={{ type: "spring", stiffness: 240, damping: 26 }}
                    className={`theater-pchip ${isMe ? "you" : ""} ${isLead && p.score > 0 ? "lead" : ""} ${p.disconnected ? "gone" : ""}`}
                    style={{ "--c": color } as CSSProperties}
                  >
                    <div className="pavatar">
                      {avatarSrc(p.avatar) ? <img src={avatarSrc(p.avatar) ?? ""} alt="" /> : initial(p.username)}
                    </div>
                    <div className="pmid">
                      <span className="pname">
                        {p.username || `J${p.userId}`}
                        {isMe && <span className="you-tag">Toi</span>}
                      </span>
                      <span className={`pstatus ${statusCls}`}>
                        <span className="pdot" />{statusText}
                      </span>
                    </div>
                    <span className="pdots" aria-hidden />
                    <div className="pright">
                      <span className="pscore">{formatPoints(p.score)}</span>
                      <span className="pscore-label">pts</span>
                    </div>
                  </motion.div>
                )
              })}
            </div>

            {/* Chat integre : visible en permanence sous le classement (PC).
                Avant : un tiroir qui recouvrait l'ecran, ferme par defaut. */}
            {onSendChat && (
              <div className="theater-chat-inline">
                <div className="theater-col-title"><span className="head">Chat</span></div>
                <div ref={chatScrollRef} className="theater-chat-body">
                  {chatMessages.length === 0 && (
                    <p className="theater-chat-empty">Aucun message pour l'instant.</p>
                  )}
                  {chatMessages.map((m, i) => (
                    <div key={i} className="theater-chat-msg">
                      <span className="who" style={{ color: m.userId === me ? "rgb(var(--c-terra-txt))" : "rgb(var(--c-ink-2))" }}>{m.username}</span>
                      <span className="txt">{m.message}</span>
                    </div>
                  ))}
                </div>
                <form
                  className="theater-chat-form"
                  onSubmit={e => {
                    e.preventDefault()
                    const txt = chatInput.trim()
                    if (!txt) return
                    onSendChat(txt)
                    setChatInput("")
                  }}
                >
                  <input
                    value={chatInput}
                    onChange={e => setChatInput(e.target.value)}
                    placeholder="Dis quelque chose..."
                    maxLength={200}
                    className="theater-input"
                  />
                </form>
              </div>
            )}
          </div>
        </div>

        {/* ====================== BOTTOM DOCK ====================== */}
        {!isRevealed && !isFinished ? (
          <form
            className={`theater-dock ${single ? "single" : ""}`}
            onSubmit={e => { e.preventDefault(); onSubmit() }}
          >
            {asksTitle(guessMode) ? (
            <div className="theater-field">
              <label className="theater-flabel">
                Titre
                {guessTitle.trim() && <span className="check">✓</span>}
              </label>
              <input
                value={guessTitle}
                onChange={e => setGuessTitle(e.target.value)}
                disabled={localHasAnswered || disabled}
                className={`theater-input ${guessTitle.trim() ? "filled" : ""}`}
                placeholder={single ? "Le morceau qui tourne…" : "Titre du morceau"}
                {...ANSWER_INPUT_PROPS}
              />
            </div>
            ) : null}

            {asksArtist(guessMode) ? (
            <div className="theater-field">
              <label className="theater-flabel">
                Artiste
                {guessArtist.trim() && <span className="check">✓</span>}
              </label>
              <input
                value={guessArtist}
                onChange={e => setGuessArtist(e.target.value)}
                disabled={localHasAnswered || disabled}
                className={`theater-input ${guessArtist.trim() ? "filled" : ""}`}
                placeholder={single ? "Qui chante ?" : "Tape ici..."}
                {...ANSWER_INPUT_PROPS}
              />
            </div>
            ) : null}

            {showOwnerQuestion({
              ownerQuestion: state?.currentTrack?.ownerQuestion,
              singleContributor: state?.singleContributor,
              playerCount: Object.keys(state?.players ?? {}).length,
            }) && (
            <div className="theater-field">
              <label className="theater-flabel">
                Qui a ajouté ?
                <span className="tag">+200 pts</span>
              </label>
              <div className="theater-picker">
                {pickerPlayers.map((p, idx) => {
                  const c = playerColor(idx)
                  const selected = sourceGuess === p.userId
                  return (
                    <button
                      key={p.userId}
                      type="button"
                      disabled={localHasAnswered || disabled}
                      onClick={() => setSourceGuess(selected ? null : p.userId)}
                      className={`theater-pick ${selected ? "selected" : ""}`}
                      style={{ "--c": c } as CSSProperties}
                      title={p.username || `J${p.userId}`}
                    >
                      <span className="pick-avatar">
                        {avatarSrc(p.avatar) ? <img src={avatarSrc(p.avatar) ?? ""} alt="" /> : initial(p.username)}
                      </span>
                      <span className="pick-name">{(p.username || `J${p.userId}`).slice(0, 8)}</span>
                    </button>
                  )
                })}
              </div>
            </div>
            )}

            {state?.singleContributor && (
              <p className="text-[11px] italic leading-snug" style={{ color: "rgb(var(--c-sourd))" }}>
                Une seule playlist en jeu, pas de point « qui a ajouté » cette partie.
              </p>
            )}

            <div className="theater-actions flex items-center gap-2">
              <button
                type="submit"
                className="theater-submit flex-1"
                disabled={localHasAnswered || disabled}
              >
                {/* L'espace reste hors du span : jsdom 30 ne compte plus l'espace de tete
                    d'un span inline dans le nom accessible ("Validerma reponse"). */}
                {localHasAnswered ? "Envoyée" : <>Valider{" "}<span className="theater-submit-tail">ma réponse</span></>}
              </button>
              {/* Personne ne connait ce son : on passe au lieu de regarder le
                  chrono, reveal des que tout le monde a tranche. */}
              <button
                type="button"
                onClick={onPass}
                disabled={localHasAnswered || disabled}
                className="theater-pass"
              >
                Je sais pas
              </button>
            </div>

            <span className="theater-dock-tag-left">Face A · Réponse</span>
            <span className="theater-dock-tag-right">{displayAnsweredCount}/{playerCount} réponses</span>
          </form>
        ) : null}

      </div>

    </div>
  )
}

/* ============================ GUESSING STAGE ============================ */

function GuessingStage({
  isAudioPhase,
  manualPlayRequired,
  onManualPlay,
  isLocked,
  displayAnsweredCount,
  playerCount,
  remaining,
  needleStage,
  isRevealed,
}: {
  isAudioPhase: boolean
  manualPlayRequired: boolean
  onManualPlay: () => void
  isLocked: boolean
  displayAnsweredCount: number
  playerCount: number
  remaining: number
  needleStage: "raised" | "dropping" | "down"
  isRevealed: boolean
}) {
  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.96 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.96 }}
      transition={{ duration: 0.35 }}
      className="theater-show"
    >
      <span className="theater-show-label">
        <span className="bullet" />
        {isLocked ? `Révélation dans ${remaining}s` : "Extrait en cours"}
      </span>

      <div className="theater-arena">
        <div className={`theater-vinyl ${needleStage === "down" && !isRevealed ? "spinning" : ""}`}>
          <div className="theater-gloss" />
          <div className="theater-vinyl-center" />
        </div>
        <div className={`theater-tonearm ${needleStage !== "raised" ? "down" : ""}`}>
          <div className="ta-base" />
          <div className="ta-bar"><div className="ta-head" /></div>
        </div>
        {/* Plus de bouton "cliquer pour lancer" : le son se debloque tout seul (host) ou au
            premier tap n'importe ou (invite) — gere par MultiplayerGameClient. */}
        <span className="theater-arena-hint">33⅓ RPM · Stéréo</span>
      </div>

      <div className="theater-wave">
        {Array.from({ length: 28 }).map((_, i) => (
          <i key={i} style={{ animationDelay: `${(i * 73) % 360}ms` }} />
        ))}
      </div>

      <div className="theater-status-row">
        <span>{displayAnsweredCount}/{playerCount} réponses reçues</span>
      </div>

      {/* Logo Deezer et usage prive : obligatoires la ou les extraits jouent. */}
      <DeezerCredit className="mt-2" />
    </motion.div>
  )
}

/* ============================ STYLES ============================ */

const theaterStyles = `
  .theater-root{
    font-family:var(--font-sans, 'Karla'), system-ui, sans-serif;
    --terra:${TERRA}; --gold:${GOLD}; --sage:${SAGE}; --ink:rgb(var(--c-ink)); --paper:rgb(var(--c-paper));
    --paper-deep:rgb(var(--c-paper-deep)); --well:rgb(var(--c-well)); --muted:rgb(var(--c-sourd)); --soft:rgb(var(--c-ink-2));
    --line:rgb(var(--c-line) / .22);
  }

  /* Top bar */
  .theater-brand{
    font-family:var(--font-display, 'Fraunces'), serif;
    font-weight:600; font-size:17px; letter-spacing:.02em; color:rgb(var(--c-ink));
  }
  .theater-brand b{color:rgb(var(--c-terra-txt)); font-weight:700}
  .theater-brand small{
    display:inline-block; margin-left:10px; padding:2px 8px;
    font-family:var(--font-sans, 'Karla'), sans-serif; font-weight:700;
    font-size:9px; letter-spacing:.18em; text-transform:uppercase;
    border:1.5px solid rgb(var(--c-line)); border-radius:999px; color:rgb(var(--c-ink)); background:transparent;
  }
  .theater-pill{
    display:flex; align-items:center; gap:20px;
    padding:9px 24px;
    background:var(--paper-deep);
    border:2px solid rgb(var(--c-line)); border-radius:6px;
    box-shadow:4px 4px 0 rgb(var(--c-shadow) / .18);
  }
  .theater-round{
    font-family:var(--font-sans, 'Karla'), sans-serif; font-weight:700;
    font-size:10px; letter-spacing:.22em; text-transform:uppercase; color:var(--muted);
    white-space:nowrap;
  }
  .theater-round b{color:rgb(var(--c-ink))}
  .theater-sep{width:2px; height:20px; background:var(--line)}
  .theater-timer{
    font-family:var(--font-display, 'Fraunces'), serif; font-weight:700;
    font-size:30px; color:rgb(var(--c-ink)); line-height:1;
    letter-spacing:.02em; min-width:44px; text-align:center;
    transition:color .2s;
  }
  .theater-timer.urgent{
    color:rgb(var(--c-terra-txt));
    animation:urgent-pulse .6s ease-in-out infinite;
  }
  @keyframes urgent-pulse{0%,100%{transform:scale(1)}50%{transform:scale(1.08)}}
  .theater-rdots{display:flex; gap:7px}
  .theater-short{
    max-width:280px; margin:0; text-align:center;
    font-size:12px; line-height:1.35; color:var(--muted);
    transition:opacity .4s ease;
  }
  /* Apres la 1re manche : efface, mais sa place reste (la grille ne saute pas). */
  .theater-short.is-gone{opacity:0}
  .theater-rdot{
    width:18px; height:3px; background:rgb(var(--c-line) / .15); border-radius:1px;
  }
  .theater-rdot.done{background:rgb(var(--c-line))}
  .theater-rdot.current{
    background:${TERRA};
    animation:dot-blink 1.4s ease-in-out infinite;
  }
  @keyframes dot-blink{0%,100%{opacity:.6}50%{opacity:1}}

  .theater-vol{
    width:34px; height:34px;
    display:grid; place-items:center;
    border:1.5px solid rgb(var(--c-line)); border-radius:6px;
    background:var(--paper-deep); cursor:pointer;
    color:var(--soft);
  }
  .theater-vol:hover{color:rgb(var(--c-terra-txt)); border-color:${TERRA}}
  .theater-volume-slider{
    width:80px; height:4px;
    accent-color:${TERRA};
    background:rgb(var(--c-line) / .18);
    border-radius:2px; cursor:pointer; appearance:none;
  }
  .theater-quit, .theater-chat-btn{
    font-family:var(--font-sans, 'Karla'), sans-serif; font-weight:700;
    font-size:10px; letter-spacing:.14em;
    color:rgb(var(--c-ink)); padding:8px 14px;
    border:1.5px solid rgb(var(--c-line)); border-radius:999px; background:transparent;
    cursor:pointer; text-transform:uppercase;
    display:inline-flex; align-items:center; gap:6px;
    transition:background .15s, color .15s;
  }
  .theater-quit:hover, .theater-chat-btn:hover{background:rgb(var(--c-ink-block)); color:rgb(var(--c-on-ink))}
  .theater-quit-icon{display:none; width:16px; height:16px}
  .theater-chat-btn .dot{
    width:6px; height:6px; border-radius:50%; background:${TERRA};
    animation:rec 1.2s ease-in-out infinite;
  }
  @keyframes rec{0%,100%{opacity:1}50%{opacity:.3}}

  /* Center stage */
  .theater-show{
    position:relative;
    display:flex; flex-direction:column; align-items:center; justify-content:center;
    gap:14px; min-height:0;
  }
  .theater-show-label{
    display:flex; align-items:center; gap:10px;
    font-family:var(--font-sans, 'Karla'), sans-serif; font-weight:700;
    font-size:10px; letter-spacing:.3em; text-transform:uppercase;
    color:rgb(var(--c-terra-txt));
  }
  .theater-show-label .bullet{
    width:6px; height:6px; border-radius:50%; background:${TERRA};
    animation:rec 1.2s ease-in-out infinite;
  }

  /* Platine */
  .theater-arena{
    position:relative; aspect-ratio:1/1; max-height:60vh; width:100%; max-width:540px;
    display:grid; place-items:center;
  }
  .theater-arena::before{
    display:none;
  }
  .theater-vinyl{
    position:relative; width:80%; height:80%; border-radius:50%;
    background:repeating-radial-gradient(circle at 50% 50%, #1c130b 0 1.5px, #2a1d10 1.5px 4px);
    border:2px solid #000;
    box-shadow:inset 0 0 34px rgba(0,0,0,.5), 6px 6px 0 rgb(var(--c-shadow) / .18);
    z-index:1;
  }
  .theater-vinyl.spinning{ animation:spin 4.5s linear infinite }
  /* label central : pochette teintee + anneau (fini le gros rond plein orange) */
  .theater-vinyl::after{
    content:""; position:absolute; inset:34%; border-radius:50%;
    background:radial-gradient(circle at 35% 30%, #d96a44, ${TERRA} 62%, #a83f24);
    border:2px solid rgb(var(--c-line));
  }
  .theater-vinyl-center{
    position:absolute; left:50%; top:50%; width:12px; height:12px; transform:translate(-50%,-50%);
    border-radius:50%; background:rgb(var(--c-paper)); border:2px solid rgb(var(--c-line)); z-index:3;
  }
  /* anneau imprime sur le label */
  .theater-gloss{
    position:absolute; left:50%; top:50%; width:22%; height:22%; transform:translate(-50%,-50%);
    border-radius:50%; border:1px solid rgb(var(--c-line) / .4); z-index:2; pointer-events:none;
  }
  @keyframes spin{to{transform:rotate(360deg)}}

  /* Bras de lecture : se POSE sur le sillon a chaque manche (animation de montage) */
  .theater-tonearm{
    position:absolute; top:-4%; right:0%;
    width:46%; height:60%; z-index:4; pointer-events:none;
    transform-origin:88% 10%; transform:rotate(-26deg);
    transition:transform 1.3s cubic-bezier(.34,.02,.2,1);
  }
  .theater-tonearm.down{ transform:rotate(2deg) }
  .theater-tonearm .ta-base{
    position:absolute; top:3%; right:6%;
    width:28px; height:28px; border-radius:50%;
    background:radial-gradient(circle at 35% 30%, #5a4326, ${INK}); border:2px solid rgb(var(--c-line));
    box-shadow:2px 2px 0 rgb(var(--c-shadow) / .25); z-index:2;
  }
  .theater-tonearm .ta-bar{
    position:absolute; top:14px; right:15px;
    width:6px; height:86%;
    background:linear-gradient(90deg,#7a6244,#3a2a1a); border-radius:4px;
    transform:rotate(10deg); transform-origin:top center;
  }
  .theater-tonearm .ta-head{
    position:absolute; left:50%; bottom:-14px; transform:translateX(-50%);
    width:22px; height:28px;
    background:${GOLD}; border:2px solid rgb(var(--c-line)); border-radius:3px;
    box-shadow:2px 2px 0 rgb(var(--c-shadow) / .2);
  }
  .theater-arena-hint{
    position:absolute; bottom:-2%; left:50%; transform:translateX(-50%);
    font-family:var(--font-sans, 'Karla'), sans-serif; font-weight:700;
    font-size:9px; letter-spacing:.2em;
    color:var(--muted); text-transform:uppercase; z-index:5; white-space:nowrap;
  }
  .theater-manual-play{
    position:absolute; top:50%; left:50%; transform:translate(-50%,-50%); z-index:5;
    display:flex; flex-direction:column; align-items:center; gap:6px;
    padding:18px 22px;
    border:2px solid rgb(var(--c-line)); border-radius:6px; background:rgb(var(--c-paper));
    color:rgb(var(--c-terra-txt)); cursor:pointer;
    box-shadow:4px 4px 0 rgb(var(--c-shadow));
    transition:transform .12s, box-shadow .12s;
  }
  .theater-manual-play:hover{transform:translate(calc(-50% + 2px), calc(-50% + 2px)); box-shadow:2px 2px 0 rgb(var(--c-shadow))}
  .theater-manual-play span{
    font-family:var(--font-sans, 'Karla'), sans-serif; font-weight:700;
    font-size:10px; letter-spacing:.16em; text-transform:uppercase; color:rgb(var(--c-ink));
  }

  /* Waveform */
  .theater-wave{
    display:flex; align-items:center; gap:3px;
    width:100%; max-width:480px; height:34px; padding:0 8px;
  }
  .theater-wave i{
    flex:1; min-width:2px;
    background:${TERRA};
    border-radius:1px;
    animation:wave-up .9s ease-in-out infinite alternate;
    transform-origin:center;
  }
  .theater-wave i:nth-child(2n){background:${GOLD}}
  .theater-wave i:nth-child(3n){animation-duration:.7s}
  .theater-wave i:nth-child(5n){animation-duration:1.1s}
  .theater-wave i:nth-child(7n){animation-duration:.85s}
  @keyframes wave-up{from{transform:scaleY(.25)}to{transform:scaleY(1)}}

  .theater-status-row{
    font-family:var(--font-sans, 'Karla'), sans-serif; font-weight:700;
    font-size:10px; letter-spacing:.2em; text-transform:uppercase;
    color:var(--muted);
  }

  /* Classement (tracklist) */
  .theater-score-col{
    display:flex; flex-direction:column; gap:12px;
    align-self:stretch; padding:6px 0;
  }
  .theater-col-title{
    display:flex; align-items:center; justify-content:space-between;
    font-family:var(--font-sans, 'Karla'), sans-serif; font-weight:700;
    font-size:10px; letter-spacing:.28em; text-transform:uppercase;
    color:rgb(var(--c-terra-txt)); padding:0 4px;
  }
  .theater-col-title .live{
    display:flex; align-items:center; gap:6px;
    font-size:9px; color:var(--muted);
  }
  .theater-col-title .live .dot{
    width:5px; height:5px; border-radius:50%; background:${TERRA};
    animation:rec 1.2s ease-in-out infinite;
  }

  .theater-pchip.gone{ opacity:.45; filter:saturate(.4) }
  .theater-pchip .pstatus.gone{ color:#7a1712; font-weight:700 }
  .theater-pchip{
    display:grid;
    grid-template-columns:34px auto 1fr auto;
    gap:10px; align-items:center;
    padding:8px 4px;
    background:transparent;
    border:none;
    border-bottom:2px dotted rgb(var(--c-line) / .45);
    position:relative;
  }
  .theater-pchip.you .pname{color:rgb(var(--c-terra-txt))}
  .theater-pchip.lead::before{
    content:"A1"; position:absolute; top:50%; left:-22px; transform:translateY(-50%);
    font-family:var(--font-sans, 'Karla'), sans-serif; font-weight:700;
    font-size:9px; color:var(--muted);
  }
  .theater-pchip .pavatar{
    width:34px; height:34px; flex-shrink:0;
    display:grid; place-items:center;
    border:2px solid rgb(var(--c-line)); border-radius:50%;
    background:rgb(var(--c-paper));
    font-family:var(--font-sans, 'Karla'), sans-serif; font-weight:700;
    font-size:13px; color:var(--c, rgb(var(--c-terra-txt)));
    overflow:hidden;
  }
  .theater-pchip .pavatar img{width:100%; height:100%; object-fit:cover}
  .theater-pchip .pmid{display:flex; flex-direction:column; min-width:0; gap:3px}
  .theater-pchip .pname{
    font-family:var(--font-display, 'Fraunces'), serif; font-weight:600;
    font-size:15px; line-height:1; color:rgb(var(--c-ink));
    white-space:nowrap; overflow:hidden; text-overflow:ellipsis;
    display:flex; align-items:center; gap:6px;
  }
  .theater-pchip .you-tag{
    font-family:var(--font-sans, 'Karla'), sans-serif; font-weight:700;
    font-size:8px; letter-spacing:.14em; text-transform:uppercase;
    color:rgb(var(--c-on-ink)); padding:1px 6px; background:${TERRA}; border-radius:999px;
  }
  .theater-pchip .pstatus{
    font-family:var(--font-sans, 'Karla'), sans-serif; font-weight:700;
    font-size:9px; letter-spacing:.14em;
    color:var(--muted); text-transform:uppercase;
    display:flex; align-items:center; gap:5px;
  }
  .theater-pchip .pstatus.locked{color:${SAGE}}
  .theater-pchip .pstatus .pdot{
    width:5px; height:5px; border-radius:50%; background:rgb(var(--c-line) / .3);
  }
  .theater-pchip .pstatus.locked .pdot{background:${SAGE}}
  .theater-pchip .pstatus.typing .pdot{background:${GOLD}; animation:rec 1s ease-in-out infinite}
  .theater-pchip .pdots{
    align-self:center; height:0;
    border-bottom:2px dotted rgb(var(--c-line) / .3);
    transform:translateY(-2px);
  }
  .theater-pchip .pright{display:flex; flex-direction:column; align-items:flex-end; gap:2px}
  .theater-pchip .pscore{
    font-family:var(--font-display, 'Fraunces'), serif;
    font-size:16px; font-weight:700; color:rgb(var(--c-ink)); line-height:1;
    white-space:nowrap;
  }
  .theater-pchip.lead .pscore{color:rgb(var(--c-terra-txt))}
  .theater-pchip .pscore-label{
    font-family:var(--font-sans, 'Karla'), sans-serif; font-weight:700;
    font-size:8px; letter-spacing:.15em; text-transform:uppercase; color:var(--muted);
  }

  /* Bottom dock */
  .theater-dock{
    display:grid;
    grid-template-columns:1.1fr 1.1fr 1.7fr auto;
    gap:14px; align-items:end;
    padding:18px;
    background:var(--paper-deep);
    border:2px solid rgb(var(--c-line)); border-radius:6px;
    box-shadow:4px 4px 0 rgb(var(--c-shadow) / .18);
    position:relative;
  }
  /* Un seul champ (T55) : la place de l'autre revient au champ et au « qui a ajoute ? ». */
  .theater-dock.single{grid-template-columns:1.6fr 1.7fr auto}
  .theater-dock-tag-left{
    position:absolute; top:-9px; left:18px;
    font-family:var(--font-sans, 'Karla'), sans-serif; font-weight:700;
    font-size:10px; letter-spacing:.22em; text-transform:uppercase;
    color:rgb(var(--c-terra-txt)); background:var(--paper); padding:0 8px;
  }
  .theater-dock-tag-right{
    position:absolute; top:-9px; right:18px;
    font-family:var(--font-sans, 'Karla'), sans-serif; font-weight:700;
    font-size:10px; letter-spacing:.18em; text-transform:uppercase;
    color:var(--muted); background:var(--paper); padding:0 8px;
  }
  .theater-field{display:flex; flex-direction:column; gap:6px; min-width:0}
  .theater-flabel{
    display:flex; align-items:center; gap:8px;
    font-family:var(--font-sans, 'Karla'), sans-serif; font-weight:700;
    font-size:10px; letter-spacing:.2em;
    color:var(--muted); text-transform:uppercase;
  }
  .theater-flabel .tag{
    font-size:8px; padding:1px 6px; border-radius:999px;
    background:${GOLD}; color:rgb(var(--c-on-accent)); letter-spacing:.14em; font-weight:700;
  }
  .theater-flabel .check{
    width:14px; height:14px; display:grid; place-items:center;
    border:1.5px solid ${SAGE}; border-radius:50%; color:${SAGE}; font-size:9px;
  }
  .theater-input{
    width:100%; background:transparent;
    border:none; border-bottom:2px solid rgb(var(--c-line));
    border-radius:0; padding:8px 2px;
    color:rgb(var(--c-ink));
    font-family:var(--font-display, 'Fraunces'), serif; font-size:17px;
    outline:none; transition:border-color .2s;
  }
  .theater-input:focus{border-bottom-color:${TERRA}}
  .theater-input.filled{border-bottom-color:${TERRA}}
  .theater-input::placeholder{color:rgb(var(--c-pale)); font-style:italic}
  .theater-input:disabled{opacity:.55; cursor:not-allowed}

  .theater-picker{display:flex; gap:6px}
  .theater-pick{
    flex:1; min-width:0;
    display:flex; flex-direction:column; align-items:center; gap:4px;
    padding:7px 6px 6px; border-radius:6px;
    border:1.5px solid var(--line);
    background:transparent;
    cursor:pointer; transition:all .2s; position:relative;
  }
  .theater-pick:hover{border-color:rgb(var(--c-line)); transform:translateY(-2px)}
  .theater-pick.selected{
    border-color:${TERRA}; background:rgba(198,81,51,.1);
  }
  .theater-pick.selected::before{
    content:"✓"; position:absolute; top:2px; right:5px;
    font-size:9px; font-weight:700; color:rgb(var(--c-terra-txt));
  }
  .theater-pick:disabled{opacity:.55; cursor:not-allowed}
  .theater-pick .pick-avatar{
    width:26px; height:26px; display:grid; place-items:center;
    border:2px solid rgb(var(--c-line)); border-radius:50%;
    background:rgb(var(--c-paper));
    font-family:var(--font-sans, 'Karla'), sans-serif; font-weight:700;
    font-size:11px; color:rgb(var(--c-ink));
    overflow:hidden;
  }
  .theater-pick.selected .pick-avatar{background:${TERRA}; color:rgb(var(--c-on-ink))}
  .theater-pick .pick-avatar img{width:100%; height:100%; object-fit:cover}
  .theater-pick .pick-name{
    font-family:var(--font-sans, 'Karla'), sans-serif; font-weight:700;
    font-size:9px; letter-spacing:.06em;
    color:var(--soft);
  }

  .theater-pass{
    flex-shrink:0; border:2px solid rgb(var(--c-line) / .45); background:transparent;
    padding:10px 12px; border-radius:8px; cursor:pointer;
    font-family:var(--font-sans, 'Karla'), sans-serif; font-weight:700;
    font-size:11px; letter-spacing:.08em; text-transform:uppercase; color:rgb(var(--c-ink-2));
    transition:border-color .15s, color .15s;
  }
  .theater-pass:hover{ border-color:rgb(var(--c-line)); color:rgb(var(--c-ink)) }
  .theater-pass:disabled{ opacity:.4; cursor:default }
  .theater-submit{
    padding:14px 26px;
    font-family:var(--font-sans, 'Karla'), sans-serif; font-weight:700;
    font-size:15px; letter-spacing:.04em;
    background:${TERRA};
    border:2px solid rgb(var(--c-line)); border-radius:6px; color:rgb(var(--c-on-ink));
    cursor:pointer;
    box-shadow:4px 4px 0 rgb(var(--c-shadow));
    transition:transform .12s, box-shadow .12s;
    align-self:end; height:fit-content;
    min-width:170px;
  }
  .theater-submit:hover:not(:disabled){transform:translate(2px,2px); box-shadow:2px 2px 0 rgb(var(--c-shadow))}
  .theater-submit:disabled{
    opacity:.55; cursor:not-allowed;
    background:var(--paper-deep); color:var(--soft);
    box-shadow:none;
  }

  /* Chat drawer */
  .theater-chat-inline{
    display:flex; flex-direction:column; flex:1; min-height:120px;
    margin-top:4px; border:2px solid rgb(var(--c-line)); border-radius:8px;
    background:rgb(var(--c-paper-deep) / .55); overflow:hidden;
  }
  .theater-chat-inline .theater-col-title{ padding:6px 10px 0 }
  .theater-chat-inline .theater-chat-body{ flex:1; min-height:0; overflow-y:auto; padding:6px 10px }
  .theater-chat-inline .theater-chat-form{ padding:6px; border-top:1.5px solid rgb(var(--c-line) / .25) }
  .theater-chat-drawer{
    position:fixed; top:0; right:0; bottom:0; width:min(340px, 90vw); z-index:60;
    display:flex; flex-direction:column;
    background:rgb(var(--c-paper));
    border-left:2px solid rgb(var(--c-line));
    box-shadow:-8px 0 0 rgb(var(--c-shadow) / .12);
  }
  .theater-chat-head{
    display:flex; align-items:center; justify-content:space-between;
    padding:14px 16px; border-bottom:2px solid rgb(var(--c-line));
    font-family:var(--font-sans, 'Karla'), sans-serif; font-weight:700;
    font-size:11px; letter-spacing:.2em; text-transform:uppercase;
    color:rgb(var(--c-terra-txt));
  }
  .theater-chat-body{
    flex:1; overflow:auto; padding:12px 16px;
    display:flex; flex-direction:column; gap:8px;
  }
  .theater-chat-empty{
    font-size:13px; font-style:italic;
    font-family:var(--font-display, 'Fraunces'), serif;
    color:var(--muted); text-align:center; padding:20px 0;
  }
  .theater-chat-msg{font-size:13px; line-height:1.45}
  .theater-chat-msg .who{
    font-weight:700; font-size:12px;
    margin-right:6px;
  }
  .theater-chat-msg .txt{color:rgb(var(--c-ink))}
  .theater-chat-form{padding:12px 16px; border-top:1.5px solid var(--line)}

  /* Responsive */
  @media (max-width:1180px){
    .theater-stage{padding:14px 16px 16px}
    .theater-stage > div:nth-child(2){grid-template-columns:minmax(0,1fr) 260px !important; gap:20px !important}
  }
  @media (max-width:900px){
    .theater-stage > div:nth-child(2){grid-template-columns:minmax(0,1fr) !important}
    /* Tablette, telephone couche : l'en-tete complet fait ~750 px. */
    .theater-volume-slider{display:none}
    .theater-brand small{display:none}
    .theater-score-col{display:none}
    .theater-dock{grid-template-columns:1fr 1fr !important}
    .theater-dock > .theater-field:nth-child(3){grid-column:1 / -1}
    .theater-submit{grid-column:1 / -1; width:100%}
    /* La regle du dessus vise le bouton, mais c'est sa rangee qui est dans la
       grille : sans ca, Valider ma reponse passait sur deux lignes. */
    .theater-actions{grid-column:1 / -1}
  }

  /* ===== Téléphone : le chrono + les 3 champs doivent tenir SANS scroller.
     On bride la platine pour laisser la place au dock de réponse. ===== */
  @media (max-width:640px){
    .theater-stage{padding:8px 12px 12px !important; gap:8px !important; overflow-x:hidden}
    /* Le centre garde la hauteur de son contenu : s'il deborde, l'ecran defile
       (overflow-x hidden rend la scene defilable en hauteur) au lieu de passer
       sous l'en-tete, la ou aucun defilement ne va. */
    .theater-stage > div:nth-child(2){min-height:auto}
    /* Top bar : sur telephone le slider + CHAT + Quitter debordaient (contenu plus large
       que l'ecran). On reduit le gap, masque le slider et le CHAT (secondaire).
       Pause et Quitter deviennent des icones de la taille du bouton du son, et le
       mot ROUND saute (01 / 10 a cote du chrono se lit tout seul) : a 390 px,
       BLINDZ + manche + son + PAUSE + QUITTER faisaient ~440 px. */
    .theater-topbar{gap:8px !important; grid-template-columns:auto minmax(0,1fr) auto !important}
    .theater-topbar .theater-controls{gap:6px}
    .theater-volume-slider{display:none}
    .theater-chat-btn{display:none}
    .theater-vol{width:30px; height:30px}
    .theater-quit{width:30px; height:30px; padding:0; justify-content:center; border-radius:6px; background:var(--paper-deep)}
    .theater-quit-text{display:none}
    .theater-quit-icon{display:block}
    .theater-brand{font-size:14px}
    .theater-brand small{display:none}
    .theater-round-word{display:none}
    .theater-pill{gap:10px; padding:6px 12px}
    .theater-timer{font-size:24px; min-width:36px}
    .theater-rdots{display:none}
    .theater-show{gap:8px}
    /* Une largeur ET une hauteur maximales cassaient le carre : le disque
       devenait une ellipse qui tournait. Une seule taille, carree. */
    .theater-arena{width:min(62vw, 30vh); max-width:none; max-height:none}
    .theater-status-row{font-size:11px}
    .theater-wave{display:none}
    .theater-dock{grid-template-columns:1fr !important; padding:12px !important; gap:10px !important}
    .theater-dock > .theater-field{grid-column:1 / -1}
    .theater-dock-tag-left, .theater-dock-tag-right{display:none}
    .theater-input{font-size:16px}
    .theater-picker{gap:8px; overflow-x:auto; padding-bottom:4px; scrollbar-width:none}
    .theater-picker::-webkit-scrollbar{display:none}
    .theater-picker::after{content:""; position:sticky; right:0; flex:0 0 28px; margin-left:-28px; align-self:stretch; background:linear-gradient(to right, transparent, var(--paper-deep)); pointer-events:none}
    .theater-pick{flex:0 0 auto; min-width:62px; padding:8px 8px 7px}
    .theater-pick .pick-avatar{width:38px; height:38px; font-size:14px}
    .theater-pick .pick-name{font-size:10px}
    .theater-submit{padding:14px; font-size:14px}
    .theater-actions .theater-submit{min-width:0}
  }
  /* Petits telephones (iPhone SE 1re generation, 320 px) : la marque saute et
     le bouton dit juste « Valider », pour garder Valider et Je sais pas sur
     une ligne (l'un sous l'autre, ils mangeaient la place de la platine). */
  @media (max-width:359px){
    .theater-brand{display:none}
    .theater-topbar{grid-template-columns:minmax(0,1fr) auto !important}
    .theater-submit-tail{display:none}
  }
  /* Telephone couche (375 px de haut) : il n'y a pas la place pour la platine
     entre l'en-tete et la carte de reponse, elle tournait par-dessus le champ
     Titre. Elle saute ; « Extrait en cours » et le compte des reponses restent.
     Et comme sur telephone en hauteur, l'ecran defile plutot que de glisser
     la revelation sous l'en-tete et de couper le bouton Pret. */
  @media (orientation:landscape) and (max-height:500px){
    .theater-arena, .theater-wave, .theater-rdots{display:none}
    .theater-stage{overflow-x:hidden; overflow-y:auto}
    .theater-stage > div:nth-child(2){min-height:auto}
  }
  /* Ecran court (568 px de haut) : la platine reduit et la mention 33 tours
     (decorative) saute, sinon « Extrait en cours » passe sous l'en-tete. */
  @media (max-width:640px) and (max-height:600px){
    .theater-arena{width:min(62vw, 18vh)}
    .theater-arena-hint{display:none}
  }
`
