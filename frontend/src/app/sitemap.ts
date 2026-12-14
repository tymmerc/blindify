import type { MetadataRoute } from "next"

// Export statique : genere /sitemap.xml au build.
export const dynamic = "force-static"

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    // /jouer/ (le wizard) reste hors sitemap : ecran d'app, pas une page de contenu.
    { url: "https://blindz.app/", lastModified: new Date("2026-10-28"), changeFrequency: "weekly", priority: 1 },
    // /modes/ et /solo/ sortis : ecrans d'app ("Chargement..." pour un crawler), pas du contenu.
    { url: "https://blindz.app/faq/", lastModified: new Date("2026-10-29"), changeFrequency: "monthly", priority: 0.8 },
    { url: "https://blindz.app/blind-test-en-ligne-gratuit/", lastModified: new Date("2026-11-16"), changeFrequency: "monthly", priority: 0.8 },
    { url: "https://blindz.app/blind-test-spotify/", lastModified: new Date("2026-11-16"), changeFrequency: "monthly", priority: 0.8 },
    // Tuto (T28) : a cote de la page Spotify, qui ne bouge pas.
    { url: "https://blindz.app/comment-faire-un-blind-test-sur-spotify/", lastModified: new Date("2026-11-16"), changeFrequency: "monthly", priority: 0.7 },
    { url: "https://blindz.app/blind-test-deezer/", lastModified: new Date("2026-09-08"), changeFrequency: "monthly", priority: 0.8 },
    { url: "https://blindz.app/blind-test-soiree/", lastModified: new Date("2026-10-05"), changeFrequency: "monthly", priority: 0.8 },
    // Pages par occasion (05/10/2026). La liste des guides est dans lib/guides ;
    // un test verifie que chacun est ici.
    // Noel (T60) : page de saison, gardee d'une annee sur l'autre.
    { url: "https://blindz.app/blind-test-noel/", lastModified: new Date("2026-12-14"), changeFrequency: "monthly", priority: 0.8 },
    // En famille (T61) : le moment des fetes, vrai toute l'annee.
    { url: "https://blindz.app/blind-test-en-famille/", lastModified: new Date("2026-12-14"), changeFrequency: "monthly", priority: 0.8 },
    { url: "https://blindz.app/blind-test-anniversaire/", lastModified: new Date("2026-10-05"), changeFrequency: "monthly", priority: 0.8 },
    { url: "https://blindz.app/blind-test-evjf-evg/", lastModified: new Date("2026-10-05"), changeFrequency: "monthly", priority: 0.8 },
    { url: "https://blindz.app/blind-test-tv/", lastModified: new Date("2026-10-05"), changeFrequency: "monthly", priority: 0.8 },
    { url: "https://blindz.app/blind-test-entre-collegues/", lastModified: new Date("2026-10-05"), changeFrequency: "monthly", priority: 0.8 },
    { url: "https://blindz.app/comparatif-blind-test/", lastModified: new Date("2026-10-05"), changeFrequency: "monthly", priority: 0.8 },
    { url: "https://blindz.app/confidentialite/", changeFrequency: "yearly", priority: 0.3 },
    { url: "https://blindz.app/mentions-legales/", changeFrequency: "yearly", priority: 0.3 },
    { url: "https://blindz.app/conditions/", changeFrequency: "yearly", priority: 0.3 },
  ]
}
