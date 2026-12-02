"use client"

import { useEffect, useId, useRef, useState } from "react"
import { Check, ExternalLink, Loader2 } from "lucide-react"
import { api } from "@/lib/api"
import { importErrorText } from "@/lib/errorText"
import { followExternalLink } from "@/lib/externalLink"
import { APPLE_NOT_PLAYLIST_TEXT, noPlaylistText, recognizeMusicLink, type MusicLinkRecognition } from "@/lib/musicLink"
import { YOUTUBE_REFUSAL, youtubeDetail, youtubeSummary, type YoutubeImportReport } from "@/lib/youtubeImport"

/**
 * Coller un lien de playlist ou de profil (lobby, « Ta musique » de
 * l'Activite Discord). Club analogique, mobile d'abord :
 *   - un vrai libelle et un champ en 16 px (iOS zoome sous 16 px au focus) ;
 *   - le lien est reconnu pendant la saisie (lib/musicLink : memes formes que
 *     le serveur, liens courts des applis compris) et Importer ne s'active que
 *     pour un lien reconnu ;
 *   - l'import se raconte en clair, le texte reste en encre (regle du brief).
 */
type ImportState = "idle" | "loading" | "syncing" | "done"

type ProfileImportBlockProps = {
  accent?: string
  onImportingChange?: (importing: boolean) => void
  /** Appele quand un import vient d'aboutir (pour rafraichir la bibliotheque). */
  onImported?: () => void
  initialUrl?: string
  /** Lance l'import automatiquement au montage si initialUrl est fournie
      (cas du wizard : l'URL collee doit etre consommee, pas perdue). */
  autoStart?: boolean
  /** Masque le titre interne ("Importe ta musique") quand l'ecran parent a deja son propre titre. */
  hideHeader?: boolean
}

const PROVIDER_NAME = { spotify: "Spotify", deezer: "Deezer", youtube: "YouTube", apple: "Apple Music" } as const

function recognitionText(r: MusicLinkRecognition): { text: string; tone: "ok" | "warn" } | null {
  if (r.kind === "ok") {
    const name = PROVIDER_NAME[r.provider]
    if (r.provider === "youtube") {
      return { text: "Playlist YouTube : on retrouve ses morceaux chez Deezer", tone: "ok" }
    }
    return r.type === "playlist"
      ? { text: `Playlist ${name}`, tone: "ok" }
      : { text: `Profil ${name} : toutes ses playlists publiques`, tone: "ok" }
  }
  if (r.kind === "short") {
    return { text: `Lien court ${PROVIDER_NAME[r.provider]} : on l'ouvre pour toi à l'import`, tone: "ok" }
  }
  if (r.kind === "refused") {
    return { text: r.provider === "apple" ? APPLE_NOT_PLAYLIST_TEXT : YOUTUBE_REFUSAL[r.reason], tone: "warn" }
  }
  if (r.kind === "unknown") {
    return { text: "Ce n'est pas un lien de playlist Spotify, Deezer, YouTube ou Apple Music, ni de profil Spotify ou Deezer.", tone: "warn" }
  }
  return null
}

const HELP_LINK =
  "inline-flex items-center gap-1 rounded-full border-[1.5px] border-line bg-paper px-3 py-1.5 text-[13px] font-bold text-ink transition hover:bg-ink-block hover:text-on-ink"

export function ProfileImportBlock({ accent = "#c65133", onImportingChange, onImported, initialUrl, autoStart, hideHeader }: ProfileImportBlockProps) {
  const inputId = useId()
  const hintId = useId()
  const [url, setUrl] = useState(initialUrl ?? "")
  const [state, setState] = useState<ImportState>("idle")
  const [error, setError] = useState<string | null>(null)
  const [syncedCount, setSyncedCount] = useState(0)
  const [playlistCount, setPlaylistCount] = useState(0)
  const [youtube, setYoutube] = useState<YoutubeImportReport | null>(null)
  const [syncingYoutube, setSyncingYoutube] = useState(false)

  const recognition = recognizeMusicLink(url)
  const importable = recognition.kind === "ok" || recognition.kind === "short"
  const hint = recognitionText(recognition)
  const busy = state === "loading" || state === "syncing"

  const updateState = (s: ImportState) => {
    setState(s)
    onImportingChange?.(s === "loading" || s === "syncing")
  }

  // Un import a la fois : deux envois dans la meme frame passent avant que
  // `busy` ne desactive le bouton.
  const running = useRef(false)
  const runImport = async (raw: string) => {
    const found = recognizeMusicLink(raw)
    // Le lien normalise (https, sans /intl-xx/) quand on le reconnait ; sinon tel quel, le serveur tranchera.
    const target = found.kind === "ok" || found.kind === "short" ? found.url : raw.trim()
    if (!target || running.current) return
    running.current = true

    updateState("loading")
    setError(null)

    try {
      const result = await api.importPlaylists(target)
      if (result.playlists.length === 0) {
        setError(noPlaylistText(target, "Aucune playlist publique trouvée. Vérifie qu'elle est publique, ou essaie un autre lien."))
        updateState("idle")
        return
      }

      setPlaylistCount(result.playlists.length)
      setSyncingYoutube(result.provider === "youtube")
      updateState("syncing")

      const ids = result.playlists.map(p => p.id)
      // Quick import: 10 tracks per playlist (enough for a game). YouTube : le
      // serveur regarde de toute facon les 50 premieres videos.
      const syncResult = await api.importSyncAll(result.provider, ids, 10, result.linkId)
      setSyncedCount(syncResult.synced)
      setYoutube(syncResult.youtube ?? null)
      updateState("done")
      if (syncResult.synced > 0) onImported?.()
    } catch (err) {
      setError(importErrorText(err, "L'import n'a pas abouti. Réessaie dans un instant."))
      updateState("idle")
    } finally {
      running.current = false
    }
  }

  const handleImportAll = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!importable || busy) return
    await runImport(url)
  }

  const autoStarted = useRef(false)
  useEffect(() => {
    if (!autoStart || !initialUrl?.trim() || autoStarted.current) return
    autoStarted.current = true
    void runImport(initialUrl)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStart, initialUrl])

  const reset = () => {
    setState("idle")
    setUrl("")
    setSyncedCount(0)
    setPlaylistCount(0)
    setYoutube(null)
    setError(null)
  }

  if (state === "done") {
    const nothing = syncedCount === 0
    return (
      <div className="space-y-3">
        <div className="flex items-start gap-3 rounded-md border-2 border-line bg-paper p-3">
          <span
            aria-hidden
            className="grid h-7 w-7 shrink-0 place-items-center rounded-full border-2 border-line"
            style={{ background: nothing ? "#d88418" : accent }}
          >
            <Check className="h-4 w-4 text-on-ink" strokeWidth={3} />
          </span>
          <div className="min-w-0">
            <p className="m-0 text-[15px] font-bold text-ink">
              {nothing
                ? "Aucun titre jouable dans ce lien"
                : youtube
                  ? youtubeSummary(youtube)
                  : `${syncedCount} titre${syncedCount > 1 ? "s" : ""} importé${syncedCount > 1 ? "s" : ""}`}
            </p>
            <p className="m-0 mt-0.5 text-[13px] text-ink">
              {nothing
                ? "Essaie une playlist avec des extraits disponibles (Deezer marche bien)."
                : youtube
                  ? youtubeDetail(youtube) ?? "Tout est dans ta bibliothèque, avec les extraits de Deezer."
                  : `Depuis ${playlistCount} playlist${playlistCount > 1 ? "s" : ""}, gardé${syncedCount > 1 ? "s" : ""} dans ta bibliothèque.`}
            </p>
          </div>
        </div>
        <button type="button" onClick={reset} className="text-[13px] font-bold text-ink underline underline-offset-4">
          {nothing ? "Essayer un autre lien" : "Importer un autre lien"}
        </button>
      </div>
    )
  }

  return (
    <div className="space-y-3">
      {!hideHeader && (
        <div>
          <p className="m-0 text-[11px] font-bold uppercase tracking-[0.22em] text-ink">Importe ta musique</p>
          <p className="m-0 mt-1 text-[13px] text-ink">Une playlist, ou ton profil pour toutes tes playlists publiques.</p>
        </div>
      )}
      <form onSubmit={handleImportAll} className="space-y-2">
        <label htmlFor={inputId} className="block text-[13px] font-bold text-ink">
          Lien d&apos;une playlist ou d&apos;un profil
        </label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            id={inputId}
            value={url}
            onChange={e => {
              setUrl(e.target.value)
              setError(null)
            }}
            placeholder="https://open.spotify.com/playlist/…"
            disabled={busy}
            type="text"
            inputMode="url"
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="go"
            aria-describedby={hint || error ? hintId : undefined}
            aria-invalid={recognition.kind === "unknown" || Boolean(error)}
            className="min-w-0 flex-1 rounded-md border-2 border-line bg-paper px-3.5 py-3 text-base text-ink outline-none placeholder:text-sourd focus:shadow-[3px_3px_0_rgb(var(--c-shadow))] disabled:opacity-60"
          />
          <button
            type="submit"
            disabled={busy || !importable}
            className="flex items-center justify-center gap-2 rounded-md border-2 border-line bg-ink-block px-5 py-3 text-[15px] font-bold text-on-ink transition enabled:hover:bg-[#3d2b1b] disabled:cursor-not-allowed disabled:border-[rgb(var(--c-line)/.35)] disabled:bg-transparent disabled:text-[rgb(var(--c-ink)/.5)]"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
            {busy ? "Import…" : "Importer"}
          </button>
        </div>
        <div id={hintId} className="min-h-[1.25rem]">
          {busy ? (
            <p className="m-0 flex items-center gap-2 text-[13px] font-semibold text-ink" role="status">
              {state === "loading"
                ? "On cherche les playlists…"
                : syncingYoutube
                  ? "On retrouve les morceaux chez Deezer, ça prend quelques secondes…"
                  : `Import de ${playlistCount} playlist${playlistCount > 1 ? "s" : ""}…`}
            </p>
          ) : error ? (
            <p className="m-0 text-[13px] font-bold text-rouge-txt" role="alert">{error}</p>
          ) : hint ? (
            <p className={`m-0 flex items-center gap-2 text-[13px] ${hint.tone === "ok" ? "font-bold text-ink" : "font-semibold text-rouge-txt"}`}>
              {hint.tone === "ok" ? (
                <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-full border-[1.5px] border-line" style={{ background: accent }} />
              ) : null}
              {hint.text}
            </p>
          ) : null}
        </div>
      </form>
      <details className="group rounded-md border-[1.5px] border-dashed border-[rgb(var(--c-line)/.45)] px-3 py-2">
        <summary className="cursor-pointer list-none text-[13px] font-bold text-ink [&::-webkit-details-marker]:hidden">
          <span aria-hidden className="mr-1.5 inline-block transition group-open:rotate-90">›</span>
          Où trouver ton lien ?
        </summary>
        <ul className="m-0 mt-2 list-none space-y-1.5 p-0 text-[13px] leading-snug text-ink">
          <li><strong>Spotify</strong> : sur la playlist, « Partager » puis « Copier le lien ».</li>
          <li><strong>Deezer</strong> : sur la playlist, « Partager » puis « Copier le lien », ou l&apos;adresse de la playlist sur deezer.com.</li>
          <li><strong>YouTube</strong> et <strong>YouTube Music</strong> : sur la playlist, « Partager » puis « Copier le lien ». Le son vient de Deezer : on y retrouve chaque morceau, ceux qui n&apos;y sont pas sont laissés de côté.</li>
          <li><strong>Apple Music</strong> : sur la playlist, « Partager » puis « Copier le lien ». Le son vient de Deezer, comme pour Spotify.</li>
          <li>La playlist doit être publique (ou non répertoriée pour YouTube).</li>
        </ul>
        <div className="mt-2.5 flex flex-wrap gap-2">
          <a
            href="https://open.spotify.com/collection/playlists"
            onClick={event => followExternalLink(event, "https://open.spotify.com/collection/playlists")}
            target="_blank"
            rel="noopener noreferrer"
            className={HELP_LINK}
          >
            Ouvrir Spotify <ExternalLink className="h-3 w-3" aria-hidden />
          </a>
          <a
            href="https://www.deezer.com/"
            onClick={event => followExternalLink(event, "https://www.deezer.com/")}
            target="_blank"
            rel="noopener noreferrer"
            className={HELP_LINK}
          >
            Ouvrir Deezer <ExternalLink className="h-3 w-3" aria-hidden />
          </a>
        </div>
      </details>
    </div>
  )
}
