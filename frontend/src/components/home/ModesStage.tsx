"use client"

import { ChevronDown, CircleCheck, Fingerprint } from "lucide-react"
import Link from "next/link"
import { Fragment, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react"
import { flushSync } from "react-dom"
import { useEssaiBuzzer, ZONE_LIBRE, type Essai } from "./useEssaiBuzzer"
import s from "./ModesStage.module.css"

// Les modes de jeu de l'accueil : trois titres a toucher, et une seule scene qui
// se transforme sur place quand on change de mode. « Autour d'une table », on
// entre par le QR code puis on joue ; la tele monte, ton telephone s'ouvre et
// devient le plateau d'« Un seul telephone » ; ses quatre zones deviennent les
// quatre endroits d'« A distance ».
//
// Rien n'est lie au defilement : colle a l'ecran d'un telephone, ca genait la
// lecture (retour de Tym, 28/12/2026). Tout le dessin et tous les mouvements
// sont dans ModesStage.module.css ; ici, le mode choisi et ce qui change de mot.
//
// Les trois textes sont dans le HTML pre-rendu. La scene est un decor : cachee
// aux lecteurs d'ecran et aux moteurs, sauf la partie qu'on peut vraiment essayer.
// Morceau et prenoms inventes ; ecrans du vrai jeu, mots raccourcis pour tenir.

type Mode = {
  key: string
  title: string
  body: string
  max: string
  /** Pour jouer tout de suite. `tactile` : montre seulement si on peut poser les doigts. */
  lien: { href: string; texte: string; tactile?: boolean }
}

const CREME = "#f4ecdb"
const ENCRE = "#2e2014"

// Couleurs des zones du vrai plateau (ZONE_COLORS, app/buzzer/page.tsx).
// `coin` : d'ou part sa couleur quand c'est a ce joueur de repondre.
const JOUEURS = [
  { nom: "Inès", lieu: "à Lyon", couleur: "#c65133", sur: CREME, coin: "0% 0%" },
  { nom: "Sam", lieu: "au lit", couleur: "#e0a32e", sur: ENCRE, coin: "100% 0%" },
  { nom: "Léo", lieu: "au bureau", couleur: "#7d9471", sur: ENCRE, coin: "0% 100%" },
  { nom: "Toi", lieu: "chez toi", couleur: "#5b7d99", sur: CREME, coin: "100% 100%" },
]
const teinte = (i: number) =>
  ({ "--corps": JOUEURS[i].couleur, "--sur": JOUEURS[i].sur, "--coin": JOUEURS[i].coin }) as CSSProperties
const rang = (i: number) => ({ "--i": i }) as CSSProperties
const CODE = "K7X2QA"

// Pendant la manche, chaque telephone montre un des ecrans du jeu, puis « C'est note ».
const QUEL_TITRE = <>Quel titre&nbsp;?<i>Minuit</i><i>Valider</i></>
const ECRANS = [
  <>Qui a ajouté ce titre&nbsp;?<i>Sam</i><i>Léo</i><i>Toi</i></>,
  QUEL_TITRE,
  <><div className={s.disque} /><div className={s.jauge} /></>,
  QUEL_TITRE,
]
const NOTE = <><CircleCheck strokeWidth={1.8} />C'est noté</>
// Autour d'une table, Sam repond d'abord, puis Leo, puis Ines. Toi, tu cherches encore.
const REPONDENT = [1, 2, 0]

// L'histoire de chaque scene avance d'un cran a la fois et s'arrete : rien ne
// bouge sans fin sur cette page (WCAG 2.2.2). A table : quatre arrivees, puis la
// manche (cran 5) et ses trois reponses. A distance : on se chambre, puis ca joue.
const HISTOIRES: Record<number, { crans: number; ms: number }> = { 1: { crans: 8, ms: 480 }, 3: { crans: 1, ms: 5000 } }
const MANCHE = 5

// Plus court, personne n'a appuye : les lecteurs d'ecran cliquent sans appuyer, ou appuient et levent dans le meme instant.
const APPUI_MS = 50

const DOIGTS = [
  { peau: "#e8b48e", ongle: "#cc4830" },
  { peau: "#7a4a2e", ongle: "#c08a68" },
  { peau: "#b97f55", ongle: "#e0b18e" },
]
const CONTOUR_DOIGT =
  "M-60 6C20 4 60 10 104 9S190 12 216 12C256 12 282 26 282 51S256 90 216 90 150 92 104 93-10 98-60 96Z"

// Un vrai QR code (HTTPS://BLINDZ.APP, 21 x 21, un nombre par ligne), fait une fois
// avec qrcode.react : le charger ici alourdirait l'accueil pour un dessin.
const QR = [
  0x1fcb7f, 0x104941, 0x17595d, 0x175f5d, 0x17595d, 0x105641, 0x1fd57f,
  0x001400, 0x17ca7c, 0x1db971, 0x02e501, 0x1c812e, 0x05f940, 0x00146f,
  0x1fc2ac, 0x10567e, 0x1753e5, 0x175d0c, 0x175bd0, 0x104045, 0x1fd7d8,
]
  // replace et pas matchAll : un iPhone en iOS 12 ne le connait pas, et toute la page planterait.
  .map((ligne, y) =>
    ligne.toString(2).padStart(21, "0").replace(/0+|1+/g, (m, x) => (m[0] === "1" ? `M${x} ${y}h${m.length}v1h-${m.length}z` : "")),
  )
  .join("")

const moinsDeMouvement = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false

function consigneDe(e: Essai) {
  // Sur deux lignes, la coupure tombe entre les deux phrases.
  if (e.phase === "decompte") return "Ça démarre, garde\u00a0ton\u00a0doigt."
  if (e.phase === "musique" || e.phase === "reponse") return "Imagine le morceau. Tu\u00a0l'as\u00a0?\u00a0Lâche\u00a0!"
  return e.tropTot ? "Trop\u00a0tôt\u00a0! Reste\u00a0appuyé." : "Un doigt chacun. Tu\u00a0reconnais,\u00a0tu\u00a0lâches."
}

function verdictDe(e: Essai) {
  if (e.qui === ZONE_LIBRE) return { titre: "À toi\u00a0!", detail: "En vrai, tu prends le tel, tu\u00a0te\u00a0caches et tu\u00a0réponds." }
  const { nom } = JOUEURS[e.qui]
  return { titre: `${nom}\u00a0!`, detail: `Plus rapide que toi. À\u00a0${nom} de\u00a0répondre.` }
}

export function ModesStage({ title, intro, modes }: {
  title: string
  intro: string
  /** Trois, dans l'ordre de la scene : table, un seul telephone, a distance. */
  modes: readonly Mode[]
}) {
  const scene = useRef<HTMLDivElement>(null)
  const zoneLibre = useRef<HTMLButtonElement>(null)
  const encore = useRef<HTMLButtonElement>(null)
  // Le dernier appui sur la zone a essayer, et s'il a dure.
  const appui = useRef({ doigt: -1, debut: 0, vrai: false })
  const [visible, setVisible] = useState(false)
  // etape : 1, 2 ou 3, le mode choisi. cran : ou en est l'histoire de sa scene.
  const [{ etape, cran }, setVu] = useState({ etape: 1, cran: 0 })
  const { essai, tenues, poser, lever, rejouer } = useEssaiBuzzer(etape === 2)

  useEffect(() => {
    if (typeof ResizeObserver === "undefined") return // iPhone d'avant iOS 13.4 : il n'affiche pas la scene
    const plateau = scene.current!
    const veille = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { threshold: 0.4 })
    // Tourner le telephone ou tirer la fenetre n'est pas changer de mode : tout se recale d'un coup.
    const taille = new ResizeObserver(() => {
      for (const a of plateau.getAnimations({ subtree: true })) if (a instanceof CSSTransition) a.finish()
    })
    veille.observe(plateau)
    taille.observe(plateau)
    return () => {
      veille.disconnect()
      taille.disconnect()
    }
  }, [])

  useEffect(() => {
    const histoire = HISTOIRES[etape]
    if (!visible || !histoire || cran >= histoire.crans) return
    // Avec moins d'animations : la manche deja lancee a table, la salle d'attente a distance.
    if (moinsDeMouvement()) return etape === 1 ? setVu({ etape, cran: histoire.crans }) : undefined
    const minuterie = window.setTimeout(() => setVu({ etape, cran: cran + 1 }), histoire.ms)
    return () => window.clearTimeout(minuterie)
  }, [visible, etape, cran])

  // La scene quitte l'ecran : elle rend le focus, sinon Espace y lancerait une manche au lieu de faire descendre la page.
  useEffect(() => {
    if (!visible && scene.current!.contains(document.activeElement)) (document.activeElement as HTMLElement).blur()
  }, [visible])

  useEffect(() => {
    if (essai.phase !== "reponse") return
    // Personne ne tient un clic de lecteur d'ecran : la manche suivante attend le prochain.
    lever("clic")
    // La reponse recouvre la zone qu'on tenait au clavier : le focus passe dessus.
    if (document.activeElement === zoneLibre.current) encore.current?.focus({ preventScroll: true })
  }, [essai.phase, lever])

  const choisir = (mode: number, texte: Element) => {
    const avant = texte.getBoundingClientRect().top
    flushSync(() => setVu({ etape: mode, cran: 0 }))
    // Telephone couche : le texte du dessus s'est replie d'un coup, la page remonte d'autant et le titre touche ne bouge pas.
    const ecart = texte.getBoundingClientRect().top - avant
    if (ecart) window.scrollBy(0, ecart)
  }

  const auDoigt = (e: PointerEvent<HTMLDivElement>) => {
    const cible = (e.target as HTMLElement).closest<HTMLElement>("[data-zone]")
    if (!cible || e.button !== 0) return
    const zone = Number(cible.dataset.zone)
    if (zone === ZONE_LIBRE) appui.current = { doigt: e.pointerId, debut: e.timeStamp, vrai: false }
    // Le doigt qui glisse un peu hors de sa zone n'a pas lache.
    cible.setPointerCapture?.(e.pointerId)
    poser(e.pointerId, zone)
  }
  const auLever = (e: PointerEvent) => {
    const { doigt, debut } = appui.current
    if (doigt !== e.pointerId) return lever(e.pointerId)
    const vrai = e.timeStamp - debut >= APPUI_MS
    appui.current.vrai = vrai
    lever(e.pointerId, !vrai)
    // Un clic tenait deja la zone, un vrai doigt l'a rejoint : c'est lui qu'on suit.
    if (vrai) lever("clic")
  }
  const auClavier = (e: KeyboardEvent) => {
    if (e.key !== " " && e.key !== "Enter") return
    e.preventDefault()
    if (e.type === "keyup") lever("clavier")
    else if (!e.repeat) poser("clavier", ZONE_LIBRE)
  }
  // Un lecteur d'ecran ne peut pas garder appuye, un pave tactile qu'on tapote non plus : un clic pose, le suivant lache.
  const auClic = () => {
    const { vrai } = appui.current
    appui.current.vrai = false
    if (tenues.includes(ZONE_LIBRE)) lever("clic")
    else if (!vrai) poser("clic", ZONE_LIBRE)
  }

  const [, { lien: lienUnTel }] = modes
  const arrives = etape === 1 ? Math.min(1 + cran, JOUEURS.length) : JOUEURS.length
  // En quittant la table, la tele s'en va avec son dernier compte.
  const recues = etape === 1 ? Math.max(0, cran - MANCHE) : REPONDENT.length
  const aRepondu = (i: number) => (etape === 3 ? i === REPONDENT[0] : REPONDENT.slice(0, recues).includes(i))
  const joue = etape === 1 ? cran >= MANCHE : etape === 2 || cran > 0
  const consigne = consigneDe(essai)
  const verdict = verdictDe(essai)
  const annonce =
    essai.phase === "reponse" ? `${verdict.titre} ${verdict.detail}` : essai.phase !== "repos" || essai.tropTot ? consigne : ""

  return (
    <section id="modes" className={`${s.modes} border-t-2 border-line bg-paper-deep`}>
      <div className={s.titre}>
        <h2>{title}</h2>
        <p>{intro}</p>
      </div>
      {modes.map((m, i) => {
        const choisi = etape === i + 1
        return (
          <Fragment key={m.key}>
            <h3 className={s.choix} data-choisi={choisi}>
              <button
                type="button"
                aria-expanded={choisi}
                aria-disabled={choisi}
                aria-controls={`mode-${m.key}`}
                // Le second clic d'un double-clic tomberait sur le titre qui vient de monter a cette place.
                onClick={e => { if (!choisi && e.detail < 2) choisir(i + 1, e.currentTarget.parentElement!.nextElementSibling!) }}
              >
                {m.title}
                <ChevronDown aria-hidden className={s.fleche} strokeWidth={2.4} />
              </button>
            </h3>
            <div id={`mode-${m.key}`} data-mode={m.key} data-choisi={choisi} className={s.texte}>
              <div>
                <p>{m.body}</p>
                <p className={s.combien}>{m.max}</p>
                <Link href={m.lien.href} className={`${s.lien} ${m.lien.tactile ? s.tactile : ""}`}>{m.lien.texte}</Link>
              </div>
            </div>
          </Fragment>
        )
      })}

      {/* translate="no" : Chrome remplace les textes qu'il traduit, et React planterait en changeant ceux de la scene. */}
      <div
        ref={scene}
        className={s.scene}
        translate="no"
        data-etape={etape}
        data-joue={joue}
        data-phase={essai.phase}
        data-tenues={tenues.join(" ")}
        data-nosnippet
      >
        <div className={s.monde}>
          <div className={s.salon} aria-hidden>
            <div className={s.tele}>
              <div className={s.teleEcran}>
                <div className={s.avant}>
                  <div className={s.teleBarre}><span>Scannez pour entrer</span><b>{CODE}</b></div>
                  <svg className={s.qr} viewBox="-2 -2 25 25" shapeRendering="crispEdges"><path d={QR} /></svg>
                  <div className={s.arrivees}>
                    {JOUEURS.map((j, i) => <div key={j.nom} data-la={i < arrives}><Avatar i={i} />{j.nom}</div>)}
                  </div>
                </div>
                <div className={s.pendant}>
                  <div className={s.teleBarre}><span>Extrait en cours</span><b>Manche 3/10</b></div>
                  <div className={s.disque} />
                  <div className={s.teleCompte}>
                    <strong>{recues} / 4</strong>
                    <span>réponses reçues</span>
                    <div className={s.recues}>
                      {JOUEURS.map((j, i) => <span key={j.nom} data-la={aRepondu(i)}><Avatar i={i} /></span>)}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className={s.fenetre}>
            <div className={s.ombre} aria-hidden />
            <div className={s.coque} aria-hidden />
            <div className={s.ecran}>
              <div className={s.dedans}>
                <div
                  className={s.zones}
                  onPointerDown={auDoigt}
                  onPointerUp={auLever}
                  onPointerCancel={e => lever(e.pointerId, true)}
                  onContextMenu={e => e.preventDefault()}
                >
                  {JOUEURS.map((j, i) => (
                    <div
                      key={j.nom}
                      data-zone={i}
                      className={`${s.zone} ${s[`zone${i}`]}`}
                      style={teinte(i)}
                      onClick={i === ZONE_LIBRE ? auClic : undefined /* pas sur le bouton : apres un appui, le clic va a la zone qui l'a capture */}
                    >
                      {i === ZONE_LIBRE ? (
                        <>
                          <i aria-hidden className={s.fond} />
                          <button
                            ref={zoneLibre}
                            type="button"
                            className={s.libre}
                            tabIndex={essai.phase === "reponse" && essai.qui === ZONE_LIBRE ? -1 : undefined /* « A toi ! » la recouvre */}
                            aria-label="Essayer « Un seul téléphone » : garde appuyé, attends la musique, puis lâche pour répondre"
                            onKeyDown={auClavier}
                            onKeyUp={auClavier}
                            onBlur={() => lever("clavier", true)}
                          >
                            {/* Au-dessus de l'empreinte : dessous, le doigt cacherait les mots. */}
                            <b><Invite phase={essai.phase} /></b>
                            <Fingerprint aria-hidden strokeWidth={1.4} />
                          </button>
                        </>
                      ) : (
                        <span aria-hidden className={s.nom}>{j.nom}</span>
                      )}
                    </div>
                  ))}
                  <i aria-hidden className={s.traitV} />
                  <i aria-hidden className={s.traitH} />
                </div>
                <div className={s.consigne} aria-hidden>{consigne}</div>
                <div className={s.reponse} aria-hidden>
                  <i className={s.ile} />
                  {arrives < JOUEURS.length ? (
                    <div className={s.avant}>
                      <svg className={s.viseur} viewBox="-6 -6 33 33" shapeRendering="crispEdges">
                        <path d={QR} />
                        <path d="M-5 1V-5H1M20-5H26V1M26 20V26H20M1 26H-5V20" />
                      </svg>
                    </div>
                  ) : <Salle arrives={arrives} />}
                  <div className={s.pendant}>
                    <div className={s.reponseBarre}>Manche 3/10</div>
                    <div className={s.champ}>Minuit sans ret<i /></div>
                    <div className={`${s.champ} ${s.vide}`}>Qui chante&nbsp;?</div>
                    <div className={s.valider}>Valider</div>
                    <div className={s.passer}>Je sais pas, passer</div>
                  </div>
                </div>
                <div className={s.verdict} style={teinte(essai.qui)}>
                  <strong>{verdict.titre}</strong>
                  <p>{verdict.detail}</p>
                  {essai.qui === ZONE_LIBRE ? (
                    <>
                      <Link href={lienUnTel.href} className={`${s.jouer} ${s.tactile}`}>{lienUnTel.texte}</Link>
                      <button ref={encore} type="button" onClick={() => { lever("clic"); rejouer(); zoneLibre.current?.focus({ preventScroll: true }) }}>
                        Réessayer
                      </button>
                    </>
                  ) : null}
                </div>
              </div>
            </div>
          </div>
          <p className="sr-only" role="status">{annonce}</p>

          <div aria-hidden style={{ display: "contents" }}>
            {DOIGTS.map((d, i) => (
              <div key={d.peau} className={`${s.doigt} ${s[`doigt${i}`]}`}>
                <svg viewBox="0 0 286 100" preserveAspectRatio="none" stroke={ENCRE} fill="none" strokeLinecap="round">
                  <path d={CONTOUR_DOIGT} transform="translate(9 9)" fill={ENCRE} fillOpacity={0.32} stroke="none" />
                  <path d={CONTOUR_DOIGT} fill={d.peau} strokeWidth={4} />
                  <path d="M226 31C246 26 270 34 271 51 270 68 246 76 226 71 219 60 219 42 226 31Z" fill={d.ongle} strokeWidth={3} />
                  <path d="M140 33C133 44 133 58 140 69M152 36C146 45 146 57 152 66M32 32C26 44 26 58 32 70" strokeWidth={3} strokeOpacity={0.7} />
                </svg>
              </div>
            ))}
            <div className={s.centre}>
              <div className={s.disque} />
              <b>{essai.compte}</b>
            </div>

            {JOUEURS.map((j, i) => (
              <div key={j.nom} className={`${s.tel} ${s[`tel${i}`]}`} style={teinte(i)}>
                <div className={s.telCorps}>
                  <div className={s.telEcran}>
                    <i className={s.ile} />
                    <Salle arrives={arrives} />
                    <div className={`${s.pendant} ${s.jeu}`}>{aRepondu(i) ? NOTE : ECRANS[i]}</div>
                  </div>
                </div>
                <span className={s.etiquette}>{j.nom}<small>, {j.lieu}</small></span>
              </div>
            ))}
            <div className={s.code}>
              {[...CODE].map((c, i) => <span key={c} style={rang(i)}>{c}</span>)}
            </div>
            {["T'as mis quoi\u00a0?", "Du lourd", "Au secours", "Je lance\u00a0!"].map((mot, i) => (
              <div key={mot} className={`${s.bulle} ${s[`bulle${i}`]}`} style={rang(i)}>{mot}</div>
            ))}
          </div>
        </div>
      </div>
    </section>
  )
}

function Avatar({ i }: { i: number }) {
  return <b className={s.avatar} style={teinte(i)}>{JOUEURS[i].nom[0]}</b>
}

/** La salle d'attente, sur un telephone : qui est deja la. */
function Salle({ arrives }: { arrives: number }) {
  return (
    <div className={`${s.avant} ${s.salle}`}>
      {JOUEURS.map((j, i) => <span key={j.nom} data-la={i < arrives}><Avatar i={i} /></span>)}
      <b>{arrives} / 12</b>
    </div>
  )
}

function Invite({ phase }: { phase: Essai["phase"] }) {
  if (phase === "decompte") return <>Tiens bon…</>
  if (phase === "musique") return <>Lâche pour<br />répondre</>
  return (
    <>
      <span className={s.auDoigt}>Pose ton<br />doigt ici</span>
      <span className={s.aLaSouris}>Clique ici<br />et reste appuyé</span>
    </>
  )
}
