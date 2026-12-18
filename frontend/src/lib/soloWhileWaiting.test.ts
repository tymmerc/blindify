import { describe, expect, it } from "vitest"
import { SOLO_WHILE_WAITING_HREF, libraryTrackCount, showSoloWhileWaiting } from "./soloWhileWaiting"

const SEUL = { isHost: true, players: 1, discord: false, libraryTracks: 42 }

describe("showSoloWhileWaiting : seul dans la salle", () => {
  it("l'hote seul, sur le site, avec sa musique importee : la ligne s'affiche", () => {
    expect(showSoloWhileWaiting(SEUL)).toBe(true)
  })

  it("des qu'un ami est entre, elle disparait", () => {
    expect(showSoloWhileWaiting({ ...SEUL, players: 2 })).toBe(false)
    expect(showSoloWhileWaiting({ ...SEUL, players: 5 })).toBe(false)
  })

  it("salle vide le temps du chargement (0 present) : l'hote est seul", () => {
    expect(showSoloWhileWaiting({ ...SEUL, players: 0 })).toBe(true)
  })

  it("un invite ne la voit jamais", () => {
    expect(showSoloWhileWaiting({ ...SEUL, isHost: false })).toBe(false)
  })

  it("jamais dans l'Activite Discord", () => {
    expect(showSoloWhileWaiting({ ...SEUL, discord: true })).toBe(false)
  })

  it("sans musique importee (ou bibliotheque pas encore chargee) : pas de ligne", () => {
    expect(showSoloWhileWaiting({ ...SEUL, libraryTracks: 0 })).toBe(false)
  })
})

describe("libraryTrackCount", () => {
  it("additionne les titres de toutes les cartes, cochees ou non", () => {
    expect(libraryTrackCount([{ track_count: 42 }, { track_count: 7 }])).toBe(49)
  })

  it("le nombre arrive en chaine depuis l'API (count de Postgres) : converti", () => {
    expect(libraryTrackCount([{ track_count: "24" }, { track_count: "7" }])).toBe(31)
  })

  it("bibliotheque vide ou valeurs absurdes : 0", () => {
    expect(libraryTrackCount([])).toBe(0)
    expect(libraryTrackCount([{ track_count: Number.NaN }, { track_count: -3 }])).toBe(0)
  })
})

describe("SOLO_WHILE_WAITING_HREF", () => {
  it("mene au solo sur la musique importee, sans lien a recoller", () => {
    const url = new URL(SOLO_WHILE_WAITING_HREF, "https://blindz.app")
    expect(url.pathname).toBe("/solo/")
    expect(url.searchParams.get("source")).toBe("library")
    expect(url.searchParams.get("count")).toBe("10")
    expect(url.searchParams.has("quickUrl")).toBe(false)
  })
})
