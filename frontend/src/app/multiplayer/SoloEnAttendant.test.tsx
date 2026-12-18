/**
 * T62 : l'hote seul dans sa salle d'attente se voit proposer un solo sur sa
 * musique deja importee (« Entre amis » sur le site, « Autour d'une table »
 * quand il joue aussi). Nouvel onglet : la salle garde sa connexion.
 */
import { useEffect } from "react"
import { render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { LobbyRendererProps } from "./lobbyTypes"

const lib = vi.hoisted(() => ({ links: [] as { track_count: number | string; active: boolean }[], raised: [] as unknown[] }))

vi.mock("@/components/import/MusicLibrary", () => ({
  MusicLibrary: ({ onLinksChange }: { onLinksChange?: (l: unknown[]) => void }) => {
    useEffect(() => { onLinksChange?.(lib.links) }, [onLinksChange])
    return <p>Bibliotheque</p>
  },
}))
vi.mock("@/components/import/ProfileImportBlock", () => ({ ProfileImportBlock: () => <p>Import par lien</p> }))
vi.mock("./LobbyDock", () => ({ LobbyDock: ({ raised }: { raised: unknown }) => { lib.raised.push(raised); return null } }))
vi.mock("./RecentPlayers", () => ({ RecentPlayers: () => null }))

import { FriendsLobbyView } from "./FriendsLobbyView"
import { EventLobbyView } from "./EventLobbyView"

const HOST = { user_id: 12, username: "Tym" }
const FRIEND = { user_id: 13, username: "Zoe" }
const ROOM = { id: 41, room_code: "ABC123", host_user_id: 12, status: "waiting", max_players: 12, question_count: 10, difficulty: "normal" }
const LINE = /en attendant tes amis/i

function props(over: Partial<LobbyRendererProps>): LobbyRendererProps {
  return {
    mode: "friends", view: "hosting", surface: "web", lobbyStatus: "idle", joinCode: "ABC123", setJoinCode: vi.fn(), joining: false,
    onHost: vi.fn(), onJoinSubmit: vi.fn(), participants: [HOST], scores: {}, friends: [], friendsLoading: false,
    friendsError: null, activeFriends: [], onQuickJoin: vi.fn(), onInviteFriend: vi.fn(), onStart: vi.fn(), starting: false, invites: [],
    onAcceptInvite: vi.fn(), canStart: false, isHost: true, isGuest: false, room: ROOM, currentUserId: 12, onSendChat: vi.fn(),
    ...over,
  } as unknown as LobbyRendererProps
}

beforeEach(() => {
  lib.links = [{ track_count: "49", active: true }]
  lib.raised = []
})

describe("« Entre amis » : seul dans la salle, proposer le solo", () => {
  it("l'hote seul avec sa musique : la ligne mene au solo sur sa bibliotheque, dans un nouvel onglet", async () => {
    render(<FriendsLobbyView {...props({})} />)
    const line = await screen.findByTestId("lobby-solo-en-attendant")
    expect(line).toHaveTextContent("En attendant tes amis, lance une partie solo avec ta playlist")
    const link = screen.getByRole("link", { name: /lance une partie solo avec ta playlist\s?\(s.ouvre dans un nouvel onglet\)/i })
    expect(link).toHaveAttribute("target", "_blank")
    expect(link).toHaveAttribute("rel", expect.stringContaining("noopener"))
    const url = new URL(link.getAttribute("href") ?? "", "https://blindz.app")
    expect(url.pathname).toMatch(/\/solo\/$/)
    expect(url.searchParams.get("source")).toBe("library")
    expect(url.searchParams.has("quickUrl")).toBe(false)
    // La barre du bas s'allonge sur telephone : la bulle du chat monte d'un cran.
    expect(lib.raised.at(-1)).toBe("high")
  })

  it("un ami arrive : la ligne disparait", async () => {
    const { rerender } = render(<FriendsLobbyView {...props({})} />)
    await screen.findByTestId("lobby-solo-en-attendant")
    rerender(<FriendsLobbyView {...props({ participants: [HOST, FRIEND] })} />)
    expect(screen.queryByText(LINE)).not.toBeInTheDocument()
    expect(lib.raised.at(-1)).toBe(true)
  })

  it("sans musique importee : pas de ligne (le champ d'import est a cote)", async () => {
    lib.links = []
    render(<FriendsLobbyView {...props({})} />)
    await screen.findByText("Bibliotheque")
    expect(screen.queryByText(LINE)).not.toBeInTheDocument()
  })

  it("un invite seul ne la voit pas", async () => {
    render(<FriendsLobbyView {...props({ view: "waiting", isHost: false, currentUserId: 13, participants: [FRIEND] })} />)
    await screen.findByText("Bibliotheque")
    expect(screen.queryByText(LINE)).not.toBeInTheDocument()
  })

  it("jamais dans l'Activite Discord (pas de nouvel onglet dans l'iframe)", () => {
    render(<FriendsLobbyView {...props({ surface: "discord", onEditMusic: vi.fn() })} />)
    expect(screen.queryByText(LINE)).not.toBeInTheDocument()
  })
})

describe("« Autour d'une table » : l'hote qui joue aussi, seul", () => {
  const table = (over: Partial<LobbyRendererProps>, hostPlays: boolean) =>
    props({ mode: "event", room: { ...ROOM, host_plays: hostPlays } as never, ...over })

  it("seul a table en jouant aussi : la ligne sous « Il faut au moins un autre joueur »", async () => {
    render(<EventLobbyView {...table({}, true)} />)
    expect(screen.getByText("Il faut au moins un autre joueur pour lancer.")).toBeInTheDocument()
    expect(await screen.findByTestId("lobby-solo-en-attendant")).toHaveTextContent(LINE)
    expect(lib.raised.at(-1)).toBe("high")
  })

  it("un joueur arrive : plus de ligne", async () => {
    render(<EventLobbyView {...table({ participants: [HOST, FRIEND] }, true)} />)
    await screen.findByText("Bibliotheque")
    expect(screen.queryByText(LINE)).not.toBeInTheDocument()
  })

  it("l'hote qui presente seulement : pas de solo propose, meme seul", async () => {
    render(<EventLobbyView {...table({ participants: [] }, false)} />)
    await screen.findByText("Bibliotheque")
    expect(screen.queryByText(LINE)).not.toBeInTheDocument()
  })
})
