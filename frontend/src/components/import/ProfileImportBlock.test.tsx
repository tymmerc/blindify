/**
 * Le bloc ou l'on colle un lien de playlist ou de profil (lobby, « Ta musique »
 * de l'Activite Discord). Il dit tout de suite si le lien est reconnu, n'envoie
 * qu'un lien reconnu et raconte l'import en clair.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  importPlaylists: vi.fn(),
  importSyncAll: vi.fn(),
}))
vi.mock("@/lib/api", () => ({ api: { importPlaylists: mocks.importPlaylists, importSyncAll: mocks.importSyncAll } }))

import { ApiError } from "@/lib/apiClient"
import { ProfileImportBlock } from "./ProfileImportBlock"

const PLAYLIST = "https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M"
// Une playlist de joueur (l'id ci-dessus est en 37i9dQZF1, comme celles que fait Spotify).
const USER_PLAYLIST = "https://open.spotify.com/playlist/4rOoJ6Egrf8K2IrywzwOMk"

beforeEach(() => {
  vi.clearAllMocks()
  mocks.importPlaylists.mockResolvedValue({ provider: "spotify", linkId: 7, playlists: [{ id: "p1" }, { id: "p2" }] })
  mocks.importSyncAll.mockResolvedValue({ synced: 18 })
})

const field = () => screen.getByLabelText(/lien d'une playlist ou d'un profil/i)
const importButton = () => screen.getByRole("button", { name: /^importer/i })

describe("ProfileImportBlock", () => {
  it("un champ avec un vrai libelle, en 16 px (pas de zoom iOS), clavier d'adresse", () => {
    render(<ProfileImportBlock hideHeader />)
    expect(field()).toHaveAttribute("inputmode", "url")
    expect(field().getAttribute("placeholder")).toMatch(/^https:\/\//)
    expect(field().className).toMatch(/text-base/)
  })

  it("dit tout de suite ce qu'il a reconnu, et n'active Importer qu'alors", () => {
    render(<ProfileImportBlock hideHeader />)
    expect(importButton()).toBeDisabled()
    fireEvent.change(field(), { target: { value: "https://www.deezer.com/fr/profile/5129203982" } })
    expect(screen.getByText(/profil deezer/i)).toBeInTheDocument()
    expect(importButton()).toBeEnabled()
  })

  it("lien court d'une appli : accepte, le serveur l'ouvre a l'import", async () => {
    render(<ProfileImportBlock hideHeader />)
    fireEvent.change(field(), { target: { value: "https://link.deezer.com/s/30ZnBD9L4b4a1R5V6NWDu" } })
    expect(screen.getByText(/lien court deezer/i)).toBeInTheDocument()
    expect(field()).toHaveAttribute("aria-invalid", "false")
    expect(importButton()).toBeEnabled()
    fireEvent.click(importButton())
    await waitFor(() => expect(mocks.importPlaylists).toHaveBeenCalledWith("https://link.deezer.com/s/30ZnBD9L4b4a1R5V6NWDu"))
  })

  it("lien inconnu : le dit, sans envoyer", () => {
    render(<ProfileImportBlock hideHeader />)
    fireEvent.change(field(), { target: { value: "https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC" } })
    expect(screen.getByText(/pas un lien de playlist spotify, deezer, youtube ou apple music/i)).toBeInTheDocument()
    expect(importButton()).toBeDisabled()
  })

  it("playlist YouTube : reconnue, envoyee sans la video ni le ?si=, et le compte rendu honnete", async () => {
    mocks.importPlaylists.mockResolvedValue({ provider: "youtube", linkId: 9, playlists: [{ id: "PLabc" }] })
    mocks.importSyncAll.mockResolvedValue({ synced: 42, youtube: { playlistSize: 80, examined: 50, found: 42, notFound: 8, unchecked: 0 } })
    render(<ProfileImportBlock hideHeader />)
    fireEvent.change(field(), { target: { value: "https://youtu.be/dQw4w9WgXcQ?list=PLabc&si=partage" } })
    expect(screen.getByText(/playlist youtube : on retrouve ses morceaux chez deezer/i)).toBeInTheDocument()
    fireEvent.click(importButton())
    await waitFor(() => expect(mocks.importPlaylists).toHaveBeenCalledWith("https://www.youtube.com/playlist?list=PLabc"))
    expect(await screen.findByText("42 morceaux sur 50 retrouvés")).toBeInTheDocument()
    expect(screen.getByText(/pas chez deezer avec un extrait.*les 50 premiers de la playlist/i)).toBeInTheDocument()
    expect(mocks.importSyncAll).toHaveBeenCalledWith("youtube", ["PLabc"], 10, 9)
  })

  it("playlist Apple Music : reconnue, envoyee sans le nom ni ?l=, importee en entier", async () => {
    mocks.importPlaylists.mockResolvedValue({ provider: "apple", linkId: 11, playlists: [{ id: "fr:pl.u-AbCdEf123456" }] })
    mocks.importSyncAll.mockResolvedValue({ synced: 30 })
    render(<ProfileImportBlock hideHeader />)
    fireEvent.change(field(), { target: { value: "https://music.apple.com/fr/playlist/ma-playlist/pl.u-AbCdEf123456?l=en" } })
    expect(screen.getByText(/^playlist apple music$/i)).toBeInTheDocument()
    fireEvent.click(importButton())
    await waitFor(() => expect(mocks.importPlaylists).toHaveBeenCalledWith("https://music.apple.com/fr/playlist/pl.u-AbCdEf123456"))
    expect(await screen.findByText(/30 titres importés/i)).toBeInTheDocument()
    expect(mocks.importSyncAll).toHaveBeenCalledWith("apple", ["fr:pl.u-AbCdEf123456"], 10, 11)
  })

  it("lien d'un album Apple Music : dit qu'il faut une playlist, sans envoyer", () => {
    render(<ProfileImportBlock hideHeader />)
    fireEvent.change(field(), { target: { value: "https://music.apple.com/fr/album/sous-influence-single/6803083666" } })
    expect(screen.getByText(/lien apple music n'est pas celui d'une playlist/i)).toBeInTheDocument()
    expect(importButton()).toBeDisabled()
    expect(mocks.importPlaylists).not.toHaveBeenCalled()
  })

  it("erreur Apple Music du serveur (playlist illisible) : son message, tel quel", async () => {
    mocks.importPlaylists.mockRejectedValue(new ApiError(422, "On n'arrive pas à lire cette playlist Apple Music. Vérifie qu'elle est partagée publiquement.", "apple_unreadable"))
    render(<ProfileImportBlock hideHeader />)
    fireEvent.change(field(), { target: { value: "https://music.apple.com/us/playlist/pl.u-abc" } })
    fireEvent.click(importButton())
    expect(await screen.findByRole("alert")).toHaveTextContent(/lire cette playlist apple music.*partagée publiquement/i)
  })

  it("lien d'une video YouTube : dit qu'il faut la playlist, sans envoyer", () => {
    render(<ProfileImportBlock hideHeader />)
    fireEvent.change(field(), { target: { value: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" } })
    expect(screen.getByText(/lien d'une vidéo.*list=/i)).toBeInTheDocument()
    expect(importButton()).toBeDisabled()
    expect(mocks.importPlaylists).not.toHaveBeenCalled()
  })

  it("erreur YouTube du serveur (playlist privee) : son message, tel quel", async () => {
    mocks.importPlaylists.mockRejectedValue(new ApiError(422, "Cette playlist YouTube est privée. Passe-la en publique ou non répertoriée, puis réessaie.", "youtube_private"))
    render(<ProfileImportBlock hideHeader />)
    fireEvent.change(field(), { target: { value: "https://www.youtube.com/playlist?list=PLprive" } })
    fireEvent.click(importButton())
    expect(await screen.findByRole("alert")).toHaveTextContent(/playlist youtube est privée/i)
  })

  it("429 sans message du serveur : dit d'attendre, pas un silence ni de l'anglais", async () => {
    mocks.importPlaylists.mockRejectedValue(new ApiError(429, "Too Many Requests"))
    render(<ProfileImportBlock hideHeader />)
    fireEvent.change(field(), { target: { value: PLAYLIST } })
    fireEvent.click(importButton())
    expect(await screen.findByRole("alert")).toHaveTextContent("Trop d'essais, attends une minute.")
    expect(mocks.importSyncAll).not.toHaveBeenCalled()
  })

  it("429 du limiteur des liens courts : son message, qui dit quoi faire", async () => {
    mocks.importPlaylists.mockRejectedValue(new ApiError(429, "Beaucoup de liens courts d'un coup. Attends une minute, ou colle l'adresse complète.", "rate_limited"))
    render(<ProfileImportBlock hideHeader />)
    fireEvent.change(field(), { target: { value: "https://link.deezer.com/s/30ZnBD9L4b4a1R5V6NWDu" } })
    fireEvent.click(importButton())
    expect(await screen.findByRole("alert")).toHaveTextContent(/beaucoup de liens courts/i)
  })

  it("coupure reseau : un message en francais, jamais « Failed to fetch »", async () => {
    mocks.importPlaylists.mockRejectedValue(new TypeError("Failed to fetch"))
    render(<ProfileImportBlock hideHeader />)
    fireEvent.change(field(), { target: { value: PLAYLIST } })
    fireEvent.click(importButton())
    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent(/l'import n'a pas abouti/i)
    expect(alert).not.toHaveTextContent(/failed to fetch/i)
  })

  it("deux envois dans la meme frame : un seul import, et il va jusqu'au sync-all", async () => {
    render(<ProfileImportBlock hideHeader />)
    fireEvent.change(field(), { target: { value: PLAYLIST } })
    const form = field().closest("form")!
    fireEvent.submit(form)
    fireEvent.submit(form)
    fireEvent.submit(form)
    expect(await screen.findByText(/18 titres importés/i)).toBeInTheDocument()
    expect(mocks.importPlaylists).toHaveBeenCalledTimes(1)
    expect(mocks.importSyncAll).toHaveBeenCalledTimes(1)
  })

  it("import : progression en clair puis le resultat, et on peut en importer un autre", async () => {
    const onImported = vi.fn()
    let release: (v: unknown) => void = () => {}
    mocks.importSyncAll.mockReturnValue(new Promise(resolve => { release = resolve }))
    render(<ProfileImportBlock hideHeader onImported={onImported} />)
    fireEvent.change(field(), { target: { value: PLAYLIST } })
    fireEvent.click(importButton())
    expect(await screen.findByRole("status")).toHaveTextContent(/import de 2 playlists/i)
    release({ synced: 18 })
    expect(await screen.findByText(/18 titres importés/i)).toBeInTheDocument()
    expect(onImported).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole("button", { name: /importer un autre lien/i }))
    await waitFor(() => expect(field()).toHaveValue(""))
  })

  it("aucune playlist publique : le message, le lien reste pour corriger", async () => {
    mocks.importPlaylists.mockResolvedValue({ provider: "spotify", linkId: 7, playlists: [] })
    render(<ProfileImportBlock hideHeader />)
    fireEvent.change(field(), { target: { value: USER_PLAYLIST } })
    fireEvent.click(importButton())
    expect(await screen.findByRole("alert")).toHaveTextContent(/aucune playlist publique/i)
    expect(field()).toHaveValue(USER_PLAYLIST)
  })

  it("playlist faite par Spotify (id en 37i9dQZF1) et rien trouve : dit pourquoi et quoi faire", async () => {
    mocks.importPlaylists.mockResolvedValue({ provider: "spotify", linkId: 7, playlists: [] })
    render(<ProfileImportBlock hideHeader />)
    fireEvent.change(field(), { target: { value: "https://open.spotify.com/intl-fr/playlist/37i9dQZF1EpsT1zA5JWKyo?si=x" } })
    fireEvent.click(importButton())
    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent(/spotify ne laisse pas les applis lire ses propres playlists/i)
    expect(alert).toHaveTextContent(/colle un lien deezer ou apple music/i)
    expect(alert).not.toHaveTextContent(/aucune playlist publique/i)
    // L'appel est fait quand meme : si Spotify rouvre ces playlists, l'import repart.
    expect(mocks.importPlaylists).toHaveBeenCalledWith("https://open.spotify.com/playlist/37i9dQZF1EpsT1zA5JWKyo?si=x")
  })

  it("« Où trouver ton lien ? » : les etapes pour Spotify, Deezer, YouTube et Apple Music", () => {
    render(<ProfileImportBlock hideHeader />)
    fireEvent.click(screen.getByText(/où trouver ton lien/i))
    expect(screen.getAllByText(/copier le lien/i)).toHaveLength(4)
    expect(screen.getByRole("link", { name: /ouvrir spotify/i })).toBeInTheDocument()
    expect(screen.getByRole("link", { name: /ouvrir deezer/i })).toBeInTheDocument()
  })
})
