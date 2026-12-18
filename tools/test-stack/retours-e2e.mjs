// Retours de fin de partie, de bout en bout sur la pile de test :
//   1. un solo sur telephone (390x844) jusqu'a l'ecran de fin : avis « Pas trop »
//      (« Merci, c'est noté. » et le champ « pourquoi » de T32), puis un bug
//      avec texte (dont du HTML, pour verifier l'echappement) ;
//   2. un solo sur ordinateur (1440x900) : avis « Oui », formulaire de bug
//      ouvert puis referme a Echap ;
//   3. une partie « a distance » (deux bots + un telephone) jusqu'a l'ecran de
//      resultats : bug signale depuis le telephone, le backend doit retrouver
//      la partie par le code de la salle ;
//   4. les lignes de game_feedback dans la base DE TEST ;
//   (apres la revue) un 429 simule a l'ecran, l'affichage du tableau de bord
//   quand on change vite de filtre, puis par l'API : version hors format
//   gardee sans version, texte nettoye (sens d'ecriture, invisibles, lignes
//   vides) et vrai 429 de la limite par adresse ;
//   5. l'onglet Retours du tableau de bord, servi en local contre la base de
//      test, puis contre une base vide (« table pas encore creee ») ;
//   6. (T64) une partie entre amis lancee par l'hote dans son navigateur, une
//      invitee sur telephone et un bot : en bas de l'ecran de fin, la question
//      « Ça s'est bien passé ? » chez l'invitee ET chez l'hote, leurs deux
//      « Oui » en base rattaches a la partie ; puis une 2e partie, ou le
//      message de Tym prend la place de la question des deux cotes.
//
//   tools/test-stack/campagne-ref.sh <branche> --script <ce fichier> [--out DOSSIER]
//
// Captures dans --out (defaut : /opt/mira/dossier/preuves/2026-10-05-blindz-retours).
// Code de sortie 1 au moindre probleme.
import { chromium, devices } from "@playwright/test"
import { execFileSync, spawn } from "node:child_process"
import fs from "node:fs"
import http from "node:http"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { APP, heardTrack, newPage, sleep } from "./probe.mjs"
import { forgetOracle, psql, seedUser, CONTAINER } from "./testdb.mjs"
import { Bot, api, rng } from "./bot.mjs"

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.resolve(HERE, "../..")
const NODE = process.execPath
const LINK = "https://www.deezer.com/fr/playlist/"
const args = process.argv.slice(2)
const OUT = args.includes("--out") ? args[args.indexOf("--out") + 1] : "/opt/mira/dossier/preuves/2026-10-05-blindz-retours"
// Balise, guillemets et apostrophe : le tableau de bord doit tout afficher tel quel.
const BUG_TEXT = `Le son a coupé à la manche 3 <img src=x onerror=alert(1)> "l'écran" a figé`
const ROOM_BUG_TEXT = "Mon tel a perdu la salle à la manche 2"
const STACK_DB = "postgres://blindify:test@127.0.0.1:5436/blindify_test"
// Textes d'aujourd'hui (EndFeedback.tsx, StudentNote.tsx).
const THANKS = "Merci, c'est noté."
const NOTE_LABEL = "Un mot pour l'étudiant derrière Blindz"

fs.mkdirSync(OUT, { recursive: true })
const problems = []
const notes = []
const shots = []
const check = (ok, what) => { (ok ? notes : problems).push(what); console.log(`${ok ? "[ok]" : "[ECHEC]"} ${what}`) }
const shot = async (page, name, opts = {}) => {
  const f = path.join(OUT, `${name}.png`)
  await page.screenshot({ path: f, ...opts })
  shots.push(f)
}

/** Un solo de 5 manches jusqu'a « Partie terminee », reponses justes. */
async function playSolo(page, linkSeed) {
  await page.goto(`${APP}/solo/`, { waitUntil: "networkidle", timeout: 60000 })
  await page.getByPlaceholder(/open\.spotify\.com\/user/).first().fill(`${LINK}${linkSeed % 40}`)
  await page.getByRole("button", { name: "5", exact: true }).first().click()
  await page.getByRole("button", { name: /lancer le blind test/i }).click()
  for (let round = 1; round <= 5; round++) {
    const input = page.getByPlaceholder(/morceau qui tourne/i)
    await input.waitFor({ timeout: 30000 })
    const t = await heardTrack(page)
    await input.fill(t?.title ?? "?")
    await page.getByPlaceholder(/qui chante/i).fill(t?.artist ?? "?").catch(() => {})
    await page.getByRole("button", { name: /^valider$/i }).click()
    const next = page.getByRole("button", { name: /manche suivante|terminer/i })
    await Promise.race([
      next.waitFor({ timeout: 15000 }),
      page.getByText(/partie terminée/i).first().waitFor({ timeout: 15000 }),
    ]).catch(() => {})
    await sleep(1200)
    if (await next.isVisible().catch(() => false)) await next.click()
  }
  await page.getByText(/partie terminée/i).first().waitFor({ timeout: 20000 })
  await sleep(2500) // animations de l'ecran de fin
}

const block = page => page.getByRole("region", { name: /ça s'est bien passé/i })
// Deux « Envoyer » quand l'avis est donne : celui du champ « pourquoi » (T32)
// et celui du bug. On vise le formulaire du bug.
const bugSend = page => block(page).locator("form").filter({ has: page.getByLabel("Qu'est-ce qui s'est passé ?") }).getByRole("button", { name: "Envoyer" })

async function phoneGame(browser) {
  const { ctx, page } = await newPage(browser, { ...devices["iPhone 13"] }, "telephone", problems)
  try {
    await playSolo(page, 11)
    const region = block(page)
    check(await region.isVisible(), "telephone : le bloc « Ça s'est bien passé ? » est sous les resultats du solo")
    await shot(page, "1-solo-fin-390x844-page", { fullPage: true })
    await region.scrollIntoViewIfNeeded()
    await shot(page, "2-solo-fin-390x844-bloc")

    await region.getByRole("button", { name: "Pas trop" }).click()
    await page.getByText(THANKS).waitFor({ timeout: 10000 })
    check(await region.getByRole("button", { name: "Pas trop" }).getAttribute("aria-pressed") === "true", "telephone : « Pas trop » envoye, « Merci, c'est noté. » affiche")
    // Depuis T32, le champ « pourquoi » s'ouvre tout de suite apres l'avis.
    check(await page.getByLabel("Qu'est-ce qui a coincé ?").isVisible(), "telephone : le champ « Qu'est-ce qui a coincé ? » s'ouvre apres « Pas trop »")

    await region.getByRole("button", { name: "Signaler un bug" }).click()
    const field = page.getByLabel("Qu'est-ce qui s'est passé ?")
    check(await field.evaluate(el => el === document.activeElement), "telephone : le champ du bug a le focus a l'ouverture")
    await field.fill(BUG_TEXT)
    await region.scrollIntoViewIfNeeded()
    await shot(page, "3-solo-bug-ouvert-390x844")
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    check(overflow <= 2, `telephone : pas de debordement horizontal avec le formulaire ouvert (${overflow} px)`)

    await bugSend(page).click()
    await page.getByText("Merci, on regarde ça.").waitFor({ timeout: 10000 })
    check(true, "telephone : bug envoye, remerciement affiche")
    await shot(page, "4-solo-bug-envoye-390x844")
  } finally {
    await ctx.close().catch(() => {})
  }
}

async function desktopGame(browser) {
  const { ctx, page } = await newPage(browser, { viewport: { width: 1440, height: 900 } }, "ordinateur", problems)
  try {
    await playSolo(page, 23)
    const region = block(page)
    check(await region.isVisible(), "ordinateur : le bloc est sous les resultats du solo")
    await region.scrollIntoViewIfNeeded()
    await shot(page, "5-solo-fin-1440x900")
    // Premier envoi refuse par un 429 simule (rien n'arrive au backend) : le
    // message doit dire qu'il y a eu trop d'envois, et laisser reessayer.
    await page.route("**/api/feedback", route => route.fulfill({
      status: 429,
      contentType: "application/json",
      body: JSON.stringify({ success: false, data: null, error: { code: "rate_limited", message: "Trop de retours d'un coup." } }),
    }))
    await region.getByRole("button", { name: "Oui" }).click()
    await page.getByText(/Beaucoup d'envois d'un coup/).waitFor({ timeout: 10000 })
    check(await region.getByRole("button", { name: "Oui" }).isEnabled(), "ordinateur : 429 simule, message « Beaucoup d'envois d'un coup », bouton de nouveau actif")
    await shot(page, "5b-solo-429-1440x900")
    await page.unroute("**/api/feedback")
    await region.getByRole("button", { name: "Oui" }).click()
    await page.getByText(THANKS).waitFor({ timeout: 10000 })
    check(await page.getByLabel("Qu'est-ce qui t'a plu ?").isVisible(), "ordinateur : « Oui » envoye et confirme, champ « Qu'est-ce qui t'a plu ? » ouvert")
    await region.getByRole("button", { name: "Signaler un bug" }).click()
    await page.getByLabel("Qu'est-ce qui s'est passé ?").waitFor()
    await region.scrollIntoViewIfNeeded()
    await shot(page, "6-solo-bug-ouvert-1440x900")
    await page.keyboard.press("Escape")
    const closed = !(await page.getByLabel("Qu'est-ce qui s'est passé ?").isVisible().catch(() => false))
    check(closed, "ordinateur : Echap referme le formulaire sans rien envoyer")
  } finally {
    await ctx.close().catch(() => {})
  }
}

function checkRows(room) {
  const commit = execFileSync("git", ["-C", "/opt/blindify/.test-stack/front", "rev-parse", "--short", "HEAD"]).toString().trim()
  const rows = psql(`SELECT kind, coalesce(answer, '-'), mode, (session_id IS NOT NULL)::text, coalesce(message, '-'),
                            coalesce(app_version, '-'), (user_agent IS NOT NULL)::text
                     FROM game_feedback ORDER BY id`).split("\n").filter(Boolean).map(l => l.split("|"))
  fs.writeFileSync(path.join(OUT, "game_feedback-pile.txt"), psql(`SELECT id, kind, answer, mode, session_id, game_code, app_version, created_at, left(user_agent, 60) AS user_agent, message FROM game_feedback ORDER BY id`) + "\n")
  console.log(rows.map(r => r.join(" | ")).join("\n"))
  check(rows.length === 4, `base de test : 4 lignes dans game_feedback (${rows.length})`)
  // Le solo lance par un lien (quick play) n'ecrit aucune partie en base
  // (session id 0 cote client) : session_id reste vide, c'est attendu.
  const [pasTrop, bug, oui, roomBug] = rows
  check(pasTrop?.slice(0, 4).join() === "avis,pas_trop,solo,false", "base : avis « pas_trop » du solo telephone, sans partie en base (solo par lien)")
  check(bug?.[0] === "bug" && bug?.[1] === "-" && bug?.[2] === "solo" && bug?.[4] === BUG_TEXT, "base : bug du solo avec son texte intact, balises comprises")
  check(oui?.slice(0, 4).join() === "avis,oui,solo,false", "base : avis « oui » du solo ordinateur")
  check(roomBug?.slice(0, 3).join() === "bug,-,friends" && roomBug?.[4] === ROOM_BUG_TEXT, "base : bug de la partie a distance avec son texte")
  const linked = psql(`SELECT session_id, game_code FROM game_feedback WHERE mode = 'friends'`)
  check(room && linked === `${room.sessionId}|${room.code}`, `base : bug a distance rattache a sa partie par le code de salle (${linked}, attendu ${room?.sessionId}|${room?.code})`)
  check(rows.every(r => r[5] === commit), `base : version du front = commit teste (${commit})`)
  check(rows.every(r => r[6] === "true"), "base : navigateur enregistre")
}

/** Identite invite creee par l'assistant /jouer/ (comme browser.mjs). */
async function wizard(page, name, join) {
  await page.goto(`${APP}/jouer/?join=${join}`, { waitUntil: "networkidle", timeout: 60000 })
  await page.locator("input:not([type=file])").first().fill(name)
  await page.getByRole("button", { name: /continuer/i }).click()
  for (let i = 0; i < 40 && !page.__uid; i++) await sleep(250)
  if (!page.__uid) throw new Error(`${name} : aucune identite creee`)
}

/**
 * Partie « a distance » de 4 manches : deux bots et un telephone. Le telephone
 * ne repond pas (les manches se ferment a la minuterie), il attend l'ecran de
 * resultats, verifie le bloc et signale un bug. Le client ne connait que le
 * code de la salle : le backend doit retrouver la partie.
 */
async function remoteGame(browser) {
  const host = new Bot({ name: "HoteRetours", plan: () => ({ action: "proche" }), random: rng(501) })
  const other = new Bot({ name: "AutreRetours", plan: () => ({ action: "faux" }), random: rng(502) })
  const { ctx, page } = await newPage(browser, { ...devices["iPhone 13"] }, "a distance", problems)
  try {
    await host.enter(); await other.enter()
    seedUser(host.id, [0, 1, 2, 3, 4, 5, 6, 7]); seedUser(other.id, [8, 9, 10, 11, 12, 13, 14, 15])
    const created = await api("/api/rooms/create", { method: "POST", token: host.token, body: { mode: "friends", questionCount: 4 } })
    const code = created.data?.room?.room_code
    if (!code) throw new Error(`creation de salle refusee (${created.status})`)
    await api(`/api/rooms/${code}/config`, { method: "POST", token: host.token, body: { questionCount: 4, roundSeconds: 12 } })
    host.code = code; await host.connect(); host.socket.emit("room:join", { roomCode: code })
    await other.join(code)

    await wizard(page, "Distant", code)
    seedUser(page.__uid, [16, 17, 18, 19, 20, 21, 22, 23])
    await page.getByRole("button", { name: /rejoindre la partie/i }).click({ timeout: 20000 })
    await page.locator("[data-code]").first().waitFor({ timeout: 30000 })
    await sleep(2000)
    const start = await api(`/api/rooms/${code}/start`, { method: "POST", token: host.token, body: { source: "library" } })
    if (start.status >= 400) throw new Error(`lancement refuse (${start.status})`)
    const t0 = Date.now()
    while (!host.over && Date.now() - t0 < 4 * 27000 + 30000) await sleep(500)
    check(host.over, "a distance : la partie est allee au bout")

    const region = block(page)
    await region.waitFor({ timeout: 20000 })
    await sleep(2500) // confettis et animations de l'ecran de resultats
    await region.scrollIntoViewIfNeeded()
    check(await region.isVisible(), "a distance : le bloc est sur l'ecran de resultats du telephone")
    await shot(page, "7-distance-fin-390x844")
    await region.getByRole("button", { name: "Signaler un bug" }).click()
    await page.getByLabel("Qu'est-ce qui s'est passé ?").fill(ROOM_BUG_TEXT)
    await bugSend(page).click()
    await page.getByText("Merci, on regarde ça.").waitFor({ timeout: 10000 })
    check(true, "a distance : bug envoye depuis l'ecran de resultats")

    const refused = await api("/api/feedback", { method: "POST", body: { kind: "avis", mode: "tele" } })
    check(refused.status === 400 && refused.error?.code === "invalid_mode", `api : mode inconnu refuse (${refused.status} ${refused.error?.code})`)
    return { code, sessionId: Number(psql(`SELECT session_id FROM multiplayer_rooms WHERE room_code = '${code}'`)) }
  } finally {
    host.close(); other.close()
    await ctx.close().catch(() => {})
  }
}

/* -------------------- partie entre amis (T64) -------------------- */

async function until(test, ms, what) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await test()) return true
    await sleep(250)
  }
  throw new Error(what)
}

/**
 * Descend jusqu'au bloc du bas de l'ecran de fin et dit ce qu'il montre :
 * « quick » = la question Oui / Pas trop, « note » = le message de Tym (2e
 * partie de l'appareil, voulu : compte comme affiche).
 */
async function endBlock(page) {
  const box = page.getByTestId("end-feedback")
  await box.waitFor({ state: "attached", timeout: 20000 })
  await box.scrollIntoViewIfNeeded()
  await sleep(600)
  return {
    quick: await block(page).isVisible().catch(() => false),
    note: await page.getByRole("region", { name: NOTE_LABEL }).isVisible().catch(() => false),
  }
}

/** Les deux joueurs en navigateur repondent de travers a chaque manche, jusqu'a la fin. */
async function playOut(tom, pages, rounds, seconds, label) {
  const answered = new Set()
  await until(async () => {
    const round = tom.current?.round
    for (const [i, p] of pages.entries()) {
      const input = p.getByPlaceholder(/morceau qui tourne|titre du morceau/i)
      if (round && !answered.has(`${i}:${round}`) && await input.isVisible().catch(() => false)) {
        answered.add(`${i}:${round}`)
        await input.fill(`la chanson du ${round}`, { timeout: 3000 }).catch(() => {})
        await p.getByRole("button", { name: /valider/i }).first().click({ timeout: 3000 }).catch(() => {})
      }
    }
    return tom.over
  }, rounds * (seconds + 25) * 1000, `${label} ne s'est pas terminee`)
}

/**
 * Partie entre amis comme les vraies depuis le 15/12 : l'hote cree la salle
 * « À distance » dans son navigateur (ordinateur), Zoe la rejoint sur son
 * telephone, Tom (bot) complete. Partie 1 : la question doit sortir chez
 * l'hote ET chez Zoe, et leurs deux « Oui » arriver en base, rattaches a la
 * partie. Partie 2 (retour a la salle, relance) : 2e partie de chaque
 * appareil, le message de Tym prend la place de la question.
 */
async function friendsGame(browser) {
  const ROUNDS = 5
  const SECONDS = 10
  const tom = new Bot({ name: "Tom", plan: () => ({ action: "juste" }), random: rng(6401) })
  let host = null
  let zoe = null
  try {
    host = await newPage(browser, { viewport: { width: 1440, height: 900 } }, "amis hote", problems)
    const hp = host.page
    await hp.goto(`${APP}/jouer/`, { waitUntil: "networkidle", timeout: 60000 })
    await hp.locator("input:not([type=file])").first().fill("Lea")
    await hp.getByRole("button", { name: /continuer/i }).click()
    for (let i = 0; i < 40 && !hp.__uid; i++) await sleep(250)
    if (!hp.__uid) throw new Error("hote : aucune identite creee")
    seedUser(hp.__uid, Array.from({ length: 24 }, (_, i) => i))
    await hp.getByRole("button", { name: /^continuer$/i }).click({ timeout: 20000 })
    await hp.getByText("Créer une partie").click()
    await hp.waitForURL(/\/modes/, { timeout: 30000 })
    await hp.getByText("À distance").first().click()
    await hp.getByTestId("lobby-inviter").waitFor({ timeout: 30000 })
    const code = await hp.locator("[data-code]").first().getAttribute("data-code")
    await hp.getByRole("button", { name: String(ROUNDS), exact: true }).click()
    await hp.getByRole("button", { name: `${SECONDS}s`, exact: true }).click()
    const mode = psql(`SELECT mode FROM multiplayer_rooms WHERE room_code = '${code}'`)
    check(mode === "friends", `entre amis : salle creee par l'hote dans son navigateur, mode « ${mode} »`)

    zoe = await newPage(browser, { ...devices["iPhone 13"] }, "amis invitee", problems)
    const zp = zoe.page
    await zp.goto(`${APP}/?join=${code}`, { waitUntil: "networkidle", timeout: 60000 })
    await zp.locator("input:not([type=file])").first().fill("Zoe")
    await zp.getByRole("button", { name: /continuer/i }).click()
    for (let i = 0; i < 40 && !zp.__uid; i++) await sleep(250)
    if (zp.__uid) seedUser(zp.__uid, Array.from({ length: 24 }, (_, i) => 48 + i))
    await zp.getByRole("button", { name: /rejoindre la partie/i }).click().catch(() => {})
    await zp.getByText("Tu es dans la partie").waitFor({ timeout: 60000 })

    await tom.enter()
    seedUser(tom.id, Array.from({ length: 24 }, (_, i) => 24 + i))
    const joined = await tom.join(code)
    if (!joined.ok) throw new Error(`Tom ne peut pas entrer (${joined.status} ${joined.code})`)
    tom.others = [hp.__uid, zp.__uid].filter(Boolean)
    await sleep(2500)

    // ---- partie 1 : la question chez l'invitee et chez l'hote ----
    await hp.getByRole("button", { name: /lancer la partie/i }).click()
    await until(() => tom.rounds.has(1), 30000, "la partie 1 entre amis n'a jamais commence")
    await playOut(tom, [hp, zp], ROUNDS, SECONDS, "la partie 1 entre amis")
    await hp.getByTestId("ecran-fin").waitFor({ timeout: 20000 })
    await zp.getByTestId("ecran-fin").waitFor({ timeout: 20000 })
    await sleep(7500) // le podium se revele place par place
    const sessionId = psql(`SELECT session_id FROM multiplayer_rooms WHERE room_code = '${code}'`)

    const guest1 = await endBlock(zp)
    await shot(zp, "12-amis-fin-invitee-390x844")
    check(guest1.quick || guest1.note, `entre amis, partie 1 : en bas de l'ecran de fin, l'invitee (pas hote) voit ${guest1.quick ? "« Ça s'est bien passé ? »" : guest1.note ? "le message de Tym" : "RIEN"}`)
    const host1 = await endBlock(hp)
    await shot(hp, "13-amis-fin-hote-1440x900")
    check(host1.quick || host1.note, `entre amis, partie 1 : en bas de l'ecran de fin, l'hote voit ${host1.quick ? "« Ça s'est bien passé ? »" : host1.note ? "le message de Tym" : "RIEN"}`)
    check(guest1.quick && host1.quick, "entre amis, partie 1 (1re partie des deux appareils) : c'est bien la question Oui / Pas trop des deux cotes")

    for (const [who, p, ok] of [["invitee", zp, guest1.quick], ["hote", hp, host1.quick]]) {
      if (!ok) continue
      await block(p).getByRole("button", { name: "Oui" }).click()
      await p.getByText(THANKS).waitFor({ timeout: 10000 })
      check(true, `entre amis : « Oui » envoye par ${who === "hote" ? "l'hote" : "l'invitee"}, « Merci, c'est noté. » affiche`)
    }
    await shot(zp, "14-amis-oui-invitee-390x844")
    await shot(hp, "15-amis-oui-hote-1440x900")
    await sleep(500)
    const rows = psql(`SELECT kind, answer, mode, coalesce(session_id::text, '-'), (user_agent LIKE '%iPhone%')::text
                       FROM game_feedback WHERE game_code = '${code}' ORDER BY id`).split("\n").filter(Boolean)
    fs.writeFileSync(path.join(OUT, "game_feedback-amis.txt"), psql(`SELECT id, kind, answer, mode, session_id, game_code, app_version, created_at, left(user_agent, 60) AS user_agent FROM game_feedback WHERE game_code = '${code}' ORDER BY id`) + "\n")
    console.log(rows.join("\n"))
    check(rows.length === 2 && rows.every(r => r.startsWith(`avis|oui|friends|${sessionId}|`)),
      `base de test : les 2 « Oui » de la partie entre amis, mode friends, rattaches a la partie ${sessionId} (${rows.length} ligne(s))`)
    check(rows.some(r => r.endsWith("|true")) && rows.some(r => r.endsWith("|false")), "base de test : un « Oui » vient du telephone de l'invitee, l'autre de l'ordinateur de l'hote")

    // ---- partie 2 : 2e partie des deux appareils, le message de Tym ----
    await hp.getByTestId("revenir-salle").click()
    await until(async () => await hp.getByRole("button", { name: /lancer la partie/i }).isVisible().catch(() => false), 15000, "l'hote n'est pas revenu dans la salle d'attente")
    await until(async () => await zp.getByText("Tu es dans la partie").isVisible().catch(() => false), 25000, "l'invitee n'est pas revenue dans la salle d'attente")
    forgetOracle(code)
    tom.rounds.clear(); tom.reveals.clear(); tom.timeline = {}; tom.current = null; tom.over = false
    await sleep(1500)
    await hp.getByRole("button", { name: /lancer la partie/i }).click()
    await until(() => tom.rounds.has(1), 30000, "la partie 2 entre amis n'a jamais commence")
    await playOut(tom, [hp, zp], ROUNDS, SECONDS, "la partie 2 entre amis")
    await hp.getByTestId("ecran-fin").waitFor({ timeout: 20000 })
    await zp.getByTestId("ecran-fin").waitFor({ timeout: 20000 })
    await sleep(7500)
    const guest2 = await endBlock(zp)
    await shot(zp, "16-amis-partie2-invitee-390x844")
    const host2 = await endBlock(hp)
    await shot(hp, "17-amis-partie2-hote-1440x900")
    check(guest2.note && !guest2.quick, "entre amis, partie 2 : l'invitee voit le message de Tym a la place de la question (voulu)")
    check(host2.note && !host2.quick, "entre amis, partie 2 : l'hote voit le message de Tym a la place de la question (voulu)")
    if (tom.leaks.length) check(false, `Tom a vu une reponse avant la revelation (${tom.leaks.length})`)
  } catch (e) {
    if (host) await shot(host.page, "erreur-amis-hote").catch(() => {})
    if (zoe) await shot(zoe.page, "erreur-amis-invitee").catch(() => {})
    throw e
  } finally {
    tom.close()
    await host?.ctx.close().catch(() => {})
    await zoe?.ctx.close().catch(() => {})
  }
}

/* ------------------------- tableau de bord ------------------------- */

function startDbBrowser(port, url) {
  const child = spawn(NODE, [path.join(REPO, "tools/db-browser.mjs")], {
    env: { ...process.env, DB_BROWSER_PORT: String(port), DB_BROWSER_URL: url },
    stdio: ["ignore", "pipe", "pipe"],
  })
  child.stderr.on("data", d => process.stderr.write(`[db-browser ${port}] ${d}`))
  return child
}

/** Sert la page du tableau de bord comme nginx (/blindz/, /blindz/api/ -> service). */
function startAdminServer(port, apiPort) {
  const page = fs.readFileSync(path.join(REPO, "infra/blindz-admin/index.html"))
  const server = http.createServer((req, res) => {
    const url = req.url || "/"
    if (url.startsWith("/blindz/api/sante")) {
      // Pas de lecture de la prod ici : la sante (docker, journaux) est simulee.
      res.writeHead(200, { "Content-Type": "application/json" })
      res.end(JSON.stringify({ backend: { etat: "healthy", demarre_le: null }, disque: { pourcent: 50, libre_go: 40 }, base: { taille: "pile de test", requetes_actives: 0 }, derniere_sauvegarde: null, derniere_erreur: null }))
      return
    }
    if (url.startsWith("/blindz/api/")) {
      const up = http.request({ host: "127.0.0.1", port: apiPort, path: url.replace(/^\/blindz/, ""), method: req.method, headers: req.headers }, r => {
        res.writeHead(r.statusCode || 502, r.headers); r.pipe(res)
      })
      up.on("error", () => { res.writeHead(502); res.end() })
      req.pipe(up)
      return
    }
    if (url === "/blindz/logo.png" && fs.existsSync("/opt/dev/blindz/logo.png")) {
      res.writeHead(200, { "Content-Type": "image/png" }); res.end(fs.readFileSync("/opt/dev/blindz/logo.png")); return
    }
    if (url === "/blindz/" || url.startsWith("/blindz/#") || url.startsWith("/blindz/?")) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }); res.end(page); return
    }
    res.writeHead(404); res.end()
  })
  return new Promise(resolve => server.listen(port, "127.0.0.1", () => resolve(server)))
}

async function waitHttp(url, seconds = 20) {
  for (let i = 0; i < seconds * 4; i++) {
    const ok = await fetch(url).then(r => r.status < 500).catch(() => false)
    if (ok) return true
    await sleep(250)
  }
  return false
}

async function adminCheck(browser, roomSessionId) {
  const children = []
  const servers = []
  try {
    children.push(startDbBrowser(3102, STACK_DB))
    servers.push(await startAdminServer(3103, 3102))
    // Une base vide dans le conteneur de la pile : la table n'y existe pas.
    execFileSync("docker", ["exec", CONTAINER, "psql", "-U", "blindify", "-d", "blindify_test", "-qc", "DROP DATABASE IF EXISTS retours_vide"])
    execFileSync("docker", ["exec", CONTAINER, "psql", "-U", "blindify", "-d", "blindify_test", "-qc", "CREATE DATABASE retours_vide"])
    children.push(startDbBrowser(3104, STACK_DB.replace(/blindify_test$/, "retours_vide")))
    servers.push(await startAdminServer(3105, 3104))
    check(await waitHttp("http://127.0.0.1:3102/api/retours") && await waitHttp("http://127.0.0.1:3104/api/retours"), "tableau de bord : services de test demarres")

    const scripts = []
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page = await ctx.newPage()
    page.on("dialog", d => { scripts.push(d.message()); d.dismiss().catch(() => {}) })
    await page.goto("http://127.0.0.1:3103/blindz/#retours", { waitUntil: "networkidle" })
    await page.locator(".retour").first().waitFor({ timeout: 10000 })
    const cards = await page.locator(".retour").count()
    check(cards === 4, `tableau de bord : 4 retours affiches (${cards})`)
    // textContent et pas innerText : les pastilles sont en capitales (CSS).
    const order = await page.locator(".retour .texte, .retour .aide").allTextContents()
    check(order[0] === ROOM_BUG_TEXT && order[1] === "avis rapide, sans texte" && order[2] === BUG_TEXT,
      "tableau de bord : le plus recent d'abord (bug a distance, puis avis oui, puis bug du solo)")
    const kpis = await page.locator("#retours .kpi .v").allTextContents()
    // 4e compteur depuis T24 : les messages ecrits (aucun dans ce parcours).
    check(kpis.join() === "1,1,2,0", `tableau de bord : compteurs oui / pas trop / bugs / messages (${kpis.join(" / ")})`)
    const bugText = await page.locator(".retour.bug .texte").nth(1).textContent()
    check(bugText === BUG_TEXT, "tableau de bord : le texte du bug est affiche tel quel, balises comprises")
    check(await page.locator(".retour img").count() === 0 && scripts.length === 0, "tableau de bord : aucune balise injectee, aucun script execute")
    await shot(page, "8-admin-retours-1440x900")
    await page.locator("#filtre-retours button[data-f='bug']").click()
    await page.locator(".retour").first().waitFor()
    check(await page.locator(".retour").count() === 2 && await page.locator(".retour.bug").count() === 2, "tableau de bord : le filtre « bugs » ne garde que les 2 bugs")
    await shot(page, "9-admin-retours-bugs-1440x900")
    const links = await page.locator(".retour .lien").allTextContents()
    check(links.length === 1 && links[0] === `partie ${roomSessionId}`, `tableau de bord : seul le bug a distance a un lien vers sa partie (${links.join(", ") || "aucun"})`)
    await page.locator(".retour .lien").first().click()
    await page.locator(".tiroir h2").waitFor({ timeout: 10000 })
    check(await page.locator(".tiroir h2").textContent() === `Partie ${roomSessionId}`, "tableau de bord : le lien « partie N » ouvre le detail de la partie")
    await page.keyboard.press("Escape")
    await page.setViewportSize({ width: 390, height: 844 })
    await page.locator("#filtre-retours button[data-f='']").click()
    await page.locator(".retour").first().waitFor()
    await shot(page, "10-admin-retours-390x844", { fullPage: true })

    await page.setViewportSize({ width: 1440, height: 900 })
    const texteStyle = await page.locator(".retour .texte").first().evaluate(el => {
      const st = getComputedStyle(el)
      return `${st.maxHeight} ${st.overflowY}`
    })
    check(/^\d+(\.\d+)?px auto$/.test(texteStyle), `tableau de bord : un texte long defile dans sa carte (max-height et overflow : ${texteStyle})`)
    // Course entre filtres : la reponse « bugs » est retardee et arrive APRES
    // celle de « tous ». L'ecran doit garder « tous » (la derniere demande).
    await page.route("**/api/retours?*type=bug*", async route => {
      await sleep(1500)
      await route.continue()
    })
    await page.locator("#filtre-retours button[data-f='bug']").click()
    await page.locator("#filtre-retours button[data-f='']").click()
    await sleep(2500)
    const apresCourse = await page.locator(".retour").count()
    check(apresCourse === 4, `tableau de bord : filtre change vite (bugs puis tous), la reponse lente des bugs n'ecrase pas « tous » (${apresCourse} cartes)`)
    await page.unroute("**/api/retours?*type=bug*")
    await page.goto("http://127.0.0.1:3105/blindz/#retours", { waitUntil: "networkidle" })
    await page.getByText(/Table pas encore créée/).waitFor({ timeout: 10000 })
    check(true, "tableau de bord : base sans la table, message « table pas encore créée »")
    await shot(page, "11-admin-table-absente-1440x900")
    await ctx.close()
  } finally {
    for (const s of servers) s.close()
    for (const c of children) c.kill("SIGTERM")
    try {
      execFileSync("docker", ["exec", CONTAINER, "psql", "-U", "blindify", "-d", "blindify_test", "-qc", "DROP DATABASE IF EXISTS retours_vide"])
    } catch { /* la pile est jetee a la fin de toute facon */ }
  }
}

/* ---------------- corrections de la revue, par l'API ---------------- */

async function apiChecks() {
  const version = await api("/api/feedback", { method: "POST", body: { kind: "bug", mode: "chrono", message: "e2e version", appVersion: "<pas une version>" } })
  const stored = psql(`SELECT coalesce(app_version, 'NULL') FROM game_feedback WHERE message = 'e2e version'`)
  check(version.status === 201 && stored === "NULL", `api : version hors format, retour garde sans version (${version.status}, ${stored})`)

  const sale = "e2e texte \u202Eexe.txt\u202C\u200B fin\u2028ligne\n\n\n\n\nbas\u0085"
  const cleaned = await api("/api/feedback", { method: "POST", body: { kind: "bug", mode: "buzzer", message: sale } })
  const text = psql(`SELECT replace(message, E'\n', '|') FROM game_feedback WHERE message LIKE 'e2e texte%'`)
  check(cleaned.status === 201 && text === "e2e texte exe.txt fin|ligne||bas",
    `api : texte nettoye en base (sens d'ecriture, invisibles, U+2028, lignes vides) : ${JSON.stringify(text)}`)

  // Vraie limite par adresse : tout vient de 127.0.0.1, au plus 40 envois en
  // 10 minutes. Le 429 doit arriver avant 45 envois, avec son code.
  let first429 = 0
  let code = ""
  for (let i = 1; i <= 45 && !first429; i++) {
    const r = await api("/api/feedback", { method: "POST", body: { kind: "avis", answer: "oui", mode: "solo" } })
    if (r.status === 429) { first429 = i; code = r.error?.code }
  }
  check(first429 > 0 && code === "rate_limited", `api : limite par adresse atteinte, 429 rate_limited (au ${first429}e envoi de la rafale)`)
}

// Memes options que browser.mjs : son autorise et chaine audio complete, la
// sonde reconnait le morceau a sa frequence pour donner la bonne reponse.
const browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"], ignoreDefaultArgs: ["--mute-audio"] })
// Chaque etape a son propre filet : une etape qui casse n'empeche pas les
// suivantes de tourner (la partie entre amis surtout).
async function step(name, fn) {
  try {
    return await fn()
  } catch (e) {
    problems.push(`${name} : arret : ${String(e.message).split("\n").slice(0, 4).join(" / ").slice(0, 400)}`)
    console.log(`[ECHEC] ${name} : arret : ${e.message}`)
    return undefined
  }
}
try {
  const before = psql("SELECT count(*) FROM game_feedback")
  check(before === "0", `pile : table game_feedback creee par le backend au demarrage, vide (${before} ligne)`)
  await step("solo telephone", () => phoneGame(browser))
  await step("solo ordinateur", () => desktopGame(browser))
  const room = await step("a distance", () => remoteGame(browser))
  await step("lignes en base", async () => checkRows(room))
  await step("tableau de bord", () => adminCheck(browser, room?.sessionId))
  await step("entre amis", () => friendsGame(browser))
  await step("api", () => apiChecks())
} finally {
  await browser.close()
}

fs.writeFileSync(path.join(OUT, "retours-e2e.json"), JSON.stringify({ date: new Date().toISOString(), ok: problems.length === 0, problems, notes, shots }, null, 2))
console.log(`\n${problems.length ? "ECHEC" : "OK"} : ${notes.length} verifications, ${problems.length} probleme(s). Captures : ${OUT}`)
process.exit(problems.length ? 1 : 0)
