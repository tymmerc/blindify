import { describe, expect, it } from "vitest"
import { playResultOf, soundDelay, soundRunning, startVolume } from "./roundSound"

describe("startVolume : le volume de depart par mode (T57)", () => {
  const desk = { narrowScreen: false, chosen: false, current: 0.35 }

  it("autour d'une table, l'ecran qui diffuse part a 100 %", () => {
    expect(startVolume({ ...desk, mode: "event" })).toBe(1)
  })

  it("entre amis et streamer, l'ordinateur garde son volume", () => {
    expect(startVolume({ ...desk, mode: "friends" })).toBe(0.35)
    expect(startVolume({ ...desk, mode: "streamer" })).toBe(0.35)
  })

  it("sur telephone, 100 % dans tous les modes", () => {
    expect(startVolume({ ...desk, narrowScreen: true, mode: "friends" })).toBe(1)
  })

  it("un volume regle a la main est garde", () => {
    expect(startVolume({ mode: "event", narrowScreen: false, chosen: true, current: 0.6 })).toBe(0.6)
  })
})

describe("soundRunning", () => {
  it("l'extrait joue et avance", () => {
    expect(soundRunning({ playing: true, position: 1.2 }, { playing: true, position: 1.5 })).toBe(true)
  })

  it("en pause, ou fige (chargement qui ne vient pas)", () => {
    expect(soundRunning({ playing: true, position: 1.2 }, { playing: false, position: 1.5 })).toBe(false)
    expect(soundRunning({ playing: true, position: 0 }, { playing: true, position: 0 })).toBe(false)
  })
})

describe("playResultOf", () => {
  it("separe le blocage du navigateur des autres erreurs", () => {
    expect(playResultOf(Object.assign(new Error("x"), { name: "NotAllowedError" }))).toBe("not_allowed")
    expect(playResultOf(Object.assign(new Error("x"), { name: "NotSupportedError" }))).toBe("error")
    expect(playResultOf(null)).toBe("error")
  })
})

describe("soundDelay", () => {
  it("compte depuis le depart de l'extrait", () => {
    expect(soundDelay(10_000, 7_000, 2_000)).toBe(5_000)
  })

  it("laisse le meme temps a un ecran arrive en cours de manche", () => {
    expect(soundDelay(10_000, 20_000, 2_000)).toBe(2_000)
  })
})
