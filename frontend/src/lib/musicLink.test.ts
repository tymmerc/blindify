// Reconnaissance d'un lien de musique a la saisie, avant l'envoi : les memes
// formes que le serveur (backend/src/services/profileImportService.ts,
// parseProfileUrl), plus les liens courts des applis, que le serveur ouvre
// lui-meme (backend/src/services/shortLinkResolver.ts).
import { describe, expect, it } from "vitest"
import { isSpotifyOwnPlaylist, noPlaylistText, recognizeMusicLink, SPOTIFY_OWN_PLAYLIST_TEXT } from "@/lib/musicLink"

describe("recognizeMusicLink", () => {
  it.each([
    ["https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M", { provider: "spotify", type: "playlist" }],
    ["https://open.spotify.com/intl-fr/playlist/37i9dQZF1DXcBWIGoYBM5M?si=abc", { provider: "spotify", type: "playlist" }],
    ["https://open.spotify.com/user/tymmerc", { provider: "spotify", type: "user" }],
    ["https://www.deezer.com/fr/playlist/1313621735", { provider: "deezer", type: "playlist" }],
    ["https://www.deezer.com/profile/5129203982", { provider: "deezer", type: "user" }],
    ["deezer.com/en/profile/5129203982", { provider: "deezer", type: "user" }],
    ["  https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M  ", { provider: "spotify", type: "playlist" }],
  ])("%s", (raw, expected) => {
    expect(recognizeMusicLink(raw)).toMatchObject({ kind: "ok", ...expected })
  })

  it("rend une adresse que le serveur accepte : https ajoute, segment intl-xx de Spotify retire", () => {
    expect(recognizeMusicLink("deezer.com/en/profile/5129203982")).toMatchObject({ url: "https://deezer.com/en/profile/5129203982" })
    expect(recognizeMusicLink("https://open.spotify.com/intl-fr/playlist/37i9dQZF1DXcBWIGoYBM5M?si=abc"))
      .toMatchObject({ url: "https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=abc" })
  })

  it.each([
    ["https://link.deezer.com/s/30ZnBD9L4b4a1R5V6NWDu", "deezer", "https://link.deezer.com/s/30ZnBD9L4b4a1R5V6NWDu"],
    ["https://spotify.link/aBcD3fGh1Jb", "spotify", "https://spotify.link/aBcD3fGh1Jb"],
    ["https://spotify.app.link/aBcD3fGh1Jb?_p=1", "spotify", "https://spotify.app.link/aBcD3fGh1Jb?_p=1"],
    ["spotify.link/aBcD3fGh1Jb", "spotify", "https://spotify.link/aBcD3fGh1Jb"],
    ["http://link.deezer.com/s/30ZnBD9L4b4a1R5V6NWDu", "deezer", "https://link.deezer.com/s/30ZnBD9L4b4a1R5V6NWDu"],
  ])("lien court d'appli, accepte et envoye en https : %s", (raw, provider, url) => {
    expect(recognizeMusicLink(raw)).toEqual({ kind: "short", provider, url })
  })

  it.each([
    "https://spotify.link:8443/aBcD3fGh1Jb",
    "https://moi@link.deezer.com/s/30ZnBD9L4b4a1R5V6NWDu",
    "https://spotify.link.evil.com/aBcD3fGh1Jb",
    "https://deezer.page.link/abcd1234",
  ])("lien court suspect, que le serveur refuserait : %s", raw => {
    expect(recognizeMusicLink(raw)).toEqual({ kind: "unknown" })
  })

  it.each([
    ["https://www.youtube.com/playlist?list=PLZt2YpN30WNWSgtys4Uif2zjXnY29Yj3N", "https://www.youtube.com/playlist?list=PLZt2YpN30WNWSgtys4Uif2zjXnY29Yj3N"],
    ["youtube.com/playlist?list=PLabc_-1&si=partage", "https://www.youtube.com/playlist?list=PLabc_-1"],
    ["https://m.youtube.com/playlist?list=PLabc", "https://www.youtube.com/playlist?list=PLabc"],
    ["https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PLabc&index=3", "https://www.youtube.com/playlist?list=PLabc"],
    ["https://youtu.be/dQw4w9WgXcQ?list=PLabc&si=x", "https://www.youtube.com/playlist?list=PLabc"],
    ["https://music.youtube.com/playlist?list=OLAK5uy_kXyz&si=y", "https://music.youtube.com/playlist?list=OLAK5uy_kXyz"],
    ["https://music.youtube.com/browse/VLPLabc", "https://music.youtube.com/playlist?list=PLabc"],
    ["https://music.youtube.com/playlist?list=RDCLAK5uy_abc", "https://music.youtube.com/playlist?list=RDCLAK5uy_abc"],
  ])("playlist YouTube : %s", (raw, url) => {
    expect(recognizeMusicLink(raw)).toEqual({ kind: "ok", provider: "youtube", type: "playlist", url })
  })

  it.each([
    ["https://www.youtube.com/watch?v=dQw4w9WgXcQ", "video"],
    ["https://youtu.be/dQw4w9WgXcQ?si=x", "video"],
    ["https://www.youtube.com/shorts/abc", "video"],
    ["https://www.youtube.com/watch?v=abc&list=RDabc", "mix"],
    ["https://music.youtube.com/playlist?list=LM", "private"],
    ["https://www.youtube.com/playlist?list=WL", "private"],
    ["https://www.youtube.com/playlist?list=LL", "private"],
  ])("lien YouTube refuse tout de suite, avec la raison : %s", (raw, reason) => {
    expect(recognizeMusicLink(raw)).toEqual({ kind: "refused", provider: "youtube", reason })
  })

  it.each([
    "https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC",
    "https://www.youtube.com/@orelsan",
    "https://youtube.com.evil.com/playlist?list=PLabc",
    "https://www.youtube.com/playlist?list=<x>",
    "bonjour",
  ])("non reconnu : %s", raw => {
    expect(recognizeMusicLink(raw)).toEqual({ kind: "unknown" })
  })

  it.each([
    ["https://music.apple.com/fr/playlist/todays-hits/pl.f4d106fed2bd41149aaacabb233eb5eb", "https://music.apple.com/fr/playlist/pl.f4d106fed2bd41149aaacabb233eb5eb"],
    ["https://music.apple.com/us/playlist/pl.u-aZb016ru1zvKGNx", "https://music.apple.com/us/playlist/pl.u-aZb016ru1zvKGNx"],
    ["music.apple.com/fr/playlist/nom/pl.u-aZb016ru1zvKGNx?l=en", "https://music.apple.com/fr/playlist/pl.u-aZb016ru1zvKGNx"],
    ["http://music.apple.com/GB/playlist/easy-hits/pl.725376c1e6b14915b7e27a919db39c52/", "https://music.apple.com/gb/playlist/pl.725376c1e6b14915b7e27a919db39c52"],
  ])("playlist Apple Music, adresse reconstruite : %s", (raw, url) => {
    expect(recognizeMusicLink(raw)).toEqual({ kind: "ok", provider: "apple", type: "playlist", url })
  })

  it.each([
    "https://music.apple.com/fr/album/sous-influence-single/6803083666",
    "https://music.apple.com/fr/song/sous-influence/6803083669",
    "https://music.apple.com/fr/artist/eddy-de-pretto/1047291141",
  ])("lien Apple Music qui n'est pas une playlist, refuse avec la raison : %s", raw => {
    expect(recognizeMusicLink(raw)).toEqual({ kind: "refused", provider: "apple", reason: "not_playlist" })
  })

  it.each([
    "https://music.apple.com.evil.com/fr/playlist/x/pl.abc",
    "https://music.apple.com@evil.com/fr/playlist/x/pl.abc",
    "https://evil.com@music.apple.com/fr/playlist/x/pl.abc",
    "https://music.apple.com:8443/fr/playlist/x/pl.abc",
    "https://music.apple.com/fr/playlist/x/pl.abc-def",
    "https://music.apple.com/playlist/x/pl.abc",
    "https://itunes.apple.com/fr/playlist/x/pl.abc",
  ])("lien Apple Music suspect ou mal forme, non reconnu : %s", raw => {
    expect(recognizeMusicLink(raw)).toEqual({ kind: "unknown" })
  })

  it("vide : rien a dire", () => {
    expect(recognizeMusicLink("   ")).toEqual({ kind: "empty" })
  })
})

describe("playlists faites par Spotify (id en 37i9dQZF1, fermees aux applis)", () => {
  it.each([
    "https://open.spotify.com/playlist/37i9dQZF1DX0QqahDuqmRY",
    "https://open.spotify.com/intl-fr/playlist/37i9dQZF1EpsT1zA5JWKyo?si=abc",
    "open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M",
  ])("reconnue : %s", raw => {
    expect(isSpotifyOwnPlaylist(raw)).toBe(true)
  })

  it.each([
    "https://open.spotify.com/playlist/4rOoJ6Egrf8K2IrywzwOMk",
    "https://open.spotify.com/user/37i9dQZF1",
    "https://spotify.link/aBcD3fGh1Jb",
    "https://www.deezer.com/fr/playlist/1313621735",
    "bonjour",
    "",
  ])("pas concernee : %s", raw => {
    expect(isSpotifyOwnPlaylist(raw)).toBe(false)
  })

  it("noPlaylistText : le message juste pour elles, le message habituel sinon", () => {
    expect(noPlaylistText("https://open.spotify.com/playlist/37i9dQZF1DX0QqahDuqmRY", "habituel")).toBe(SPOTIFY_OWN_PLAYLIST_TEXT)
    expect(noPlaylistText("https://open.spotify.com/playlist/4rOoJ6Egrf8K2IrywzwOMk", "habituel")).toBe("habituel")
  })

  it("le message propose aussi un lien Deezer ou Apple Music", () => {
    expect(SPOTIFY_OWN_PLAYLIST_TEXT).toMatch(/colle un lien Deezer ou Apple Music\.$/)
  })
})
