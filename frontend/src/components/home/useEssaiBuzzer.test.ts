import { act, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useEssaiBuzzer, ZONE_LIBRE } from "./useEssaiBuzzer"

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

// Par petits pas : chaque etape ne programme la suivante qu'une fois affichee.
const passer = (ms: number) => {
  for (let t = 0; t < ms; t += 10) act(() => { vi.advanceTimersByTime(10) })
}
const JUSQU_A_LA_MUSIQUE = 130 + 3 * 600

function monter() {
  const vue = renderHook(({ actif }) => useEssaiBuzzer(actif), { initialProps: { actif: true } })
  return {
    ...vue,
    etat: () => vue.result.current.essai,
    poser: (doigt: number | string, zone = ZONE_LIBRE) => act(() => vue.result.current.poser(doigt, zone)),
    lever: (doigt: number | string, annule?: boolean) => act(() => vue.result.current.lever(doigt, annule)),
  }
}

describe("useEssaiBuzzer", () => {
  it("3, 2, 1, musique, et le visiteur qui lache repond", () => {
    const t = monter()
    t.poser(1)
    passer(130)
    expect(t.etat()).toMatchObject({ phase: "decompte", compte: 3 })
    passer(1200)
    expect(t.etat()).toMatchObject({ phase: "decompte", compte: 1 })
    passer(600)
    expect(t.etat().phase).toBe("musique")
    t.lever(1)
    expect(t.etat()).toMatchObject({ phase: "reponse", qui: ZONE_LIBRE })
    // Son tour ne lui est pas repris : c'est lui qui recommence.
    passer(10_000)
    expect(t.etat().phase).toBe("reponse")
    act(() => t.result.current.rejouer())
    expect(t.etat()).toMatchObject({ phase: "repos", arme: false, tropTot: false })
  })

  it("lacher avant la musique : trop tot, et on recommence", () => {
    const t = monter()
    t.poser(1)
    passer(900)
    t.lever(1)
    expect(t.etat()).toMatchObject({ phase: "repos", tropTot: true })
    passer(10_000)
    expect(t.etat().phase).toBe("repos")
    t.poser(1)
    expect(t.etat().tropTot).toBe(false)
  })

  it("un doigt qui fait defiler la page ne lance rien et ne gronde personne", () => {
    const t = monter()
    t.poser(1)
    passer(80)
    t.lever(1, true)
    expect(t.etat()).toMatchObject({ phase: "repos", arme: false, tropTot: false })
    passer(10_000)
    expect(t.etat().phase).toBe("repos")
  })

  it("si le visiteur ne lache pas, un doigt dessine finit par lacher", () => {
    vi.spyOn(Math, "random").mockReturnValue(0)
    const t = monter()
    t.poser(1)
    passer(JUSQU_A_LA_MUSIQUE)
    passer(4200)
    expect(t.etat()).toMatchObject({ phase: "reponse", qui: 0 })
    // Son doigt est reste pose : la manche suivante part toute seule, et la reponse se referme au nom de l'ami.
    passer(2600 + 130)
    expect(t.etat()).toMatchObject({ phase: "decompte", compte: 3, qui: 0 })
  })

  it("un vrai doigt prend la place d'un doigt dessine, et repond s'il lache le premier", () => {
    vi.spyOn(Math, "random").mockReturnValue(0)
    const t = monter()
    t.poser(7, 0)
    expect(t.result.current.tenues).toEqual([0])
    t.poser(1)
    passer(JUSQU_A_LA_MUSIQUE)
    t.lever(7)
    expect(t.etat()).toMatchObject({ phase: "reponse", qui: 0 })
  })

  it("un ami qui retire son doigt pendant le decompte le fait repartir, sans lever le mien", () => {
    const t = monter()
    t.poser(1)
    t.poser(7, 0)
    passer(900)
    t.lever(7)
    expect(t.etat()).toMatchObject({ phase: "repos", arme: true, tropTot: false })
    passer(130)
    expect(t.etat()).toMatchObject({ phase: "decompte", compte: 3 })
    t.lever(1)
    expect(t.etat()).toMatchObject({ phase: "repos", arme: false, tropTot: true })
  })

  it("une zone deja tenue ne se partage pas", () => {
    const t = monter()
    t.poser(1)
    t.poser(2)
    expect(t.result.current.tenues).toEqual([ZONE_LIBRE])
    t.lever(2)
    expect(t.etat().arme).toBe(true)
  })

  it("quand la scene change, la partie s'arrete", () => {
    const t = monter()
    t.poser(1)
    passer(JUSQU_A_LA_MUSIQUE)
    t.rerender({ actif: false })
    expect(t.etat()).toMatchObject({ phase: "repos", tropTot: false })
    expect(t.result.current.tenues).toEqual([])
    t.poser(1)
    expect(t.etat().arme).toBe(false)
  })

  it("quand la scene change sur la reponse d'un ami, elle se referme a son nom", () => {
    const t = monter()
    t.poser(1)
    passer(JUSQU_A_LA_MUSIQUE + 4300)
    const { phase, qui } = t.etat()
    expect(phase).toBe("reponse")
    expect(qui).not.toBe(ZONE_LIBRE)
    t.rerender({ actif: false })
    expect(t.etat()).toMatchObject({ phase: "repos", qui })
  })
})
