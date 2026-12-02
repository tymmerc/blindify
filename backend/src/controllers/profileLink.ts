import type { Request, Response } from "express";
import { fail } from "../utils/response";
import { logger } from "../utils/logger";
import { ipRateLimitKey } from "../utils/rateLimitKey";
import { parseProfileLink, type ResolvedProfileLink } from "../services/profileImportService";
import { ShortLinkError, shortLinkFailure } from "../services/shortLinkResolver";

const UNSUPPORTED = "URL non reconnue. Colle le lien d'une playlist Spotify, Deezer, YouTube ou Apple Music, ou d'un profil Spotify ou Deezer.";
const YOUTUBE_VIDEO = "C'est le lien d'une vidéo. Colle celui de la playlist YouTube : il contient « list= ».";
const APPLE_NOT_PLAYLIST = "Ce lien Apple Music n'est pas celui d'une playlist (album, titre ou artiste). Colle le lien d'une playlist : Partager, puis Copier le lien.";

/** Un lien YouTube sans playlist (une video seule) ou un album Apple Music meritent leur propre message. */
function unsupportedMessage(url: string): string {
  const trimmed = url.trim();
  if (/^(https?:\/\/)?([a-z0-9-]+\.)?(youtube\.com|youtu\.be)(\/|$|\?)/i.test(trimmed)) return YOUTUBE_VIDEO;
  if (/^(https?:\/\/)?music\.apple\.com(\/|$|\?)/i.test(trimmed)) return APPLE_NOT_PLAYLIST;
  return UNSUPPORTED;
}

/**
 * Le lien de playlist ou de profil d'une requete (import, partie rapide),
 * lien court des applis compris. null : la reponse d'erreur est deja partie.
 */
export async function profileLinkOrFail(req: Request, res: Response, url: string): Promise<ResolvedProfileLink | null> {
  try {
    // Une resolution de lien court a la fois par joueur (meme cle que les limiteurs).
    const link = await parseProfileLink(url, { clientKey: ipRateLimitKey(req.ip) });
    if (!link) fail(res, "unsupported_url", unsupportedMessage(url));
    return link;
  } catch (err) {
    if (err instanceof ShortLinkError) {
      logger.warn("short_link_failed", { code: err.code, detail: err.message });
      const { status, message } = shortLinkFailure(err.code);
      fail(res, "short_link_failed", message, status);
      return null;
    }
    logger.error("profile_link_failed", { error: err });
    fail(res, "unsupported_url", unsupportedMessage(url));
    return null;
  }
}
