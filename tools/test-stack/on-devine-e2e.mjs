// « On devine » (T55), sur la pile de test.
//
// Demande de Tym le 02/12 : pouvoir deviner seulement le titre ou seulement
// l'artiste. Ici : l'hote (ordi, theme clair) et Zoe (telephone, theme sombre)
// dans de vrais navigateurs, Tom (bot) qui trouve le titre mais pas l'artiste.
// - salle neuve : « Titre et artiste » coche ; l'hote choisit « L'artiste »,
//   la base le garde, Zoe le voit coche sans pouvoir le changer ;
// - pendant la manche : un seul champ (« Qui chante ? ») chez l'hote et Zoe ;
//   rien de la reponse sur le fil avant la revelation (Tom le surveille) ;
// - a la revelation : le titre ET l'artiste du morceau a l'ecran, pas de
//   « Presque » ; Zoe (artiste juste) a les points pleins, Tom (titre juste,
//   artiste faux) n'a rien et son titre n'est pas garde en base.
//
//   campagne-ref.sh <branche> --script /chemin/on-devine-e2e.mjs /dossier/des/preuves
import { chromium, devices } from "@playwright/test"
import fs from "node:fs"
import path from "node:path"
import { Bot, rng } from "./bot.mjs"
import { oracle, psql, seedUser } from "./testdb.mjs"
import { APP, newPage, sleep } from "./probe.mjs"

const OUT = process.argv[2] || "/tmp/on-devine-e2e"
fs.mkdirSync(OUT, { recursive: true })
const problems = []
const lines = []
const say = m => { console.log(m); lines.push(m) }
const ok = m => say(`  [ok] ${m}`)
const bad = m => { problems.push(m); say(`  !! ${m}`) }
const shots = []
const shot = async (page, name, fullPage = false) => { const f = path.join(OUT, `${name}.png`); await page.screenshot({ path: f, fullPage }); shots.push(f) }

async function until(test, ms, what) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await test()) return true
    await sleep(250)
  }
  throw new Error(what)
}

const choice = (p, name) => p.getByRole("radio", { name, exact: true })
const choiceLabel = (p, name) => p.locator("label").filter({ hasText: new RegExp(`^${name}$`) })
const artistOnly = p => p.getByPlaceholder("Qui chante ?")
const titleFields = p => p.getByPlaceholder(/morceau qui tourne|titre du morceau/i)

const browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] })
let host = null
let zoe = null
// Tom trouve le titre et rate l'artiste : en « L'artiste », ca ne vaut rien.
const tom = new Bot({ name: "Tom", plan: () => ({ action: "proche" }), random: rng(5555) })
let code = null
try {
  say("== On devine : l'artiste seul (« À distance », 3 joueurs) ==")
  host = await newPage(browser, { viewport: { width: 1440, height: 900 }, colorScheme: "light" }, "hote", problems)
  const page = host.page
  await page.goto(`${APP}/jouer/`, { waitUntil: "networkidle", timeout: 60000 })
  await page.locator("input:not([type=file])").first().fill("Lea")
  await page.getByRole("button", { name: /continuer/i }).click()
  for (let i = 0; i < 40 && !page.__uid; i++) await sleep(250)
  if (!page.__uid) throw new Error("hote : aucune identite creee")
  seedUser(page.__uid, Array.from({ length: 24 }, (_, i) => i))
  await page.getByRole("button", { name: /^continuer$/i }).click({ timeout: 20000 })
  await page.getByText("Créer une partie").click()
  await page.waitForURL(/\/modes/, { timeout: 30000 })
  await page.getByText("À distance").first().click()
  await page.getByTestId("lobby-inviter").waitFor({ timeout: 30000 })
  code = await page.locator("[data-code]").first().getAttribute("data-code")
  say(`   salle ${code}`)

  const group = page.getByRole("group", { name: "On devine" })
  if (await group.isVisible().catch(() => false)) ok("l'hote a le groupe radio « On devine »")
  else bad("pas de groupe radio « On devine » chez l'hote")
  if (await choice(page, "Titre et artiste").isChecked()) ok("salle neuve : « Titre et artiste » coche")
  else bad("salle neuve : « Titre et artiste » n'est pas coche")
  await page.getByRole("button", { name: "3", exact: true }).click()
  await page.getByRole("button", { name: "15s", exact: true }).click()
  // Au clavier : focus sur le choix coche, fleche a droite deux fois.
  await choice(page, "Titre et artiste").focus()
  await page.keyboard.press("ArrowRight")
  await page.keyboard.press("ArrowRight")
  await until(async () => await choice(page, "L'artiste").isChecked(), 5000, "« L'artiste » pas coche au clavier")
  ok("« L'artiste » choisi au clavier (fleches)")
  await shot(page, "salle-hote-ordi-clair")
  await until(() => psql(`SELECT coalesce(guess_mode, '') FROM multiplayer_rooms WHERE room_code = '${code}'`) === "artist", 5000, "guess_mode pas enregistre en base")
  ok("base : guess_mode = artist")

  zoe = await newPage(browser, { ...devices["iPhone SE"], colorScheme: "dark" }, "Zoe", problems)
  const zp = zoe.page
  await zp.goto(`${APP}/?join=${code}`, { waitUntil: "networkidle", timeout: 60000 })
  await zp.locator("input:not([type=file])").first().fill("Zoe")
  await zp.getByRole("button", { name: /continuer/i }).click()
  for (let i = 0; i < 40 && !zp.__uid; i++) await sleep(250)
  if (zp.__uid) seedUser(zp.__uid, Array.from({ length: 24 }, (_, i) => 48 + i))
  await zp.getByRole("button", { name: /rejoindre la partie/i }).click().catch(() => {})
  await zp.getByText("Tu es dans la partie").waitFor({ timeout: 60000 })
  await until(async () => await choice(zp, "L'artiste").isChecked().catch(() => false), 15000, "Zoe ne voit pas « L'artiste » coche")
  ok("Zoe voit « L'artiste » coche")
  if (await choice(zp, "L'artiste").isDisabled()) ok("Zoe ne peut pas changer le choix")
  else bad("Zoe peut changer le choix de l'hote")
  await choiceLabel(zp, "Le titre").click({ force: true }).catch(() => {})
  await sleep(800)
  if (psql(`SELECT coalesce(guess_mode, '') FROM multiplayer_rooms WHERE room_code = '${code}'`) === "artist") ok("un clic de Zoe ne change rien en base")
  else bad("le clic de Zoe a change le reglage")
  await zp.getByRole("group", { name: "On devine" }).scrollIntoViewIfNeeded().catch(() => {})
  await shot(zp, "salle-zoe-telephone-sombre")

  await tom.enter()
  seedUser(tom.id, Array.from({ length: 24 }, (_, i) => 24 + i))
  const joined = await tom.join(code)
  if (!joined.ok) throw new Error(`Tom ne peut pas entrer (${joined.status} ${joined.code})`)
  tom.others = [page.__uid, zp.__uid].filter(Boolean)
  await sleep(2500)

  await page.getByRole("button", { name: /lancer la partie/i }).click()
  await until(() => tom.rounds.has(1), 30000, "la manche 1 n'a jamais commence")
  ok("partie lancee")

  // ---- pendant la manche 1 ----
  await until(async () => await artistOnly(zp).isVisible().catch(() => false), 20000, "Zoe n'a pas le champ « Qui chante ? »")
  const zoeTitle = await titleFields(zp).count()
  const hostTitle = await titleFields(page).count()
  if (zoeTitle === 0 && (await artistOnly(page).count()) === 1 && hostTitle === 0) ok("un seul champ, « Qui chante ? », chez Zoe et l'hote")
  else bad(`champs titre encore la : Zoe ${zoeTitle}, hote ${hostTitle}`)
  const truth = oracle(code, 1)
  if (!truth) throw new Error("pas de verite pour la manche 1")
  await sleep(Math.max(0, (tom.timeline[1]?.startAt ?? Date.now()) - Date.now()) + 1000)
  await artistOnly(zp).fill(truth.artist)
  await shot(zp, "manche-zoe-telephone-sombre")
  await shot(page, "manche-hote-ordi-clair")
  await zp.getByRole("button", { name: /valider/i }).first().click({ timeout: 5000 })
  await page.getByRole("button", { name: "Je sais pas" }).click({ timeout: 5000 }).catch(() => {})
  await until(() => Boolean(tom.intents.get(1)?.ack), 20000, "Tom n'a pas repondu a la manche 1")

  // ---- revelation ----
  await until(() => tom.reveals.has(1), 30000, "la manche 1 n'a jamais ete revelee")
  await until(async () => await zp.getByTestId("entre-manches").isVisible().catch(() => false), 15000, "Zoe n'a pas l'ecran de revelation")
  await sleep(2500)
  const revealText = (await zp.getByTestId("entre-manches").textContent()) ?? ""
  if (revealText.includes(truth.title) && revealText.includes(truth.artist)) ok("revelation : titre et artiste du morceau affiches")
  else bad("revelation : il manque le titre ou l'artiste du morceau")
  if (!/presque/i.test(revealText)) ok("revelation : aucun « Presque »")
  else bad("revelation : « Presque » affiche en mode artiste seul")
  await shot(zp, "revelation-zoe-telephone-sombre", true)
  await shot(page, "revelation-hote-ordi-clair")

  const row = uid => psql(`SELECT rr.verdict, coalesce(rr.guess_title, '<null>'), coalesce(rr.guess_artist, '<null>'), rr.score_delta
    FROM round_responses rr JOIN game_rounds gr ON gr.id = rr.round_id JOIN game_sessions gs ON gs.id = gr.session_id
    WHERE gs.room_code = '${code}' AND gr.round_index = 1 AND rr.user_id = ${Number(uid)} ORDER BY gs.id DESC LIMIT 1`).split("|")
  let zoeRow = []
  await until(() => { zoeRow = row(zp.__uid); return zoeRow[0] !== "" }, 10000, "pas de reponse de Zoe en base")
  const [zv, , , zpts] = zoeRow
  // Plein (500 a 1000) + 200 eventuels du « qui a ajoute », jamais la moitie seule.
  if (zv === "correct" && Number(zpts) >= 500) ok(`Zoe : artiste juste, ${zpts} points (le plein, pas la moitie)`)
  else bad(`Zoe : verdict ${zv}, ${zpts} points, attendu correct et au moins 500`)
  const [tv, tt, , tpts] = row(tom.id)
  if (tv === "wrong" && tt === "<null>" && Number(tpts) <= 200) ok(`Tom : titre juste mais pas demande, verdict faux, titre non garde (${tpts} points)`)
  else bad(`Tom : verdict ${tv}, titre garde « ${tt} », ${tpts} points`)

  if (tom.leaks.length) bad(`Tom a vu une reponse avant la revelation (${JSON.stringify(tom.leaks.slice(0, 3))})`)
  else ok("rien de la reponse sur le fil avant la revelation")
  if (tom.errors.length) bad(`Tom : ${tom.errors.slice(0, 3).join(" ; ")}`)

  // La partie s'arrete ici : la suite (manches, podium) est celle de toujours.
  await page.getByRole("button", { name: "Arrêter la partie", exact: true }).first().click({ timeout: 10000 })
  await page.getByRole("alertdialog").getByRole("button", { name: "Arrêter la partie", exact: true }).click({ timeout: 5000 })
  await until(async () => await page.getByRole("button", { name: /lancer la partie/i }).isVisible().catch(() => false), 15000, "l'hote n'est pas revenu dans la salle")
  if (await choice(page, "L'artiste").isChecked()) ok("retour a la salle : le choix est garde")
  else bad("retour a la salle : le choix n'est plus « L'artiste »")
} catch (e) {
  bad(`arret : ${e.message.split("\n")[0]}`)
  if (host) await shot(host.page, "erreur-hote").catch(() => {})
  if (zoe) await shot(zoe.page, "erreur-zoe").catch(() => {})
} finally {
  tom.close()
  await host?.ctx.close().catch(() => {})
  await zoe?.ctx.close().catch(() => {})
  await browser.close()
}
say(`\n${problems.length ? `ECHEC : ${problems.length} probleme(s)` : "OK : « On devine » l'artiste seul vert"}`)
fs.writeFileSync(path.join(OUT, "rapport.txt"), `${lines.join("\n")}\n\ncaptures :\n${shots.join("\n")}\n`)
process.exit(problems.length ? 1 : 0)
