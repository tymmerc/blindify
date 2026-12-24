/**
 * Fin du temps (avis d'un joueur, 24/12) : ce qui est tape sans avoir appuye
 * sur « Valider » part tout seul juste avant la fin, une fois, et jamais a vide.
 */
import { act, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { MultiplayerGameState } from "@/lib/types"

vi.mock("@/lib/audioManager", () => ({
  DEFAULT_AUDIO_VOLUME: 0.35,
  audioManager: {
    play: vi.fn(async () => undefined),
    stop: vi.fn(),
    stopIfSrc: vi.fn(),
    setVolume: vi.fn(),
    setMuted: vi.fn(),
    resume: vi.fn(),
    warmup: vi.fn(),
    getState: () => ({ owner: null, src: null, playing: false, muted: false, volume: 0.35, lastStopReason: null }),
    subscribe: () => () => {},
  },
  playCorrectSound: vi.fn(),
  playPartialSound: vi.fn(),
  playWrongSound: vi.fn(),
}))

import { MultiplayerGameClient } from "./MultiplayerGameClient"

const T0 = new Date("2026-12-24T20:00:00Z").getTime()
const joueur = { id: 2, username: "joueur", provider: "guest" } as never

function guessing(extra: Partial<MultiplayerGameState> = {}): MultiplayerGameState {
  return {
    roomCode: "AB12CD",
    hostUserId: 1,
    hostPlays: false,
    mode: "friends",
    phase: "GUESSING",
    currentRound: 2,
    totalRounds: 10,
    currentTrack: { round: 2, trackId: "hidden", title: "", artist: "", previewUrl: "https://extrait.test/a.mp3" },
    players: { 2: { userId: 2, username: "joueur", score: 0, hasAnswered: false, isReady: false } },
    timing: { startAt: T0 - 2_000, revealAt: T0 + 10_000 },
    config: { autoAdvance: false, roundDurationMs: 12_000 },
    ...extra,
  }
}

function mount(extra: Partial<MultiplayerGameState> = {}) {
  const onAnswer = vi.fn()
  const props = { user: joueur, serverNow: T0, onAnswer, mode: "friends" as const }
  const view = render(<MultiplayerGameClient {...props} state={guessing(extra)} />)
  return { onAnswer, view, props }
}
const type = (placeholder: RegExp, value: string) => fireEvent.change(screen.getByPlaceholderText(placeholder), { target: { value } })
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms) })

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(T0)
  window.matchMedia = vi.fn(() => ({ matches: false, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn() })) as never
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe("envoi automatique en fin de temps", () => {
  it("un seul champ rempli, rien de valide : la reponse part avant la fin, une fois", () => {
    const { onAnswer } = mount()
    type(/tape ici/i, " ninho ")
    wait(8_500)
    expect(onAnswer).not.toHaveBeenCalled()
    wait(1_000)
    expect(onAnswer).toHaveBeenCalledTimes(1)
    expect(onAnswer).toHaveBeenCalledWith("", "ninho", null)
    wait(500)
    expect(onAnswer).toHaveBeenCalledTimes(1)
  })

  it("rien de tape : rien n'est envoye", () => {
    const { onAnswer } = mount()
    wait(9_900)
    expect(onAnswer).not.toHaveBeenCalled()
  })

  it("partie en pause : rien ne part", () => {
    const { onAnswer } = mount({ paused: true, timing: { startAt: T0 - 11_500, revealAt: T0 + 500 } })
    type(/titre du morceau/i, "macaroni")
    wait(1_000)
    expect(onAnswer).not.toHaveBeenCalled()
  })

  it("refus du serveur : pas de renvoi en boucle dans la meme manche", () => {
    const { onAnswer, view, props } = mount()
    view.rerender(<MultiplayerGameClient {...props} answerRejectSignal={1} state={guessing()} />)
    type(/titre du morceau/i, "macaroni")
    wait(9_300)
    expect(onAnswer).toHaveBeenCalledTimes(1)
    view.rerender(<MultiplayerGameClient {...props} answerRejectSignal={2} state={guessing()} />)
    wait(500)
    expect(onAnswer).toHaveBeenCalledTimes(1)
  })
})
