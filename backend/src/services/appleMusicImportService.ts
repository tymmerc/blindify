/**
 * Import d'une playlist Apple Music.
 *
 * Apple n'ouvre son API qu'aux comptes developpeur payants : on lit la page
 * publique de la playlist (music.apple.com), comme un navigateur. On en tire
 * le titre, l'artiste et la duree de chaque morceau ; le son est ensuite
 * l'extrait Deezer, retrouve comme pour un morceau Spotify (trackResolution).
 *
 * Ou sont les morceaux dans la page (verifie le 02/12/2026) :
 * - `<script id="serialized-server-data">` : JSON, items dont l'id commence par
 *   « track-lockup » avec title, artistName, duration (ms). Present sur les
 *   playlists editoriales (pl.xxx) comme sur celles partagees par un joueur
 *   (pl.u-xxx). Tous les titres y sont : 300 sur 300 pour la plus grosse
 *   playlist essayee (page de 1,7 Mo), 110 sur 110 pour une pl.u-.
 * - `<script type="application/ld+json">` (MusicPlaylist) : seulement sur les
 *   editoriales, et sans artiste. Lu en secours si le premier manque.
 *
 * Securite : on n'appelle jamais l'adresse collee. Le pays et l'identifiant
 * sont verifies par regex, puis l'adresse est reconstruite sur un hote fixe.
 * Delai, taille de page plafonnee, redirections seulement sur music.apple.com.
 */
import axios from "axios";
import { logger } from "../utils/logger";

export const APPLE_LIMITS = {
  timeoutMs: 10_000,
  /** 300 titres font 1,7 Mo : 4 Mo laissent passer une playlist de 500 titres (PLAYLIST_TRACKS_MAX). */
  maxPageBytes: 4 * 1024 * 1024,
  maxRedirects: 3,
  /** La liste lue reste en memoire : l'ecran d'import puis l'import lisent la meme page. */
  cacheMs: 10 * 60_000,
};

const APPLE_HOST = "music.apple.com";
const COUNTRY = /^[a-z]{2}$/;
const PLAYLIST_ID = /^pl\.(u-)?[A-Za-z0-9]{1,64}$/;
/** Une playlist Apple Music chez nous : « pays:identifiant » (la page depend du pays). */
const REF = /^([a-z]{2}):(pl\.(?:u-)?[A-Za-z0-9]{1,64})$/;
// Navigateur courant : sans lui, la page renvoyee ne contient pas les morceaux.
const USER_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const TEXT_MAX = 200;

// ---------------------------------------------------------------------------
// Lien
// ---------------------------------------------------------------------------

export function isAppleMusicHost(url: URL): boolean {
  return url.hostname.toLowerCase() === APPLE_HOST;
}

/**
 * La reference « pays:identifiant » d'un lien de playlist Apple Music, ou null :
 *   music.apple.com/fr/playlist/todays-hits/pl.f4d106fed2bd41149aaacabb233eb5eb
 *   music.apple.com/us/playlist/pl.u-AbCdEf123456?l=en    (sans nom, ?l= ignore)
 * Album, titre, artiste : null (seulement les playlists).
 */
export function applePlaylistRef(url: URL): string | null {
  if (!isAppleMusicHost(url) || url.username || url.password || url.port) return null;
  const segments = url.pathname.split("/").filter(Boolean);
  if (segments.length < 3 || segments.length > 4 || segments[1] !== "playlist") return null;
  const country = segments[0].toLowerCase();
  const id = segments[segments.length - 1];
  if (!COUNTRY.test(country) || !PLAYLIST_ID.test(id)) return null;
  return `${country}:${id}`;
}

/** L'adresse de la playlist, reconstruite (jamais celle collee). null si la reference est mal formee. */
export function applePlaylistUrl(ref: string): string | null {
  const m = REF.exec(ref);
  if (!m) return null;
  return `https://${APPLE_HOST}/${encodeURIComponent(m[1])}/playlist/${encodeURIComponent(m[2])}`;
}

// ---------------------------------------------------------------------------
// Erreurs (messages pour le joueur)
// ---------------------------------------------------------------------------

export type AppleErrorCode = "apple_unreadable" | "apple_unavailable";

const MESSAGES: Record<AppleErrorCode, { status: number; message: string }> = {
  apple_unreadable: { status: 422, message: "On n'arrive pas à lire cette playlist Apple Music. Vérifie qu'elle est partagée publiquement." },
  apple_unavailable: { status: 503, message: "Apple Music ne répond pas en ce moment. Réessaie dans une minute, ou colle le lien Spotify ou Deezer de la même playlist." },
};

export class AppleMusicImportError extends Error {
  readonly status: number;
  constructor(readonly code: AppleErrorCode) {
    super(MESSAGES[code].message);
    this.name = "AppleMusicImportError";
    this.status = MESSAGES[code].status;
  }
}

// ---------------------------------------------------------------------------
// Lecture de la page
// ---------------------------------------------------------------------------

export interface AppleTrack {
  appleId: string;
  title: string;
  /** Vide seulement dans la lecture de secours (ld+json sans artiste). */
  artist: string;
  album: string | null;
  cover: string | null;
  durationMs: number | null;
}

export interface ApplePlaylist {
  name: string;
  cover: string | null;
  /** Titres annonces par la page. */
  trackCount: number;
  tracks: AppleTrack[];
}

/** Espaces et caracteres de controle retires, longueur bornee. */
function clean(value: unknown): string {
  if (typeof value !== "string") return "";
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, TEXT_MAX);
}

function scriptContent(html: string, attribute: RegExp): string | null {
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script\b[^>]*>/gi;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    if (attribute.test(m[1])) return m[2];
  }
  return null;
}

function parseJson(text: string | null): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Gabarit d'image Apple ({w}x{h}bb.{f}) en pochette 300 px. */
function artwork(item: Obj): string | null {
  const url = isObj(item.artwork) && isObj(item.artwork.dictionary) ? item.artwork.dictionary.url : null;
  if (typeof url !== "string" || !/^https:\/\/[a-z0-9.-]+\.mzstatic\.com\//i.test(url)) return null;
  return url.replace("{w}", "300").replace("{h}", "300").replace("{f}", "jpg");
}

function fromServerData(data: unknown): ApplePlaylist | null {
  if (!isObj(data)) return null;
  const items = asArray(data.data)
    .flatMap(entry => (isObj(entry) && isObj(entry.data) ? asArray(entry.data.sections) : []))
    .flatMap(section => (isObj(section) ? asArray(section.items) : []))
    .filter(isObj);
  const header = items.find(i => typeof i.id === "string" && i.id.startsWith("playlist-detail-header"));
  const tracks: AppleTrack[] = [];
  for (const item of items) {
    if (typeof item.id !== "string" || !item.id.startsWith("track-lockup")) continue;
    const title = clean(item.title);
    const artist = clean(item.artistName);
    // L'identifiant du titre : fin de « track-lockup - <playlist> - <titre> ».
    const appleId = item.id.split(" - ").pop()?.trim() ?? "";
    if (!title || !artist || !/^\d{1,20}$/.test(appleId)) continue;
    const album = asArray(item.tertiaryLinks).find(isObj)?.title;
    tracks.push({
      appleId,
      title,
      artist,
      album: clean(album) || null,
      cover: artwork(item),
      durationMs: typeof item.duration === "number" && item.duration > 0 ? Math.round(item.duration) : null,
    });
  }
  if (tracks.length === 0) return null;
  const count = header?.trackCount;
  return {
    name: clean(header?.title) || "Playlist Apple Music",
    cover: header ? artwork(header) : null,
    trackCount: typeof count === "number" && count >= tracks.length ? count : tracks.length,
    tracks,
  };
}

/** « PT3M6S » en millisecondes. */
function isoDurationMs(value: unknown): number | null {
  const m = typeof value === "string" ? /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(value) : null;
  if (!m) return null;
  const ms = ((Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0)) * 60 + Number(m[3] ?? 0)) * 1000;
  return ms > 0 ? ms : null;
}

function fromLdJson(data: unknown): ApplePlaylist | null {
  if (!isObj(data) || data["@type"] !== "MusicPlaylist") return null;
  const tracks: AppleTrack[] = [];
  for (const t of asArray(data.track)) {
    if (!isObj(t)) continue;
    const title = clean(t.name);
    const appleId = typeof t.url === "string" ? /\/(\d{1,20})(?:\?|$)/.exec(t.url)?.[1] : undefined;
    if (!title || !appleId) continue;
    tracks.push({ appleId, title, artist: clean(isObj(t.byArtist) ? t.byArtist.name : ""), album: null, cover: null, durationMs: isoDurationMs(t.duration) });
  }
  if (tracks.length === 0) return null;
  return { name: clean(data.name) || "Playlist Apple Music", cover: null, trackCount: tracks.length, tracks };
}

/**
 * Les morceaux d'une page de playlist Apple Music. null si la page n'en
 * montre aucun (playlist privee, supprimee, ou page qui a change).
 */
export function parseApplePlaylistPage(html: string): ApplePlaylist | null {
  const server = fromServerData(parseJson(scriptContent(html, /\bid=["']?serialized-server-data\b/i)));
  if (server) return server;
  const ld = fromLdJson(parseJson(scriptContent(html, /\btype=["']?application\/ld\+json\b/i)));
  if (ld) logger.warn("apple_music_ldjson_fallback", { tracks: ld.tracks.length });
  return ld;
}

const cache = new Map<string, { at: number; playlist: ApplePlaylist }>();
const CACHE_MAX = 100;

/** Vide le cache (tests). */
export function clearAppleCache(): void {
  cache.clear();
}

/** Apple ne repond pas (delai, coupure, 429, 5xx) : rien a reprocher au lien. */
function serviceDown(err: unknown): boolean {
  const e = err as { isAxiosError?: boolean; response?: { status?: number }; message?: string } | null;
  if (!e?.isAxiosError || /maxContentLength|apple_redirect_refused/i.test(e.message ?? "")) return false;
  const status = e.response?.status;
  return status === undefined || status === 429 || status >= 500;
}

/** La playlist d'une reference « pays:identifiant ». Leve AppleMusicImportError (message pour le joueur). */
export async function fetchApplePlaylist(ref: string): Promise<ApplePlaylist> {
  const url = applePlaylistUrl(ref);
  if (!url) throw new AppleMusicImportError("apple_unreadable");
  const cached = cache.get(ref);
  if (cached && Date.now() - cached.at < APPLE_LIMITS.cacheMs) return cached.playlist;

  let html: string;
  try {
    const { data } = await axios.get<string>(url, {
      headers: { "User-Agent": USER_AGENT, Accept: "text/html" },
      responseType: "text",
      timeout: APPLE_LIMITS.timeoutMs,
      maxContentLength: APPLE_LIMITS.maxPageBytes,
      maxRedirects: APPLE_LIMITS.maxRedirects,
      // Apple redirige vers l'adresse avec le nom de la playlist : seulement en https sur music.apple.com.
      beforeRedirect: (options: Record<string, unknown>) => {
        if (options.protocol !== "https:" || options.hostname !== APPLE_HOST) throw new Error("apple_redirect_refused");
      },
    });
    html = typeof data === "string" ? data : "";
  } catch (err) {
    const down = serviceDown(err);
    const ax = err as { response?: { status?: number }; code?: string; message?: string };
    logger.warn("apple_music_fetch_failed", { ref, status: ax?.response?.status ?? null, code: ax?.code ?? null, reason: ax?.message ?? null });
    throw new AppleMusicImportError(down ? "apple_unavailable" : "apple_unreadable");
  }

  const playlist = parseApplePlaylistPage(html);
  if (!playlist) {
    logger.warn("apple_music_unreadable", { ref, bytes: html.length });
    throw new AppleMusicImportError("apple_unreadable");
  }
  if (cache.size >= CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(ref, { at: Date.now(), playlist });
  return playlist;
}
