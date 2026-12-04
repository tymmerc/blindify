import type { Metadata } from "next"
import Link from "next/link"
import { FaqList, GuideShell, Li, Section, Steps, VERMILION, faqJsonLd, webPageJsonLd } from "@/components/home/Guide"

// Guide "blind test en soiree" (couvre aussi l'apero entre potes : une page a
// part aurait dit la meme chose). Chiffres verifies dans le code : manches de
// 10/15/20/30 s (30 par defaut), parties de 5/10/15/20 manches, 12 places par
// salle hote compris, 5 sur un seul telephone (multi-touch iPhone), ecran de
// l'hote maintenu allume (wake lock), retardataires qui entrent en pleine partie et jouent a la manche suivante.

const URL = "https://blindz.app/blind-test-soiree/"
const TITLE = "Organiser un blind test en soirée ou à l'apéro entre potes : écran central, QR code ou un seul téléphone"
const DESC =
  "Un blind test en soirée ou à l'apéro sans rien préparer : un écran au milieu et les téléphones des invités, ou un seul téléphone. Réglages, déroulé, pièges."
const UPDATED = "2026-10-05"

export const metadata: Metadata = {
  title: "Organiser un blind test en soirée ou à l'apéro",
  description: DESC,
  alternates: { canonical: URL },
  openGraph: { title: TITLE, description: DESC, url: URL, type: "article", locale: "fr_FR" },
}

const TABLE_STEPS = [
  {
    t: "L'organisateur crée la salle",
    b: "Sur blindz.app/jouer, pseudo, lien de sa playlist, puis Créer une partie et Autour d'une table. Il choisit s'il joue aussi ou s'il présente seulement (son écran sert alors de scène : musique et scores, mais il ne répond pas).",
  },
  {
    t: "Les invités scannent le QR code",
    b: "Un QR code et un code à 6 caractères s'affichent sur l'écran central. Chacun scanne avec son téléphone, tape un pseudo et colle le lien de sa playlist. Ceux qui n'ont rien à importer jouent quand même, sur les morceaux des autres.",
  },
  {
    t: "On règle et on lance",
    b: "Nombre de manches (5, 10, 15 ou 20) et durée d'un extrait (10, 15, 20 ou 30 secondes, 30 par défaut), directement depuis le salon. Puis Lancer la partie.",
  },
  {
    t: "Chacun répond sur son tel",
    b: "La musique sort de l'écran central. Sur chaque téléphone : titre, artiste, et qui a mis ce morceau (cette dernière question n'apparaît que si au moins deux joueurs ont importé de la musique). À la fin de la manche, tout le monde voit les réponses de tout le monde et le classement.",
  },
]

const FAQ = [
  {
    q: "Quelqu'un arrive en retard, il peut rejoindre ?",
    a: "Oui. S'il scanne le QR code pendant une partie, il suit la manche en cours sur son téléphone et joue dès la suivante, en partant de 0 point. L'organisateur n'a rien à faire.",
  },
  {
    q: "L'écran de l'organisateur s'éteint au bout d'un moment ?",
    a: "Normalement non : blindz.app demande au téléphone de rester allumé tant que la salle est ouverte, et ça marche sur les iPhone récents et sur Android. Pense quand même à le brancher : diffuser de la musique pendant une heure, ça consomme.",
  },
  {
    q: "Combien de temps dure une partie ?",
    a: "Comptez cinq à dix minutes pour dix manches de 20 secondes, le temps des révélations compris.",
  },
  {
    q: "On est plus de 12, on fait comment ?",
    a: "Deux salles, avec deux écrans : une salle a 12 places, l'écran central compris s'il présente seulement. Et quel que soit le nombre, pensez aux manches : chaque manche joue le morceau d'un seul joueur, donc avec 5 manches et 10 joueurs, la moitié de la table ne verra jamais passer sa musique. Nombreux, prenez 15 ou 20 manches.",
  },
]

export default function Page() {
  return (
    <GuideShell
      tag="Guide soirée"
      tagColor={VERMILION}
      title={<>Organiser un blind test en <em className="font-medium italic text-vermillon-txt">soirée</em> ou à l'apéro</>}
      intro="Un écran au milieu et les téléphones des invités, ou un seul téléphone qui passe de main en main. Dans les deux cas il n'y a rien à préparer : chacun ramène sa playlist, la partie se génère toute seule. Voilà comment ça se déroule, et les deux ou trois pièges à éviter."
      updated="5 octobre 2026"
      currentHref="/blind-test-soiree/"
      playMode="event"
      jsonLd={[webPageJsonLd(URL, TITLE, DESC, UPDATED), faqJsonLd(FAQ)]}
    >
      <Section tag="Avant que les gens arrivent" title="Une seule chose à demander à tes invités">
        <p>
          Qu'ils aient une playlist publique sur Spotify, Deezer, Apple Music ou YouTube, ou un profil public. C'est tout. Pas besoin qu'ils
          installent quoi que ce soit ni qu'ils créent un compte, ils scanneront un QR code en arrivant. Si tu veux gagner
          cinq minutes, envoie le message la veille : « ramenez une playlist publique, on fait un blind test avec vos
          musiques ». L'intérêt par rapport à un pack « années 2000 », c'est que les morceaux sont les leurs, et qu'une
          partie du jeu consiste à deviner qui a mis quoi.
        </p>
        <p>
          Les guides pour copier le bon lien : <Link href="/blind-test-spotify/">blind test Spotify</Link> et{" "}
          <Link href="/blind-test-deezer/">côté Deezer</Link>. Apple Music et YouTube passent aussi, et tout se mélange dans la même partie.
        </p>
        <p>
          À l'apéro, quand les gens arrivent au compte-gouttes, lance des parties courtes de 5 manches : ceux qui
          arrivent pendant une partie entrent tout seuls à la fin de celle-ci, et personne n'attend longtemps.
        </p>
        <p>
          Pour une occasion précise, il y a un guide à part : <Link href="/blind-test-anniversaire/">l'anniversaire</Link>,{" "}
          <Link href="/blind-test-evjf-evg/">l'EVJF ou l'EVG</Link>, <Link href="/blind-test-entre-collegues/">entre
          collègues</Link>, et pour <Link href="/blind-test-tv/">brancher la télé</Link>.
        </p>
      </Section>

      <Section tag="Autour d'une table" title="Un écran au milieu, un téléphone par joueur" tone="ink">
        <p>
          Le mode fait pour une soirée. L'écran central, c'est la télé avec un PC branché, un ordinateur posé sur la
          table, ou tout simplement le téléphone de l'organisateur avec une enceinte. Une salle a 12 places, l'écran
          central compris s'il présente seulement.
        </p>
        <Steps light items={TABLE_STEPS} />
      </Section>

      <Section tag="Un seul téléphone" title="Tout le monde pose un doigt" tone="amber">
        <p>
          Pas un téléphone pour chacun ? Ce mode tient sur un seul, jusqu'à 5 joueurs (la plupart des téléphones ne suivent pas
          plus de cinq doigts à la fois). Les règles :
        </p>
        <ul>
          <Li color="var(--line)"><span>Chacun pose un doigt sur sa zone de l'écran. La musique ne démarre que quand toutes les zones sont tenues.</span></Li>
          <Li color="var(--line)"><span>Le premier qui lâche prend le téléphone, se cache des autres, et tape sa réponse.</span></Li>
          <Li color="var(--line)"><span>S'il se plante, on passe au deuxième qui a lâché, sans révéler le titre. Titre et artiste : 3 points, l'un des deux seulement : 1 point. Parties de 5, 10 ou 15 manches.</span></Li>
          <Li color="var(--line)"><span>Ici on joue sur la musique importée sur ce téléphone, ou sur le fonds commun de tout ce que les joueurs de blindz.app ont déjà ramené si rien n'est importé. Pas de « qui a mis quoi » dans ce mode : un seul tel, une seule bibliothèque.</span></Li>
        </ul>
      </Section>

      <Section tag="Les pièges" title="Ce qui gâche une partie, et comment l'éviter" tone="deep">
        <ul>
          <Li><span><strong>Les playlists privées.</strong> Le piège numéro un. « Mon lien ne marche pas » veut presque toujours dire « ma playlist est privée ». Trente secondes dans ton appli de musique pour la passer en publique.</span></Li>
          <Li><span><strong>Le volume du téléphone-scène.</strong> Le haut-parleur d'un téléphone ne suffit pas à dix personnes qui parlent. Une enceinte Bluetooth change la soirée.</span></Li>
          <Li><span><strong>Les manches trop longues.</strong> 30 secondes, c'est bien pour des morceaux obscurs ; pour une table qui connaît ses classiques, 15 secondes rendent le jeu nerveux et drôle. Tu peux changer entre deux parties.</span></Li>
          <Li><span><strong>Les mauvais perdants.</strong> Répondre vite rapporte plus : 1 000 points pour le titre et l'artiste trouvés tout de suite, 500 au dernier moment, la moitié pour l'un des deux, 200 pour le bon « qui a mis quoi » et un bonus quand on enchaîne. Dis-le avant de lancer, ça évite le débat.</span></Li>
        </ul>
      </Section>

      <Section tag="Questions" title="Ce qu'on nous demande sur les soirées">
        <FaqList items={FAQ} />
      </Section>
    </GuideShell>
  )
}
