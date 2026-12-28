"use client"

import { CircleCheck, Fingerprint } from "lucide-react"
import Link from "next/link"
import { useEffect, useRef, useState, type CSSProperties, type FocusEvent, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react"
import { useEssaiBuzzer, ZONE_LIBRE, type Essai } from "./useEssaiBuzzer"
import s from "./ModesStage.module.css"

// Les modes de jeu de l'accueil : trois textes, et une seule scene qui se
// transforme pendant qu'ils defilent. « Autour d'une table », on entre par le QR
// code puis on joue ; la tele monte, ton telephone s'ouvre et devient le plateau
// d'« Un seul telephone » ; ses quatre zones deviennent les quatre endroits
// d'« A distance ».
//
// Comme avant, la scene est PILOTEE par la position des textes : on remonte, ca
// revient. Tout le dessin est dans ModesStage.module.css ; ici on ne pose que
// deux nombres (--ouvre et --separe) sur les pieces qui bougent (data-bouge), et
// ce qui change de mot.
//
// Les textes sont dans le HTML pre-rendu. La scene est un decor : cachee aux
// lecteurs d'ecran et aux moteurs, sauf la partie qu'on peut vraiment essayer.
// Morceau et prenoms inventes, ecrans et mots du vrai jeu.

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

// Pendant la manche, chaque telephone montre un des ecrans du jeu.
const ECRANS = [
  <>Qui a ajouté ce titre&nbsp;?<i>Sam</i><i>Léo</i><i>Toi</i></>,
  <><CircleCheck strokeWidth={1.8} />C'est noté</>,
  <><div className={s.disque} /><div className={s.jauge} /></>,
  <>Quel titre&nbsp;?<i>Minuit</i><i>Valider</i></>,
]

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
  .map((ligne, y) =>
    [...ligne.toString(2).padStart(21, "0").matchAll(/1+/g)].map(m => `M${m.index} ${y}h${m[0].length}v1h-${m[0].length}z`).join(""),
  )
  .join("")

const borne = (v: number) => Math.min(1, Math.max(0, v))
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
  const section = useRef<HTMLElement>(null)
  const scene = useRef<HTMLDivElement>(null)
  const zoneLibre = useRef<HTMLButtonElement>(null)
  const encore = useRef<HTMLButtonElement>(null)
  // etape : 1, 2 ou 3 quand la scene est posee, 0 pendant qu'elle change.
  const [vu, setVu] = useState({ etape: 1, arrives: 1, manche: false, reste: 12, recues: 1 })
  const [lance, setLance] = useState(false)
  const { essai, tenues, poser, lever, rejouer } = useEssaiBuzzer(vu.etape === 2)

  // A distance : on se chambre un peu dans la salle d'attente, puis tu lances.
  useEffect(() => {
    if (vu.etape !== 3 || moinsDeMouvement()) return
    const minuterie = window.setTimeout(() => setLance(true), 4600)
    return () => {
      window.clearTimeout(minuterie)
      setLance(false)
    }
  }, [vu.etape])

  // La reponse recouvre la zone qu'on tenait au clavier : le focus passe dessus.
  useEffect(() => {
    if (essai.phase === "reponse" && document.activeElement === zoneLibre.current) encore.current?.focus({ preventScroll: true })
  }, [essai.phase])

  // Le plateau s'en va : la zone rend le focus, sinon Espace y ramenerait la page au lieu de la faire descendre.
  useEffect(() => {
    if (vu.etape !== 2) return
    const zone = zoneLibre.current
    return () => zone?.blur()
  }, [vu.etape])

  useEffect(() => {
    const racine = section.current
    const plateau = scene.current
    if (!racine || !plateau) return
    const textes = [...racine.querySelectorAll<HTMLElement>("[data-mode]")]
    const contenus = [...racine.querySelectorAll<HTMLElement>("[data-contenu]")]
    const pieces = plateau.querySelectorAll<HTMLElement>("[data-bouge]")
    const disques = plateau.querySelectorAll<HTMLElement>(`.${s.disque}`)
    const calme = moinsDeMouvement()

    let ecran = window.innerHeight
    // De 0 (le texte est encore sous la scene) a 1 (il est arrive a sa place).
    // Avec moins d'animations, la scene change d'un coup, a mi-chemin.
    const avance = (texte: HTMLElement) => {
      const v = borne((ecran * 0.56 - texte.getBoundingClientRect().top) / (ecran * 0.46))
      return calme ? Math.round(v) : v
    }

    let image = 0
    let pose = ""
    const suivre = () => {
      image = 0
      // Toutes les mesures d'abord : apres une ecriture, chacune forcerait un calcul de plus.
      const { top, bottom } = racine.getBoundingClientRect()
      if (bottom < 0 || top > ecran) return setVu(v => (v.etape === 2 ? { ...v, etape: 0 } : v))
      const lu = textes[0].getBoundingClientRect().top / ecran
      const ouvre = avance(textes[1])
      const separe = avance(textes[2])
      if (pose !== `${ouvre} ${separe}`) {
        pose = `${ouvre} ${separe}`
        for (const { style } of pieces) {
          style.setProperty("--ouvre", ouvre.toFixed(4))
          style.setProperty("--separe", separe.toFixed(4))
        }
      }
      if (!calme) for (const { style } of disques) style.rotate = `${(-top / ecran / 2).toFixed(4)}turn`
      // Les joueurs entrent pendant que le premier texte arrive, puis la manche avance.
      const manche = borne((0.02 - lu) / 0.3)
      const suite = {
        etape: separe > 0.9 ? 3 : ouvre > 0.9 && separe < 0.1 ? 2 : ouvre < 0.1 ? 1 : 0,
        arrives: 1 + Math.round(3 * borne((0.6 - lu) / 0.4)),
        manche: manche > 0 && separe === 0,
        reste: 12 - Math.round(manche * 8),
        recues: manche < 0.5 ? 1 : 2,
      }
      setVu(v => ((Object.keys(suite) as (keyof typeof suite)[]).every(k => v[k] === suite[k]) ? v : suite))
    }
    const demander = () => { if (!image) image = requestAnimationFrame(suivre) }

    const mesurer = () => {
      const style = getComputedStyle(racine)
      // --petit = 100svh : contrairement a innerHeight, ne bouge pas quand la
      // barre de Safari se replie, sinon la scene sauterait d'un cran. Sans
      // @property, elle reste ecrite « 100svh ».
      const petit = style.getPropertyValue("--petit")
      ecran = petit.endsWith("px") ? parseFloat(petit) : window.innerHeight
      // Au telephone le texte est colle au-dessus de la scene : le plus long doit tenir.
      const colle = getComputedStyle(contenus[0].parentElement!).position === "sticky"
      const besoin = colle ? Math.max(...contenus.map(c => c.offsetHeight)) + 40 : 0
      racine.style.setProperty("--besoin", `${besoin}px`)
      demander()
    }

    // Les contenus (pas la section) : leur taille ne depend pas de --besoin.
    const tailles = new ResizeObserver(mesurer)
    contenus.forEach(c => tailles.observe(c))
    mesurer()
    window.addEventListener("scroll", demander, { passive: true })
    window.addEventListener("resize", mesurer)
    return () => {
      tailles.disconnect()
      window.removeEventListener("scroll", demander)
      window.removeEventListener("resize", mesurer)
      if (image) cancelAnimationFrame(image)
    }
  }, [])

  const auDoigt = (e: PointerEvent<HTMLDivElement>) => {
    const zone = (e.target as HTMLElement).closest<HTMLElement>("[data-zone]")
    if (!zone || e.button !== 0) return
    // Le doigt qui glisse un peu hors de sa zone n'a pas lache.
    zone.setPointerCapture?.(e.pointerId)
    poser(e.pointerId, Number(zone.dataset.zone))
  }
  // Au clavier, la zone vient apres le dernier texte : la page y remonte.
  const auFocus = (e: FocusEvent) => {
    // Sans relatedTarget, c'est l'onglet qui revient devant : surtout ne pas bouger.
    if (vu.etape !== 2 && e.relatedTarget) amener()
  }
  const amener = () => section.current?.querySelectorAll("[data-mode]")[1].scrollIntoView()
  const poserSansDoigt = () => {
    if (vu.etape === 2) poser("clavier", ZONE_LIBRE)
    else amener()
  }
  const auClavier = (e: KeyboardEvent) => {
    if (e.key !== " " && e.key !== "Enter") return
    e.preventDefault()
    if (e.type === "keyup") lever("clavier")
    else if (!e.repeat) poserSansDoigt()
  }
  // Un lecteur d'ecran clique sans doigt ni touche tenue : un clic pose, le suivant lache.
  const auClic = (e: MouseEvent) => {
    if (e.detail > 0) return
    if (tenues.includes(ZONE_LIBRE)) lever("clavier")
    else poserSansDoigt()
  }

  const [, { lien: lienUnTel }] = modes
  const consigne = consigneDe(essai)
  const verdict = verdictDe(essai)
  const annonce =
    essai.phase === "reponse" ? `${verdict.titre} ${verdict.detail}` : essai.phase !== "repos" || essai.tropTot ? consigne : ""

  return (
    <section ref={section} id="modes" className={`${s.modes} border-t-2 border-line bg-paper-deep`}>
      <div className={s.titre}>
        <h2>{title}</h2>
        <p>{intro}</p>
      </div>
      <div className={s.textes}>
        {modes.map(m => (
          <article key={m.key} data-mode={m.key} className={s.mode}>
            <div className={s.texte}>
              <div data-contenu>
                <h3>{m.title}</h3>
                <p>{m.body}</p>
                <p className={s.combien}>{m.max}</p>
                <Link href={m.lien.href} className={`${s.lien} ${m.lien.tactile ? s.tactile : ""}`}>{m.lien.texte}</Link>
              </div>
            </div>
          </article>
        ))}
      </div>

      <div className={s.cadre}>
        <div
          ref={scene}
          className={s.scene}
          data-etape={vu.etape}
          data-joue={vu.manche || lance}
          data-phase={essai.phase}
          data-tenues={tenues.join(" ")}
          data-nosnippet
        >
          <div className={s.monde}>
            <div data-bouge className={s.salon} aria-hidden>
              <div className={s.tele}>
                <div className={s.teleEcran}>
                  <div className={s.avant}>
                    <div className={s.teleBarre}><span>Scannez pour entrer</span><b>{CODE}</b></div>
                    <svg className={s.qr} viewBox="-2 -2 25 25" shapeRendering="crispEdges"><path d={QR} /></svg>
                    <div className={s.arrivees}>
                      {JOUEURS.map((j, i) => <div key={j.nom} data-la={i < vu.arrives}><Avatar i={i} />{j.nom}</div>)}
                    </div>
                  </div>
                  <div className={s.pendant}>
                    <div className={s.teleBarre}><span>Manche 3/10</span><b>{vu.reste} s</b></div>
                    <div className={s.disque} />
                    <div className={s.teleCompte}>
                      <strong>{vu.recues} / 4</strong>
                      <span>réponses reçues</span>
                      {/* Sam, puis Léo : Inès et toi, on vous voit encore repondre. */}
                      <div className={s.recues}>
                        {JOUEURS.map((j, i) => <span key={j.nom} data-la={i === 1 || (i === 2 && vu.recues > 1)}><Avatar i={i} /></span>)}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className={s.fenetre}>
              <div data-bouge className={s.ombre} aria-hidden />
              <div data-bouge className={s.coque} aria-hidden />
              <div data-bouge className={s.ecran}>
                <div className={s.dedans}>
                  <div
                    data-bouge
                    className={s.zones}
                    onPointerDown={auDoigt}
                    onPointerUp={e => lever(e.pointerId)}
                    onPointerCancel={e => lever(e.pointerId, true)}
                    onContextMenu={e => e.preventDefault()}
                  >
                    {JOUEURS.map((j, i) => (
                      <div key={j.nom} data-bouge data-zone={i} className={`${s.zone} ${s[`zone${i}`]}`} style={teinte(i)}>
                        {i === ZONE_LIBRE ? (
                          <>
                            <i data-bouge aria-hidden className={s.fond} />
                            <button
                              ref={zoneLibre}
                              data-bouge
                              type="button"
                              className={s.libre}
                              aria-label="Essayer « Un seul téléphone » : garde appuyé, attends la musique, puis lâche pour répondre"
                              onFocus={auFocus}
                              onKeyDown={auClavier}
                              onKeyUp={auClavier}
                              onClick={auClic}
                              onBlur={() => lever("clavier", true)}
                            >
                              {/* Au-dessus de l'empreinte : dessous, le doigt cacherait les mots. */}
                              <b><Invite phase={essai.phase} /></b>
                              <Fingerprint aria-hidden strokeWidth={1.4} />
                            </button>
                          </>
                        ) : (
                          <span data-bouge aria-hidden className={s.nom}>{j.nom}</span>
                        )}
                      </div>
                    ))}
                    <i aria-hidden className={s.traitV} />
                    <i aria-hidden className={s.traitH} />
                  </div>
                  <div data-bouge className={s.consigne} aria-hidden>{consigne}</div>
                  <div data-bouge className={s.reponse} aria-hidden>
                    <i className={s.ile} />
                    {vu.arrives < JOUEURS.length ? (
                      <div className={s.avant}>
                        <svg className={s.viseur} viewBox="-6 -6 33 33" shapeRendering="crispEdges">
                          <path d={QR} />
                          <path d="M-5 1V-5H1M20-5H26V1M26 20V26H20M1 26H-5V20" />
                        </svg>
                      </div>
                    ) : <Salle arrives={vu.arrives} />}
                    <div className={s.pendant}>
                      <div className={s.reponseBarre}><b>{vu.reste} s</b><span>Manche 3</span></div>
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
                        <button ref={encore} type="button" onClick={() => { rejouer(); zoneLibre.current?.focus({ preventScroll: true }) }}>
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
                <div key={d.peau} data-bouge className={`${s.doigt} ${s[`doigt${i}`]}`}>
                  <svg viewBox="0 0 286 100" preserveAspectRatio="none" stroke={ENCRE} fill="none" strokeLinecap="round">
                    <path d={CONTOUR_DOIGT} transform="translate(9 9)" fill={ENCRE} fillOpacity={0.32} stroke="none" />
                    <path d={CONTOUR_DOIGT} fill={d.peau} strokeWidth={4} />
                    <path d="M226 31C246 26 270 34 271 51 270 68 246 76 226 71 219 60 219 42 226 31Z" fill={d.ongle} strokeWidth={3} />
                    <path d="M140 33C133 44 133 58 140 69M152 36C146 45 146 57 152 66M32 32C26 44 26 58 32 70" strokeWidth={3} strokeOpacity={0.7} />
                  </svg>
                </div>
              ))}
              <div data-bouge className={s.centre}>
                <div className={s.disque} />
                <b>{essai.compte}</b>
              </div>

              {JOUEURS.map((j, i) => (
                <div key={j.nom} data-bouge className={`${s.tel} ${s[`tel${i}`]}`} style={teinte(i)}>
                  <div className={s.telCorps}>
                    <div className={s.telEcran}>
                      <i className={s.ile} />
                      <Salle arrives={vu.arrives} />
                      <div className={`${s.pendant} ${s.jeu}`}>{ECRANS[i]}</div>
                    </div>
                  </div>
                  <span className={s.etiquette}>{j.nom}<small data-bouge>, {j.lieu}</small></span>
                </div>
              ))}
              <div className={s.code}>
                {[...CODE].map((c, i) => <span key={c} data-bouge style={rang(i)}>{c}</span>)}
              </div>
              {["T'as mis quoi\u00a0?", "Du lourd", "Au secours", "Je lance\u00a0!"].map((mot, i) => (
                <div key={mot} className={`${s.bulle} ${s[`bulle${i}`]}`} style={rang(i)}>{mot}</div>
              ))}
            </div>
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
