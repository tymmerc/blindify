import type { Metadata } from "next"
import Link from "next/link"
import { FaqList, GuideShell, Li, Section, Steps, faqJsonLd, webPageJsonLd } from "@/components/home/Guide"
import { buildSoloGamePath } from "@/lib/soloSetup"

// Guide "blind test de Noel" (T60, 14/12/2026). Verifie dans le code :
// - importer un lien en fait la seule carte cochee du joueur (linksController,
//   T37) ; en mode event, chaque participant joue sa carte cochee, d'ou le
//   conseil aux invites qui ont deja joue avec une autre playlist ;
// - "qui a mis quoi" a partir de deux importeurs, 12 places ecran compris,
//   5 sur un seul tel qui joue toute la bibliotheque du telephone ;
// - les playlists faites par Spotify (id 37i9dQZF1) sont fermees aux applis
//   (lib/musicLink) : d'ou les playlists Deezer proposees ici.
// Playlists : editoriales Deezer, publiques. Extraits comptes le 14/12/2026 par
// l'API publique Deezer depuis le VPS (meme pays que le backend de prod) :
// titres avec un extrait non vide. La pile de test n'a pas Internet.

const URL = "https://blindz.app/blind-test-noel/"
const TITLE = "Blind test de Noël : le repas ou le réveillon en musique, avec la télé et les téléphones"
const DESC =
  "Un blind test de Noël en 2 minutes : la télé, les téléphones des invités et une playlist de Noël. Gratuit, sans appli, des enfants aux grands-parents."
const UPDATED = "2026-12-14"

export const metadata: Metadata = {
  title: "Blind test de Noël pour le repas ou le réveillon",
  description: DESC,
  alternates: { canonical: URL },
  openGraph: { title: TITLE, description: DESC, url: URL, type: "article", locale: "fr_FR" },
}

const SAGE = "rgb(var(--c-sage))"
const VERMILLON = "rgb(var(--c-vermillon))"

const STEPS = [
  {
    t: "Un écran au milieu",
    b: (
      <>
        La télé avec un ordinateur branché, un ordinateur posé sur la table, ou un téléphone avec une enceinte. Pour la
        télé, <Link href="/blind-test-tv/">le guide de la télé</Link> explique comment faire.
      </>
    ),
  },
  {
    t: "Une playlist de Noël",
    b: "Celle que tu écoutes déjà sur Spotify, Deezer, Apple Music ou YouTube, du moment qu'elle est publique. Pas de playlist sous la main ? Il y en a trois plus bas.",
  },
  {
    t: "Tu crées la partie",
    b: "Sur blindz.app/jouer : un pseudo, le lien de la playlist, puis Créer une partie et Autour d'une table. Un QR code s'affiche sur l'écran.",
  },
  {
    t: "Chacun répond sur son téléphone",
    b: "Les invités scannent le QR code et tapent un pseudo. La musique sort de l'écran du milieu, chacun tape le titre et l'artiste sur son téléphone. Pas d'appli, pas de compte.",
  },
]

const PLAYLISTS = [
  {
    name: "Les hits de Noël",
    url: "https://www.deezer.com/playlist/2474689942",
    about: "Mariah Carey, Wham!, Brenda Lee, Dean Martin, et quelques classiques français. Le choix sûr pour une table qui mélange les âges.",
    playable: 89,
    total: 100,
  },
  {
    name: "Chantons Noël",
    url: "https://www.deezer.com/playlist/2478939344",
    about: "Tino Rossi, Dalida, Johnny et Clara Luciani au milieu des tubes anglais. Pour ceux qui chantent plus fort que la musique.",
    playable: 38,
    total: 50,
  },
  {
    name: "Noël Disney",
    url: "https://www.deezer.com/playlist/9658452842",
    about: "Les chansons Disney en français (La Reine des neiges, Le Roi lion, Les Aristochats) et des chants de Noël de Mickey. Pour une table avec des enfants.",
    playable: 36,
    total: 66,
  },
]

const FAQ = [
  {
    q: "C'est gratuit ?",
    a: "Oui, tout est gratuit, sans pub et sans version payante. Ça se joue dans le navigateur.",
  },
  {
    q: "Il faut installer une appli ?",
    a: "Non. L'écran du milieu ouvre blindz.app dans son navigateur, et les invités scannent le QR code avec l'appareil photo de leur téléphone. Personne n'a besoin de créer un compte.",
  },
  {
    q: "On peut jouer à combien ?",
    a: "Jusqu'à 12 par salle, l'écran du milieu compris. Au-delà, ouvre une deuxième salle sur un deuxième écran, ou mets les gens en binômes. Sur un seul téléphone, c'est 5 joueurs au plus.",
  },
  {
    q: "Les enfants et les grands-parents peuvent jouer ?",
    a: "Oui. Il suffit de savoir taper un titre sur un téléphone, et la correction pardonne les fautes de frappe. Ceux qui n'ont pas de téléphone jouent en binôme avec quelqu'un qui en a un.",
  },
  {
    q: "Ça marche aussi pour le Nouvel An ?",
    a: "Oui, c'est exactement pareil. Pour le 31, change juste de playlist : les tubes de l'année, ceux des années 2000, ou la playlist de chacun.",
  },
]

export default function Page() {
  return (
    <GuideShell
      tag="Guide Noël"
      tagColor={SAGE}
      title={<>Un blind test pour <em className="font-medium italic text-vermillon-txt">Noël</em> et le réveillon</>}
      intro="Le repas est fini et personne n'a envie de ressortir le jeu de société de l'an dernier. Un blind test se lance en deux minutes avec ce qu'il y a dans le salon : la télé ou un ordinateur, le téléphone de chacun, et une playlist de Noël. Ça marche aussi pour le 31."
      updated="14 décembre 2026"
      currentHref="/blind-test-noel/"
      playMode="event"
      heroCta
      jsonLd={[webPageJsonLd(URL, TITLE, DESC, UPDATED), faqJsonLd(FAQ)]}
    >
      <Section tag="En deux minutes" title="Ce qu'il te faut, et comment lancer" tone="ink">
        <Steps light items={STEPS} />
        <p>
          Le déroulé en détail (réglages, retardataires, écran qui reste allumé) est dans le{" "}
          <Link href="/blind-test-soiree/">guide de la soirée</Link>, il ne change pas pour Noël.
        </p>
      </Section>

      <Section tag="Les playlists" title="Ta playlist de Noël, ou une de Deezer">
        <p>
          Sur blindz.app, on joue avec sa propre musique : chacun colle le lien d'une playlist et la partie se fabrique
          avec. Le plus drôle à Noël, c'est de demander à chacun sa petite playlist de Noël quelques jours avant. Dès que
          deux personnes ont ramené de la musique, il faut aussi deviner qui a mis le morceau, et savoir qui a remis
          Mariah Carey pour la troisième année de suite fait partie du jeu.
        </p>
        <p>
          Pas envie de chansons de Noël ? Chacun peut aussi ramener la musique qu'il écoute toute l'année : c'est l'idée
          du <Link href="/blind-test-en-famille/">blind test en famille</Link>, les tubes de la mamie contre le rap du
          petit cousin.
        </p>
        <p>
          Attention aux playlists de Noël faites par Spotify lui-même : Spotify ne laisse pas les applis les lire. Une
          playlist faite par quelqu'un passe sans souci, comme celles de Deezer juste en dessous.
        </p>
        <h3>Trois playlists de Noël prêtes à jouer</h3>
        <p>
          Publiques, faites par l'équipe de Deezer. On a compté le 14 décembre les morceaux qui ont un extrait que
          blindz.app peut jouer : les autres sont mis de côté tout seuls, et il en reste assez pour plusieurs parties.
        </p>
        <div className="divide-y-2 divide-[rgb(var(--c-line)/.18)] border-y-2 border-line">
          {PLAYLISTS.map(p => (
            <div key={p.url} className="py-5">
              <h4 className="font-display text-[1.35rem] font-semibold leading-tight">{p.name}</h4>
              <p className="mt-1 font-mono text-[12px] font-bold uppercase tracking-[0.12em] text-ink-2">
                {p.playable} extraits jouables sur {p.total} titres
              </p>
              <p className="mt-2">{p.about}</p>
              <p className="mt-3 flex flex-wrap gap-x-6 gap-y-2">
                <a href={p.url} target="_blank" rel="noopener noreferrer">
                  Ouvrir sur Deezer<span className="sr-only"> : {p.name} (nouvel onglet)</span>
                </a>
                <Link href={buildSoloGamePath({ url: p.url, count: 10 }) ?? "/solo/"}>
                  Essayer seul, 10 morceaux<span className="sr-only"> de {p.name}</span>
                </Link>
              </p>
              <p className="mt-2 break-all font-mono text-[13px] text-ink-2">
                Lien à coller : <span className="select-all text-ink">{p.url}</span>
              </p>
            </div>
          ))}
        </div>
        <ul>
          <Li color={VERMILLON}><span><strong>À plusieurs :</strong> copie le lien et colle-le sur <Link href="/jouer/?mode=event">blindz.app/jouer</Link> en créant la partie. Les invités n'ont rien à coller, ils jouent sur ces morceaux-là.</span></Li>
          <Li color={VERMILLON}><span><strong>Pour voir avant le jour J :</strong> Essayer seul lance tout de suite une partie de 10 morceaux sur ton téléphone, sans rien créer.</span></Li>
          <Li color={VERMILLON}><span><strong>Un invité a déjà joué sur blindz.app avec une autre playlist ?</strong> Qu'il colle aussi un lien de Noël en arrivant, sinon sa musique habituelle se glisse dans la partie.</span></Li>
        </ul>
      </Section>

      <Section tag="Toute la famille" title="Des enfants aux grands-parents" tone="amber">
        <ul>
          <Li color="var(--line)"><span><strong>Pas un téléphone chacun ?</strong> Mets les gens en binôme, un petit avec un grand, un téléphone pour deux. Ça oblige à se mettre d'accord avant de taper.</span></Li>
          <Li color="var(--line)"><span><strong>Un seul téléphone en tout ?</strong> Le mode un seul tel tient jusqu'à 5 joueurs : chacun pose un doigt sur l'écran, le premier qui lâche prend le téléphone et répond. Il joue toute la musique importée sur ce téléphone, alors prends-en un qui n'a pas servi pour une autre soirée.</span></Li>
          <Li color="var(--line)"><span><strong>Les fautes passent.</strong> La correction tolère les fautes de frappe et les accents oubliés, ce qui aide à huit ans comme à quatre-vingts.</span></Li>
          <Li color="var(--line)"><span><strong>Des parties courtes.</strong> Avec des petits, 5 manches suffisent, et 30 secondes par extrait laissent le temps de taper.</span></Li>
        </ul>
      </Section>

      <Section tag="Questions" title="Les questions avant de lancer">
        <FaqList items={FAQ} />
      </Section>
    </GuideShell>
  )
}
