"use client"

import { useCallback, useState, type ReactNode } from "react"
import { useRouter } from "next/navigation"
import { ArrowRight, Fingerprint, MonitorSpeaker, Smartphone, Volume2 } from "lucide-react"
import { QRCodeSVG } from "qrcode.react"
import { useWakeLock } from "@/lib/useWakeLock"
import { MusicLibrary } from "@/components/import/MusicLibrary"
import { ProfileImportBlock } from "@/components/import/ProfileImportBlock"
import { publicPath } from "@/lib/publicPath"
import { libraryTrackCount, showSoloWhileWaiting } from "@/lib/soloWhileWaiting"
import type { ImportedLink } from "@/lib/types"
import type { LobbyRendererProps } from "./lobbyTypes"
import { LobbyDock } from "./LobbyDock"
import { RecentPlayers } from "./RecentPlayers"
import { BLOCK, CARD, Label, LaunchButton, LaunchDock, Panel, RoomCode, Roster, RoundSettings, ShareButtons, SoloWhileWaiting } from "./lobbyKit"

const ACCENT = "#e0a32e"
// Le serveur refuse de lancer sous 2 joueurs qui repondent (roomsController
// need_more_players), meme si la config front du mode dit 1.
const MIN_ANSWERING = 2

/** Le son (T7) : le 01/11, un seul telephone a joue la musique pour trois
 *  pendant 1 h 45. Les telephones des joueurs restent muets (pas d'echo), donc
 *  on dit a l'hote, avant de lancer, comment faire entendre toute la table. */
export function SoundTip({ hostPlays }: { hostPlays: boolean }) {
  return (
    <div
      className="flex items-start gap-3 rounded-md border-2 border-line bg-paper p-3 text-sm text-ink"
      data-testid="lobby-son"
    >
      <Volume2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <p className="m-0">
        {hostPlays
          ? "La musique sort seulement de ton téléphone, ceux des autres restent muets. Pour que toute la table entende, branche-le sur une enceinte ou mets le son sur la télé."
          : "La musique sort de cet écran, les téléphones des joueurs restent muets. S'il est branché sur une télé, vérifie que le son passe bien par elle."}
      </p>
    </div>
  )
}

/** A deux (T58) : l'hote qui presente n'a qu'un joueur en face, et le serveur
 *  demande 2 joueurs qui repondent. Au lieu d'un « Lancer » qui ne mene a rien,
 *  il passe joueur d'un clic, dans la meme salle. Pose juste au-dessus de
 *  « Lancer », dans la barre du bas sur telephone. */
export function JoinInOffer({ onJoinIn }: { onJoinIn: () => Promise<void> | void }) {
  const [busy, setBusy] = useState(false)
  return (
    <div
      className="mb-3 flex items-center gap-3 rounded-md border-2 border-line bg-paper-deep p-2.5 text-sm text-ink"
      data-testid="lobby-a-deux"
    >
      <p className="m-0 min-w-0 flex-1 leading-snug">{"Vous n'êtes que deux ? Joue aussi, tu réponds ici."}</p>
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true)
          try {
            await onJoinIn()
          } finally {
            setBusy(false)
          }
        }}
        className="shrink-0 rounded-md border-2 border-line bg-ink-block px-3 py-2 text-sm font-bold text-on-ink disabled:opacity-50"
      >
        Je joue aussi
      </button>
    </div>
  )
}

/** Sous « Lancer », chez l'hote : ce qui manque, ou qui fait quoi (T58). */
export function hostHint(answering: number, presenter: boolean): string {
  if (answering < MIN_ANSWERING) {
    // L'hote qui joue compte deja pour un : il lui manque un autre joueur.
    if (!presenter) return "Il faut au moins un autre joueur pour lancer."
    return answering === 1
      ? "Il faut 2 joueurs sur leur téléphone pour lancer, ou que tu joues aussi."
      : `Il faut au moins ${MIN_ANSWERING} joueurs sur leur téléphone pour lancer.`
  }
  return presenter
    ? "Cet écran diffuse la musique et les scores : pose-le au milieu de la table ou branche-le sur une télé."
    : "Ton appareil diffuse la musique : pose-le au milieu de la table. Tu réponds ici, les autres sur leur téléphone."
}

/** Le joueur, dans la salle d'attente : d'ou viendra la musique (T58). */
export function playerLobbyText(hostPlays: boolean): string {
  return hostPlays
    ? "La musique sortira du téléphone de l'hôte. Garde cette page ouverte : c'est ici que tu répondras."
    : "L'hôte lance depuis l'écran central. Garde cette page ouverte : c'est ici que tu répondras."
}

/* ─── Entree : l'hote choisit sa facon de jouer ─── */
function Choice({
  tag,
  title,
  desc,
  icon,
  onClick,
}: {
  tag: string
  title: string
  desc: string
  icon: ReactNode
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`${CARD} group flex h-full flex-col items-start gap-3 p-5 text-left transition hover:translate-x-[2px] hover:translate-y-[2px] hover:shadow-[2px_2px_0_rgb(var(--c-shadow))]`}
    >
      <span className="flex w-full items-center justify-between">
        <span className="flex h-11 w-11 items-center justify-center rounded-full border-2 border-line" style={{ background: ACCENT }}>
          {icon}
        </span>
        <span className="rounded-full border-[1.5px] border-line px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-ink">
          {tag}
        </span>
      </span>
      <span className="block font-display text-xl font-semibold text-ink">{title}</span>
      <span className="block flex-1 text-sm leading-relaxed text-ink-2">{desc}</span>
      <span className="flex items-center gap-1 text-xs font-bold uppercase tracking-[0.14em] text-ink">
        Choisir <ArrowRight className="h-3.5 w-3.5 transition group-hover:translate-x-1" />
      </span>
    </button>
  )
}

function EventEntry({
  intent,
  onHost,
  onJoinSubmit,
  joinCode,
  setJoinCode,
  joining,
}: Pick<LobbyRendererProps, "intent" | "onHost" | "onJoinSubmit" | "joinCode" | "setJoinCode" | "joining">) {
  const router = useRouter()
  // L'hote a deja choisi "creer" avant : on ne lui remontre pas "Rejoindre".
  const showJoin = intent !== "host"
  return (
    <div className="mx-auto w-full max-w-4xl space-y-6">
      <div className="space-y-2">
        <Label dot={ACCENT}>Organiser</Label>
        <h2 className="font-display text-3xl font-semibold leading-tight text-ink sm:text-4xl">
          Vous avez combien de <em className="font-medium italic text-terra-txt">téléphones</em> ?
        </h2>
        <p className="text-sm text-ink-2">Chacun le sien, ou un seul pour toute la table. À toi de choisir.</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <Choice
          tag="Chacun son tel"
          title="Je joue aussi"
          desc="Tu réponds avec les autres et tu gères la partie. La musique sort de ton téléphone."
          icon={<Smartphone className="h-5 w-5 text-ink" />}
          onClick={() => onHost(true)}
        />
        <Choice
          tag="Chacun son tel"
          title="Je présente seulement"
          desc="Ton tel ou ton ordi au centre, ou branché sur la télé : musique et résultats. Tu ne réponds pas."
          icon={<MonitorSpeaker className="h-5 w-5 text-ink" />}
          onClick={() => onHost(false)}
        />
        <Choice
          tag="Un seul tel"
          title="Un seul tel, buzzer"
          desc="Tous les doigts sur l'écran, le premier qui lâche répond."
          icon={<Fingerprint className="h-5 w-5 text-ink" />}
          onClick={() => router.push("/buzzer")}
        />
      </div>

      {showJoin ? (
        <Panel label="Tu as un code ?" dot={ACCENT}>
          <form onSubmit={onJoinSubmit} className="flex flex-col gap-2 sm:flex-row">
            <input
              value={joinCode}
              onChange={e => setJoinCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8))}
              placeholder="CODE DE LA SALLE"
              aria-label="Code de la salle"
              className="min-w-0 flex-1 rounded-md border-2 border-line bg-well px-4 py-3 font-display text-sm font-bold uppercase tracking-[0.25em] text-ink outline-none placeholder:text-pale focus:border-terra"
            />
            <button
              type="submit"
              disabled={joining}
              className="rounded-md border-2 border-line bg-ink-block px-5 py-3 text-sm font-bold text-on-ink disabled:opacity-50"
            >
              Rejoindre la partie
            </button>
          </form>
          <p className="mb-0 mt-3 text-xs text-ink-2">
            {"Tu répondras depuis ton téléphone, la musique passe sur l'écran de l'hôte."}
          </p>
        </Panel>
      ) : null}
    </div>
  )
}

function Music({
  refresh,
  onImported,
  intro,
  fill = false,
  onLinksChange,
}: {
  refresh: number
  onImported: () => void
  intro: string
  fill?: boolean
  onLinksChange?: (links: ImportedLink[]) => void
}) {
  return (
    <Panel fill={fill} label="Ta musique" dot={ACCENT} testId="lobby-musique" className="min-w-0">
      <p className="-mt-2 mb-3 text-sm text-ink-2">{intro}</p>
      {/* Une longue bibliotheque defile ici au lieu d'etirer la page. */}
      <div className="lg:max-h-[240px] lg:overflow-y-auto lg:pr-1">
        <MusicLibrary accent={ACCENT} refreshSignal={refresh} onLinksChange={onLinksChange} />
      </div>
      <div className="mt-4 border-t-2 border-dotted border-[rgb(var(--c-line)/.35)] pt-4">
        <ProfileImportBlock accent={ACCENT} hideHeader onImported={onImported} />
      </div>
    </Panel>
  )
}

/** En attendant : le chat et pierre-feuille-ciseaux dans la bulle flottante. */
function Dock({ props, raised, placeholder, emptyLabel }: { props: LobbyRendererProps; raised: boolean | "high"; placeholder?: string; emptyLabel?: string }) {
  if (!props.onSendChat) return null
  return (
    <LobbyDock
      messages={props.chatMessages ?? []}
      onSend={props.onSendChat}
      currentUserId={props.currentUserId}
      players={props.participants.map(p => ({ userId: p.user_id, username: p.username }))}
      rps={props.rps}
      accent={ACCENT}
      raised={raised}
      placeholder={placeholder}
      emptyLabel={emptyLabel}
    />
  )
}

/* ─── Joueur : il a rejoint depuis son telephone ─── */
function EventPlayerLobby(props: LobbyRendererProps) {
  const [libRefresh, setLibRefresh] = useState(0)
  const n = props.participants.length
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 pb-24 lg:pb-10">
      <section
        className={`${BLOCK} grid gap-4 p-5 text-ink sm:p-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] md:gap-8`}
        style={{ background: ACCENT }}
        data-testid="lobby-salle"
      >
        <div className="min-w-0">
          <Label dot="#f4ecdb">{"Autour d'une table"}</Label>
          <h2 className="mb-1 mt-3 font-display text-3xl font-semibold">Tu es dans la partie</h2>
          <p className="m-0 text-sm">{playerLobbyText(props.room?.host_plays === true)}</p>
        </div>
        <div className="min-w-0 border-t-2 border-dashed border-line/40 pt-4 md:border-l-2 md:border-t-0 md:pl-8 md:pt-0">
          <p className="mb-3 text-[11px] font-bold uppercase tracking-[0.18em]">À table · {n}</p>
          <Roster
            participants={props.participants}
            hostUserId={props.room?.host_user_id ?? null}
            currentUserId={props.currentUserId}
            accent={ACCENT}
            emptyLabel="Les autres arrivent."
          />
        </div>
      </section>
      <Music
        refresh={libRefresh}
        onImported={() => setLibRefresh(x => x + 1)}
        intro="Tes titres cochés passent dans la partie avec ceux des autres. Tu peux encore en ajouter."
      />
      <Dock
        props={props}
        raised={false}
        placeholder="chambre les autres en attendant..."
        emptyLabel="En attendant le lancement... balance un message !"
      />
    </div>
  )
}

/* ─── Hote : l'ecran central, pose sur la table ou branche a la tele ─── */
function EventHostLobby(props: LobbyRendererProps) {
  const [libRefresh, setLibRefresh] = useState(0)
  // L'ecran central ne doit jamais se mettre en veille (QR affiche / partie a lancer).
  useWakeLock(props.isHost)
  const code = (props.room?.room_code ?? props.joinCode ?? "").toUpperCase()
  // Le QR pointe sur le wizard (/jouer/), la racine etant desormais la landing.
  // publicPath gere le basePath : /blindify/jouer/ sur dev, /jouer/ sur blindz.app.
  const origin = typeof window !== "undefined" ? window.location.origin : ""
  const joinUrl = `${origin}${publicPath("/jouer/")}?join=${code}`
  const shortUrl = `${origin.replace(/^https?:\/\//, "")}${publicPath("/jouer/")}`
  const n = props.participants.length
  const presenter = props.room?.host_plays !== true
  const hint = hostHint(n, presenter)
  const offerJoinIn = presenter && n === 1 && Boolean(props.onHostJoinsIn)
  // L'hote qui joue aussi, seul a table avec sa musique importee : un solo en
  // attendant (T62). Celui qui presente seulement n'a rien a jouer seul.
  const [libraryTracks, setLibraryTracks] = useState(0)
  const onLinksChange = useCallback((links: ImportedLink[]) => setLibraryTracks(libraryTrackCount(links)), [])
  const soloWhileWaiting =
    !presenter && showSoloWhileWaiting({ isHost: props.isHost, players: n, discord: props.surface === "discord", libraryTracks })

  return (
    // Ossature (30/09) : l'affiche en banniere pleine largeur (ce que la table
    // regarde), puis la regie a gauche et ta musique a droite. La bulle du chat
    // s'ouvre en bas a droite, au-dessus de la musique : jamais sur "Lancer".
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 pb-32 lg:gap-6 lg:pb-10">
      {/* 1. LA SALLE, en affiche */}
      <section className={`${BLOCK} p-5 text-ink sm:p-7`} style={{ background: ACCENT }} data-testid="lobby-salle">
        <Label dot="#f4ecdb">Rejoignez la partie</Label>
        <h2 className="mb-5 mt-3 font-display text-2xl font-semibold leading-tight sm:text-3xl">
          Scannez le QR, ou entrez le code sur vos téléphones.
        </h2>
        <div className="grid items-center gap-6 lg:grid-cols-[auto_minmax(0,1fr)_minmax(0,1fr)] lg:gap-8">
          {code ? (
            <div className="mx-auto w-full max-w-[150px] rounded-md border-2 border-line bg-white p-2.5 shadow-[4px_4px_0_rgb(var(--c-shadow))] sm:max-w-[190px] sm:p-3 lg:mx-0 lg:w-[190px]">
              <QRCodeSVG value={joinUrl} size={220} bgColor="#ffffff" fgColor="#2e2014" level="M" className="h-auto w-full" />
            </div>
          ) : null}
          <div className="min-w-0">
            <RoomCode code={code} size="xl" />
            <p className="mb-0 mt-3 text-center text-[11px] font-bold uppercase tracking-[0.22em]">Code de la salle</p>
            <p className="m-0 mt-1 break-all text-center text-sm">{shortUrl}</p>
            {/* Pour ceux qui ne sont pas encore la : le lien part par message (T7). */}
            {code ? (
              <div className="mx-auto mt-4 max-w-[24rem]">
                <ShareButtons code={code} link={joinUrl} />
              </div>
            ) : null}
          </div>
          <div className="min-w-0 self-stretch border-t-2 border-dashed border-line/40 pt-4 lg:border-l-2 lg:border-t-0 lg:pl-8 lg:pt-0">
            <p className="mb-3 text-[11px] font-bold uppercase tracking-[0.18em]">À table · {n}</p>
            <Roster
              participants={props.participants}
              hostUserId={props.room?.host_user_id ?? null}
              currentUserId={props.currentUserId}
              accent={ACCENT}
              big
              emptyLabel="Personne pour l'instant. Les joueurs apparaissent ici dès qu'ils ont scanné."
            />
            {code ? (
              <RecentPlayers roomCode={code} link={joinUrl} accent={ACCENT} tone="light" exclude={props.participants.map(p => p.user_id)} />
            ) : null}
          </div>
        </div>
      </section>

      {/* Les deux panneaux ont la meme hauteur : "Lancer" est cale en bas du sien. */}
      <div className="grid gap-5 lg:grid-cols-2 lg:items-stretch lg:gap-6">
        {/* 2. LA PARTIE : la regie */}
        <Panel fill label="La partie" dot={ACCENT} testId="lobby-partie" className="min-w-0">
          <RoundSettings room={props.room} accent={ACCENT} accentText="#2e2014" withGuess />
          <div className="mt-4">
            <SoundTip hostPlays={!presenter} />
          </div>
          <LaunchDock>
            {offerJoinIn && props.onHostJoinsIn ? <JoinInOffer onJoinIn={props.onHostJoinsIn} /> : null}
            <LaunchButton
              onStart={props.onStart}
              // Le serveur refuse sous 2 joueurs qui repondent : pas de bouton actif qui ne mene a rien.
              canStart={props.canStart && n >= MIN_ANSWERING}
              starting={props.starting}
              importing={props.importing}
              hint={hint}
            />
            {soloWhileWaiting ? <SoloWhileWaiting /> : null}
          </LaunchDock>
        </Panel>

        {/* 3. TA MUSIQUE ("Rejoue avec" est monte dans la banniere, a cote de "A table") */}
        <Music
          fill
          refresh={libRefresh}
          onImported={() => setLibRefresh(x => x + 1)}
          onLinksChange={onLinksChange}
          intro={
            presenter
              ? "Tu es le DJ : ta musique passe dans la partie même si tu ne réponds pas, avec celle des joueurs."
              : "La partie pioche dans ta musique et dans celle de chaque joueur à table."
          }
        />
      </div>

      {/* 4. EN ATTENDANT : le chat et pierre-feuille-ciseaux dans la bulle */}
      {/* La bulle monte d'un cran quand « Je joue aussi » (T58) ou la ligne du solo (T62) s'ajoute a la barre du bas. */}
      <Dock props={props} raised={offerJoinIn || soloWhileWaiting ? "high" : true} emptyLabel="Le canal est ouvert. Les joueurs peuvent chambrer depuis leur téléphone." />
    </div>
  )
}

function EventWaitingForNextGame({ joinCode }: { joinCode: string }) {
  return (
    <section className={`${BLOCK} mx-auto w-full max-w-xl p-6 text-center text-ink`} style={{ background: ACCENT }}>
      <p className="m-0 text-[11px] font-bold uppercase tracking-[0.22em]">Salle {joinCode}</p>
      <h2 className="mb-2 mt-3 font-display text-3xl font-semibold leading-tight">La partie est en cours</h2>
      <p className="m-0 text-sm">Reste sur cette page : tu rejoindras automatiquement la table dès la fin de la partie.</p>
      <p className="mb-0 mt-4 inline-flex items-center gap-2 text-sm font-bold">
        <span className="inline-block h-2.5 w-2.5 animate-pulse rounded-full border border-line bg-paper" />
        En attente de la prochaine partie…
      </p>
    </section>
  )
}

export function EventLobbyView(props: LobbyRendererProps) {
  if (props.view === "landing") {
    // Retardataire sur une partie en cours : un ecran d'attente clair, pas le
    // bloc "Organiser" qui lui proposait de creer sa propre soiree.
    if (props.errorCode === "room_in_progress" && props.joinCode) {
      return <EventWaitingForNextGame joinCode={props.joinCode} />
    }
    return (
      <EventEntry
        intent={props.intent}
        onHost={props.onHost}
        onJoinSubmit={props.onJoinSubmit}
        joinCode={props.joinCode}
        setJoinCode={props.setJoinCode}
        joining={props.joining}
      />
    )
  }
  if ((props.view === "hosting" || props.view === "waiting") && props.room) {
    return props.isHost ? <EventHostLobby {...props} /> : <EventPlayerLobby {...props} />
  }
  return null
}
