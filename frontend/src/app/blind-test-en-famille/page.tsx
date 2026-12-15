import type { Metadata } from "next"
import Link from "next/link"
import { FaqList, GuideShell, Li, Section, Steps, faqJsonLd, webPageJsonLd } from "@/components/home/Guide"

// Guide "blind test en famille" (T61, 14/12/2026). Le moment des fetes, pas les
// chansons de Noel (elles sont sur /blind-test-noel/). Verifie dans le code :
// - manches reparties a tour de role entre ceux qui ont ramene de la musique,
//   ecart max 1, jamais deux de suite du meme (roomsController, alternateOwners) ;
// - une seule personne avec de la musique suffit pour lancer ; "qui a ajoute"
//   des 2 importeurs et 3 joueurs (roundOwners), +200, et la revelation dit
//   "Le morceau de" (RoundAnswerScreen) ;
// - 12 places par salle par defaut, ecran du milieu compris ; manches 5 a 20,
//   10 a 30 s ; "On devine" titre et artiste, le titre, l'artiste (T55) ;
// - un retardataire joue des la manche suivante, a 0 point (lateJoiners) ;
// - le jeu n'empeche pas de repondre sur son propre morceau : les regles maison
//   sont presentees comme des regles que la table se donne, pas comme le jeu.

const URL = "https://blindz.app/blind-test-en-famille/"
const TITLE = "Blind test en famille : un jeu pour les fêtes, avec la musique de chacun"
const DESC =
  "Un jeu pour le repas de famille à Noël ou au Nouvel An : chacun met sa musique et on devine aussi qui l'a ajoutée. Gratuit, sans appli, pour tous les âges."
const UPDATED = "2026-12-14"

export const metadata: Metadata = {
  title: "Blind test en famille pour les fêtes",
  description: DESC,
  alternates: { canonical: URL },
  openGraph: { title: TITLE, description: DESC, url: URL, type: "article", locale: "fr_FR" },
}

const AMBRE = "rgb(var(--c-ambre))"
const VERMILLON = "rgb(var(--c-vermillon))"

const STEPS = [
  {
    t: "Un écran que tout le monde voit",
    b: (
      <>
        La télé avec un ordinateur branché, un ordinateur posé sur la table, ou un téléphone avec une enceinte. Pour la
        télé, <Link href="/blind-test-tv/">le guide de la télé</Link> explique comment faire.
      </>
    ),
  },
  {
    t: "Tu crées la partie",
    b: "Sur blindz.app/jouer : un pseudo, le lien de ta playlist, puis Créer une partie, Autour d'une table et Je présente seulement. Un QR code s'affiche sur l'écran.",
  },
  {
    t: "Chacun scanne le QR code",
    b: "Avec l'appareil photo du téléphone, puis un pseudo et le lien de sa playlist s'il en a une. Pas d'appli, pas de compte.",
  },
  {
    t: "La musique sort de l'écran du milieu",
    b: "Chacun tape sa réponse sur son téléphone et choisit qui a mis le morceau. Les fautes de frappe et les accents oubliés passent.",
  },
]

const FAQ = [
  {
    q: "C'est gratuit ?",
    a: "Oui, tout est gratuit, sans pub et sans version payante. Ça se joue dans le navigateur.",
  },
  {
    q: "Il faut des chansons de Noël ?",
    a: "Non. Chacun joue avec la musique qu'il écoute toute l'année, et c'est ce mélange qui fait rire. Si la table en veut quand même, le guide du blind test de Noël propose des playlists toutes prêtes.",
  },
  {
    q: "Il faut un compte ou une appli ?",
    a: "Non. L'écran du milieu ouvre blindz.app dans son navigateur, et chacun scanne le QR code avec l'appareil photo de son téléphone et tape un pseudo.",
  },
  {
    q: "On peut jouer à combien ?",
    a: "Jusqu'à 12 par salle, l'écran du milieu compris. Au-delà, ouvre une deuxième salle sur un deuxième écran, ou fais des équipes avec un téléphone pour deux ou trois.",
  },
  {
    q: "Et en dehors des fêtes ?",
    a: "Ça marche pareil pour un anniversaire, un dimanche chez les grands-parents ou une soirée de vacances. Il faut juste un écran au milieu et la musique de chacun.",
  },
]

export default function Page() {
  return (
    <GuideShell
      tag="Guide famille"
      tagColor={AMBRE}
      title={<>Un blind test <em className="font-medium italic text-vermillon-txt">en famille</em> pour les fêtes</>}
      intro="Noël, le réveillon, le Nouvel An : tout le monde est là, le repas s'étire et les cousins ont le nez dans leur téléphone. Un blind test remet toute la table autour de la même musique, celle de chacun. Pas besoin de chansons de Noël ni d'appli à installer."
      updated="14 décembre 2026"
      currentHref="/blind-test-en-famille/"
      playMode="event"
      heroCta
      jsonLd={[webPageJsonLd(URL, TITLE, DESC, UPDATED), faqJsonLd(FAQ)]}
    >
      <Section tag="Pourquoi ça marche" title="La musique de chacun, sur la même table">
        <p>
          Sur blindz.app, chacun colle le lien de sa playlist en arrivant (Spotify, Deezer, Apple Music ou YouTube) et la
          partie se fabrique avec ce que tout le monde a ramené. Les tubes de la mamie passent entre le rap du petit cousin
          et la variété de tonton. Chacun connaît ses morceaux par cœur et sèche sur ceux des autres.
        </p>
        <p>
          À chaque manche, on devine le titre et l'artiste, puis qui a mis le morceau. À la révélation, l'écran dit à qui
          il était, et c'est souvent là que la table se met à parler : depuis quand papa écoute ça, qui a osé remettre ce
          tube de l'été.
        </p>
        <ul>
          <Li color={VERMILLON}><span><strong>Chacun son tour.</strong> Les manches sont réparties à tour de rôle entre ceux qui ont ramené de la musique, jamais deux fois de suite la même personne. La mamie qui a mis vingt chansons passe autant que le cousin qui en a collé trois cents, à une manche près.</span></Li>
          <Li color={VERMILLON}><span><strong>Pas de playlist ? On joue quand même.</strong> Il suffit qu'une personne ait ramené de la musique pour lancer. La question « qui a mis ce morceau » arrive dès que deux personnes ont la leur et qu'on est au moins trois à jouer.</span></Li>
          <Li color={VERMILLON}><span><strong>Mamie n'a pas Spotify ?</strong> Fais-lui sa playlist avant, avec ses chansons à elle, et colle le lien depuis le téléphone avec lequel elle joue. Ses morceaux comptent à son nom.</span></Li>
          <Li color={VERMILLON}><span><strong>Une playlist publique.</strong> C'est la seule condition. Les playlists faites par Spotify lui-même ne se lisent pas, une playlist faite par quelqu'un passe sans souci.</span></Li>
        </ul>
        <p>
          Et si la table tient à ses chansons de Noël, le <Link href="/blind-test-noel/">guide du blind test de Noël</Link>{" "}
          a trois playlists prêtes à jouer.
        </p>
      </Section>

      <Section tag="En deux minutes" title="Lancer la partie entre le plat et le dessert" tone="ink">
        <Steps light items={STEPS} />
        <p>
          Les grands-parents sans téléphone font équipe avec quelqu'un qui en a un. Un cousin qui arrive en retard scanne
          le QR code et joue dès la manche suivante, en partant de zéro. Le déroulé en détail (réglages, écran qui reste
          allumé) est dans le <Link href="/blind-test-soiree/">guide de la soirée</Link>.
        </p>
      </Section>

      <Section tag="Règles maison" title="Quelques idées pour pimenter la partie" tone="amber">
        <p>Le jeu compte les points tout seul. Ces règles-là, c'est la table qui les décide.</p>
        <ul>
          <Li color="var(--line)"><span><strong>Équipes par génération.</strong> Un téléphone par équipe, avec un pseudo d'équipe : les grands-parents, les parents, les cousins. Chaque équipe colle sa playlist, et « qui a mis ce morceau » devient « quelle génération ». Prévois au moins trois équipes, sinon cette question ne s'affiche pas.</span></Li>
          <Li color="var(--line)"><span><strong>Une manche par personne.</strong> Règle le nombre de manches (5, 10, 15 ou 20) sur le nombre de gens qui ont ramené de la musique. Avec dix playlists et 10 manches, chacun passe une fois, et tout le monde attend la sienne.</span></Li>
          <Li color="var(--line)"><span><strong>Interdit de chanter son propre morceau.</strong> Quand ta chanson passe, tu la reconnais tout de suite. Si tu chantes avant la révélation, tout le monde sait qui l'a mise.</span></Li>
          <Li color="var(--line)"><span><strong>Plus simple pour les petits.</strong> Dans la salle d'attente, l'hôte peut choisir de faire deviner seulement le titre, ou seulement l'artiste, et laisser 30 secondes par extrait.</span></Li>
          <Li color="var(--line)"><span><strong>Le dernier débarrasse.</strong> Le classement s'affiche à la fin de la partie, il n'y a plus qu'à appliquer le gage.</span></Li>
        </ul>
        <p>
          Ça marche aussi toute l'année. Pour un anniversaire, il y a le{" "}
          <Link href="/blind-test-anniversaire/">guide de l'anniversaire</Link>, avec l'idée de la playlist souvenirs.
        </p>
      </Section>

      <Section tag="Questions" title="Les questions avant de lancer">
        <FaqList items={FAQ} />
      </Section>
    </GuideShell>
  )
}
