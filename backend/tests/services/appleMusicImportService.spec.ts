// Import d'une playlist Apple Music : lecture de la page publique, sans appel
// reseau (axios simule, pages enregistrees en fixtures reduites a 3 titres).
jest.mock("axios", () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));
jest.mock("../../src/utils/logger", () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));

import { readFileSync } from "node:fs";
import path from "node:path";
import axios from "axios";
import {
  APPLE_LIMITS,
  AppleMusicImportError,
  applePlaylistUrl,
  clearAppleCache,
  fetchApplePlaylist,
  parseApplePlaylistPage,
} from "../../src/services/appleMusicImportService";
import { fetchAppleTracks, fetchPlaylistTracks, fetchPublicPlaylists, parseProfileLink, parseProfileUrl } from "../../src/services/profileImportService";

const get = axios.get as jest.Mock;
const fixture = (name: string) => readFileSync(path.join(__dirname, "../fixtures/apple", name), "utf8");
const EDITORIALE = fixture("playlist-editoriale.html");
const PARTAGEE = fixture("playlist-partagee.html");

beforeEach(() => {
  get.mockReset();
  clearAppleCache();
});

describe("parseProfileUrl (Apple Music)", () => {
  it.each([
    ["https://music.apple.com/fr/playlist/todays-hits/pl.f4d106fed2bd41149aaacabb233eb5eb", "fr:pl.f4d106fed2bd41149aaacabb233eb5eb"],
    ["https://music.apple.com/us/playlist/pl.u-AbCdEf123456", "us:pl.u-AbCdEf123456"],
    ["https://music.apple.com/fr/playlist/pl.u-AbCdEf123456?l=en", "fr:pl.u-AbCdEf123456"],
    ["https://music.apple.com/gb/playlist/easy-hits/pl.725376c1e6b14915b7e27a919db39c52?l=en-GB#x", "gb:pl.725376c1e6b14915b7e27a919db39c52"],
    ["https://music.apple.com/FR/playlist/nom/pl.u-abc/", "fr:pl.u-abc"],
  ])("playlist : %s", (raw, id) => {
    expect(parseProfileUrl(raw)).toEqual({ provider: "apple", type: "playlist", id });
  });

  it.each([
    "https://music.apple.com/fr/album/sous-influence-single/6803083666",
    "https://music.apple.com/fr/song/sous-influence/6803083669",
    "https://music.apple.com/fr/artist/eddy-de-pretto/1047291141",
    "https://music.apple.com/playlist/todays-hits/pl.f4d106fed2bd41149aaacabb233eb5eb",
    "https://music.apple.com/fra/playlist/x/pl.f4d106fed2bd41149aaacabb233eb5eb",
    "https://music.apple.com/fr/playlist/x/y/pl.abc",
    "https://music.apple.com/fr/playlist/x/pl.abc%2F..%2F..",
    "https://music.apple.com/fr/playlist/x/pl.abc-def",
    "https://music.apple.com/fr/playlist/x/pl.",
    "https://music.apple.com.evil.com/fr/playlist/x/pl.abc",
    "https://music.apple.com@evil.com/fr/playlist/x/pl.abc",
    "https://evil.com@music.apple.com/fr/playlist/x/pl.abc",
    "https://music.apple.com:8443/fr/playlist/x/pl.abc",
    "https://itunes.apple.com/fr/playlist/x/pl.abc",
    "https://evil.com/fr/playlist/x/pl.abc?u=music.apple.com",
    "javascript://music.apple.com/fr/playlist/x/pl.abc",
  ])("refuse : %s", raw => {
    expect(parseProfileUrl(raw)).toBeNull();
  });

  it("l'adresse gardee pour la carte est reconstruite : sans le nom ni ?l=", async () => {
    const link = await parseProfileLink("  https://music.apple.com/fr/playlist/tubes/pl.u-AbCdEf123456?l=en  ");
    expect(link).toEqual({
      parsed: { provider: "apple", type: "playlist", id: "fr:pl.u-AbCdEf123456" },
      url: "https://music.apple.com/fr/playlist/pl.u-AbCdEf123456",
    });
  });

  it("applePlaylistUrl refuse une reference mal formee", () => {
    expect(applePlaylistUrl("fr:pl.abc")).toBe("https://music.apple.com/fr/playlist/pl.abc");
    for (const bad of ["fr:pl.abc/../x", "evil.com:pl.abc", "fr:pl.abc?x=1", "pl.abc", "fr:album/1"]) {
      expect(applePlaylistUrl(bad)).toBeNull();
    }
  });
});

describe("parseApplePlaylistPage", () => {
  it("playlist editoriale : titres, artistes, durees, pochettes depuis serialized-server-data", () => {
    const page = parseApplePlaylistPage(EDITORIALE);
    expect(page).toMatchObject({ name: "Tubes du moment", trackCount: 3 });
    expect(page?.tracks).toHaveLength(3);
    expect(page?.tracks[1]).toEqual({
      appleId: "6766440193",
      title: "des fleurs",
      artist: "Tove Lo & Stromae",
      album: "ESTRUS",
      cover: expect.stringMatching(/^https:\/\/is1-ssl\.mzstatic\.com\/.+\/300x300bb\.jpg$/),
      durationMs: 172545,
    });
  });

  it("playlist partagee par un joueur (pl.u-) : pas de ld+json, serialized-server-data suffit", () => {
    expect(PARTAGEE).not.toContain("application/ld+json");
    const page = parseApplePlaylistPage(PARTAGEE);
    expect(page).toMatchObject({ name: "Playlist de test", cover: null, trackCount: 3 });
    expect(page?.tracks.map(t => t.artist).every(Boolean)).toBe(true);
    expect(page?.tracks[0]).toMatchObject({ appleId: "1492263128", title: "California", artist: "Joni Mitchell", durationMs: 231033 });
  });

  it("secours : sans serialized-server-data, le ld+json (titres et durees, sans artiste)", () => {
    const sansServeur = EDITORIALE.replace(/<script type="application\/json" id="serialized-server-data">[\s\S]*?<\/script>/, "");
    const page = parseApplePlaylistPage(sansServeur);
    expect(page?.name).toBe("Tubes du moment");
    expect(page?.tracks[0]).toEqual({ appleId: "6803083669", title: "sous influence", artist: "", album: null, cover: null, durationMs: 186_000 });
  });

  it.each([
    ["page sans aucun des deux scripts", "<html><body>Rien ici</body></html>"],
    ["JSON casse", '<script id="serialized-server-data" type="application/json">{"data": [</script>'],
    ["structure inconnue", '<script id="serialized-server-data" type="application/json">{"autre": 1}</script>'],
    ["ld+json d'un autre type", '<script type="application/ld+json">{"@type":"MusicAlbum","track":[{"name":"x","url":"https://music.apple.com/fr/song/x/1"}]}</script>'],
  ])("rien de lisible (%s) : null", (_label, html) => {
    expect(parseApplePlaylistPage(html)).toBeNull();
  });

  it.each(["</script >", "</SCRIPT>", "</script\n>"])("balise de fin tolerante : %s", end => {
    const json = JSON.stringify({ data: [{ data: { sections: [{ items: [{ id: "track-lockup - pl.x - 42", title: "Titre", artistName: "Artiste", duration: 1000 }] }] } }] });
    const page = parseApplePlaylistPage(`<SCRIPT id="serialized-server-data" type="application/json">${json}${end}<p>suite</p>`);
    expect(page?.tracks).toEqual([expect.objectContaining({ appleId: "42", title: "Titre", artist: "Artiste" })]);
  });

  it("nettoie et tronque titre et artiste", () => {
    const html = `<script id="serialized-server-data">${JSON.stringify({ data: [{ data: { sections: [{ items: [
      { id: "track-lockup - pl.x - 42", title: `  Un\u0000titre\n  long ${"a".repeat(300)}`, artistName: " Artiste\t ", duration: 1000 },
      { id: "track-lockup - pl.x - 43", title: "Sans artiste", artistName: "", duration: 1000 },
      { id: "track-lockup - pl.x - pas-un-id", title: "Id bizarre", artistName: "A" },
    ] }] } }] })}</script>`;
    const page = parseApplePlaylistPage(html);
    expect(page?.tracks).toHaveLength(1);
    expect(page?.tracks[0].title.startsWith("Un titre long a")).toBe(true);
    expect(page?.tracks[0].title.length).toBe(200);
    expect(page?.tracks[0].artist).toBe("Artiste");
  });
});

describe("fetchApplePlaylist", () => {
  it("appelle l'adresse reconstruite sur l'hote fixe, avec delai, taille plafonnee et redirections gardees", async () => {
    get.mockResolvedValueOnce({ data: PARTAGEE });
    await fetchApplePlaylist("fr:pl.u-TestFixture123");
    const [url, options] = get.mock.calls[0];
    expect(url).toBe("https://music.apple.com/fr/playlist/pl.u-TestFixture123");
    expect(options).toMatchObject({ timeout: 10_000, maxContentLength: APPLE_LIMITS.maxPageBytes, maxRedirects: 3 });
    expect(options.headers["User-Agent"]).toMatch(/Mozilla/);
    // La redirection vers l'adresse avec le nom passe ; ailleurs, non.
    expect(() => options.beforeRedirect({ protocol: "https:", hostname: "music.apple.com" })).not.toThrow();
    expect(() => options.beforeRedirect({ protocol: "https:", hostname: "evil.com" })).toThrow();
    expect(() => options.beforeRedirect({ protocol: "http:", hostname: "music.apple.com" })).toThrow();
    expect(() => options.beforeRedirect({ protocol: "https:", hostname: "music.apple.com.evil.com" })).toThrow();
  });

  it("reference mal formee : aucun appel", async () => {
    await expect(fetchApplePlaylist("fr:pl.abc/../../x")).rejects.toMatchObject({ code: "apple_unreadable" });
    expect(get).not.toHaveBeenCalled();
  });

  it("page sans morceaux (privee, ou page qui a change) : message clair au joueur", async () => {
    get.mockResolvedValueOnce({ data: "<html><body>Page introuvable</body></html>" });
    const err = await fetchApplePlaylist("fr:pl.u-abc").catch(e => e);
    expect(err).toBeInstanceOf(AppleMusicImportError);
    expect(err).toMatchObject({ code: "apple_unreadable", status: 422 });
    expect(err.message).toBe("On n'arrive pas à lire cette playlist Apple Music. Vérifie qu'elle est partagée publiquement.");
  });

  it("404 d'Apple : illisible ; delai ou 503 : Apple ne repond pas ; page trop grosse : illisible", async () => {
    get.mockRejectedValueOnce({ isAxiosError: true, response: { status: 404 } });
    await expect(fetchApplePlaylist("fr:pl.u-a")).rejects.toMatchObject({ code: "apple_unreadable" });
    get.mockRejectedValueOnce({ isAxiosError: true, code: "ECONNABORTED" });
    await expect(fetchApplePlaylist("fr:pl.u-b")).rejects.toMatchObject({ code: "apple_unavailable", status: 503 });
    get.mockRejectedValueOnce({ isAxiosError: true, response: { status: 503 } });
    await expect(fetchApplePlaylist("fr:pl.u-c")).rejects.toMatchObject({ code: "apple_unavailable" });
    get.mockRejectedValueOnce({ isAxiosError: true, message: "maxContentLength size of 4194304 exceeded" });
    await expect(fetchApplePlaylist("fr:pl.u-d")).rejects.toMatchObject({ code: "apple_unreadable" });
    get.mockRejectedValueOnce({ isAxiosError: true, message: "apple_redirect_refused" });
    await expect(fetchApplePlaylist("fr:pl.u-e")).rejects.toMatchObject({ code: "apple_unreadable" });
  });

  it("la page lue sert aussi a l'import qui suit (cache)", async () => {
    get.mockResolvedValueOnce({ data: EDITORIALE });
    const [info] = await fetchPublicPlaylists({ provider: "apple", type: "playlist", id: "fr:pl.f4d106fed2bd41149aaacabb233eb5eb" });
    expect(info).toEqual({ id: "fr:pl.f4d106fed2bd41149aaacabb233eb5eb", name: "Tubes du moment", trackCount: 3, cover: expect.any(String) });
    const tracks = await fetchPlaylistTracks("apple", "fr:pl.f4d106fed2bd41149aaacabb233eb5eb");
    expect(get).toHaveBeenCalledTimes(1);
    expect(tracks[0]).toEqual({
      title: "sous influence",
      artist: "Eddy de Pretto",
      album: "sous influence - Single",
      cover: expect.any(String),
      externalId: "6803083669",
      provider: "apple",
      durationMs: 186908,
    });
  });
});

describe("fetchAppleTracks", () => {
  it("coupe a la limite ; complet seulement si la page montre tous les titres annonces", async () => {
    get.mockResolvedValueOnce({ data: EDITORIALE });
    const cut = await fetchAppleTracks("fr:pl.f4d106fed2bd41149aaacabb233eb5eb", 2);
    expect(cut.tracks).toHaveLength(2);
    expect(cut.complete).toBe(true);

    get.mockResolvedValueOnce({ data: PARTAGEE.replace('"trackCount": 3', '"trackCount": 900') });
    const partial = await fetchAppleTracks("fr:pl.u-TestFixture123");
    expect(partial.tracks).toHaveLength(3);
    expect(partial.complete).toBe(false);
  });
});
