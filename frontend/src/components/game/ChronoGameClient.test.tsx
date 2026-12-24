/**
 * Fin du chrono (avis d'un joueur, 24/12) : ce qui est tape quand le temps
 * tombe compte sans appuyer sur « Valider », et jamais deux fois.
 */
import { act, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }))
vi.mock("@/lib/audioManager", () => ({
  audioManager: { play: vi.fn(async () => undefined), stop: vi.fn() },
  playCorrectSound: vi.fn(),
  playPartialSound: vi.fn(),
  playWrongSound: vi.fn(),
}))
vi.mock("./EndFeedback", () => ({ EndFeedback: () => null }))

import { ChronoGameClient, type ChronoStats } from "./ChronoGameClient"

const tracks = [
  { id: "1", title: "Macaroni", artist: "Leto", audio_url: "https://extrait.test/1.mp3" },
  { id: "2", title: "Bolide", artist: "Ninho", audio_url: "https://extrait.test/2.mp3" },
] as never
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms) })

function start() {
  const onGameComplete = vi.fn<(s: ChronoStats) => void>()
  render(<ChronoGameClient tracks={tracks} durationSeconds={10} onGameComplete={onGameComplete} />)
  wait(3_100)
  const [title, artist] = screen.getAllByRole("textbox")
  return { onGameComplete, title, artist }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe("fin du chrono", () => {
  it("le titre tape sans valider compte quand le temps tombe", () => {
    const { onGameComplete, title } = start()
    fireEvent.change(title, { target: { value: "macaroni" } })
    wait(10_500)
    expect(onGameComplete).toHaveBeenCalledTimes(1)
    const stats = onGameComplete.mock.calls[0][0]
    expect(stats.attempted).toBe(1)
    expect(stats.correct).toBe(1)
    expect(stats.points).toBeGreaterThan(0)
  })

  it("une reponse fausse ou rien de tape : aucun point", () => {
    const { onGameComplete, artist } = start()
    fireEvent.change(artist, { target: { value: "jul" } })
    wait(10_500)
    expect(onGameComplete.mock.calls[0][0]).toMatchObject({ attempted: 0, correct: 0, points: 0 })
  })

  it("valide juste avant la fin : compte une seule fois", () => {
    const { onGameComplete, title, artist } = start()
    wait(9_500)
    fireEvent.change(title, { target: { value: "macaroni" } })
    fireEvent.change(artist, { target: { value: "leto" } })
    fireEvent.submit(title.closest("form")!)
    wait(1_000)
    const stats = onGameComplete.mock.calls[0][0]
    expect(stats.attempted).toBe(1)
    expect(stats.correct).toBe(1)
  })
})
