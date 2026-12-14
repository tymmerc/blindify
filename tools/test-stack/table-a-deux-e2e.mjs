// T58 : « Autour d'une table » a deux, sur la pile de test.
//
// 41 parties a 2 joueurs en event depuis le 01/11 : 61 % finies, contre 94 %
// a 3. On joue les cas reels, avec une capture a chaque ecran :
//   a. l'hote cree sur un telephone (390 px), presente seulement, un ami rejoint ;
//   b. pareil, mais l'hote joue aussi ;
//   c. l'hote cree sur un ordinateur (1440 px), un ami rejoint (il presente,
//      puis s'il ne peut pas lancer, il joue aussi).
// Pour chaque cas : qui voit le champ de reponse, qui entend le son, ce que
// chaque ecran dit du role de l'hote, et si la partie se lance a deux.
//
//   campagne-ref.sh <branche> --script /chemin/table-a-deux-e2e.mjs /dossier/des/captures [--strict]
// --strict : echec si l'hote sur telephone n'est pas joueur par defaut (T58).
import { chromium, devices } from "@playwright/test"
import fs from "node:fs"
import path from "node:path"
import { oracle, seedUser } from "./testdb.mjs"
import { APP, heardTrack, newPage, sleep } from "./probe.mjs"

const OUT = process.argv[2] || "/tmp/table-a-deux-e2e"
const STRICT = process.argv.includes("--strict")
fs.mkdirSync(OUT, { recursive: true })
const problems = []
const lines = []
const say = m => { console.log(m); lines.push(m) }
const note = m => say(`  - ${m}`)
const bad = m => { problems.push(m); say(`  !! ${m}`) }
const shots = []
const PHONE = { ...devices["iPhone 13"] } // 390 px de large
const DESKTOP = { viewport: { width: 1440, height: 900 } }

async function until(test, ms) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await test()) return true
    await sleep(250)
  }
  return false
}

const answerField = p => p.getByLabel("Titre du morceau")
const sees = async p => answerField(p).isVisible().catch(() => false)
const text = p => p.evaluate(() => document.body.innerText).catch(() => "")
const counting = p => p.getByTestId("decompte-manche").isVisible().catch(() => false)
// La manche est partie : plus de 3-2-1 (ni d'intro) sur aucun des deux ecrans.
const roundLive = async (a, b) => !(await counting(a)) && !(await counting(b))
const roundShown = p => p.evaluate(() => { const m = document.body.innerText.match(/(\d+)\s*\/\s*5\b/); return m ? Number(m[1]) : 0 }).catch(() => 0)

async function wizard(page, name, join) {
  await page.goto(`${APP}/jouer/${join ? `?join=${join}` : ""}`, { waitUntil: "networkidle", timeout: 60000 })
  await page.locator("input:not([type=file])").first().fill(name)
  await page.getByRole("button", { name: /continuer/i }).click()
  for (let i = 0; i < 40 && !page.__uid; i++) await sleep(250)
  if (!page.__uid) throw new Error(`${name} : aucune identite creee`)
}

async function answer(page, code, round) {
  const truth = oracle(code, round)
  if (!truth || !(await sees(page))) return false
  await answerField(page).fill(truth.title)
  await page.locator('button[type="submit"]').first().click({ timeout: 3000 }).catch(() => {})
  return true
}

/** Un cas : l'hote sur `hostDevice`, choix `choice` (texte du bouton), un ami sur telephone. */
async function scenario(browser, { id, label, hostDevice, choice, fallback }) {
  say(`\n== ${id}. ${label} ==`)
  const dir = path.join(OUT, id)
  fs.mkdirSync(dir, { recursive: true })
  const shot = async (p, name, full = false) => {
    const f = path.join(dir, `${name}.png`)
    await p.screenshot({ path: f, fullPage: full }).catch(() => {})
    shots.push(f)
  }
  const host = await newPage(browser, hostDevice, `${id} hote`, problems)
  let friend = null
  try {
    const hp = host.page
    await wizard(hp, "Hote")
    seedUser(hp.__uid, Array.from({ length: 14 }, (_, i) => i))
    await hp.getByRole("button", { name: /^continuer$/i }).click({ timeout: 20000 })
    await hp.getByText("Créer une partie").click()
    await hp.waitForURL(/\/modes/, { timeout: 30000 })
    await hp.getByText("Autour d'une table").first().click()
    await hp.getByText("Je présente seulement").waitFor({ timeout: 30000 })
    await shot(hp, "1-hote-choix", true)
    await hp.getByText(choice).first().click()
    await hp.getByText("Code de la salle").first().waitFor({ timeout: 30000 })
    const code = await hp.locator("[data-code]").first().getAttribute("data-code")
    await hp.getByRole("button", { name: "5", exact: true }).click()
    await hp.getByRole("button", { name: "15s", exact: true }).click().catch(() => hp.getByRole("button", { name: "10s", exact: true }).click())
    note(`salle ${code}, hote : « ${choice} »`)
    const hostPlays = await hp.evaluate(() => document.body.innerText.includes("sort seulement de ton téléphone"))
    note(`l'hote ${hostPlays ? "joue (la musique sort de son appareil)" : "presente seulement"}`)
    await shot(hp, "2-hote-salle-vide", true)

    friend = await newPage(browser, PHONE, `${id} ami`, problems)
    const fp = friend.page
    await wizard(fp, "Ami", code)
    await fp.getByRole("button", { name: /rejoindre la partie/i }).click({ timeout: 20000 }).catch(() => {})
    await fp.getByText("Tu es dans la partie").waitFor({ timeout: 60000 })
    await sleep(2000)
    await shot(fp, "3-ami-salle", true)
    await shot(hp, "4-hote-salle-a-deux", true)
    const launch = hp.getByRole("button", { name: /lancer la partie/i })
    const enabled = await launch.isEnabled().catch(() => false)
    const hint = (await text(hp)).match(/Il faut au moins[^\n]*|Cet écran diffuse[^\n]*|Ce téléphone[^\n]*|Tu joues[^\n]*/)?.[0]
    note(`bouton « Lancer la partie » ${enabled ? "actif" : "grise"}${hint ? `, sous le bouton : « ${hint} »` : ""}`)
    note(`l'ami lit : « ${(await text(fp)).match(/L'hôte[^\n]*|La musique[^\n]*/)?.[0] ?? "?"} »`)

    // Apres T58 : l'hote qui presente avec un seul ami se voit proposer de jouer aussi.
    const offer = hp.getByTestId("lobby-a-deux")
    let joinedIn = false
    let friendAfter = null
    if (await offer.isVisible().catch(() => false)) {
      note(`proposition a l'hote : « ${(await offer.textContent())?.trim()} »`)
      await shot(hp, "4b-hote-proposition", true)
      await offer.getByRole("button", { name: "Je joue aussi" }).click()
      joinedIn = await until(async () => (await launch.isEnabled().catch(() => false)) && !(await offer.isVisible().catch(() => false)), 8000)
      note(joinedIn ? "l'hote passe joueur, « Lancer la partie » devient actif" : "l'hote clique « Je joue aussi », rien ne change")
      if (!joinedIn) bad(`${id} : « Je joue aussi » ne debloque pas le lancement`)
      await shot(hp, "4c-hote-joue-aussi", true)
      await sleep(5000) // la salle de l'ami est relue toutes les 4 s
      friendAfter = (await text(fp)).match(/L'hôte[^\n]*|La musique[^\n]*/)?.[0] ?? "?"
      note(`l'ami lit ensuite : « ${friendAfter} »`)
      await shot(fp, "4d-ami-salle-apres", true)
    }
    await launch.click({ timeout: 5000 }).catch(() => {})
    const started = await until(async () => (await counting(fp)) || (await sees(fp)) || (await fp.getByTestId("explication-table").isVisible().catch(() => false)), 8000)
    if (!started) {
      const refus = (await text(hp)).match(/Il faut au moins[^\n]*/)?.[0] ?? "rien"
      note(`la partie ne se lance pas ; l'hote lit : « ${refus} » ; l'ami attend, sans rien savoir`)
      await shot(hp, "5-hote-lancement-refuse", true)
      await shot(fp, "5-ami-attend", true)
      return { id, started: false, hostPlays, offered: joinedIn, fallback }
    }

    // L'intro (1re manche de la salle) puis la manche 1.
    await sleep(1200)
    await shot(hp, "5-hote-intro")
    await shot(fp, "5-ami-intro")
    note(`intro hote : « ${(await text(hp)).match(/La musique[^\n]*/)?.[0] ?? "?"} »`)
    const friendIntro = (await text(fp)).match(/La musique[^\n]*/)?.[0] ?? "?"
    note(`intro ami : « ${friendIntro} »`)
    if (!(await until(() => roundLive(hp, fp), 40000))) bad(`${id} : le 3-2-1 de la manche 1 ne finit pas`)
    const t1 = Date.now()
    await sleep(1500)
    const hostField = await sees(hp)
    const friendField = await sees(fp)
    note(`manche 1 : champ de reponse chez l'hote ${hostField ? "OUI" : "non"}, chez l'ami ${friendField ? "OUI" : "non"}`)
    const [hostHeard, friendHeard] = await Promise.all([heardTrack(hp, 6000), heardTrack(fp, 6000)])
    note(`manche 1 : son chez l'hote ${hostHeard ? "OUI" : "non"}, chez l'ami ${friendHeard ? "OUI" : "non"}`)
    if (!friendField) bad(`${id} : l'ami n'a pas de champ de reponse`)
    if (!hostHeard && !friendHeard) bad(`${id} : aucun son, ni chez l'hote ni chez l'ami`)
    await shot(hp, "6-hote-manche1")
    await shot(fp, "6-ami-manche1")
    const ok1 = await answer(fp, code, 1)
    note(`manche 1 : l'ami repond ${ok1 ? "juste" : "PAS (champ absent)"}`)
    await sleep(800)
    await shot(fp, "7-ami-reponse-envoyee")
    await shot(hp, "7-hote-attend")
    note(`pendant la manche, l'hote lit : « ${(await text(hp)).match(/En attente de[^\n]*|réponses reçues[^\n]*/)?.[0] ?? "?"} »`)
    // Revelation : 15 s apres le depart de la manche.
    await sleep(Math.max(0, t1 + 17000 - Date.now()))
    await shot(hp, "8-hote-revelation1")
    await shot(fp, "8-ami-revelation1")

    // Manche 2 : l'hote joueur repond aussi.
    await until(async () => (await roundShown(fp)) >= 2 && (await counting(fp)), 45000)
    await until(() => roundLive(hp, fp), 30000)
    await sleep(1500)
    if (hostField) note(`manche 2 : l'hote repond ${(await answer(hp, code, 2)) ? "juste" : "PAS"}`)
    await answer(fp, code, 2)
    await sleep(1000)
    await shot(hp, "9-hote-manche2")
    await shot(fp, "9-ami-manche2")
    return { id, started: true, hostPlays: hostPlays || joinedIn, joinedIn, friendAfter, friendIntro, hostField, friendField, hostHeard: Boolean(hostHeard), friendHeard: Boolean(friendHeard) }
  } catch (e) {
    bad(`${id} : arret ${e.message.split("\n")[0]}`)
    await shot(host.page, "erreur-hote", true)
    if (friend) await shot(friend.page, "erreur-ami", true)
    return { id, started: false, error: true }
  } finally {
    await host.ctx.close().catch(() => {})
    await friend?.ctx.close().catch(() => {})
  }
}

const browser = await chromium.launch()
const results = []
try {
  const a = await scenario(browser, { id: "a", label: "hote sur telephone, presente seulement, un ami", hostDevice: PHONE, choice: "Je présente seulement" })
  results.push(a)
  results.push(await scenario(browser, { id: "b", label: "hote sur telephone, joue aussi, un ami", hostDevice: PHONE, choice: "Je joue aussi" }))
  const c1 = await scenario(browser, { id: "c1", label: "hote sur ordinateur, presente seulement, un ami", hostDevice: DESKTOP, choice: "Je présente seulement" })
  results.push(c1)
  if (!c1.started) results.push(await scenario(browser, { id: "c2", label: "hote sur ordinateur, recree en jouant aussi, un ami", hostDevice: DESKTOP, choice: "Je joue aussi" }))
  if (STRICT) {
    // Apres T58 : sur un telephone, l'hote qui choisit « Je présente seulement »
    // avec un seul ami ne doit plus tomber sur une partie qu'on ne peut pas lancer.
    if (!a.started) bad("a : hote sur telephone + un ami, la partie ne se lance toujours pas")
    if (a.started && !a.hostField) bad("a : hote sur telephone, il n'a pas de champ de reponse")
    if (!c1.started) bad("c1 : hote sur ordinateur + un ami, la partie ne se lance toujours pas")
    for (const r of results.filter(x => x.started && x.hostPlays)) {
      if (/grand écran/.test(r.friendIntro ?? "")) bad(`${r.id} : l'hote joue, mais le telephone de l'ami parle du grand ecran`)
      if (!r.hostHeard) bad(`${r.id} : pas de son chez l'hote qui joue`)
      if (r.joinedIn && !/téléphone de l'hôte/.test(r.friendAfter ?? "")) bad(`${r.id} : l'hote est passe joueur, la salle d'attente de l'ami parle encore de l'ecran central`)
    }
  }
} finally {
  await browser.close()
}
say(`\nresume : ${JSON.stringify(results)}`)
say(`${problems.length ? `ECHEC : ${problems.length} probleme(s)` : "OK"}`)
fs.writeFileSync(path.join(OUT, "rapport.txt"), `${lines.join("\n")}\n\ncaptures :\n${shots.join("\n")}\n`)
process.exit(problems.length ? 1 : 0)
