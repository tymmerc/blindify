/**
 * L'ecran /import (depuis le compte, « Ajouter une playlist »).
 *
 * 02/12, journaux de prod : un lien colle puis « Chercher » ne faisait que
 * lister la playlist (et creer sa carte, vide). L'import attendait un second
 * bouton, affiche sous le tutoriel, hors de l'ecran sur telephone : aucun
 * sync-all, 17 recherches en 15 s, puis des 429 et une carte a 0 titre.
 * L'ecran prend maintenant le bloc des salons : un clic importe tout.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ApiError } from "@/lib/apiClient"

const mocks = vi.hoisted(() => ({
  importPlaylists: vi.fn(),
  importSyncAll: vi.fn(),
  push: vi.fn(),
}))
vi.mock("@/lib/api", () => ({ api: { importPlaylists: mocks.importPlaylists, importSyncAll: mocks.importSyncAll } }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }))

import ImportPage from "./page"

const SHORT = "https://link.deezer.com/s/30ZnBD9L4b4a1R5V6NWDu"

beforeEach(() => {
  vi.clearAllMocks()
  mocks.importPlaylists.mockResolvedValue({
    provider: "deezer", type: "playlist", linkId: 42, notice: "",
    playlists: [{ id: "908622995", name: "Playlist", trackCount: 92, cover: null }],
  })
  mocks.importSyncAll.mockResolvedValue({ synced: 92, total: 92, failed: 0 })
})

function paste(value: string) {
  render(<ImportPage />)
  const input = screen.getByRole("textbox")
  fireEvent.change(input, { target: { value } })
  return input
}

describe("/import", () => {
  it("le bouton du champ va jusqu'au bout : la playlist trouvee est importee, sur la carte du lien", async () => {
    const input = paste(SHORT)
    fireEvent.submit(input.closest("form")!)
    await waitFor(() => expect(mocks.importSyncAll).toHaveBeenCalledTimes(1))
    expect(mocks.importPlaylists).toHaveBeenCalledWith(SHORT)
    expect(mocks.importSyncAll).toHaveBeenCalledWith("deezer", ["908622995"], 10, 42)
    expect(await screen.findByText("92 titres importés")).toBeInTheDocument()
  })

  it("playlist Apple Music : un clic aussi, jusqu'au sync-all", async () => {
    mocks.importPlaylists.mockResolvedValue({
      provider: "apple", type: "playlist", linkId: 43, notice: "",
      playlists: [{ id: "pl.u-abc", name: "Playlist", trackCount: 40, cover: null }],
    })
    mocks.importSyncAll.mockResolvedValue({ synced: 40, total: 40, failed: 0 })
    const input = paste("https://music.apple.com/fr/playlist/ma-playlist/pl.u-abc")
    fireEvent.submit(input.closest("form")!)
    await waitFor(() => expect(mocks.importSyncAll).toHaveBeenCalledWith("apple", ["pl.u-abc"], 10, 43))
    expect(await screen.findByText("40 titres importés")).toBeInTheDocument()
  })

  it("recliquer ne relance pas la recherche en rafale", async () => {
    paste(SHORT)
    for (let i = 0; i < 4; i++) {
      const form = document.querySelector("form")
      if (form) fireEvent.submit(form)
      await new Promise(r => setTimeout(r, 0))
    }
    await screen.findByText("92 titres importés")
    expect(mocks.importPlaylists).toHaveBeenCalledTimes(1)
    expect(mocks.importSyncAll).toHaveBeenCalledTimes(1)
  })

  it("apres l'import : on peut jouer avec sa musique", async () => {
    const input = paste(SHORT)
    fireEvent.submit(input.closest("form")!)
    fireEvent.click(await screen.findByRole("button", { name: "Jouer avec ma musique" }))
    expect(mocks.push).toHaveBeenCalledWith("/solo?source=library&count=10")
  })

  it("trop d'essais (429) : le message sous le champ, rien d'autre ne part", async () => {
    mocks.importPlaylists.mockRejectedValue(new ApiError(429, ""))
    const input = paste(SHORT)
    fireEvent.submit(input.closest("form")!)
    expect(await screen.findByRole("alert")).toHaveTextContent("Trop d'essais, attends une minute.")
    expect(mocks.importSyncAll).not.toHaveBeenCalled()
  })

  it("playlist faite par Spotify et rien trouve : le message juste", async () => {
    mocks.importPlaylists.mockResolvedValue({ provider: "spotify", type: "playlist", linkId: 42, notice: "", playlists: [] })
    const input = paste("https://open.spotify.com/playlist/37i9dQZF1DX0QqahDuqmRY")
    fireEvent.submit(input.closest("form")!)
    expect(await screen.findByRole("alert")).toHaveTextContent(/Spotify ne laisse pas les applis lire ses propres playlists/)
    expect(mocks.importSyncAll).not.toHaveBeenCalled()
  })

  it("le message du serveur passe tel quel", async () => {
    mocks.importPlaylists.mockRejectedValue(new ApiError(502, "Spotify ne répond pas en ce moment. Réessaie dans une minute, ou colle le lien Deezer de la même playlist.", "provider_unavailable"))
    const input = paste("https://open.spotify.com/playlist/4rOoJ6Egrf8K2IrywzwOMk")
    fireEvent.submit(input.closest("form")!)
    expect(await screen.findByRole("alert")).toHaveTextContent(/Spotify ne répond pas en ce moment/)
  })
})
