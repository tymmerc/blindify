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
  it("additionne les titres des cartes cochees", () => {
    expect(libraryTrackCount([{ track_count: 42, active: true }, { track_count: 7, active: true }])).toBe(49)
  })

  it("une carte decochee ne compte pas : le tirage ne la joue pas", () => {
    expect(libraryTrackCount([{ track_count: 42, active: true }, { track_count: 7, active: false }])).toBe(42)
  })

  it("toutes les cartes decochees : 0, donc pas de ligne solo", () => {
    expect(libraryTrackCount([{ track_count: 42, active: false }, { track_count: "7", active: false }])).toBe(0)
  })

  it("le nombre arrive en chaine depuis l'API (count de Postgres) : converti", () => {
    expect(libraryTrackCount([{ track_count: "24", active: true }, { track_count: "7", active: true }])).toBe(31)
  })

  it("bibliotheque vide ou valeurs absurdes : 0", () => {
    expect(libraryTrackCount([])).toBe(0)
    expect(libraryTrackCount([{ track_count: Number.NaN, active: true }, { track_count: -3, active: true }])).toBe(0)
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
