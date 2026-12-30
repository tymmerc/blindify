// T68 : en partie rapide, chaque morceau porte son identifiant Deezer, et la
// route /api/quick-play/preview redonne un lien neuf a partir de lui seul.
import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from "@jest/globals";
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";

jest.mock("../../src/controllers/profileLink", () => ({
  profileLinkOrFail: jest.fn(async () => ({ parsed: { provider: "deezer" } })),
}));
jest.mock("../../src/services/profileImportService", () => ({
  fetchPublicPlaylists: jest.fn(async () => [{ id: "p1", trackCount: 5 }]),
  fetchPlaylistTracks: jest.fn(async () =>
    [1, 2, 3, 4, 5].map(i => ({ provider: "deezer", externalId: String(i), title: `T${i}`, artist: "A" })),
  ),
}));
jest.mock("../../src/services/deezerPreviewService", () => ({
  deezerPreviewService: { resolvePreview: jest.fn() },
}));
jest.mock("../../src/utils/logger", () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));

import quickPlayRoutes from "../../src/routes/quickPlay";
import { deezerPreviewService } from "../../src/services/deezerPreviewService";

const resolvePreview = deezerPreviewService.resolvePreview as jest.Mock<(q: { deezerId?: string | null }) => Promise<unknown>>;
let server: Server;
let base: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use("/api/quick-play", quickPlayRoutes);
  await new Promise<void>(r => { server = app.listen(0, "127.0.0.1", () => r()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/quick-play`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise(r => server.close(r));
});

beforeEach(() => {
  resolvePreview.mockReset();
});

async function post(path: string, body: unknown) {
  const res = await fetch(`${base}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const json = (await res.json().catch(() => null)) as { data?: { tracks?: Array<{ deezer_id: number }>; audioUrl?: string }; error?: { code: string } } | null;
  return { status: res.status, json };
}

describe("partie rapide : extrait qui expire", () => {
  it("chaque morceau porte l'identifiant Deezer de l'extrait resolu", async () => {
    resolvePreview.mockImplementation(async q => ({ id: 900 + Number(q.deezerId), preview: "https://cdn/x.mp3" }));
    const { status, json } = await post("", { url: "https://www.deezer.com/playlist/1", count: 5 });
    expect(status).toBe(200);
    expect(json?.data?.tracks?.map(t => t.deezer_id).sort()).toEqual([901, 902, 903, 904, 905]);
  });

  it("redonne un lien neuf", async () => {
    resolvePreview.mockResolvedValue({ id: 42, preview: "https://cdn/neuf.mp3" });
    const { status, json } = await post("/preview", { deezerId: 42 });
    expect(status).toBe(200);
    expect(json?.data).toEqual({ audioUrl: "https://cdn/neuf.mp3" });
    expect(resolvePreview).toHaveBeenCalledWith({ title: "", deezerId: "42" });
  });

  it("introuvable ou sans extrait : 404 preview_unavailable", async () => {
    for (const track of [null, { id: 42, preview: null }]) {
      resolvePreview.mockResolvedValue(track);
      const { status, json } = await post("/preview", { deezerId: 42 });
      expect(status).toBe(404);
      expect(json?.error?.code).toBe("preview_unavailable");
    }
  });

  it("identifiant invalide : 400, sans appel a Deezer", async () => {
    const bad = [{}, { deezerId: 0 }, { deezerId: -3 }, { deezerId: 1.5 }, { deezerId: "42" }, { deezerId: true }, { deezerId: 2 ** 53 }, { url: "https://cdn/x.mp3" }];
    for (const body of bad) {
      const { status } = await post("/preview", body);
      expect(status).toBe(400);
    }
    expect(resolvePreview).not.toHaveBeenCalled();
  });
});
