/**
 * « On devine » (T55) dans les reglages de la salle : un groupe de boutons
 * radio etiquete, sauve au clic chez l'hote, en lecture seule chez l'invite.
 */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { MultiplayerRoom } from "@/lib/types"

const updateRoomConfig = vi.fn((..._args: unknown[]) => Promise.resolve({}))
vi.mock("@/lib/api", () => ({ api: { updateRoomConfig: (...args: unknown[]) => updateRoomConfig(...args) } }))

import { RoundSettings } from "./lobbyKit"

const ROOM: MultiplayerRoom = { id: 41, room_code: "ABC123", host_user_id: 7, status: "waiting", max_players: 12, question_count: 10, difficulty: "normal" }

beforeEach(() => updateRoomConfig.mockClear())
afterEach(() => cleanup())

describe("RoundSettings : On devine", () => {
  it("un groupe radio etiquete, titre et artiste par defaut", () => {
    render(<RoundSettings room={ROOM} accent="rgb(var(--c-terra))" accentText="rgb(var(--c-on-ink))" withGuess />)
    const group = screen.getByRole("group", { name: "On devine" })
    const radios = within(group).getAllByRole("radio")
    expect(radios.map(r => r.getAttribute("value"))).toEqual(["both", "title", "artist"])
    expect(within(group).getByRole("radio", { name: "Titre et artiste" })).toBeChecked()
  })

  it("l'hote choisit l'artiste seul : le choix part au serveur", () => {
    render(<RoundSettings room={ROOM} accent="rgb(var(--c-terra))" accentText="rgb(var(--c-on-ink))" withGuess />)
    fireEvent.click(screen.getByRole("radio", { name: "L'artiste" }))
    expect(screen.getByRole("radio", { name: "L'artiste" })).toBeChecked()
    expect(updateRoomConfig).toHaveBeenCalledWith("ABC123", { guessMode: "artist" })
  })

  it("l'invite voit le choix de l'hote sans pouvoir le changer", () => {
    render(<RoundSettings room={{ ...ROOM, guess_mode: "title" }} accent="rgb(var(--c-terra))" accentText="rgb(var(--c-on-ink))" readOnly withGuess />)
    const title = screen.getByRole("radio", { name: "Le titre" })
    expect(title).toBeChecked()
    expect(title).toBeDisabled()
    fireEvent.click(screen.getByRole("radio", { name: "L'artiste" }))
    expect(updateRoomConfig).not.toHaveBeenCalled()
  })

  it("pas de choix sans withGuess (mode streamer)", () => {
    render(<RoundSettings room={ROOM} accent="rgb(var(--c-terra))" accentText="rgb(var(--c-on-ink))" />)
    expect(screen.queryByRole("group", { name: "On devine" })).toBeNull()
  })
})
