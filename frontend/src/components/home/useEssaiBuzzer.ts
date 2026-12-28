"use client"

import { useCallback, useEffect, useRef, useState } from "react"

/**
 * La petite partie a essayer sur l'accueil, dans la scene « Un seul telephone » :
 * on pose le doigt sur la zone libre, 3, 2, 1, musique, et le premier qui lache
 * repond. Memes regles que le vrai plateau (app/buzzer), sans son ni serveur.
 *
 * Trois zones ont un doigt dessine, la quatrieme est au visiteur. S'il y a
 * vraiment du monde autour du telephone, un vrai doigt pose sur une autre zone
 * remplace le doigt dessine, et c'est lui qu'on suit.
 */
export const ZONE_LIBRE = 3
const ZONES_DESSINEES = [0, 1, 2]

export type Essai = {
  phase: "repos" | "decompte" | "musique" | "reponse"
  /** Un doigt vient de se poser, le decompte n'est pas encore parti. */
  arme: boolean
  compte: number
  /** La zone qui a lache en premier. */
  qui: number
  tropTot: boolean
}

const REPOS: Essai = { phase: "repos", arme: false, compte: 3, qui: ZONE_LIBRE, tropTot: false }
/** `qui` reste : la reponse affichee finit de se refermer a son nom. */
const auRepos = (e: Essai): Essai => ({ ...REPOS, qui: e.qui })

// Le pouce qui fait defiler la page part souvent de la zone libre : sans ce
// delai, chaque defilement lancerait le decompte pour rien.
const ARMEMENT_MS = 130
const DECOMPTE_MS = 600
const MUSIQUE_MS = 4200
const REPONSE_MS = 2600

/** Ce qui arrive tout seul si personne ne bouge : le delai, puis l'etat suivant. */
function ensuite(e: Essai, tenues: readonly number[]): [number, Essai] | null {
  switch (e.phase) {
    case "repos":
      return e.arme ? [ARMEMENT_MS, { ...auRepos(e), phase: "decompte" }] : null
    case "decompte":
      return [DECOMPTE_MS, e.compte > 1 ? { ...e, compte: e.compte - 1 } : { ...e, phase: "musique" }]
    case "musique": {
      const dessines = ZONES_DESSINEES.filter(z => !tenues.includes(z))
      if (!dessines.length) return null
      return [MUSIQUE_MS, { ...e, phase: "reponse", qui: dessines[Math.floor(Math.random() * dessines.length)] }]
    }
    case "reponse":
      // C'est au visiteur de repondre : on lui laisse le temps de lire et de choisir.
      if (e.qui === ZONE_LIBRE) return null
      // Doigt encore pose : la manche suivante part, comme dans le jeu.
      return [REPONSE_MS, { ...auRepos(e), arme: tenues.includes(ZONE_LIBRE) }]
  }
}

export function useEssaiBuzzer(actif: boolean) {
  const [essai, setEssai] = useState<Essai>(REPOS)
  const [tenues, setTenues] = useState<readonly number[]>([])
  // pointerId (ou "clavier") -> zone, comme dans FingerBoard.
  const doigts = useRef(new Map<number | string, number>())

  useEffect(() => {
    const suite = ensuite(essai, tenues)
    if (!suite) return
    const minuterie = window.setTimeout(() => setEssai(suite[1]), suite[0])
    return () => window.clearTimeout(minuterie)
  }, [essai, tenues])

  // La scene a change : plus personne ne joue.
  useEffect(() => {
    if (actif) return
    doigts.current.clear()
    setTenues([])
    setEssai(auRepos)
  }, [actif])

  const poser = useCallback((doigt: number | string, zone: number) => {
    if (!actif || [...doigts.current.values()].includes(zone)) return
    doigts.current.set(doigt, zone)
    setTenues([...doigts.current.values()])
    if (zone === ZONE_LIBRE) setEssai(e => (e.phase === "repos" ? { ...e, arme: true, tropTot: false } : e))
  }, [actif])

  /** `annule` : le doigt est parti sans le vouloir (la page defile, un appel arrive). */
  const lever = useCallback((doigt: number | string, annule = false) => {
    const zone = doigts.current.get(doigt)
    if (zone === undefined) return
    doigts.current.delete(doigt)
    const restent = [...doigts.current.values()]
    setTenues(restent)
    setEssai(e => {
      if (e.phase === "reponse" || (e.phase === "repos" && !e.arme)) return e
      if (e.phase === "musique" && !annule) return { ...e, phase: "reponse", qui: zone }
      // Un ami a retire le sien, le visiteur tient toujours : le decompte repart.
      return { ...auRepos(e), tropTot: !annule && zone === ZONE_LIBRE, arme: restent.includes(ZONE_LIBRE) }
    })
  }, [])

  const rejouer = useCallback(() => setEssai(REPOS), [])

  return { essai, tenues, poser, lever, rejouer }
}
