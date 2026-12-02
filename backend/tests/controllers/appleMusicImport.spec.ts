// Import d'une playlist Apple Music cote controleurs : la page Apple est une
// fixture (axios simule), la base est simulee. On verifie ce que voit le
// joueur et ce qui part en base.
import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { Request, Response } from "express";

jest.mock("axios", () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));
jest.mock("../../src/config/db", () => ({ pool: { query: jest.fn(async () => ({ rows: [], rowCount: 0 })) } }));
jest.mock("../../src/utils/session", () => ({ getSessionContext: jest.fn() }));
jest.mock("../../src/utils/logger", () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));
jest.mock("../../src/controllers/linksController", () => ({
  ...(jest.requireActual("../../src/controllers/linksController") as Record<string, unknown>),
  upsertLink: jest.fn(async () => 7),
  claimLegacyTracks: jest.fn(async () => undefined),
  ownLinkId: jest.fn(async () => 7),
}));

import axios from "axios";
import { pool } from "../../src/config/db";
import { getSessionContext } from "../../src/utils/session";
import { upsertLink } from "../../src/controllers/linksController";
import { importController } from "../../src/controllers/importController";
import { quickPlayController } from "../../src/controllers/quickPlayController";
import { clearAppleCache } from "../../src/services/appleMusicImportService";

const get = axios.get as unknown as jest.Mock<(...args: unknown[]) => Promise<unknown>>;
const PAGE = readFileSync(path.join(__dirname, "../fixtures/apple/playlist-partagee.html"), "utf8");
const LINK = "https://music.apple.com/fr/playlist/pl.u-TestFixture123?l=en";

type Body = { success: boolean; data?: Record<string, unknown>; error?: { code: string; message: string } };
function fakeRes() {
  const res = { statusCode: 200, body: undefined as unknown } as { statusCode: number; body: unknown } & Partial<Response>;
  res.status = ((code: number) => { res.statusCode = code; return res; }) as Response["status"];
  res.json = ((body: unknown) => { res.body = body; return res; }) as Response["json"];
  return res as unknown as Response & { statusCode: number; body: Body };
}
const req = (body: unknown) => ({ body, ip: "203.0.113.9", headers: {} }) as unknown as Request;

beforeEach(() => {
  clearAppleCache();
  get.mockReset();
  (pool.query as jest.Mock).mockClear();
  (upsertLink as jest.Mock).mockClear();
  (getSessionContext as jest.Mock<(...args: unknown[]) => Promise<unknown>>).mockImplementation(async () => ({ user: { id: 1 } }));
});

describe("POST /api/import/playlists (Apple Music)", () => {
  it("une playlist ; la carte garde l'adresse reconstruite, le nom et l'image", async () => {
    get.mockResolvedValueOnce({ data: PAGE });
    const res = fakeRes();
    await importController.playlists(req({ url: LINK }), res);
    expect(res.statusCode).toBe(200);
    expect(res.body.data).toMatchObject({
      provider: "apple",
      type: "playlist",
      linkId: 7,
      playlists: [{ id: "fr:pl.u-TestFixture123", name: "Playlist de test", trackCount: 3 }],
    });
    expect(upsertLink).toHaveBeenCalledWith(expect.objectContaining({
      url: "https://music.apple.com/fr/playlist/pl.u-TestFixture123", provider: "apple", kind: "playlist", label: "Playlist de test",
    }));
  });

  it("lien d'album : message qui demande une playlist, aucun appel a Apple", async () => {
    const res = fakeRes();
    await importController.playlists(req({ url: "https://music.apple.com/fr/album/sous-influence-single/6803083666" }), res);
    expect(res.statusCode).toBe(400);
    expect(res.body.error).toMatchObject({ code: "unsupported_url" });
    expect(res.body.error?.message).toContain("playlist");
    expect(get).not.toHaveBeenCalled();
  });

  it("playlist illisible (privee, page changee) : 422 et le message pour le joueur", async () => {
    get.mockResolvedValueOnce({ data: "<html></html>" });
    const res = fakeRes();
    await importController.playlists(req({ url: LINK }), res);
    expect(res.statusCode).toBe(422);
    expect(res.body.error).toEqual({
      code: "apple_unreadable",
      message: "On n'arrive pas à lire cette playlist Apple Music. Vérifie qu'elle est partagée publiquement.",
    });
    expect(upsertLink).not.toHaveBeenCalled();
  });
});

describe("POST /api/import/sync-all (Apple Music)", () => {
  it("enregistre les morceaux sous le fournisseur apple, avec leur identifiant Apple", async () => {
    get.mockResolvedValueOnce({ data: PAGE });
    const res = fakeRes();
    await importController.syncAll(req({ provider: "apple", playlistIds: ["fr:pl.u-TestFixture123"], linkId: 7 }), res);
    expect(res.statusCode).toBe(200);
    expect(res.body.data).toMatchObject({ synced: 3, total: 3 });
    const params = (pool.query as jest.Mock).mock.calls.map(c => c[1] as unknown[]).filter(p => Array.isArray(p) && p[1] === "apple");
    expect(params).toHaveLength(3);
    expect(params[0].slice(2, 5)).toEqual(["1492263128", "California", "Joni Mitchell"]);
    expect(JSON.parse(params[0][7] as string)).toMatchObject({ import_source: "apple", playlist_id: "fr:pl.u-TestFixture123" });
  });

  it("reference trafiquee : refusee sans appel reseau", async () => {
    const res = fakeRes();
    await importController.syncAll(req({ provider: "apple", playlistIds: ["fr:pl.x/../../evil"] }), res);
    expect(res.statusCode).toBe(422);
    expect(res.body.error?.code).toBe("apple_unreadable");
    expect(get).not.toHaveBeenCalled();
  });
});

describe("POST /api/quick-play (Apple Music)", () => {
  it("playlist illisible : le message Apple Music, pas une erreur 500", async () => {
    get.mockRejectedValueOnce({ isAxiosError: true, response: { status: 404 } });
    const res = fakeRes();
    await quickPlayController.start(req({ url: LINK }), res);
    expect(res.statusCode).toBe(422);
    expect(res.body.error?.code).toBe("apple_unreadable");
  });
});
