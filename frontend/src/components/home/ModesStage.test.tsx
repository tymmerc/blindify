import { act, fireEvent, render, screen } from "@testing-library/react"
import { renderToString } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ModesStage } from "./ModesStage"

const MODES = [
  { key: "table", title: "Autour d'une table", body: "Un écran au milieu.", max: "12 places.", lien: { href: "/jouer/?mode=event", texte: "Jouer à table" } },
  { key: "untel", title: "Un seul téléphone", body: "Chacun pose un doigt.", max: "5 joueurs.", lien: { href: "/buzzer/", texte: "Jouer ici" } },
  { key: "distance", title: "À distance", body: "Tu envoies un code.", max: "12 joueurs.", lien: { href: "/jouer/?mode=friends", texte: "Jouer de loin" } },
]
const page = <ModesStage title="Les modes de jeu" intro="Trois façons de jouer." modes={MODES} />

// jsdom ne met rien en page : c'est le test qui dit si la scene est a l'ecran, et quand sa taille change.
let montrer: (oui: boolean) => void
let retailler: () => void

beforeEach(() => {
  vi.useFakeTimers()
  // Un appui dure le temps que le test fait passer, pas celui que prend la machine.
  vi.spyOn(Event.prototype, "timeStamp", "get").mockImplementation(() => Date.now())
  vi.stubGlobal("IntersectionObserver", class {
    constructor(suivre: (vues: { isIntersecting: boolean }[]) => void) {
      montrer = oui => act(() => suivre([{ isIntersecting: oui }]))
    }
    observe() {}
    disconnect() {}
  })
  vi.stubGlobal("ResizeObserver", class {
    constructor(suivre: () => void) { retailler = suivre }
    observe() {}
    disconnect() {}
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const scene = () => document.querySelector("[data-etape]")
const onglet = (titre: string) => screen.getByRole("button", { name: titre })
const choisir = (titre: string) => act(() => onglet(titre).click())
const zone = () => screen.getByRole("button", { name: /^Essayer/ })
const annonce = () => screen.getByRole("status")
const passer = (ms: number) => {
  for (let t = 0; t < ms; t += 10) act(() => { vi.advanceTimersByTime(10) })
}
const surUnSeulTelephone = () => {
  render(page)
  montrer(true)
  choisir("Un seul téléphone")
}

describe("ModesStage", () => {
  it("les textes sont dans le HTML pre-rendu, et la scene n'est pas du contenu", () => {
    const doc = document.createElement("div")
    doc.innerHTML = renderToString(page)
    expect(doc.querySelector("h2")).toHaveTextContent("Les modes de jeu")
    expect([...doc.querySelectorAll("h3")].map(h => h.textContent)).toEqual(MODES.map(m => m.title))
    for (const m of MODES) {
      expect(doc.querySelector(`[data-mode="${m.key}"]`)).toHaveTextContent(m.body)
      expect(doc.querySelector(`[data-mode="${m.key}"] a[href]`)).toHaveTextContent(m.lien.texte)
    }
    expect(doc.querySelector("[data-etape]")).toHaveAttribute("data-nosnippet")
    expect(doc.querySelector("[data-etape]")).toHaveAttribute("translate", "no")
  })

  it("toucher un titre : son texte s'ouvre, les autres se ferment, et la scene change", () => {
    render(page)
    MODES.forEach((m, i) => {
      choisir(m.title)
      expect(scene()).toHaveAttribute("data-etape", String(i + 1))
      for (const autre of MODES) {
        const ouvert = String(autre === m)
        expect(onglet(autre.title)).toHaveAttribute("aria-expanded", ouvert)
        expect(document.getElementById(onglet(autre.title).getAttribute("aria-controls")!)).toHaveAttribute("data-choisi", ouvert)
      }
    })
  })

  it("autour d'une table : on entre par le QR code, la manche part, trois repondent, puis plus rien ne bouge", () => {
    render(page)
    passer(5000)
    expect(scene()).toHaveTextContent("Scannez pour entrer")
    expect(scene()).toHaveAttribute("data-joue", "false")
    expect(scene()).toHaveTextContent("1 / 12")

    montrer(true)
    passer(1500)
    expect(scene()).toHaveTextContent("4 / 12")
    expect(scene()).toHaveAttribute("data-joue", "false")
    passer(1000)
    expect(scene()).toHaveAttribute("data-joue", "true")
    expect(scene()).toHaveTextContent("0 / 4")
    passer(1500)
    expect(scene()).toHaveTextContent("3 / 4")
    const fin = scene()!.innerHTML
    passer(20_000)
    expect(scene()!.innerHTML).toBe(fin)
  })

  it("hors de l'ecran, l'histoire attend ; en revenant sur un mode, elle reprend du debut", () => {
    render(page)
    montrer(true)
    passer(600)
    montrer(false)
    passer(10_000)
    expect(scene()).toHaveTextContent("2 / 12")
    montrer(true)
    passer(5000)
    expect(scene()).toHaveTextContent("3 / 4")
    // La tele s'en va avec son dernier compte, sans retomber a zero.
    choisir("Un seul téléphone")
    expect(scene()).toHaveTextContent("3 / 4")
    choisir("Autour d'une table")
    expect(scene()).toHaveTextContent("1 / 12")
    // Toucher le mode deja ouvert ne recommence rien.
    passer(600)
    choisir("Autour d'une table")
    expect(scene()).toHaveTextContent("2 / 12")
  })

  it("a distance : la salle d'attente d'abord, la musique ensuite", () => {
    render(page)
    montrer(true)
    choisir("À distance")
    expect(scene()).toHaveAttribute("data-joue", "false")
    expect(scene()).toHaveTextContent("4 / 12")
    passer(5100)
    expect(scene()).toHaveAttribute("data-joue", "true")
  })

  it("au clavier : Espace tenu lance la manche, le relacher donne la main, puis on recommence", () => {
    surUnSeulTelephone()
    act(() => zone().focus())
    fireEvent.keyDown(zone(), { key: " " })
    passer(200)
    expect(annonce()).toHaveTextContent("Ça démarre")
    passer(1800)
    expect(annonce()).toHaveTextContent("Tu l'as ? Lâche !")
    fireEvent.keyUp(zone(), { key: " " })
    expect(annonce()).toHaveTextContent("À toi !")

    // La reponse recouvre la zone : le clavier la suit, puis revient.
    const encore = screen.getByRole("button", { name: "Réessayer" })
    expect(encore).toHaveFocus()
    expect(zone()).toHaveAttribute("tabindex", "-1")
    fireEvent.click(encore)
    expect(scene()).toHaveAttribute("data-phase", "repos")
    expect(zone()).toHaveFocus()
    expect(zone()).not.toHaveAttribute("tabindex")
  })

  it("au doigt : poser lance la manche, un doigt qui fait defiler l'annule, lacher donne la main", () => {
    surUnSeulTelephone()
    const plateau = zone().parentElement!
    fireEvent.pointerDown(zone(), { pointerId: 1, button: 0 })
    passer(300)
    expect(scene()).toHaveAttribute("data-phase", "decompte")
    expect(scene()).toHaveAttribute("data-tenues", "3")
    fireEvent.pointerCancel(plateau, { pointerId: 1 })
    expect(scene()).toHaveAttribute("data-phase", "repos")
    expect(annonce()).toBeEmptyDOMElement()

    fireEvent.pointerDown(zone(), { pointerId: 2, button: 0 })
    passer(2000)
    expect(scene()).toHaveAttribute("data-phase", "musique")
    fireEvent.pointerUp(plateau, { pointerId: 2 })
    expect(annonce()).toHaveTextContent("À toi !")
  })

  it("un clic droit ne pose pas de doigt", () => {
    surUnSeulTelephone()
    fireEvent.pointerDown(zone(), { pointerId: 1, button: 2 })
    passer(300)
    expect(scene()).toHaveAttribute("data-phase", "repos")
  })

  // Firefox n'envoie que le clic ; Chrome et Safari appuient et levent d'abord, dans le meme instant.
  const cliquer = () => fireEvent.click(zone(), { detail: 1 })
  const appuyerEtCliquer = () => {
    fireEvent.pointerDown(zone(), { pointerId: 1, button: 0 })
    fireEvent.pointerUp(zone(), { pointerId: 1 })
    cliquer()
  }
  it.each([["Firefox", cliquer], ["Chrome et Safari", appuyerEtCliquer]])("lecteur d'ecran, %s : un premier clic pose, le suivant lache", (_, activer) => {
    surUnSeulTelephone()
    activer()
    expect(annonce()).toBeEmptyDOMElement()
    passer(2000)
    expect(scene()).toHaveAttribute("data-phase", "musique")
    activer()
    expect(annonce()).toHaveTextContent("À toi !")
    expect(scene()).toHaveAttribute("data-tenues", "")
  })

  it("un clic tres bref a la souris : la zone le recoit a la place du bouton, et il compte", () => {
    surUnSeulTelephone()
    fireEvent.pointerDown(zone(), { pointerId: 1, button: 0 })
    fireEvent.pointerUp(zone().parentElement!, { pointerId: 1 })
    fireEvent.click(zone().parentElement!, { detail: 1 })
    passer(300)
    expect(scene()).toHaveAttribute("data-phase", "decompte")
  })

  it("un clic tres bref, puis un vrai doigt qui tient : c'est quand il se leve qu'on repond", () => {
    surUnSeulTelephone()
    appuyerEtCliquer()
    passer(300)
    fireEvent.pointerDown(zone(), { pointerId: 2, button: 0 })
    passer(2000)
    expect(scene()).toHaveAttribute("data-phase", "musique")
    fireEvent.pointerUp(zone(), { pointerId: 2 })
    expect(annonce()).toHaveTextContent("À toi !")
  })

  it("un clic de trop pendant « A toi ! » ne reste pas pose : la manche suivante part au premier clic", () => {
    surUnSeulTelephone()
    cliquer()
    passer(2000)
    cliquer()
    expect(annonce()).toHaveTextContent("À toi !")
    cliquer()
    fireEvent.click(screen.getByRole("button", { name: "Réessayer" }))
    expect(scene()).toHaveAttribute("data-tenues", "")
    cliquer()
    passer(300)
    expect(scene()).toHaveAttribute("data-phase", "decompte")
  })

  it("lecteur d'ecran : un ami repond, et la manche suivante attend un nouveau clic", () => {
    surUnSeulTelephone()
    cliquer()
    passer(6300)
    expect(annonce()).toHaveTextContent("Plus rapide que toi")
    passer(6000)
    expect(scene()).toHaveAttribute("data-phase", "repos")
    expect(scene()).toHaveAttribute("data-tenues", "")
  })

  it("lacher trop tot a la souris : on le dit, et le clic qui suit ne pose rien", () => {
    surUnSeulTelephone()
    fireEvent.pointerDown(zone(), { pointerId: 1, button: 0 })
    passer(90)
    fireEvent.pointerUp(zone(), { pointerId: 1 })
    cliquer()
    expect(annonce()).toHaveTextContent("Trop tôt")
    passer(1000)
    expect(scene()).toHaveAttribute("data-phase", "repos")
  })

  it("quitter la zone au clavier pendant le decompte arrete la manche", () => {
    surUnSeulTelephone()
    act(() => zone().focus())
    fireEvent.keyDown(zone(), { key: " " })
    passer(300)
    expect(scene()).toHaveAttribute("data-phase", "decompte")
    act(() => zone().blur())
    expect(scene()).toHaveAttribute("data-phase", "repos")
  })

  it("la scene quitte l'ecran : elle rend le focus, Espace fait descendre la page", () => {
    surUnSeulTelephone()
    act(() => zone().focus())
    montrer(false)
    expect(document.body).toHaveFocus()

    // Pareil apres une manche gagnee, ou c'est « Reessayer » qui l'a.
    montrer(true)
    act(() => zone().focus())
    fireEvent.keyDown(zone(), { key: " " })
    passer(2000)
    fireEvent.keyUp(zone(), { key: " " })
    expect(screen.getByRole("button", { name: "Réessayer" })).toHaveFocus()
    montrer(false)
    expect(document.body).toHaveFocus()
  })

  it("on ne joue que sur « Un seul telephone », et changer de mode arrete la manche", () => {
    render(page)
    fireEvent.keyDown(zone(), { key: " " })
    fireEvent.keyUp(zone(), { key: " " })
    cliquer()
    passer(3000)
    expect(scene()).toHaveAttribute("data-phase", "repos")

    choisir("Un seul téléphone")
    fireEvent.pointerDown(zone(), { pointerId: 1, button: 0 })
    passer(2000)
    expect(scene()).toHaveAttribute("data-phase", "musique")
    choisir("À distance")
    expect(scene()).toHaveAttribute("data-phase", "repos")
    expect(scene()).toHaveAttribute("data-tenues", "")
  })

  it("double-clic sur un mode : le second clic, tombe sur un autre titre, ne le choisit pas", () => {
    render(page)
    choisir("Un seul téléphone")
    fireEvent.click(screen.getByRole("button", { name: "À distance" }), { detail: 2 })
    expect(scene()).toHaveAttribute("data-etape", "2")
  })

  it("vieil iPhone, sans ResizeObserver : la partie s'affiche quand meme", () => {
    vi.stubGlobal("ResizeObserver", undefined)
    render(page)
    choisir("À distance")
    expect(scene()).toHaveAttribute("data-etape", "3")
  })

  it("telephone couche : le texte du dessus se replie, et la page remonte d'autant", () => {
    const defiler = vi.fn()
    vi.stubGlobal("scrollBy", defiler)
    render(page)
    choisir("À distance")
    expect(defiler).not.toHaveBeenCalled()

    const texte = document.getElementById(screen.getByRole("button", { name: "Un seul téléphone" }).getAttribute("aria-controls")!)!
    vi.spyOn(texte, "getBoundingClientRect").mockReturnValueOnce(new DOMRect(0, 150)).mockReturnValueOnce(new DOMRect(0, -98))
    choisir("Un seul téléphone")
    expect(defiler).toHaveBeenCalledWith(0, -248)
  })

  it("tourner le telephone : les pieces arrivent a leur place d'un coup, les disques tournent toujours", () => {
    class Trajet { finish = vi.fn() }
    vi.stubGlobal("CSSTransition", Trajet)
    render(page)
    const trajet = new Trajet()
    const disque = { finish: vi.fn() }
    Object.assign(scene()!, { getAnimations: () => [trajet, disque] })
    retailler()
    expect(trajet.finish).toHaveBeenCalledOnce()
    expect(disque.finish).not.toHaveBeenCalled()
  })

  it("avec moins d'animations : la manche est deja en cours a table, et rien ne part tout seul a distance", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }))
    render(page)
    montrer(true)
    expect(scene()).toHaveTextContent("3 / 4")
    choisir("À distance")
    passer(8000)
    expect(scene()).toHaveAttribute("data-joue", "false")
  })
})
