"use client"

import { accentTexte } from "@/lib/accentText"
import Link from "next/link"
import { useCallback, useState } from "react"
import { Loader2 } from "lucide-react"
import { MusicLibrary } from "@/components/import/MusicLibrary"
import { ProfileImportBlock } from "@/components/import/ProfileImportBlock"
import { publicPath } from "@/lib/publicPath"
import { DiscordHint } from "@/components/DiscordPlay"
import { GAME_MODES } from "@/lib/gameModes"
import { libraryTrackCount, showSoloWhileWaiting } from "@/lib/soloWhileWaiting"
import type { ImportedLink } from "@/lib/types"
import type { LobbyRendererProps } from "./lobbyTypes"
import { LobbyDock } from "./LobbyDock"
import { RecentPlayers } from "./RecentPlayers"
import {
  BLOCK,
  Label,
  LaunchButton,
  LaunchDock,
  Panel,
  RoomCode,
  Roster,
  RoundSettings,
  ShareButtons,
  SoloWhileWaiting,
  WaitingForHost,
} from "./lobbyKit"

const ACCENT = "#c65133"
const MIN_PLAYERS = GAME_MODES.friends.lobby.minPlayers

/* Arrivee directe sur /multiplayer?mode=friends sans code ni intention. */
function FriendsEntry({
  onHost,
  onJoinSubmit,
  joinCode,
  setJoinCode,
  joining,
}: Pick<LobbyRendererProps, "onJoinSubmit" | "joinCode" | "setJoinCode" | "joining"> & { onHost: () => void }) {
  return (
    <div className="mx-auto w-full max-w-md space-y-5">
      <div className="space-y-2 text-center">
        <h2 className="font-display text-3xl font-semibold text-ink">
          Une partie <em className="font-medium italic text-terra-txt">à distance</em>
        </h2>
        <p className="text-sm text-ink-2">{"Crée une salle, ou entre le code qu'on t'a envoyé."}</p>
      </div>
      <Panel dot={ACCENT}>
        <div className="grid gap-3">
          <button
            type="button"
            onClick={onHost}
            className="w-full rounded-md border-2 border-line bg-terra px-5 py-3.5 text-sm font-bold text-on-ink shadow-[4px_4px_0_rgb(var(--c-shadow))] transition hover:translate-x-[2px] hover:translate-y-[2px] hover:shadow-[2px_2px_0_rgb(var(--c-shadow))]"
          >
            Créer une partie
          </button>
          <form onSubmit={onJoinSubmit} className="flex gap-2">
            <input
              value={joinCode}
              onChange={e => setJoinCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8))}
              placeholder="CODE"
              aria-label="Code de la salle"
              className="min-w-0 flex-1 rounded-md border-2 border-line bg-well px-4 py-3 font-display text-sm font-bold uppercase tracking-[0.25em] text-ink outline-none placeholder:text-pale focus:border-terra"
            />
            <button
              type="submit"
              disabled={joining}
              className="rounded-md border-2 border-line bg-ink-block px-5 py-3 text-sm font-bold text-on-ink disabled:opacity-50"
            >
              Rejoindre
            </button>
          </form>
        </div>
      </Panel>
      <DiscordHint className="text-center" />
      <p className="text-center">
        <Link href="/friends" className="text-xs text-ink-2 underline hover:text-ink">Retour</Link>
      </p>
    </div>
  )
}

function FriendsLobby(props: LobbyRendererProps) {
  const { participants, room, isHost, currentUserId, rps, chatMessages = [], onSendChat } = props
  const [libRefresh, setLibRefresh] = useState(0)
  const code = room?.room_code ?? ""
  const hostUserId = room?.host_user_id ?? null
  const maxPlayers = room?.max_players ?? 12
  const hostName = participants.find(p => p.user_id === hostUserId)?.username ?? null
  const origin = typeof window !== "undefined" ? window.location.origin : ""
  const link = `${origin}${publicPath("/friends/")}?join=${code}`
  const shortUrl = `${origin.replace(/^https?:\/\//, "")}${publicPath("/jouer/")}`
  const alone = participants.length < MIN_PLAYERS
  // Activite Discord : le salon vocal est la salle. Personne n'a de code a
  // taper, chacun lance l'Activite et arrive ici ; le bloc de partage disparait.
  const discord = props.surface === "discord"
  // Seul dans sa salle avec sa musique deja importee : un solo en attendant (T62).
  const [libraryTracks, setLibraryTracks] = useState(0)
  const onLinksChange = useCallback((links: ImportedLink[]) => setLibraryTracks(libraryTrackCount(links)), [])
  const soloWhileWaiting = showSoloWhileWaiting({ isHost, players: participants.length, discord, libraryTracks })

  return (
    // Ossature (30/09) : la salle en banniere pleine largeur, puis la regie a
    // gauche et ta musique a droite. La bulle du chat s'ouvre en bas a droite,
    // au-dessus de la musique : elle ne recouvre jamais le bouton Lancer.
    // pb : place pour la barre Lancer collee en bas sur telephone.
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 pb-32 lg:gap-6 lg:pb-10">
      {/* 1. LA SALLE : le code, le partage, et qui est deja la */}
      <section
        className={`${BLOCK} grid gap-5 p-4 text-on-ink sm:p-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:gap-8 lg:p-7`}
        style={{ background: "rgb(var(--c-ink-block))" }}
        data-testid="lobby-salle"
      >
        {discord ? (
          <div className="min-w-0" data-testid="lobby-salon-discord">
            <Label dot={ACCENT} className="mb-4">Salon Discord</Label>
            <p className="m-0 font-display text-2xl font-semibold leading-tight sm:text-3xl">
              Tout le salon vocal peut entrer.
            </p>
            <p className="mb-0 mt-3 text-sm text-[#e9dcc0]">
              Chacun lance Blindz depuis le salon et arrive ici tout seul. Pas de code à partager : la salle, c&apos;est le salon.
              {isHost ? " Tu lances quand tout le monde est là." : ""}
            </p>
          </div>
        ) : (
          <div className="min-w-0">
            <Label dot={ACCENT} className="mb-4">{isHost ? "Invite tes amis" : "Tu es dans la partie"}</Label>
            <RoomCode code={code} size="xl" />
            <p className="mb-3 mt-4 text-center text-sm text-[#e9dcc0]">
              Envoie le lien, ou donne le code à taper sur {shortUrl}
            </p>
            <ShareButtons code={code} link={link} />
            {/* Discret, sous le partage : l'hote en appel Discord peut basculer
                sur l'Activite, le parcours par code reste le meme. */}
            {isHost ? <DiscordHint tone="dark" className="mt-4 text-center" /> : null}
          </div>
        )}
        <div className="min-w-0 border-t-2 border-dashed border-ink-2 pt-4 lg:border-l-2 lg:border-t-0 lg:pl-8 lg:pt-0">
          <div className="mb-3 flex items-center justify-between gap-3">
            <p className="m-0 text-[11px] font-bold uppercase tracking-[0.18em] text-[#e9dcc0]">Dans la salle</p>
            <span className="text-[11px] font-bold uppercase tracking-[0.18em] text-[#e9dcc0]">
              {participants.length} / {maxPlayers}
            </span>
          </div>
          <Roster
            participants={participants}
            hostUserId={hostUserId}
            currentUserId={currentUserId}
            accent={ACCENT}
            emptyLabel="Personne pour l'instant."
          />
          {isHost && code && !discord ? (
            <RecentPlayers roomCode={code} link={link} accent={ACCENT} tone="dark" exclude={participants.map(p => p.user_id)} />
          ) : null}
        </div>
      </section>

      {/* Les deux panneaux ont la meme hauteur : "Lancer" est cale en bas du sien. */}
      <div className="grid gap-5 lg:grid-cols-2 lg:items-stretch lg:gap-6">
        {/* 2. LA PARTIE : la regie de l'hote, ou ce qu'il a choisi pour l'invite */}
        <Panel fill label="La partie" dot={ACCENT} testId="lobby-partie" className="min-w-0">
          {isHost ? (
            <RoundSettings room={room} accent={ACCENT} accentText="#f4ecdb" withGuess />
          ) : (
            <>
              <p className="-mt-2 mb-3 text-sm text-ink-2">Choisi par {hostName ?? "l'hôte"}.</p>
              <RoundSettings room={room} accent={ACCENT} accentText="#f4ecdb" readOnly withGuess />
            </>
          )}
          <LaunchDock>
            {isHost ? (
              <LaunchButton
                onStart={props.onStart}
                canStart={props.canStart}
                starting={props.starting}
                importing={props.importing}
                hint={
                  alone
                    ? discord
                      ? `Il faut au moins ${MIN_PLAYERS} joueurs : attends qu'un pote du salon lance l'Activité.`
                      : `Il faut au moins ${MIN_PLAYERS} joueurs : envoie le lien.`
                    : `${participants.length} joueurs dans la salle`
                }
              />
            ) : (
              <WaitingForHost hostName={hostName} accent={ACCENT} />
            )}
            {soloWhileWaiting ? <SoloWhileWaiting /> : null}
          </LaunchDock>
        </Panel>

        {/* 3. TA MUSIQUE. Dans Discord, elle se choisit au lancement : ici, un
            bouton rouvre cet ecran par-dessus le lobby, sans quitter la salle. */}
        {discord && props.onEditMusic ? (
          <Panel fill label="Ta musique" dot={ACCENT} testId="lobby-musique" className="min-w-0">
            <p className="-mt-2 mb-4 text-sm">
              Choisie en entrant. La partie pioche dans la musique de chaque joueur présent.
            </p>
            <button
              type="button"
              onClick={props.onEditMusic}
              className="rounded-md border-2 border-line bg-paper px-4 py-2.5 text-sm font-bold text-ink shadow-[3px_3px_0_rgb(var(--c-shadow))] transition hover:translate-x-[1px] hover:translate-y-[1px] hover:shadow-[2px_2px_0_rgb(var(--c-shadow))]"
            >
              Changer ma musique
            </button>
          </Panel>
        ) : (
        <Panel fill label="Ta musique" dot={ACCENT} testId="lobby-musique" className="min-w-0">
          <p className="-mt-2 mb-3 text-sm text-ink-2">
            La partie pioche dans la musique de chaque joueur présent. Coche ce que tu amènes ce soir.
          </p>
          {/* Une longue bibliotheque defile ici au lieu d'etirer la page. */}
          <div className="lg:max-h-[240px] lg:overflow-y-auto lg:pr-1">
            <MusicLibrary accent={ACCENT} refreshSignal={libRefresh} onLinksChange={onLinksChange} />
          </div>
          <div className="mt-4 border-t-2 border-dotted border-[rgb(var(--c-line)/.35)] pt-4">
            <ProfileImportBlock accent={ACCENT} hideHeader onImported={() => setLibRefresh(n => n + 1)} />
          </div>
        </Panel>
        )}
      </div>

      {/* 4. EN ATTENDANT : le chat et pierre-feuille-ciseaux dans la bulle */}
      {onSendChat ? (
        <LobbyDock
          messages={chatMessages}
          onSend={onSendChat}
          currentUserId={currentUserId}
          players={participants.map(p => ({ userId: p.user_id, username: p.username }))}
          rps={rps}
          accent={ACCENT}
          // La ligne du solo allonge la barre du bas sur telephone : la bulle monte d'un cran.
          raised={soloWhileWaiting ? "high" : true}
        />
      ) : null}
    </div>
  )
}

/** Discord : le temps d'entrer dans la salle du salon. L'ecran d'entree du site
 *  (code a taper, lien « Retour ») sortirait de l'Activite. */
function DiscordEntering() {
  return (
    <div className="grid min-h-[40vh] place-items-center px-6 text-center">
      <p className="m-0 flex items-center gap-3 text-sm" role="status">
        <Loader2 className="h-5 w-5 shrink-0 animate-spin" style={{ color: accentTexte(ACCENT) }} aria-hidden />
        On entre dans la salle du salon…
      </p>
    </div>
  )
}

export function FriendsLobbyView(props: LobbyRendererProps) {
  if (props.view === "landing" && props.surface === "discord") return <DiscordEntering />
  if (props.view === "landing") {
    return (
      <FriendsEntry
        onHost={props.onHost}
        onJoinSubmit={props.onJoinSubmit}
        joinCode={props.joinCode}
        setJoinCode={props.setJoinCode}
        joining={props.joining}
      />
    )
  }
  if ((props.view === "hosting" || props.view === "waiting") && props.room) {
    return <FriendsLobby {...props} />
  }
  return null
}
