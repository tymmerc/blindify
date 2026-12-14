import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { JoinInOffer, hostHint, playerLobbyText } from "./EventLobbyView"
import { tableIntro } from "@/lib/tableIntro"
import { silentPauseText } from "@/lib/absence"

// T58 : autour d'une table a deux, l'hote qui presente ne pouvait pas lancer
// (le serveur veut 2 joueurs qui repondent) et le telephone de l'ami parlait
// d'un grand ecran quand l'hote joue aussi sur son propre telephone.
describe("autour d'une table a deux (T58)", () => {
  it("l'hote qui presente avec un seul joueur : on lui dit qu'il peut jouer aussi", () => {
    expect(hostHint(1, true)).toBe("Il faut 2 joueurs sur leur téléphone pour lancer, ou que tu joues aussi.")
    expect(hostHint(0, true)).toBe("Il faut au moins 2 joueurs sur leur téléphone pour lancer.")
    expect(hostHint(2, true)).toMatch(/^Cet écran diffuse la musique/)
  })

  it("l'hote qui joue aussi : son appareil diffuse, il repond ici", () => {
    expect(hostHint(2, false)).toBe("Ton appareil diffuse la musique : pose-le au milieu de la table. Tu réponds ici, les autres sur leur téléphone.")
    // Seul a jouer : il lui manque un autre joueur, pas « 2 joueurs sur leur telephone ».
    expect(hostHint(1, false)).toBe("Il faut au moins un autre joueur pour lancer.")
    expect(hostHint(0, false)).toBe("Il faut au moins un autre joueur pour lancer.")
  })

  it("le bouton « Je joue aussi » appelle le passage en joueur, une seule fois a la fois", async () => {
    let done: () => void = () => {}
    const onJoinIn = vi.fn(() => new Promise<void>(r => { done = r }))
    render(<JoinInOffer onJoinIn={onJoinIn} />)
    expect(screen.getByTestId("lobby-a-deux")).toHaveTextContent("Vous n'êtes que deux ? Joue aussi, tu réponds ici.")
    const button = screen.getByRole("button", { name: "Je joue aussi" })
    fireEvent.click(button)
    expect(onJoinIn).toHaveBeenCalledTimes(1)
    expect(button).toBeDisabled()
    done()
    await waitFor(() => expect(button).not.toBeDisabled())
  })

  it("le telephone de l'ami dit d'ou vient la musique", () => {
    expect(playerLobbyText(true)).toMatch(/^La musique sortira du téléphone de l'hôte\./)
    expect(playerLobbyText(false)).toMatch(/^L'hôte lance depuis l'écran central\./)
    expect(tableIntro("phoneHostPlays").lead).toBe("La musique sort du téléphone de l'hôte.")
    expect(tableIntro("phone").lead).toBe("La musique sort du grand écran.")
    expect(tableIntro("phoneHostPlays").body).toBe(tableIntro("phone").body)
    const pause = silentPauseText({ reason: "silent", stopAt: 120_000 } as never, 0, "phoneHostPlays", null)
    expect(pause?.help).toBe("Tu entends la musique du téléphone de l'hôte ? Le titre ou l'artiste, tu le tapes ici, sur ton téléphone.")
  })
})
