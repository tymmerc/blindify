/**
 * Routes du mode streamer (T5) : etat de l'interrupteur et lien d'overlay OBS.
 */
import type { Request, Response } from "express";
import { pool } from "../config/db";
import { getSessionContext } from "../utils/session";
import { ok, fail } from "../utils/response";
import { logger } from "../utils/logger";
import { validRoomCode } from "../utils/socketValidation";
import { maxStreamerViewers, streamerModeEnabled } from "../services/streamerConfig";
import { OVERLAY_TTL_MS, overlayLink, readOverlaySecret, signOverlayToken } from "../services/overlayToken";

/** Base du front, comme le lien spectateur de T18 (gameStartAnnounce.ts). */
function frontBase(): string {
  const raw = process.env.SPECTATEUR_BASE_URL?.trim() || process.env.FRONTEND_URL?.trim() || "https://blindz.app";
  return raw.replace(/\/+$/, "");
}

// Les garde-fous du lancement sont dans services/streamerAdmission.ts depuis
// T63. Reexportes pour roomsController, qui changera son import a sa migration.
export { streamerStartRefusal, type StreamerStartRefusal } from "../services/streamerAdmission";

export const streamerController = {
  /** Lu par le front (carte « Avec ta communauté », lobby) : mode ouvert ou non. */
  status(_req: Request, res: Response): void {
    ok(res, {
      enabled: streamerModeEnabled(),
      overlay: Boolean(readOverlaySecret()),
      maxViewers: maxStreamerViewers(),
    });
  },

  /** Lien d'overlay signe, pour l'hote de la salle seulement. */
  async overlay(req: Request, res: Response): Promise<void> {
    const code = validRoomCode(req.params?.code)?.toUpperCase();
    if (!code) {
      fail(res, "room_code_missing", "Code de salle requis", 400);
      return;
    }
    const context = await getSessionContext(req, res);
    if (!context) return;
    if (!streamerModeEnabled()) {
      fail(res, "streamer_off", "Le mode streamer est fermé pour le moment.", 403);
      return;
    }
    const secret = readOverlaySecret();
    if (!secret) {
      fail(res, "overlay_desactive", "Le lien d'overlay n'est pas configuré sur le serveur.", 503);
      return;
    }
    try {
      const { rows } = await pool.query<{ id: number; host_user_id: number; mode: string }>(
        `SELECT id, host_user_id, mode FROM multiplayer_rooms WHERE room_code=$1 LIMIT 1`,
        [code],
      );
      const room = rows[0];
      if (!room || room.mode !== "streamer") {
        fail(res, "room_not_found", "Salle introuvable", 404);
        return;
      }
      if (room.host_user_id !== context.user.id) {
        fail(res, "room_forbidden", "Seul le streamer peut récupérer ce lien.", 403);
        return;
      }
      const expiresAt = Date.now() + OVERLAY_TTL_MS;
      const token = signOverlayToken({ roomCode: code, roomId: room.id, expiresAt }, secret);
      ok(res, { url: overlayLink(frontBase(), code, token), expiresAt });
    } catch (err) {
      logger.error("overlay_link_failed", { roomCode: code, error: err });
      fail(res, "overlay_failed", "Impossible de créer le lien d'overlay. Réessaie.", 500);
    }
  },
};
