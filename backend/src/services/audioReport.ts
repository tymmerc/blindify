// Le mouchard du son (T57). Chaque appareil qui diffuse la musique dit, environ
// 3 s apres le depart de la manche, si l'extrait tourne vraiment. Le serveur
// en ecrit une ligne de journal `audio_round`, sans pseudo, sans IP, sans
// identifiant de joueur. Rien en base.
import type { GameState } from "./realtimeGame";
import { rulesForStoredMode } from "../modes/registry";

export const AUDIO_RESULTS = ["ok", "not_allowed", "error", "pending"] as const;
export type AudioResult = (typeof AUDIO_RESULTS)[number];

export type AudioReport = {
  round: number;
  result: AudioResult;
  paused: boolean;
  advancing: boolean;
  volume: number;
  muted: boolean;
};

const MAX_ROUND = 500;

/** Liste blanche des valeurs, nombres bornes. null au moindre ecart. */
export function parseAudioReport(payload: unknown): AudioReport | null {
  if (!payload || typeof payload !== "object") return null;
  const p = payload as Record<string, unknown>;
  const { round, result, paused, advancing, volume, muted } = p;
  if (typeof round !== "number" || !Number.isInteger(round) || round < 1 || round > MAX_ROUND) return null;
  if (typeof result !== "string" || !(AUDIO_RESULTS as readonly string[]).includes(result)) return null;
  if (typeof paused !== "boolean" || typeof advancing !== "boolean" || typeof muted !== "boolean") return null;
  if (typeof volume !== "number" || !Number.isFinite(volume) || volume < 0 || volume > 1) return null;
  return { round, result: result as AudioResult, paused, advancing, volume: Math.round(volume * 100) / 100, muted };
}

/** Famille de navigateur et d'OS, par exemple « Safari/Mac ». Rien de plus du User-Agent. */
export function clientFamily(userAgent: unknown): string {
  const ua = typeof userAgent === "string" ? userAgent.slice(0, 512) : "";
  const browser = /discord\//i.test(ua)
    ? "Discord"
    : /Edg(e|A|iOS)?\//.test(ua)
      ? "Edge"
      : /OPR\/|Opera/.test(ua)
        ? "Opera"
        : /SamsungBrowser\//.test(ua)
          ? "Samsung"
          : /Firefox\/|FxiOS\//.test(ua)
            ? "Firefox"
            : /Chrome\/|CriOS\/|Chromium\//.test(ua)
              ? "Chrome"
              : /Safari\//.test(ua)
                ? "Safari"
                : "Autre";
  const os = /iPhone|iPad|iPod/.test(ua)
    ? "iOS"
    : /Android/.test(ua)
      ? "Android"
      : /Windows/.test(ua)
        ? "Windows"
        : /CrOS/.test(ua)
          ? "ChromeOS"
          : /Macintosh|Mac OS X/.test(ua)
            ? "Mac"
            : /Linux/.test(ua)
              ? "Linux"
              : "Autre";
  return `${browser}/${os}`;
}

export type AudioReportContext = {
  userId: number;
  /** Salles socket.io du socket (room:join a verifie l'acces). */
  socketRooms: ReadonlySet<string>;
  userAgent: unknown;
  /** Derniere manche rapportee par ce socket, par salle (cle : depart de la manche). */
  seen: Map<string, number>;
  getState: (roomCode: string) => GameState | undefined;
  log: (message: string, meta: Record<string, unknown>) => void;
};

export type AudioReportOutcome = "logged" | "invalid" | "not_member" | "no_game" | "duplicate";

/**
 * Un rapport par socket et par manche, seulement d'un membre de la salle,
 * pendant une partie en cours, pour la manche qui joue.
 */
export function handleAudioReport(roomCode: string, payload: unknown, ctx: AudioReportContext): AudioReportOutcome {
  if (!ctx.socketRooms.has(roomCode)) return "not_member";
  const report = parseAudioReport(payload);
  if (!report) return "invalid";
  const state = ctx.getState(roomCode);
  if (!state || (state.phase !== "GUESSING" && state.phase !== "REVEAL") || state.currentRound !== report.round) return "no_game";
  const isHost = state.hostUserId === ctx.userId;
  if (!isHost && !state.players[ctx.userId]) return "not_member";
  const roundKey = state.timing.startAt ?? report.round;
  if (ctx.seen.get(roomCode) === roundKey) return "duplicate";
  ctx.seen.set(roomCode, roundKey);
  ctx.log("audio_round", {
    roomCode,
    round: report.round,
    mode: state.mode,
    // Le role de l'appareil, pas la personne : l'ecran qui presente, l'hote qui joue, un joueur.
    device: isHost ? (rulesForStoredMode(state.mode).hostIsPresenterOnly(Boolean(state.hostPlays)) ? "ecran" : "hote") : "joueur",
    result: report.result,
    running: !report.paused && report.advancing,
    paused: report.paused,
    advancing: report.advancing,
    volume: report.volume,
    muted: report.muted,
    client: clientFamily(ctx.userAgent),
  });
  return "logged";
}
