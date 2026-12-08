/**
 * T57 : le 100 % de l'ecran central ne fuit pas. Vrai audioManager (element
 * audio simule) : apres une partie autour d'une table, une partie entre amis
 * sur ordinateur repart a 35 %, sauf volume regle a la main.
 */
import { act, render } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { MultiplayerGameState } from "@/lib/types"

class MockAudio {
  src = ""
  volume = 1
  loop = false
  currentTime = 0
  paused = true
  ended = false
  play = vi.fn(async () => { this.paused = false })
  pause = vi.fn(() => { this.paused = true })
  addEventListener = vi.fn()
  removeEventListener = vi.fn()
}

const user = { id: 1, username: "hote", provider: "guest" } as never

function round(mode: "event" | "friends", now: number): MultiplayerGameState {
  return {
    roomCode: "AB12CD",
    hostUserId: 1,
    mode,
    phase: "GUESSING",
    currentRound: 1,
    totalRounds: 10,
    currentTrack: { round: 1, trackId: "hidden", title: "", artist: "", previewUrl: "https://cdnt-preview.dzcdn.net/x.mp3" },
    players: { 1: { userId: 1, username: "hote", score: 0, hasAnswered: false, isReady: false } },
    timing: { startAt: now - 500, revealAt: now + 19_500 },
    config: { autoAdvance: false, roundDurationMs: 20_000 },
  }
}

beforeEach(() => {
  vi.resetModules()
  vi.stubGlobal("Audio", MockAudio)
  window.matchMedia = vi.fn(() => ({ matches: false, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn() })) as never
})
afterEach(() => {
  vi.unstubAllGlobals()
})

async function load() {
  const { audioManager } = await import("@/lib/audioManager")
  const { MultiplayerGameClient } = await import("./MultiplayerGameClient")
  return { audioManager, MultiplayerGameClient }
}

describe("T57 : le volume de l'ecran central ne fuit pas", () => {
  it("autour d'une table a 100 %, puis entre amis repart a 35 %", async () => {
    const { audioManager, MultiplayerGameClient } = await load()
    const now = Date.now()
    const event = render(<MultiplayerGameClient user={user} serverNow={now} onAnswer={vi.fn()} mode="event" state={round("event", now)} />)
    await act(async () => { await Promise.resolve() })
    expect(audioManager.getState().volume).toBe(1)
    event.unmount()
    expect(audioManager.getState().volume).toBe(0.35)
    render(<MultiplayerGameClient user={user} serverNow={now} onAnswer={vi.fn()} mode="friends" state={round("friends", now)} />)
    await act(async () => { await Promise.resolve() })
    expect(audioManager.getState().volume).toBe(0.35)
    expect((audioManager.getCurrent() as unknown as MockAudio).volume).toBe(0.35)
  })

  it("un volume regle a la main pendant la partie reste", async () => {
    const { audioManager, MultiplayerGameClient } = await load()
    const now = Date.now()
    const event = render(<MultiplayerGameClient user={user} serverNow={now} onAnswer={vi.fn()} mode="event" state={round("event", now)} />)
    await act(async () => { await Promise.resolve() })
    act(() => { audioManager.chooseVolume(0.6) })
    event.unmount()
    expect(audioManager.getState().volume).toBe(0.6)
  })
})
