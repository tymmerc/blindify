/**
 * T68 : en partie rapide (pas de session), un extrait Deezer expire est
 * redemande une fois par son identifiant, puis le son repart.
 */
import { act, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const { play, refreshQuickPreview, refreshSoloPreview } = vi.hoisted(() => ({
  play: vi.fn<(o: { src: string }) => Promise<null>>(),
  refreshQuickPreview: vi.fn<(id: number) => Promise<string>>(),
  refreshSoloPreview: vi.fn(),
}))

vi.mock("@/lib/api", () => ({ api: { refreshQuickPreview, refreshSoloPreview } }))
vi.mock("@/lib/audioManager", () => ({
  DEFAULT_AUDIO_VOLUME: 0.35,
  audioManager: {
    play,
    stop: vi.fn(),
    subscribe: () => () => {},
    getState: () => ({ muted: false }),
    getCurrent: () => null,
    setMuted: vi.fn(),
    setVolume: vi.fn(),
  },
}))
vi.mock("@/contexts/ModeContext", () => ({ useMode: () => ({ accentColor: "#a855f7" }) }))
vi.mock("@/lib/socket", () => ({ getSocket: vi.fn() }))
vi.mock("./EndFeedback", () => ({ EndFeedback: () => null }))

import { SoloGameClient } from "./SoloGameClient"
import type { SoloTrack, UserSummary } from "@/lib/types"

const DEAD = "https://cdn.test/mort.mp3"
const FRESH = "https://cdn.test/neuf.mp3"
const tracks = [
  { round: 1, audioSourceId: "quick-7", type: "deezer", track_id: "7", title: "Macaroni", artist: "Leto", album_cover: null, audio_url: DEAD, deezer_id: 7, metadata: {} },
] as SoloTrack[]

const expired = () => Promise.reject(new DOMException("403", "NotSupportedError"))
const blocked = () => Promise.reject(new DOMException("geste requis", "NotAllowedError"))

async function start() {
  render(<SoloGameClient user={{ username: "Invite" } as UserSummary} tracks={tracks} sessionId={0} />)
  await act(async () => { await vi.advanceTimersByTimeAsync(3_100) })
}

beforeEach(() => {
  vi.useFakeTimers()
  play.mockReset()
  refreshQuickPreview.mockReset().mockResolvedValue(FRESH)
})
afterEach(() => vi.useRealTimers())

describe("partie rapide : extrait expire", () => {
  it("redemande le lien une seule fois et relance le son", async () => {
    play.mockImplementation(o => (o.src === DEAD ? expired() : Promise.resolve(null)))
    await start()
    expect(refreshQuickPreview).toHaveBeenCalledTimes(1)
    expect(refreshQuickPreview).toHaveBeenCalledWith(7)
    expect(refreshSoloPreview).not.toHaveBeenCalled()
    expect(play.mock.calls.map(c => c[0].src)).toEqual([DEAD, FRESH])
    expect(screen.queryByText("Appuie pour lancer le son")).toBeNull()
  })

  it("le bouton play reprend le lien neuf", async () => {
    play.mockImplementationOnce(expired).mockImplementationOnce(blocked).mockResolvedValue(null)
    await start()
    await act(async () => { fireEvent.click(screen.getByText("Appuie pour lancer le son")) })
    expect(play.mock.calls.map(c => c[0].src)).toEqual([DEAD, FRESH, FRESH])
    expect(refreshQuickPreview).toHaveBeenCalledTimes(1)
  })

  it("lecture bloquee par le navigateur : pas de rafraichissement", async () => {
    play.mockImplementation(blocked)
    await start()
    expect(refreshQuickPreview).not.toHaveBeenCalled()
    expect(screen.getByText("Appuie pour lancer le son")).toBeInTheDocument()
  })
})
