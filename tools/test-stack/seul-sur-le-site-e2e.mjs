// Le visiteur seul qui veut jouer tout de suite (T62), sur la pile de test.
//
// --constat : le solo en partie rapide avec sa propre playlist, comme le
//   visiteur du 14/12 (onglet « Défier un ami », 20 titres, puis classique),
//   en 1440 et 390 px. Captures datees des premieres secondes : c'est la
//   qu'il repartait (« Quitter » 3 a 6 s apres le debut). Un lien Spotify ne
//   se lit pas sur la pile (pas d'Internet, Spotify n'a pas de faux) : on le
//   colle quand meme pour photographier ce qui s'affiche, puis le parcours
//   continue avec une playlist du faux Deezer (meme chemin apres l'import).
//
// Sans option : la ligne « En attendant tes amis » dans les deux salles
//   d'attente, le solo qu'elle ouvre (nouvel onglet, musique importee), puis
//   la demande du CENTRE : l'hote part en solo (onglet de la salle ferme plus
//   de 60 s, puis endormi hors ligne plus de 60 s), un ami entre par le lien,
//   l'hote revient et reste hote.
//
//   campagne-ref.sh <branche> --script seul-sur-le-site-e2e.mjs [--constat] --out /dossier
import { chromium, devices } from "@playwright/test"
import fs from "node:fs"
import path from "node:path"
import { Bot, rng } from "./bot.mjs"
import { psql, seedUser } from "./testdb.mjs"
import { APP, newPage, sleep, heardTrack, LOUD } from "./probe.mjs"

const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : fallback }
const OUT = arg("--out", "/tmp/seul-sur-le-site")
const CONSTAT = process.argv.includes("--constat")
const SPOTIFY = "https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M"
const DEEZER = "https://www.deezer.com/fr/playlist/7"
const LINE = /en attendant tes amis/i

const VIEWPORTS = {
  pc: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
  tel: {
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    userAgent: devices["iPhone 13"].userAgent,
  },
}

fs.mkdirSync(OUT, { recursive: true })
const problems = []
const lines = []
const say = m => { console.log(m); lines.push(m) }
const ok = m => say(`  [ok] ${m}`)
const bad = m => { problems.push(m); say(`  !! ${m}`) }
const note = m => say(`  - ${m}`)

async function shot(page, name, fullPage = false) {
  await sleep(300)
  await page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage })
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth).catch(() => 0)
  if (overflow > 2) bad(`${name} : deborde de ${overflow} px en largeur`)
}

async function until(test, ms, what) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await test()) return true
    await sleep(250)
  }
  throw new Error(what)
}

/** Premier son entendu par la sonde apres `since`, en ms, ou null. */
async function soundOnset(page, since) {
  const s = await page.evaluate(() => window.__probe.samples).catch(() => [])
  const loud = s.find(([t, rms]) => t >= since && rms > LOUD)
  return loud ? loud[0] - since : null
}

/** Ce que l'ecran dit, ramene a une ligne (pour le rapport). */
const screenText = async page => (await page.locator("body").innerText().catch(() => "")).replace(/\s+/g, " ").trim().slice(0, 400)

/** Ou est le champ de reponse : visible sans faire defiler ? */
async function answerPlace(page) {
  const box = await page.getByPlaceholder(/morceau qui tourne/i).boundingBox().catch(() => null)
  const h = page.viewportSize()?.height ?? 0
  if (!box) return "champ de reponse absent"
  return box.y + box.height <= h ? `champ de reponse visible (bas a ${Math.round(box.y + box.height)} px sur ${h})` : `champ de reponse SOUS la ligne de flottaison (${Math.round(box.y)} px, ecran ${h})`
}

/** Une partie lancee depuis le lobby solo : captures datees des 50 premieres secondes. */
async function timeline(page, vp, tag, launch) {
  const t0 = Date.now()
  await launch()
  await sleep(600)
  await shot(page, `${vp}-${tag}-00-apres-clic`)
  const started = await Promise.race([
    page.getByPlaceholder(/morceau qui tourne/i).waitFor({ timeout: 30000 }).then(() => "jeu"),
    page.getByText(/n'a pas pu démarrer|aucun titre jouable|aucune playlist|impossible/i).first().waitFor({ timeout: 30000 }).then(() => "erreur"),
  ]).catch(() => "rien")
  const tScreen = Date.now() - t0
  note(`${tag} : ${started === "jeu" ? "ecran de jeu" : started} ${(tScreen / 1000).toFixed(1)} s apres le clic`)
  if (started !== "jeu") {
    await shot(page, `${vp}-${tag}-01-erreur`)
    note(`${tag} : a l'ecran : ${await screenText(page)}`)
    return
  }
  await shot(page, `${vp}-${tag}-01-ecran-de-jeu`)
  note(`${tag} : a l'ecran au debut : ${await screenText(page)}`)
  note(`${tag} : ${await answerPlace(page)}`)
  for (const s of [3, 8, 20]) {
    const wait = t0 + tScreen + s * 1000 - Date.now()
    if (wait > 0) await sleep(wait)
    await shot(page, `${vp}-${tag}-02-a-${String(s).padStart(2, "0")}s`)
  }
  const onset = await soundOnset(page, t0)
  note(`${tag} : premier son ${onset == null ? "JAMAIS (20 s)" : `${(onset / 1000).toFixed(1)} s apres le clic`}`)
  const t = await heardTrack(page, 3000)
  note(`${tag} : morceau entendu ${t ? "oui (catalogue de test)" : "non reconnu"}`)
  // Fin de la premiere manche sans repondre : que se passe-t-il ?
  const reveal = page.getByRole("button", { name: /manche suivante|terminer/i })
  await reveal.waitFor({ timeout: 60000 }).catch(() => {})
  note(`${tag} : fin de manche 1 sans repondre ${((Date.now() - t0) / 1000).toFixed(0)} s apres le clic`)
  await shot(page, `${vp}-${tag}-03-fin-manche-1`)
}

async function constat(browser, vp) {
  say(`\n== Constat solo, ${vp} (${VIEWPORTS[vp].viewport.width} px) ==`)
  const { ctx, page } = await newPage(browser, VIEWPORTS[vp], vp, problems)
  await ctx.addInitScript(() => { try { localStorage.setItem("blindify_nickname", "Lea") } catch { /* rien */ } })
  try {
    const field = () => page.getByPlaceholder(/open\.spotify\.com\/user/).first()
    // 1. Le lien Spotify colle tel quel (comme le visiteur).
    await page.goto(`${APP}/solo/`, { waitUntil: "networkidle", timeout: 60000 })
    await shot(page, `${vp}-01-lobby-solo`)
    await field().fill(SPOTIFY)
    await timeline(page, vp, "spotify-pile", () => page.getByRole("button", { name: /lancer le blind test/i }).click())

    // 2. Son parcours : onglet defi, 20 titres.
    await page.goto(`${APP}/solo/?tab=challenge`, { waitUntil: "networkidle", timeout: 60000 })
    await field().fill(DEEZER)
    await page.getByRole("button", { name: "20", exact: true }).first().click()
    await shot(page, `${vp}-02-onglet-defi-rempli`)
    await timeline(page, vp, "defi-20", () => page.getByRole("button", { name: /jouer et lancer le défi/i }).click())

    // 3. Le classique, 10 titres.
    await page.goto(`${APP}/solo/`, { waitUntil: "networkidle", timeout: 60000 })
    await field().fill(DEEZER)
    await page.getByRole("button", { name: "10", exact: true }).first().click()
    await timeline(page, vp, "classique-10", () => page.getByRole("button", { name: /lancer le blind test/i }).click())
  } catch (e) {
    bad(`${vp} constat : arret : ${e.message.split("\n")[0]}`)
    await shot(page, `${vp}-constat-arret`).catch(() => {})
  } finally {
    await ctx.close().catch(() => {})
  }
}

if (CONSTAT) {
  const browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"], ignoreDefaultArgs: ["--mute-audio"] })
  try {
    for (const vp of Object.keys(VIEWPORTS)) await constat(browser, vp)
  } finally {
    await browser.close()
  }
  fs.writeFileSync(path.join(OUT, "rapport-constat.txt"), `${lines.join("\n")}\n`)
  process.exit(problems.length ? 1 : 0)
}

// ---------------------------------------------------------------------------
// Apres T62 : la ligne, le solo qu'elle ouvre, et la salle qui reste ouverte.
// ---------------------------------------------------------------------------

const HOST_LIB = Array.from({ length: 24 }, (_, i) => i)
const PHONE_DARK = { ...VIEWPORTS.tel, colorScheme: "dark" }
const PC_LIGHT = { ...VIEWPORTS.pc, colorScheme: "light" }

/** Le pseudo, puis la bibliotheque de test, puis « Creer une partie » : jusqu'a /modes. */
async function hostToModes(page, name) {
  await page.goto(`${APP}/jouer/`, { waitUntil: "networkidle", timeout: 60000 })
  await page.locator("input:not([type=file])").first().fill(name)
  await page.getByRole("button", { name: /continuer/i }).click()
  for (let i = 0; i < 40 && !page.__uid; i++) await sleep(250)
  if (!page.__uid) throw new Error(`${name} : aucune identite creee`)
  seedUser(page.__uid, HOST_LIB)
  await page.getByRole("button", { name: /^continuer$/i }).click({ timeout: 20000 })
  await page.getByText("Créer une partie").click()
  await page.waitForURL(/\/modes/, { timeout: 30000 })
}

async function createFriendsRoom(page, name) {
  await hostToModes(page, name)
  await page.getByText("À distance").first().click()
  await page.getByTestId("lobby-inviter").waitFor({ timeout: 30000 })
  return page.locator("[data-code]").first().getAttribute("data-code")
}

async function createTableRoomHostPlays(page, name) {
  await hostToModes(page, name)
  await page.getByText("Autour d'une table").first().click()
  await page.getByText("Je joue aussi").first().click({ timeout: 30000 })
  await page.getByText("Code de la salle").first().waitFor({ timeout: 30000 })
  return page.locator("[data-code]").first().getAttribute("data-code")
}

/** L'ami arrive par le lien partage de la salle « Entre amis ». */
async function friendByLink(page, code, name) {
  await page.goto(`${APP}/friends/?join=${code}`, { waitUntil: "networkidle", timeout: 60000 })
  await page.getByPlaceholder("Ton pseudo").fill(name)
  await page.getByRole("button", { name: /^continuer$/i }).click()
  for (let i = 0; i < 40 && !page.__uid; i++) await sleep(250)
  if (page.__uid) seedUser(page.__uid, Array.from({ length: 12 }, (_, i) => 48 + i))
  await page.getByRole("button", { name: /rejoindre la partie/i }).click({ timeout: 20000 })
  await page.getByText("Tu es dans la partie").first().waitFor({ timeout: 60000 })
}

/** L'ami arrive par le lien (QR) de la salle « Autour d'une table ». */
async function friendByTableLink(page, code, name) {
  await page.goto(`${APP}/jouer/?join=${code}`, { waitUntil: "networkidle", timeout: 60000 })
  await page.locator("input:not([type=file])").first().fill(name)
  await page.getByRole("button", { name: /continuer/i }).click()
  for (let i = 0; i < 40 && !page.__uid; i++) await sleep(250)
  if (page.__uid) seedUser(page.__uid, Array.from({ length: 12 }, (_, i) => 48 + i))
  await page.getByRole("button", { name: /rejoindre la partie/i }).click({ timeout: 20000 }).catch(() => {})
  await page.getByText("Tu es dans la partie").first().waitFor({ timeout: 60000 })
}

const hostOf = code => Number(psql(`SELECT host_user_id FROM multiplayer_rooms WHERE room_code = '${code}'`))
const roomStatus = code => psql(`SELECT status FROM multiplayer_rooms WHERE room_code = '${code}'`)
const lineVisible = page => page.getByText(LINE).isVisible().catch(() => false)
const answerVisible = page => page.getByPlaceholder(/morceau qui tourne|titre du morceau/i).first().isVisible().catch(() => false)

/** L'hote lance : la partie demarre chez l'ami (preuve qu'il est toujours hote). */
async function hostLaunches(hp, fp, tag) {
  const launch = hp.getByRole("button", { name: /lancer la partie/i })
  await until(() => launch.isEnabled().catch(() => false), 20000, `${tag} : « Lancer la partie » reste grise`)
  await launch.click()
  await until(() => answerVisible(fp), 40000, `${tag} : la partie ne demarre pas chez l'ami`)
  ok(`${tag} : l'hote lance, la partie demarre chez l'ami`)
}

/** A. Ordinateur, « Entre amis » : la ligne, le solo dans un nouvel onglet, la salle vivante. */
async function scenarioLigneOrdi(browser) {
  say("\n== A. Entre amis, ordinateur : la ligne et le solo dans un nouvel onglet ==")
  const host = await newPage(browser, PC_LIGHT, "A hote", problems)
  const bot = new Bot({ name: "Tom", plan: () => ({ action: "juste" }), random: rng(6201) })
  try {
    const hp = host.page
    const code = await createFriendsRoom(hp, "Lea")
    note(`salle ${code}`)
    await until(() => lineVisible(hp), 15000, "A : pas de ligne « En attendant tes amis » chez l'hote seul")
    ok("hote seul avec sa musique : la ligne est la")
    await shot(hp, "A-1-ordi-salle-seul")
    await shot(hp, "A-1-ordi-salle-seul-entier", true)
    await hp.evaluate(() => { window.__sansRechargement = true })
    const link = hp.getByRole("link", { name: /lance une partie solo avec ta playlist/i })
    note(`lien : ${await link.getAttribute("href")}, target ${await link.getAttribute("target")}`)
    const [solo] = await Promise.all([host.ctx.waitForEvent("page", { timeout: 15000 }), link.click()])
    let quick = 0
    solo.on("request", r => { if (r.url().includes("/api/quick-play")) quick++ })
    await solo.getByPlaceholder(/morceau qui tourne/i).waitFor({ timeout: 30000 })
    ok(`le solo s'ouvre dans un nouvel onglet (${new URL(solo.url()).pathname}${new URL(solo.url()).search})`)
    const t = await heardTrack(solo, 10000)
    if (t && t.k < HOST_LIB.length) ok(`le son part, morceau de sa bibliotheque (titre ${t.k} du catalogue de test)`)
    else bad(`A : morceau ${t ? `hors de sa bibliotheque (${t.k})` : "pas entendu"} dans le solo`)
    if (quick) bad("A : le solo est passe par la partie rapide (lien a recoller)")
    await shot(solo, "A-2-ordi-solo-nouvel-onglet")
    // Pendant le solo, un ami entre : l'onglet de la salle le voit sans rechargement.
    await bot.enter()
    seedUser(bot.id, Array.from({ length: 12 }, (_, i) => 24 + i))
    const joined = await bot.join(code)
    if (!joined.ok) throw new Error(`A : l'ami ne peut pas entrer (${joined.status} ${joined.code})`)
    await until(async () => (await hp.getByText("Tom").first().isVisible().catch(() => false)), 20000, "A : l'onglet de la salle ne voit pas l'ami arriver")
    ok("pendant le solo, l'ami entre et l'onglet de la salle le montre")
    if (await hp.evaluate(() => window.__sansRechargement === true)) ok("onglet de la salle jamais recharge")
    else bad("A : l'onglet de la salle s'est recharge")
    if (await lineVisible(hp)) bad("A : la ligne reste affichee alors que l'ami est la")
    else ok("l'ami est la : la ligne disparait")
    await shot(hp, "A-3-ordi-salle-ami-arrive")
    if (hostOf(code) === hp.__uid) ok("toujours hote en base")
    else bad(`A : hote en base ${hostOf(code)}, attendu ${hp.__uid}`)
    await solo.close()
  } catch (e) {
    bad(`A : arret : ${e.message.split("\n")[0]}`)
    await shot(host.page, "A-erreur").catch(() => {})
  } finally {
    bot.close()
    await host.ctx.close().catch(() => {})
  }
}

/** B. Telephone sombre, « Entre amis » : l'onglet de la salle ferme plus de 60 s. */
async function scenarioOngletFerme(browser) {
  say("\n== B. Entre amis, telephone : la salle fermee 70 s, un ami arrive, l'hote revient ==")
  const host = await newPage(browser, PHONE_DARK, "B hote", problems)
  let friend = null
  try {
    let hp = host.page
    const code = await createFriendsRoom(hp, "Lea")
    const uid = hp.__uid
    note(`salle ${code}`)
    await until(() => lineVisible(hp), 15000, "B : pas de ligne chez l'hote seul (telephone)")
    ok("telephone, theme sombre : la ligne est la")
    await shot(hp, "B-1-tel-sombre-salle-seul")
    await shot(hp, "B-1-tel-sombre-salle-seul-entier", true)
    await hp.close()
    note("onglet de la salle ferme, 70 s")
    await sleep(70000)
    note(`salle « ${roomStatus(code)} » en base, hote ${hostOf(code) === uid ? "inchange" : "CHANGE"}`)
    friend = await newPage(browser, { ...VIEWPORTS.tel, colorScheme: "light" }, "B ami", problems)
    await friendByLink(friend.page, code, "Zoe")
    ok("l'ami entre par le lien pendant que l'hote est parti")
    await shot(friend.page, "B-2-ami-entre-hote-parti")
    hp = await host.ctx.newPage()
    await hp.goto(`${APP}/multiplayer/?mode=friends&code=${code}`, { waitUntil: "networkidle", timeout: 60000 })
    await until(async () => (await hp.getByText("Invite tes amis").first().isVisible().catch(() => false)), 30000, "B : l'hote qui revient ne retrouve pas sa salle d'hote")
    await until(async () => (await hp.getByText("Zoe").first().isVisible().catch(() => false)), 20000, "B : l'hote qui revient ne voit pas l'ami")
    ok("l'hote revient : sa salle, l'ami dedans, et il est toujours hote (« Invite tes amis »)")
    if (hostOf(code) === uid) ok("hote inchange en base")
    else bad(`B : hote en base ${hostOf(code)}, attendu ${uid}`)
    await shot(hp, "B-3-tel-sombre-hote-revenu")
    await hostLaunches(hp, friend.page, "B")
  } catch (e) {
    bad(`B : arret : ${e.message.split("\n")[0]}`)
    for (const p of host.ctx.pages()) await shot(p, "B-erreur-hote").catch(() => {})
    if (friend) await shot(friend.page, "B-erreur-ami").catch(() => {})
  } finally {
    await host.ctx.close().catch(() => {})
    await friend?.ctx.close().catch(() => {})
  }
}

/** C. Telephone, « Autour d'une table » en jouant aussi : l'onglet endormi (gele, hors ligne) plus de 60 s. */
async function scenarioOngletEndormi(browser) {
  say("\n== C. Autour d'une table, l'hote joue aussi, telephone endormi 70 s ==")
  const host = await newPage(browser, PHONE_DARK, "C hote", problems)
  let friend = null
  try {
    const hp = host.page
    const code = await createTableRoomHostPlays(hp, "Lea")
    const uid = hp.__uid
    note(`salle ${code}`)
    await until(() => lineVisible(hp), 15000, "C : pas de ligne chez l'hote qui joue aussi, seul")
    const hint = (await hp.locator("body").innerText()).match(/Il faut au moins un autre joueur[^\n]*/)?.[0]
    ok(`seul a table en jouant aussi : la ligne est la, sous « ${hint ?? "?"} »`)
    await shot(hp, "C-1-tel-sombre-table-seul")
    await shot(hp, "C-1-tel-sombre-table-seul-entier", true)
    await hp.evaluate(() => { window.__sansRechargement = true })
    // Telephone en veille : page gelee (plus de JS, plus de reponse aux pings du socket) et reseau coupe.
    const cdp = await host.ctx.newCDPSession(hp)
    await host.ctx.setOffline(true)
    await cdp.send("Page.setWebLifecycleState", { state: "frozen" })
    note("onglet de la salle gele et hors ligne, 70 s")
    await sleep(70000)
    note(`salle « ${roomStatus(code)} » en base, hote ${hostOf(code) === uid ? "inchange" : "CHANGE"}`)
    friend = await newPage(browser, { ...VIEWPORTS.tel, colorScheme: "light" }, "C ami", problems)
    await friendByTableLink(friend.page, code, "Zoe")
    ok("l'ami entre par le lien pendant que le telephone de l'hote dort")
    await shot(friend.page, "C-2-ami-entre-hote-endormi")
    await host.ctx.setOffline(false)
    await cdp.send("Page.setWebLifecycleState", { state: "active" })
    note("l'hote rallume son telephone")
    await until(async () => (await hp.getByText("Zoe").first().isVisible().catch(() => false)), 45000, "C : l'hote reveille ne voit pas l'ami arrive")
    const reloaded = !(await hp.evaluate(() => window.__sansRechargement === true).catch(() => false))
    ok(`l'hote reveille retrouve sa salle avec l'ami${reloaded ? " (page rechargee)" : ", sans rechargement"}`)
    if (await hp.getByText("Code de la salle").first().isVisible().catch(() => false)) ok("toujours l'ecran d'hote (code, QR, Lancer)")
    else bad("C : l'hote reveille n'a plus l'ecran d'hote")
    if (hostOf(code) === uid) ok("hote inchange en base")
    else bad(`C : hote en base ${hostOf(code)}, attendu ${uid}`)
    await shot(hp, "C-3-tel-sombre-hote-reveille")
    await hostLaunches(hp, friend.page, "C")
  } catch (e) {
    bad(`C : arret : ${e.message.split("\n")[0]}`)
    await shot(host.page, "C-erreur-hote").catch(() => {})
    if (friend) await shot(friend.page, "C-erreur-ami").catch(() => {})
  } finally {
    await host.ctx.close().catch(() => {})
    await friend?.ctx.close().catch(() => {})
  }
}

const browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"], ignoreDefaultArgs: ["--mute-audio"] })
try {
  await scenarioLigneOrdi(browser)
  await scenarioOngletFerme(browser)
  await scenarioOngletEndormi(browser)
} finally {
  await browser.close()
}
say(`\n${problems.length ? `ECHEC : ${problems.length} probleme(s)` : "OK : ligne, solo en nouvel onglet, salle gardee, ami entre, hote revenu"}`)
fs.writeFileSync(path.join(OUT, "rapport.txt"), `${lines.join("\n")}\n`)
process.exit(problems.length ? 1 : 0)
