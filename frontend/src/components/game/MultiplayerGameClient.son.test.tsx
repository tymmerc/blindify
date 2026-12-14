/**
 * T57 : le son de l'appareil qui diffuse. Le calque « Touche l'écran pour
 * lancer le son » (play() refuse, ou rien ne tourne a 2 s), le tap qui le
 * leve, et le rapport envoye au serveur 3 s apres le depart.
 */
import { act, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { MultiplayerGameState } from "@/lib/types"

const audio = vi.hoisted(() => ({
  play: vi.fn(),
  setVolume: vi.fn(),
  state: { playing: false, position: 0, volume: 0.35, muted: false, volumeChosen: false },
}))
vi.mock("@/lib/audioManager", () => ({
  DEFAULT_AUDIO_VOLUME: 0.35,
  audioManager: {
    play: audio.play,
    stop: vi.fn(),
    stopIfSrc: vi.fn(),
    setVolume: audio.setVolume,
    chooseVolume: vi.fn(),
    setMuted: vi.fn(),
    resume: vi.fn(),
    warmup: vi.fn(),
    getState: () => ({ owner: null, src: null, lastStopReason: null, ...audio.state }),
    subscribe: () => () => {},
  },
  playCorrectSound: vi.fn(),
  playPartialSound: vi.fn(),
  playWrongSound: vi.fn(),
}))

import { MultiplayerGameClient } from "./MultiplayerGameClient"

const presenter = { id: 1, username: "hote", provider: "guest" } as never
const phone = { id: 2, username: "joueur", provider: "guest" } as never
const SRC = "https://cdnt-preview.dzcdn.net/extrait.mp3"

// La manche part dans 1 s (fin du 3-2-1).
function round(n: number, now: number, mode: "event" | "friends" | "streamer" = "event"): MultiplayerGameState {
  return {
    roomCode: "AB12CD",
    hostUserId: 1,
    mode,
    phase: "GUESSING",
    currentRound: n,
    totalRounds: 10,
    currentTrack: { round: n, trackId: "hidden", title: "", artist: "", previewUrl: SRC },
    players: { 2: { userId: 2, username: "joueur", score: 0, hasAnswered: false, isReady: false } },
    timing: { startAt: now + 1_000, revealAt: now + 21_000 },
    config: { autoAdvance: false, roundDurationMs: 20_000 },
  }
}

const blocked = () => Object.assign(new Error("blocked"), { name: "NotAllowedError" })
const flush = () => act(async () => { await Promise.resolve() })
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

let narrow = false
beforeEach(() => {
  narrow = false
  window.matchMedia = vi.fn(() => ({ matches: narrow, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn() })) as never
  vi.useFakeTimers()
  audio.play.mockReset()
  audio.setVolume.mockReset()
  Object.assign(audio.state, { playing: false, position: 0, volume: 0.35, muted: false, volumeChosen: false })
})
afterEach(() => {
  vi.useRealTimers()
})

describe("T57 : le calque « Touche l'écran »", () => {
  it("s'affiche tout de suite quand le navigateur refuse play()", async () => {
    audio.play.mockRejectedValue(blocked())
    const now = Date.now()
    render(<MultiplayerGameClient user={presenter} serverNow={now} onAnswer={vi.fn()} mode="event" state={round(1, now)} />)
    expect(screen.queryByTestId("sound-unlock")).toBeNull()
    await advance(1_000)
    const calque = screen.getByRole("button", { name: "Touche l'écran pour lancer le son" })
    expect(calque).toBe(document.activeElement)
  })

  it("s'affiche si rien ne tourne 2 s apres le depart", async () => {
    // play() ne rend jamais la main : l'extrait ne demarre pas.
    audio.play.mockReturnValue(new Promise(() => {}))
    const now = Date.now()
    render(<MultiplayerGameClient user={presenter} serverNow={now} onAnswer={vi.fn()} mode="event" state={round(1, now)} />)
    await advance(2_500)
    expect(screen.queryByTestId("sound-unlock")).toBeNull()
    await advance(600)
    expect(screen.getByTestId("sound-unlock")).toBeTruthy()
  })

  it("reste cache quand l'extrait tourne", async () => {
    audio.play.mockImplementation(async () => {
      audio.state.playing = true
      return {}
    })
    const now = Date.now()
    render(<MultiplayerGameClient user={presenter} serverNow={now} onAnswer={vi.fn()} mode="event" state={round(1, now)} />)
    await advance(2_800)
    audio.state.position = 1.9
    await advance(400)
    expect(screen.queryByTestId("sound-unlock")).toBeNull()
  })

  it("disparait au tap, et le son repart a la bonne position", async () => {
    audio.play.mockRejectedValueOnce(blocked())
    const now = Date.now()
    render(<MultiplayerGameClient user={presenter} serverNow={now} onAnswer={vi.fn()} mode="event" state={round(1, now)} />)
    await advance(1_000)
    expect(screen.getByTestId("sound-unlock")).toBeTruthy()
    await advance(3_000)
    audio.play.mockResolvedValue({})
    fireEvent.click(screen.getByTestId("sound-unlock"))
    await flush()
    expect(screen.queryByTestId("sound-unlock")).toBeNull()
    const seekTo = audio.play.mock.lastCall?.[0]?.seekTo as number
    expect(seekTo).toBeGreaterThan(2.5)
    expect(seekTo).toBeLessThan(3.5)
  })

  it("revient au tap si le navigateur bloque encore", async () => {
    audio.play.mockRejectedValue(blocked())
    const now = Date.now()
    render(<MultiplayerGameClient user={presenter} serverNow={now} onAnswer={vi.fn()} mode="event" state={round(1, now)} />)
    await advance(1_000)
    fireEvent.click(screen.getByTestId("sound-unlock"))
    await flush()
    expect(screen.getByTestId("sound-unlock")).toBeTruthy()
  })

  it("la manche suivante reessaie sans calque", async () => {
    audio.play.mockRejectedValueOnce(blocked())
    const now = Date.now()
    const props = { user: presenter, onAnswer: vi.fn(), mode: "event" as const }
    const { rerender } = render(<MultiplayerGameClient {...props} serverNow={now} state={round(1, now)} />)
    await advance(1_000)
    expect(screen.getByTestId("sound-unlock")).toBeTruthy()
    audio.play.mockResolvedValue({})
    const later = now + 30_000
    rerender(<MultiplayerGameClient {...props} serverNow={later} state={round(2, later)} />)
    await flush()
    expect(screen.queryByTestId("sound-unlock")).toBeNull()
  })

  it("jamais sur le telephone d'un joueur quand l'ecran central diffuse", async () => {
    audio.play.mockRejectedValue(blocked())
    const now = Date.now()
    render(<MultiplayerGameClient user={phone} serverNow={now} onAnswer={vi.fn()} mode="event" state={round(1, now)} />)
    await advance(4_000)
    expect(audio.play).not.toHaveBeenCalled()
    expect(screen.queryByTestId("sound-unlock")).toBeNull()
  })

  it("s'efface tout seul quand le son repart sans le tap (retour sur l'onglet)", async () => {
    audio.play.mockRejectedValue(blocked())
    const now = Date.now()
    render(<MultiplayerGameClient user={presenter} serverNow={now} onAnswer={vi.fn()} mode="event" state={round(1, now)} />)
    await advance(1_000)
    expect(screen.getByTestId("sound-unlock")).toBeTruthy()
    // audioManager.resume() a relance l'extrait : il joue et avance.
    audio.state.playing = true
    audio.state.position = 1
    await advance(500)
    audio.state.position = 1.5
    await advance(600)
    expect(screen.queryByTestId("sound-unlock")).toBeNull()
  })

  it("est un dialogue annonce, et rend le focus a l'element d'avant", async () => {
    audio.play.mockRejectedValueOnce(blocked())
    const before = document.createElement("input")
    document.body.appendChild(before)
    before.focus()
    const now = Date.now()
    render(<MultiplayerGameClient user={presenter} serverNow={now} onAnswer={vi.fn()} mode="event" state={round(1, now)} />)
    before.focus()
    await advance(1_000)
    const dialog = screen.getByRole("dialog", { name: "Touche l'écran pour lancer le son" })
    expect(dialog.getAttribute("aria-modal")).toBe("true")
    expect(screen.getByRole("alert").textContent).toBe("Touche l'écran pour lancer le son")
    expect(document.activeElement).toBe(screen.getByTestId("sound-unlock"))
    audio.play.mockResolvedValue({})
    fireEvent.click(screen.getByTestId("sound-unlock"))
    await flush()
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(document.activeElement).toBe(before)
    before.remove()
  })

  it("lecture interrompue (AbortError) : pas de demande de lien neuf", async () => {
    audio.play.mockRejectedValue(Object.assign(new Error("interrupted"), { name: "AbortError" }))
    const onPreviewBroken = vi.fn()
    const now = Date.now()
    render(<MultiplayerGameClient user={presenter} serverNow={now} onAnswer={vi.fn()} mode="event" onPreviewBroken={onPreviewBroken} state={round(1, now)} />)
    await advance(1_000)
    expect(onPreviewBroken).not.toHaveBeenCalled()
    expect(screen.queryByTestId("sound-unlock")).toBeNull()
  })
})

describe("T57 : hors table, rien ne change", () => {
  it("entre amis (et dans l'activite Discord) : pas de calque, le premier tap relance le son", async () => {
    audio.play.mockRejectedValueOnce(blocked())
    const now = Date.now()
    render(<MultiplayerGameClient user={phone} serverNow={now} onAnswer={vi.fn()} mode="friends" state={round(1, now, "friends")} />)
    await advance(1_000)
    expect(audio.play).toHaveBeenCalledTimes(1)
    await advance(3_000)
    expect(screen.queryByTestId("sound-unlock")).toBeNull()
    audio.play.mockResolvedValue({})
    fireEvent.pointerDown(document.body)
    await flush()
    expect(audio.play).toHaveBeenCalledTimes(2)
    // Comme avant : pas de saut de position au tap.
    expect(audio.play.mock.lastCall?.[0]?.seekTo).toBeUndefined()
  })

  it("streamer : rien ne tourne a 2 s, toujours pas de calque", async () => {
    audio.play.mockReturnValue(new Promise(() => {}))
    const now = Date.now()
    render(<MultiplayerGameClient user={phone} serverNow={now} onAnswer={vi.fn()} mode="streamer" state={round(1, now, "streamer")} />)
    await advance(4_000)
    expect(screen.queryByTestId("sound-unlock")).toBeNull()
  })

  it("entre amis : pas de rapport du son", async () => {
    audio.play.mockRejectedValue(blocked())
    const onSoundReport = vi.fn()
    const now = Date.now()
    render(<MultiplayerGameClient user={phone} serverNow={now} onAnswer={vi.fn()} mode="friends" onSoundReport={onSoundReport} state={round(1, now, "friends")} />)
    await advance(6_000)
    expect(onSoundReport).not.toHaveBeenCalled()
  })
})

describe("T57 : le rapport du son", () => {
  it("part une fois par manche, 3 s apres le depart, sans rien de la reponse", async () => {
    audio.play.mockRejectedValue(blocked())
    const onSoundReport = vi.fn()
    const now = Date.now()
    const props = { user: presenter, onAnswer: vi.fn(), mode: "event" as const, onSoundReport }
    const { rerender } = render(<MultiplayerGameClient {...props} serverNow={now} state={round(4, now)} />)
    await advance(3_800)
    expect(onSoundReport).not.toHaveBeenCalled()
    await advance(300)
    expect(onSoundReport).toHaveBeenCalledTimes(1)
    expect(onSoundReport).toHaveBeenCalledWith({ round: 4, result: "not_allowed", paused: true, advancing: false, volume: 0.35, muted: false })
    rerender(<MultiplayerGameClient {...props} serverNow={now + 1} state={round(4, now)} />)
    await advance(10_000)
    expect(onSoundReport).toHaveBeenCalledTimes(1)
  })

  it("pas de rapport depuis un telephone qui ne diffuse pas", async () => {
    const onSoundReport = vi.fn()
    const now = Date.now()
    render(<MultiplayerGameClient user={phone} serverNow={now} onAnswer={vi.fn()} mode="event" onSoundReport={onSoundReport} state={round(1, now)} />)
    await advance(6_000)
    expect(onSoundReport).not.toHaveBeenCalled()
  })
})

describe("T57 : le volume de depart", () => {
  it("autour d'une table, l'ecran central part a 100 %", async () => {
    audio.play.mockResolvedValue({})
    const now = Date.now()
    render(<MultiplayerGameClient user={presenter} serverNow={now} onAnswer={vi.fn()} mode="event" state={round(1, now)} />)
    await flush()
    expect(audio.setVolume).toHaveBeenCalledWith(1)
  })

  it("entre amis, l'ordinateur garde le volume par defaut", async () => {
    audio.play.mockResolvedValue({})
    const now = Date.now()
    render(<MultiplayerGameClient user={phone} serverNow={now} onAnswer={vi.fn()} mode="friends" state={round(1, now, "friends")} />)
    await flush()
    expect(audio.setVolume).not.toHaveBeenCalledWith(1)
  })
})
