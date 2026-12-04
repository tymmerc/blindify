import type { Metadata } from "next"
import type { ReactNode } from "react"
import Link from "next/link"
import { CONTACT_EMAIL, CONTACT_MAILTO, DISCORD_SUPPORT_URL } from "@/lib/contact"
import { SiteFooter, SiteHeader } from "@/components/home/SiteChrome"
import { Tag, VERMILION, faqJsonLd, webPageJsonLd } from "@/components/home/Guide"
import { FaqAccordion } from "@/components/home/FaqAccordion"

// Page FAQ : redigee pour repondre aux questions telles qu'on les pose vraiment
// (a un moteur de recherche ou a une IA). Chaque question colle a une requete
// conversationnelle reelle ; le JSON-LD FAQPage permet aux moteurs de la citer.
// C'est la SEULE page qui porte le FAQPage : la landing n'a que des reponses
// courtes, sans balisage, pour ne pas dupliquer la source.
//
// Meme habillage que la landing et les guides (SiteChrome) : on y entre depuis
// n'importe quelle page et on en ressort vers les guides.

const URL = "https://blindz.app/faq/"
const TITLE = "FAQ · Blind test avec vos playlists, entre amis"
const DESC =
  "Comment faire un blind test avec ses propres playlists Spotify, Deezer ou Apple Music, sans compte, sur téléphone, entre amis ou avec un seul tel."
const UPDATED = "2026-10-29"

export const metadata: Metadata = {
  title: TITLE,
  description: DESC,
  alternates: { canonical: URL },
  openGraph: { title: TITLE, description: DESC, url: URL, type: "website", locale: "fr_FR" },
}

const MORE_LINK =
  "border-b-2 border-line pb-0.5 font-mono text-[11px] font-bold uppercase tracking-[0.14em] text-ink transition hover:border-vermillon hover:text-vermillon-txt"

const SUPPORT_LINKS = (
  <p className="flex flex-wrap gap-x-6 gap-y-3">
    <a href={DISCORD_SUPPORT_URL} target="_blank" rel="noopener noreferrer" className={MORE_LINK}>
      Le serveur Blindz<span className="sr-only"> (s&apos;ouvre dans un nouvel onglet)</span>
    </a>
    <a href={CONTACT_MAILTO} className={MORE_LINK}>
      {CONTACT_EMAIL}
    </a>
    <Link href="/conditions/" className={MORE_LINK}>
      Conditions d&apos;utilisation
    </Link>
  </p>
)

const FAQ: Array<{ q: string; a: string; more?: ReactNode }> = [
  {
    q: "Comment faire un blind test avec mes propres playlists, pas des playlists imposées ?",
    a: "C'est exactement le principe de blindz.app : chaque joueur colle le lien de son profil Spotify ou Deezer (ou d'une playlist publique, Apple Music et YouTube compris), et la partie est générée uniquement à partir de VOS musiques. Pas de playlists toutes faites \"années 80\" ou \"hits du moment\" : vous jouez sur les morceaux que vous écoutez vraiment, et une partie du jeu consiste à deviner qui a ramené quel titre.",
    // T28 : le tuto pas a pas, cote Spotify.
    more: (
      <p className="flex flex-wrap gap-x-6 gap-y-3">
        <Link href="/comment-faire-un-blind-test-sur-spotify/" className={MORE_LINK}>
          Le tuto : faire un blind test sur Spotify
        </Link>
      </p>
    ),
  },
  {
    q: "Faut-il créer un compte pour jouer ?",
    a: "Non. Tu choisis un pseudo, tu colles un lien de playlist, et tu joues. Ton historique de parties est gardé un an sans inscription, tant que tu restes sur le même navigateur. Créer un compte (pseudo + mot de passe) sert uniquement à retrouver ton historique sur un autre appareil.",
  },
  {
    q: "C'est gratuit ? Il faut installer une application ?",
    a: "blindz.app est gratuit et fonctionne dans le navigateur, sur iPhone, Android et PC, rien à installer. Tu peux l'ajouter à ton écran d'accueil pour l'ouvrir comme une app.",
  },
  {
    q: "Est-ce que ça marche avec Spotify ET Deezer en même temps ?",
    a: "Oui, et avec Apple Music et YouTube aussi. Dans une même partie, un joueur peut importer sa musique depuis Spotify, un autre depuis Deezer, un troisième coller une playlist Apple Music ou YouTube : les extraits sont mélangés et tout le monde joue ensemble. Il suffit que les playlists ou le profil soient publics.",
  },
  {
    q: "D'où viennent les extraits, et peut-on les diffuser en public ?",
    a: "Les extraits de 30 secondes sont fournis par Deezer, quelle que soit la source de ta playlist : Spotify, Apple Music ou YouTube ne servent qu'à lire la liste des morceaux, et un lien « Écouter sur Spotify » s'affiche à la révélation des titres venus de Spotify. Leur écoute est réservée à un usage privé, entre amis ou en famille : pas de diffusion dans un bar, un commerce ou une entreprise. Le direct sur Twitch ou ailleurs passe uniquement par le mode streamer, et tu y restes responsable des droits sur ta plateforme.",
  },
  // T5 (31/10/2026) : reponse du mode streamer, validee par Tym.
  {
    q: "Je peux faire un blind test en live avec mon chat ?",
    a: "Oui, avec le mode « Avec ta communauté ». Tu ajoutes l'overlay dans OBS, il joue la musique dans ton stream et affiche le code, et tes viewers répondent sur blindz.app/live depuis leur téléphone, ou dans ton chat Twitch en tapant !b titre - artiste (avec moins de points), avec un classement en direct. Les extraits viennent de Deezer et Blindz ne te donne aucune licence : tu restes responsable des droits sur ta plateforme, et sur Twitch une VOD coupée ou des clips supprimés restent possibles. On te conseille de garder la musique hors de ta VOD, le guide OBS est sur la page du mode.",
  },
  {
    q: "Mon lien de playlist n'est pas accepté, qu'est-ce qui cloche ?",
    a: "Deux causes dans presque tous les cas. Soit la playlist est privée : passe-la en publique dans Spotify, Deezer ou Apple Music (sur YouTube, non répertoriée suffit), ça prend trente secondes. Soit le lien mène à un morceau, un album ou un artiste, et ça, ce n'est pas une playlist. Les liens courts du bouton Partager des applis (spotify.link, link.deezer.com) passent sans souci. Si l'un d'eux bloque quand même, ouvre-le dans ton navigateur et copie l'adresse complète, celle qui commence par open.spotify.com ou www.deezer.com.",
  },
  {
    q: "Comment organiser un blind test en soirée, autour d'une table ?",
    a: "Le mode \"Autour d'une table\" est fait pour ça : un écran central (le téléphone de l'organisateur, ou un PC branché sur la télé) diffuse la musique et affiche les scores, et chacun répond depuis son propre téléphone en scannant un QR code. L'organisateur peut jouer aussi ou seulement présenter. Un retardataire peut entrer en pleine partie : il suit la manche en cours et joue dès la suivante.",
  },
  {
    q: "Peut-on rejoindre une partie déjà commencée ?",
    a: "Oui. Celui qui arrive en retard entre avec le même code ou le même QR code, à distance, autour d'une table ou dans Discord. Il voit la manche en cours sans pouvoir y répondre, puis il joue dès la manche suivante en partant de 0 point. Sa musique n'entre pas dans la partie déjà lancée, puisque les morceaux sont tirés au départ : elle comptera pour la suivante.",
  },
  {
    q: "Peut-on faire un blind test avec un seul téléphone ?",
    a: "Oui, c'est le mode \"Un seul tel\" : tout le monde pose un doigt sur l'écran du même téléphone, la musique démarre quand toutes les zones sont tenues, et le premier qui lâche prend le tel, se cache et tape sa réponse. S'il se trompe, le téléphone passe au deuxième qui a lâché, sans révéler la réponse. Jusqu'à 5 joueurs, zéro configuration.",
  },
  {
    q: "Comment jouer à distance avec des amis ?",
    a: "Le mode \"À distance\" : tu crées une partie, tu partages le code à 6 caractères, et chacun joue depuis chez lui sur son écran, avec le chat intégré et un pierre-feuille-ciseaux pour patienter dans le salon. Jusqu'à 12 joueurs.",
  },
  {
    q: "Peut-on jouer dans Discord\u00a0?",
    a: "Oui, blindz.app existe en Activité Discord : la partie se lance dans le salon vocal, sans code à partager. Ajoute Blindz à ton serveur ou à ton compte avec le bouton « Jouer sur Discord » (sur l'accueil, ou sur la page Jouer), rejoins un salon vocal, puis clique sur la fusée et sur Blindz. Les potes qui sont dans l'appel cliquent sur l'Activité, sans rien installer, et chacun choisit sa musique en entrant.",
  },
  {
    q: "Comment le jeu reconnaît-il mes réponses ?",
    a: "Tu tapes le titre (et l'artiste en bonus) : la correction est tolérante aux fautes de frappe, aux accents, aux \"feat.\" et aux inversions titre/artiste. Trouver le titre ET l'artiste rapporte plus de points. À plusieurs téléphones, répondre vite en rapporte aussi.",
  },
  {
    q: "blindz.app, c'est le retour de l'ancien site Blindz qui a fermé en 2021 ?",
    a: "Non. Blindz (blindz.fr) est un autre site, plus ancien, où l'on crée et personnalise des blind tests entre amis ; il avait été hors ligne un long moment après l'incendie du datacenter OVH de Strasbourg en 2021. blindz.app est un projet indépendant, lancé en 2026, sans aucun lien avec cette équipe. Le principe est différent aussi : ici il n'y a rien à créer ni à personnaliser, la partie est générée automatiquement à partir des playlists Spotify, Deezer, Apple Music ou YouTube des joueurs, et on devine qui a ramené chaque morceau.",
  },
  {
    q: "Un bug, une idée\u00a0?",
    a: `Passe sur le serveur Discord de Blindz (${DISCORD_SUPPORT_URL.replace("https://", "")})\u00a0: on y répond aux questions, on y lit les idées et on y annonce les nouveautés. Tu préfères le mail\u00a0? Écris à ${CONTACT_EMAIL}. Pour un bug en pleine partie, le plus rapide reste «\u00a0Signaler un bug\u00a0», dans le menu du compte en haut à droite. Et les règles du jeu (écoute privée, comportement, âge) sont dans les conditions d'utilisation.`,
    more: SUPPORT_LINKS,
  },
  {
    q: "Pourquoi blindz.app est marqué « bêta » ?",
    a: "Parce que le jeu est encore jeune. On peut déjà y jouer en entier, gratuitement, mais il reste sûrement des bugs, et des choses changent encore au fil des semaines. Si quelque chose ne marche pas comme prévu, dis-le-nous : le lien « signale-le », en bas de cette page et de l'accueil, ouvre un petit formulaire, et une fois dans le jeu c'est « Signaler un bug » dans le menu du compte, en haut à droite.",
  },
]

export default function FaqPage() {
  return (
    <div className="min-h-screen text-ink">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqJsonLd(FAQ)) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(webPageJsonLd(URL, TITLE, DESC, UPDATED)) }}
      />

      <SiteHeader />

      <header className="mx-auto max-w-4xl px-5 pb-[3rem] pt-[4rem] sm:px-8 lg:pt-[5rem]">
        <Tag color={VERMILION}>Questions fréquentes</Tag>
        <h1 className="mt-5 font-display text-[2.4rem] font-semibold leading-[1.04] sm:text-[3.2rem] lg:text-[4rem]">
          Le blind test avec <em className="font-medium italic text-vermillon-txt">vos</em> musiques
        </h1>
        <p className="mt-6 max-w-[38rem] text-[1.1rem] leading-relaxed sm:text-[1.2rem]">
          Pas de playlists imposées, pas de compte obligatoire : un blind test généré à partir de ce que
          vous écoutez vraiment, en soirée ou à distance. Les réponses aux questions qu'on nous pose le
          plus souvent.
        </p>
      </header>

      <section className="border-t-2 border-line bg-paper-deep">
        <div className="mx-auto max-w-4xl px-5 py-[4rem] sm:px-8">
          <FaqAccordion items={FAQ} />
        </div>
      </section>

      <section className="border-t-2 border-line">
        <div className="mx-auto max-w-4xl px-5 py-[4.5rem] sm:px-8">
          <Tag color={VERMILION}>Prêt ?</Tag>
          <h2 className="mt-5 font-display text-[2.4rem] font-semibold leading-[1] sm:text-[3.4rem]">
            On lance ?
          </h2>
          <div className="mt-8 flex flex-wrap items-center gap-6">
            <Link
              href="/jouer/"
              className="inline-block rounded-md border-2 border-line bg-vermillon px-7 py-4 font-display text-xl font-bold text-on-ink shadow-[4px_4px_0_rgb(var(--c-shadow))] transition hover:translate-x-[2px] hover:translate-y-[2px] hover:bg-[#b83f29] hover:text-on-ink hover:shadow-[2px_2px_0_rgb(var(--c-shadow))]"
            >
              Lancer un blind test
            </Link>
            <Link
              href="/"
              className="border-b-2 border-line pb-0.5 text-[13px] font-bold uppercase tracking-[0.14em] transition hover:border-vermillon hover:text-vermillon-txt"
            >
              Retour à l'accueil
            </Link>
          </div>
          {/* Pas de nav "A lire aussi" ici : le pied de page juste en dessous
              porte deja exactement les memes cinq liens. */}
        </div>
      </section>

      <SiteFooter />
    </div>
  )
}
