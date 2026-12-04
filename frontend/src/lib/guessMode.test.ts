import { describe, expect, it } from "vitest"
import { answersCaption, asksArtist, asksTitle, GUESS_MODE_CHOICES, toGuessMode } from "./guessMode"

describe("guessMode (T55)", () => {
  it("vide ou inconnu : titre et artiste", () => {
    expect([undefined, null, "", "tout", "TITLE"].map(toGuessMode)).toEqual(["both", "both", "both", "both", "both"])
    expect(toGuessMode("title")).toBe("title")
    expect(toGuessMode("artist")).toBe("artist")
  })

  it("les champs affiches suivent le choix", () => {
    expect(GUESS_MODE_CHOICES.map(c => [asksTitle(c.value), asksArtist(c.value)])).toEqual([[true, true], [true, false], [false, true]])
    expect(GUESS_MODE_CHOICES.map(c => answersCaption(c.value))).toEqual(["titre · artiste", "titre", "artiste"])
  })
})
