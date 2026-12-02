"use client"

import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ProfileImportBlock } from "@/components/import/ProfileImportBlock"
import { SurfaceCard } from "@/components/ui/SurfaceCard"
import { Button } from "@/components/ui/button"

// Le 02/12, ici, un lien collé puis « Chercher » ne faisait que lister la
// playlist : l'import attendait un second bouton, affiché sous le tutoriel donc
// hors de l'écran sur téléphone. Les joueurs recliquaient jusqu'au 429 et la
// carte restait à 0 titre. Désormais le même bloc que dans les salons : un clic
// importe tout, l'état et les erreurs s'affichent sous le champ.
export default function ImportPage() {
  const router = useRouter()
  const [imported, setImported] = useState(false)

  return (
    <div className="min-h-screen text-ink">
      <div className="ma-container pb-16 pt-10">
        <div className="flex flex-col gap-6 border-b border-[var(--ma-border)] pb-10 md:flex-row md:items-center md:justify-between">
          <div className="flex flex-1 flex-col gap-3 md:flex-row md:items-center md:gap-4">
            <Link
              href="/modes"
              className="inline-flex w-fit items-center gap-2 rounded-full border-[1.5px] border-line px-4 py-2 text-[11px] font-bold uppercase tracking-[0.14em] text-ink transition hover:bg-ink-block hover:text-on-ink"
            >
              &larr; Retour
            </Link>
            <div className="space-y-1">
              <h1 className="font-display text-3xl font-semibold sm:text-4xl">Importe ta <em className="font-medium italic text-terra-txt">musique</em></h1>
              <p className="text-[15px] text-ink-2">Colle ton lien Spotify, Deezer, YouTube ou Apple Music pour récupérer tes titres.</p>
            </div>
          </div>
        </div>

        <div className="mt-8 space-y-6">
          <SurfaceCard className="space-y-4">
            <h2 className="font-display text-xl font-semibold">Lien de profil ou de playlist</h2>
            <ProfileImportBlock hideHeader onImported={() => setImported(true)} />
            {imported ? (
              <Button variant="default" onClick={() => router.push("/solo?source=library&count=10")} className="px-4 py-2 text-sm">
                Jouer avec ma musique
              </Button>
            ) : null}
          </SurfaceCard>

          {/* ─── Tutoriels : ou trouver le lien ─── */}
          <SurfaceCard className="space-y-4">
            <div className="space-y-1">
              <h2 className="font-display text-xl font-semibold">Où trouver ton lien</h2>
              <p className="text-sm text-ink-2">Deux minutes, sur ordi ou sur téléphone. Ton profil (ou tes playlists) doit être <strong>public</strong>.</p>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              {/* Spotify */}
              <div className="rounded-md border-[1.5px] border-[rgb(var(--c-line)/.25)] bg-well p-4">
                <div className="mb-2 flex items-center gap-2">
                  <span className="rounded-full border-[1.5px] border-line bg-sage px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-on-accent">Spotify</span>
                </div>
                <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-sourd">Sur ordinateur</p>
                <ol className="mb-3 ml-4 list-decimal space-y-1 text-sm text-ink">
                  <li>Ouvre ton profil ou une playlist.</li>
                  <li>Clic sur les <strong>···</strong> → <strong>Partager</strong> → <strong>Copier le lien</strong>.</li>
                  <li>Colle-le dans le champ ci-dessus.</li>
                </ol>
                <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-sourd">Sur téléphone</p>
                <ol className="ml-4 list-decimal space-y-1 text-sm text-ink">
                  <li>Ouvre le profil/la playlist dans l'app.</li>
                  <li>Touche <strong>···</strong> (en haut à droite) → <strong>Partager</strong> → <strong>Copier le lien</strong>.</li>
                </ol>
              </div>

              {/* Deezer */}
              <div className="rounded-md border-[1.5px] border-[rgb(var(--c-line)/.25)] bg-well p-4">
                <div className="mb-2 flex items-center gap-2">
                  <span className="rounded-full border-[1.5px] border-line bg-terra px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-on-ink">Deezer</span>
                </div>
                <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-sourd">Sur ordinateur</p>
                <ol className="mb-3 ml-4 list-decimal space-y-1 text-sm text-ink">
                  <li>Ouvre ton profil ou une playlist.</li>
                  <li>Clic sur les <strong>···</strong> → <strong>Partager</strong> → <strong>Copier le lien</strong>.</li>
                  <li>Colle-le dans le champ ci-dessus.</li>
                </ol>
                <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-sourd">Sur téléphone</p>
                <ol className="ml-4 list-decimal space-y-1 text-sm text-ink">
                  <li>Ouvre dans l'app Deezer.</li>
                  <li>Touche <strong>···</strong> → <strong>Partager</strong> → <strong>Copier le lien</strong>.</li>
                </ol>
              </div>
            </div>

            <p className="text-xs italic text-sourd">
              Astuce : un lien de <strong>profil</strong> récupère toutes tes playlists publiques d'un coup. Un lien de <strong>playlist</strong> n'en prend qu'une.
            </p>
          </SurfaceCard>
        </div>
      </div>
    </div>
  )
}
