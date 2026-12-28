import { act, fireEvent, render, screen } from "@testing-library/react"
import { renderToString } from "react-dom/server"
import { afterEach, describe, expect, it, vi } from "vitest"
import { ModesStage } from "./ModesStage"

const MODES = [
  { key: "table", title: "Autour d'une table", body: "Un écran au milieu.", max: "12 places.", lien: { href: "/jouer/?mode=event", texte: "Jouer à table" } },
  { key: "untel", title: "Un seul téléphone", body: "Chacun pose un doigt.", max: "5 joueurs.", lien: { href: "/buzzer/", texte: "Jouer ici" } },
  { key: "distance", title: "À distance", body: "Tu envoies un code.", max: "12 joueurs.", lien: { href: "/jouer/?mode=friends", texte: "Jouer de loin" } },
]
const page = <ModesStage title="Les modes de jeu" intro="Trois façons de jouer." modes={MODES} />

// jsdom ne met rien en page : on place les textes a la main, le premier au-dessus
// de `position` hauteurs d'ecran, les suivants chacun un ecran plus bas.
function poserLesTextes(position: number) {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} })
  vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => { f(0); return 0 })
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const rang = MODES.findIndex(m => m.key === this.getAttribute("data-mode"))
    const top = (Math.max(rang, 0) - position) * window.innerHeight
    return { top, bottom: top + window.innerHeight * (rang < 0 ? 4 : 1) } as DOMRect
  })
}

// jsdom n'a pas scrollIntoView : on note ou la page va.
const allerVoir = vi.fn()
Element.prototype.scrollIntoView = function (this: Element) { allerVoir(this.getAttribute("data-mode")) }

const scene = () => document.querySelector("[data-etape]")
const zone = () => screen.getByRole("button", { name: /^Essayer/ })
const passer = (ms: number) => {
  for (let t = 0; t < ms; t += 10) act(() => { vi.advanceTimersByTime(10) })
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  allerVoir.mockClear()
})

describe("ModesStage", () => {
  it("les textes sont dans le HTML pre-rendu, et la scene n'est pas du contenu", () => {
    const doc = document.createElement("div")
    doc.innerHTML = renderToString(page)
    expect(doc.querySelector("h2")).toHaveTextContent("Les modes de jeu")
    expect([...doc.querySelectorAll("h3")].map(h => h.textContent)).toEqual(MODES.map(m => m.title))
    for (const m of MODES) {
      expect(doc).toHaveTextContent(m.body)
      expect(doc.querySelector(`[data-mode="${m.key}"] a[href]`)).toHaveTextContent(m.lien.texte)
    }
    expect(doc.querySelector("[data-etape]")).toHaveAttribute("data-nosnippet")
  })

  it.each([[0, "1"], [0.7, "0"], [1, "2"], [2, "3"]])("textes defiles de %s ecran : etape %s", (position, etape) => {
    poserLesTextes(position)
    render(page)
    expect(scene()).toHaveAttribute("data-etape", etape)
    // Les pieces qui bougent portent les deux nombres, une par une (ils ne s'heritent pas).
    const pieces = [...document.querySelectorAll<HTMLElement>("[data-bouge]")]
    expect(pieces.length).toBeGreaterThan(20)
    expect(new Set(pieces.map(p => p.style.getPropertyValue("--ouvre"))).size).toBe(1)
    expect(Number(pieces[0].style.getPropertyValue("--separe"))).toBe(etape === "3" ? 1 : 0)
  })

  it("autour d'une table : on entre par le QR code, puis la manche part", () => {
    poserLesTextes(-0.4)
    const { unmount } = render(page)
    expect(scene()).toHaveAttribute("data-joue", "false")
    unmount()
    poserLesTextes(0.1)
    render(page)
    expect(scene()).toHaveAttribute("data-joue", "true")
  })

  it("a distance : la salle d'attente d'abord, la musique ensuite", () => {
    vi.useFakeTimers()
    poserLesTextes(2)
    render(page)
    expect(scene()).toHaveAttribute("data-joue", "false")
    passer(5000)
    expect(scene()).toHaveAttribute("data-joue", "true")
  })

  it("au clavier : Espace tenu lance la manche, le relacher donne la main, puis on recommence", () => {
    vi.useFakeTimers()
    poserLesTextes(1)
    render(page)
    zone().focus()
    fireEvent.keyDown(zone(), { key: " " })
    passer(200)
    expect(screen.getByRole("status")).toHaveTextContent("Ça démarre")
    passer(1800)
    expect(screen.getByRole("status")).toHaveTextContent("Tu l'as ? Lâche !")
    fireEvent.keyUp(zone(), { key: " " })
    expect(screen.getByRole("status")).toHaveTextContent("À toi !")

    // La reponse recouvre la zone : le clavier la suit, puis revient.
    const encore = screen.getByRole("button", { name: "Réessayer" })
    expect(encore).toHaveFocus()
    fireEvent.click(encore)
    expect(scene()).toHaveAttribute("data-phase", "repos")
    expect(zone()).toHaveFocus()
  })

  it("au doigt : poser lance la manche, un doigt qui fait defiler l'annule, lacher donne la main", () => {
    vi.useFakeTimers()
    poserLesTextes(1)
    render(page)
    const plateau = zone().parentElement!
    fireEvent.pointerDown(zone(), { pointerId: 1, button: 0 })
    passer(300)
    expect(scene()).toHaveAttribute("data-phase", "decompte")
    expect(scene()).toHaveAttribute("data-tenues", "3")
    fireEvent.pointerCancel(plateau, { pointerId: 1 })
    expect(scene()).toHaveAttribute("data-phase", "repos")
    expect(screen.getByRole("status")).toBeEmptyDOMElement()

    fireEvent.pointerDown(zone(), { pointerId: 2, button: 0 })
    passer(2000)
    expect(scene()).toHaveAttribute("data-phase", "musique")
    fireEvent.pointerUp(plateau, { pointerId: 2 })
    expect(screen.getByRole("status")).toHaveTextContent("À toi !")
  })

  it("un clic droit ne pose pas de doigt", () => {
    vi.useFakeTimers()
    poserLesTextes(1)
    render(page)
    fireEvent.pointerDown(zone(), { pointerId: 1, button: 2 })
    passer(300)
    expect(scene()).toHaveAttribute("data-phase", "repos")
  })

  it("lecteur d'ecran : un premier clic pose, le suivant lache", () => {
    vi.useFakeTimers()
    poserLesTextes(1)
    render(page)
    fireEvent.click(zone(), { detail: 0 })
    passer(2000)
    expect(scene()).toHaveAttribute("data-phase", "musique")
    fireEvent.click(zone(), { detail: 0 })
    expect(screen.getByRole("status")).toHaveTextContent("À toi !")
  })

  it("quitter la zone au clavier pendant le decompte arrete la manche", () => {
    vi.useFakeTimers()
    poserLesTextes(1)
    render(page)
    zone().focus()
    fireEvent.keyDown(zone(), { key: " " })
    passer(300)
    expect(scene()).toHaveAttribute("data-phase", "decompte")
    act(() => zone().blur())
    expect(scene()).toHaveAttribute("data-phase", "repos")
  })

  it("la touche Tab arrive sur la zone depuis le dernier texte, et la page y remonte", () => {
    poserLesTextes(2)
    render(page)
    act(() => screen.getByRole("link", { name: "Jouer de loin" }).focus())
    expect(zone()).not.toHaveAttribute("tabindex", "-1")
    act(() => zone().focus())
    expect(allerVoir).toHaveBeenCalledWith("untel")
  })

  it("l'onglet qui revient devant rend le focus a la zone, mais la page ne bouge pas", () => {
    poserLesTextes(2)
    render(page)
    fireEvent.focus(zone())
    expect(allerVoir).not.toHaveBeenCalled()
  })

  it.each([["la scene suivante", 2], ["le bas de la page", 6]])("la zone rend le focus en partant vers %s : Espace y fait defiler la page", (_, position) => {
    poserLesTextes(1)
    render(page)
    act(() => zone().focus())
    poserLesTextes(position)
    fireEvent.scroll(window)
    expect(zone()).not.toHaveFocus()
    expect(allerVoir).not.toHaveBeenCalled()
  })

  it("avec moins d'animations : la scene change d'un coup, et la musique ne part pas toute seule", () => {
    vi.useFakeTimers()
    vi.stubGlobal("matchMedia", () => ({ matches: true }))
    poserLesTextes(0.7)
    const { unmount } = render(page)
    expect(["1", "2"]).toContain(scene()!.getAttribute("data-etape"))
    unmount()
    poserLesTextes(2)
    render(page)
    passer(6000)
    expect(scene()).toHaveAttribute("data-joue", "false")
  })

  it("tant que cette scene n'est pas la, rien ne se lance : la page y va d'abord", () => {
    vi.useFakeTimers()
    poserLesTextes(0)
    render(page)
    fireEvent.keyDown(zone(), { key: " " })
    fireEvent.keyUp(zone(), { key: " " })
    fireEvent.click(zone(), { detail: 0 })
    passer(3000)
    expect(scene()).toHaveAttribute("data-phase", "repos")
    expect(allerVoir.mock.calls).toEqual([["untel"], ["untel"]])
  })
})
