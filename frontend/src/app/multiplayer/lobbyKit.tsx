"use client"

// Briques communes a tous les lobbys (a distance, autour d'une table, streamer).
//
// Refonte du 30/09/2026 : chaque lobby suit la meme ossature, dans cet ordre
// de lecture :
//   1. LA SALLE   bloc de la couleur du mode : code (et QR), partage, qui est la
//   2. LA PARTIE  la regie : reglages + lancer (hote), ou qui lance (invite)
//   3. TA MUSIQUE ce que tu amenes ce soir
//   4. EN ATTENDANT  chat et pierre-feuille-ciseaux, dans une bulle flottante
//                    (LobbyDock.tsx) pour ne pas manger la place des blocs
// Sur telephone le bouton Lancer vit dans une barre collee en bas de l'ecran :
// avant, il fallait descendre sous la musique et les reglages pour le trouver.

import { useId, useState, type ReactNode } from "react"
import { Check, Copy, Crown, Share2 } from "lucide-react"
import { api } from "@/lib/api"
import { updateHostedRoom } from "@/lib/hostedRooms"
import { publicPath } from "@/lib/publicPath"
import { SOLO_WHILE_WAITING_HREF } from "@/lib/soloWhileWaiting"
import { GUESS_MODE_CHOICES, toGuessMode } from "@/lib/guessMode"
import type { GuessMode, MultiplayerParticipant, MultiplayerRoom } from "@/lib/types"
import { PlayerAvatar } from "@/components/ui/PlayerAvatar"

export const PAPER = "rgb(var(--c-paper))"
export const INK = "rgb(var(--c-ink))"

/** Cadre sans fond : pour les blocs de couleur, le fond passe par `style`.
 *  Deux classes bg-[...] sur le meme element, c'est l'ordre du CSS genere qui
 *  gagne, pas l'ordre des classes (le bloc de la salle sortait beige). */
export const BLOCK = "rounded-md border-2 border-line shadow-[4px_4px_0_rgb(var(--c-shadow)/.18)]"
export const CARD = `${BLOCK} bg-paper-deep`

/** Etiquette de section : texte encre + pastille de couleur. Jamais de petit
 *  texte colore sur papier (contraste insuffisant, regle du brief). */
export function Label({ children, dot, className = "" }: { children: ReactNode; dot: string; className?: string }) {
  return (
    <p className={`m-0 flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.22em] ${className}`}>
      <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-full border-[1.5px] border-line" style={{ background: dot }} />
      {children}
    </p>
  )
}

export function Panel({
  label,
  dot,
  aside,
  children,
  className = "",
  testId,
  fill = false,
}: {
  label?: string
  dot: string
  aside?: ReactNode
  children: ReactNode
  className?: string
  testId?: string
  /** Prend toute la hauteur de sa rangee : deux panneaux voisins finissent au
   *  meme niveau ("c'est pas egal en bas", Tym 30/09). */
  fill?: boolean
}) {
  return (
    <section className={`${CARD} p-4 text-ink sm:p-5 ${fill ? "flex h-full flex-col" : ""} ${className}`} data-testid={testId}>
      {label ? (
        <div className="mb-4 flex items-center justify-between gap-3">
          <Label dot={dot}>{label}</Label>
          {aside}
        </div>
      ) : null}
      {children}
    </section>
  )
}

/** Le code de la salle en tuiles. `data-code` sert aux scripts E2E : ils le
 *  lisent tel quel au lieu de recoller les tuiles une par une. */
export function RoomCode({ code, size = "lg" }: { code: string; size?: "xl" | "lg" | "md" }) {
  const box = size === "xl" ? "max-w-[24rem]" : size === "lg" ? "max-w-[20rem]" : "max-w-[15rem]"
  // Taille de lettre relative a la LARGEUR DU BLOC (unites cqw), pas de
  // l'ecran : dans l'affiche a cote du QR, 8vw faisait deborder le W.
  const max = size === "xl" ? "3.2rem" : size === "lg" ? "2.5rem" : "1.6rem"
  const font = `clamp(1.1rem, ${Math.floor(62 / Math.max(code.length, 4))}cqw, ${max})`
  return (
    <div
      role="group"
      aria-label={`Code de la salle ${code}`}
      data-code={code}
      className={`mx-auto grid w-full grid-flow-col auto-cols-fr gap-1.5 sm:gap-2 ${box}`}
      style={{ containerType: "inline-size" }}
    >
      {code.split("").map((char, i) => (
        <span
          key={`${char}-${i}`}
          aria-hidden
          className="flex aspect-[4/5] items-center justify-center rounded-md border-2 border-line bg-paper font-display font-bold leading-none text-ink shadow-[3px_3px_0_rgb(var(--c-shadow))]"
          style={{ fontSize: font }}
        >
          {char}
        </span>
      ))}
    </div>
  )
}

/** Le texte qui accompagne le lien partage (T7, a valider par Tym). */
export function inviteText(code: string): string {
  return `On fait un blind test sur Blindz, viens jouer avec nous ! Le code de la salle : ${code}`
}

/** Partage natif sur telephone (WhatsApp, SMS...), copie du lien ailleurs. */
export async function shareInvite(code: string, link: string): Promise<"shared" | "copied" | "cancelled" | "failed"> {
  const nav = typeof navigator !== "undefined" ? navigator : null
  const touch = typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches
  if (nav?.share && touch) {
    try {
      await nav.share({ title: "Blindz", text: inviteText(code), url: link })
      return "shared"
    } catch (err) {
      // Le joueur a ferme la feuille de partage : rien a dire.
      if (err instanceof DOMException && err.name === "AbortError") return "cancelled"
    }
  }
  try {
    if (!nav?.clipboard) throw new Error("clipboard_unavailable")
    await nav.clipboard.writeText(link)
    return "copied"
  } catch (err) {
    console.error("lobby_copy_failed", err)
    return "failed"
  }
}

/** « Inviter » (T7) : le 01/11, le lien d'invitation n'a pas servi, une amie
 *  est entree par l'adresse de la page de l'hote. Un gros bouton qui partage
 *  le vrai lien, et le code a copier a cote. N'affiche « copie » QUE si la
 *  copie a vraiment reussi. */
export function ShareButtons({ code, link }: { code: string; link: string }) {
  const [done, setDone] = useState<"link" | "code" | null>(null)
  const [failed, setFailed] = useState(false)
  const flash = (what: "link" | "code" | null, ko: boolean) => {
    setDone(what)
    setFailed(ko)
    setTimeout(() => { setDone(null); setFailed(false) }, ko ? 3000 : 2000)
  }
  const invite = async () => {
    const res = await shareInvite(code, link)
    if (res === "copied") flash("link", false)
    else if (res === "failed") flash(null, true)
  }
  const copyCode = async () => {
    try {
      if (!navigator.clipboard) throw new Error("clipboard_unavailable")
      await navigator.clipboard.writeText(code)
      flash("code", false)
    } catch (err) {
      console.error("lobby_copy_failed", err)
      flash(null, true)
    }
  }
  const base =
    "flex items-center justify-center gap-2 rounded-md border-2 border-line px-4 py-3 text-sm font-bold shadow-[3px_3px_0_rgb(var(--c-shadow))] transition hover:translate-x-[1px] hover:translate-y-[1px] hover:shadow-[2px_2px_0_rgb(var(--c-shadow))]"
  return (
    <div>
      <div className="grid grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] gap-2 sm:gap-3">
        <button
          type="button"
          onClick={() => void invite()}
          data-testid="lobby-inviter"
          className={`${base} py-3.5 text-base ${done === "link" ? "bg-sage text-on-accent" : "bg-terra text-on-ink"}`}
        >
          {done === "link" ? <Check size={16} /> : <Share2 size={16} />}
          {done === "link" ? "Lien copié" : "Inviter"}
        </button>
        <button
          type="button"
          onClick={() => void copyCode()}
          className={`${base} ${done === "code" ? "bg-sage text-on-accent" : "bg-paper text-ink"}`}
        >
          {done === "code" ? <Check size={15} /> : <Copy size={15} />}
          {done === "code" ? "Code copié" : "Copier le code"}
        </button>
      </div>
      {failed ? (
        <p className="mt-2 rounded bg-paper px-2 py-1 text-xs font-bold text-rouge-txt">
          Copie impossible ici, recopie le code à la main.
        </p>
      ) : null}
    </div>
  )
}

function musicLine(p: MultiplayerParticipant): string | null {
  if (typeof p.track_count !== "number") return null
  if (p.track_count === 0) return "sans musique"
  return `${p.track_count} titre${p.track_count > 1 ? "s" : ""}`
}

/** Qui est dans la salle : une pastille par joueur, a la largeur de son pseudo
 *  (plus de "Ty..." tronque dans une grille a deux colonnes), avec ce qu'il
 *  amene comme musique. */
export function Roster({
  participants,
  hostUserId,
  currentUserId,
  accent,
  big = false,
  emptyLabel,
}: {
  participants: MultiplayerParticipant[]
  hostUserId: number | null
  currentUserId: number
  accent: string
  big?: boolean
  emptyLabel: string
}) {
  if (participants.length === 0) {
    return <p className="m-0 font-display text-base italic opacity-80">{emptyLabel}</p>
  }
  return (
    <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
      {participants.map(p => {
        const isHost = p.user_id === hostUserId
        const isMe = p.user_id === currentUserId
        const away = p.status === "away" || p.status === "disconnected"
        const music = musicLine(p)
        const name = p.username || `Joueur ${p.user_id}`
        return (
          <li
            key={p.user_id}
            className={`flex max-w-full items-center gap-2 rounded-full border-2 border-line bg-paper py-1 pl-1 pr-3 text-ink shadow-[2px_2px_0_rgb(var(--c-shadow))] ${away ? "opacity-60" : ""}`}
          >
            <PlayerAvatar
              name={name}
              avatarUrl={p.avatar}
              className={`border-2 border-line font-display font-bold ${big ? "h-9 w-9 text-lg" : "h-7 w-7 text-sm"}`}
              style={{ background: isHost ? accent : PAPER, color: INK }}
            />
            <span className="min-w-0 leading-tight">
              <span className={`block truncate font-display font-semibold ${big ? "text-lg" : "text-[15px]"}`}>
                {name}
                {isMe ? <span className="ml-1 font-sans text-xs font-bold text-ink-2">(toi)</span> : null}
              </span>
              {music ? <span className="block text-[11px] text-ink-2">{music}</span> : null}
            </span>
            {isHost ? <Crown aria-label="Hôte" size={15} className="shrink-0" /> : null}
            {away ? (
              <span className="shrink-0 text-[10px] font-bold uppercase tracking-[0.12em] text-ink-2">
                {p.status === "away" ? "absent" : "hors ligne"}
              </span>
            ) : null}
          </li>
        )
      })}
    </ul>
  )
}

const ROUND_CHOICES = [5, 10, 15, 20]
const SECOND_CHOICES = [10, 15, 20, 30]
/** Temps pour repondre quand l'hote n'a rien regle : 30 s, comme le serveur (T42). */
export const DEFAULT_ROUND_SECONDS = 30

function Segmented<T extends number>({
  label,
  values,
  value,
  onPick,
  format,
  accent,
  accentText,
  readOnly = false,
}: {
  label: string
  values: T[]
  value: T
  onPick: (v: T) => void
  format: (v: T) => string
  accent: string
  accentText: string
  readOnly?: boolean
}) {
  return (
    <div>
      <p className="mb-1.5 text-[11px] font-bold uppercase tracking-[0.18em] text-ink-2">{label}</p>
      <div className="grid grid-cols-4 overflow-hidden rounded-md border-2 border-line bg-paper">
        {values.map((v, i) => {
          const on = v === value
          return (
            <button
              key={v}
              type="button"
              aria-pressed={on}
              onClick={() => onPick(v)}
              disabled={readOnly}
              // Pas de contour bleu du navigateur : un contour encre, au clavier seulement.
              className={`py-2 text-sm font-bold transition focus:outline-none focus-visible:relative focus-visible:z-10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-5px] focus-visible:outline-line ${i > 0 ? "border-l-2 border-line" : ""} ${on ? "" : readOnly ? "text-sourd" : "text-ink-2 hover:bg-paper-strong"} ${readOnly ? "cursor-default" : ""}`}
              style={on ? { background: accent, color: accentText } : undefined}
            >
              {format(v)}
            </button>
          )
        })}
      </div>
    </div>
  )
}

/**
 * « On devine » (T55) : un vrai groupe de boutons radio (fieldset et legende),
 * dessine comme les reglages a cote. Les fleches du clavier passent d'un choix
 * a l'autre ; l'invite le voit en lecture seule.
 */
function GuessModePicker({
  value,
  onPick,
  accent,
  accentText,
  readOnly,
}: {
  value: GuessMode
  onPick: (v: GuessMode) => void
  accent: string
  accentText: string
  readOnly: boolean
}) {
  const name = useId()
  return (
    <fieldset className="m-0 min-w-0 border-0 p-0" disabled={readOnly}>
      <legend className="mb-1.5 p-0 text-[11px] font-bold uppercase tracking-[0.18em] text-ink-2">On devine</legend>
      <div className="grid grid-cols-3 overflow-hidden rounded-md border-2 border-line bg-paper">
        {GUESS_MODE_CHOICES.map((choice, i) => {
          const on = choice.value === value
          return (
            <label
              key={choice.value}
              // Contour encre au clavier seulement, comme les reglages a cote.
              className={`relative flex items-center justify-center px-1 py-2 text-center text-[13px] font-bold leading-tight transition has-[:focus-visible]:z-10 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-[-5px] has-[:focus-visible]:outline-line ${i > 0 ? "border-l-2 border-line" : ""} ${on ? "" : readOnly ? "text-sourd" : "cursor-pointer text-ink-2 hover:bg-paper-strong"}`}
              style={on ? { background: accent, color: accentText } : undefined}
            >
              <input
                type="radio"
                name={name}
                value={choice.value}
                checked={on}
                disabled={readOnly}
                onChange={() => { if (!readOnly) onPick(choice.value) }}
                className="sr-only"
              />
              {choice.label}
            </label>
          )
        })}
      </div>
    </fieldset>
  )
}

/** Temps pour repondre de la salle, en secondes (rien de regle : le defaut). */
export function roomSeconds(room: Pick<MultiplayerRoom, "round_duration_ms"> | null | undefined): number {
  return room?.round_duration_ms ? Math.round(room.round_duration_ms / 1000) : DEFAULT_ROUND_SECONDS
}

/** Reglages de l'hote, sauves au clic et appliques au lancement. Etait
 *  duplique a l'identique dans les lobbys a distance et autour d'une table.
 *  `withGuess` : le choix « On devine » (T55), pas en mode streamer. */
export function RoundSettings({ room, accent, accentText, readOnly = false, withGuess = false }: { room: MultiplayerRoom | null; accent: string; accentText: string; readOnly?: boolean; withGuess?: boolean }) {
  const [ownRounds, setRounds] = useState<number>(room?.question_count ?? 10)
  const [ownSeconds, setSeconds] = useState<number>(roomSeconds(room))
  const [ownGuess, setGuess] = useState<GuessMode>(toGuessMode(room?.guess_mode))
  // Invite : on affiche ce que l'hote a choisi (le salon est relu toutes les 4 s).
  const rounds = readOnly ? room?.question_count ?? 10 : ownRounds
  const seconds = readOnly ? roomSeconds(room) : ownSeconds
  const guess = readOnly ? toGuessMode(room?.guess_mode) : ownGuess
  const save = (payload: { questionCount?: number; roundSeconds?: number; guessMode?: GuessMode }) => {
    if (!room) return
    // Garde les reglages pour rouvrir la meme salle si elle expire (T7).
    updateHostedRoom(room.room_code, payload)
    void api.updateRoomConfig(room.room_code, payload).catch(err => console.error("room_config_save_failed", err))
  }
  return (
    <div className="space-y-3">
      <Segmented
        label="Manches"
        values={ROUND_CHOICES}
        value={rounds}
        onPick={n => { setRounds(n); save({ questionCount: n }) }}
        format={n => String(n)}
        accent={accent}
        accentText={accentText}
        readOnly={readOnly}
      />
      <Segmented
        label="Temps pour répondre"
        values={SECOND_CHOICES}
        value={seconds}
        onPick={s => { setSeconds(s); save({ roundSeconds: s }) }}
        format={s => `${s}s`}
        accent={accent}
        accentText={accentText}
        readOnly={readOnly}
      />
      {withGuess ? (
        <GuessModePicker
          value={guess}
          onPick={g => { setGuess(g); save({ guessMode: g }) }}
          accent={accent}
          accentText={accentText}
          readOnly={readOnly}
        />
      ) : null}
    </div>
  )
}

/** Zone du bouton Lancer : collee en bas de l'ecran sur telephone, a sa place
 *  dans la colonne sur ordinateur. UN SEUL element dans le DOM (pas une copie
 *  mobile et une copie bureau) pour que les scripts E2E trouvent un seul
 *  bouton "Lancer la partie". */
export function LaunchDock({ children, flush = false }: { children: ReactNode; flush?: boolean }) {
  return (
    <div className={`fixed inset-x-0 bottom-0 z-40 border-t-2 border-line bg-paper px-4 pb-[max(12px,env(safe-area-inset-bottom))] pt-3 lg:static lg:z-auto lg:mt-auto lg:border-0 lg:bg-transparent lg:p-0 ${flush ? "" : "lg:pt-5"}`}>
      <div className="mx-auto max-w-xl lg:max-w-none">{children}</div>
    </div>
  )
}

/** Le bouton Lancer est TOUJOURS vermillon, quel que soit le mode : c'est la
 *  couleur de l'action principale dans le brief. Les couleurs de mode vont au
 *  bloc de la salle et aux reglages, pour que rien ne lui dispute l'oeil. */
export function LaunchButton({
  onStart,
  canStart,
  starting,
  importing = false,
  hint,
}: {
  onStart: () => void
  canStart: boolean
  starting: boolean
  importing?: boolean
  hint?: string | null
}) {
  return (
    <div className="space-y-1.5">
      <button
        type="button"
        onClick={onStart}
        disabled={starting || !canStart}
        className="w-full rounded-md border-2 border-line bg-terra px-6 py-3.5 text-center font-display text-xl font-bold text-on-ink shadow-[5px_5px_0_rgb(var(--c-shadow))] transition-all duration-150 hover:translate-x-[2px] hover:translate-y-[2px] hover:shadow-[3px_3px_0_rgb(var(--c-shadow))] active:translate-x-[3px] active:translate-y-[3px] active:shadow-[2px_2px_0_rgb(var(--c-shadow))] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:translate-x-0 disabled:hover:translate-y-0 disabled:hover:shadow-[5px_5px_0_rgb(var(--c-shadow))] lg:py-4"
      >
        {starting ? "Lancement…" : importing ? "Import en cours…" : "Lancer la partie"}
      </button>
      {hint ? <p className="m-0 text-center text-xs text-ink-2">{hint}</p> : null}
    </div>
  )
}

/** L'hote seul dans sa salle (T62) : un solo sur sa musique deja importee, en
 *  attendant. Nouvel onglet : la salle garde sa connexion et reste ouverte
 *  (l'hote garde sa place 60 s apres avoir quitte la page). Jamais dans
 *  Discord : showSoloWhileWaiting l'ecarte en amont. */
export function SoloWhileWaiting() {
  return (
    <p className="m-0 mt-1.5 text-center text-xs text-ink-2" data-testid="lobby-solo-en-attendant">
      En attendant tes amis,{" "}
      <a
        href={publicPath(SOLO_WHILE_WAITING_HREF)}
        target="_blank"
        rel="noopener"
        className="font-bold text-ink underline decoration-terra-txt decoration-[1.5px] underline-offset-2 hover:text-terra-txt"
      >
        lance une partie solo avec ta playlist
        <span className="sr-only"> (s&apos;ouvre dans un nouvel onglet)</span>
      </a>
    </p>
  )
}

/** Ce que voit un invite a la place du bouton : qui lance, sans faux bouton
 *  grise qui ressemblait a une panne ("En attente du host..." en rose pale). */
export function WaitingForHost({ hostName, accent }: { hostName: string | null; accent: string }) {
  return (
    <div className="flex items-center justify-center gap-3 rounded-md border-2 border-line bg-paper-deep px-4 py-3 shadow-[3px_3px_0_rgb(var(--c-shadow)/.18)]">
      <span aria-hidden className="relative flex h-3 w-3 shrink-0">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full opacity-60" style={{ background: accent }} />
        <span className="relative inline-flex h-3 w-3 rounded-full border border-line" style={{ background: accent }} />
      </span>
      <p className="m-0 text-sm text-ink">
        {hostName ? (
          <>
            <b>{hostName}</b> lance la partie quand tout le monde est là
          </>
        ) : (
          "L'hôte lance la partie quand tout le monde est là"
        )}
      </p>
    </div>
  )
}
