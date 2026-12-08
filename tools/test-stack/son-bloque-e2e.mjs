// T57 : le son bloque sur l'ecran central, sur la pile de test.
//
// Apres deux soirees du 08/12 ou personne ne tapait rien (Edge Windows,
// Safari Mac), on simule la regle d'autoplay des vrais navigateurs : sur
// l'ecran de l'hote, play() est refuse (NotAllowedError) hors d'un geste.
// - manche 1 : le calque « Touche l'écran pour lancer le son » s'affiche,
//   focus dessus ; un clic n'importe ou lance le son, a la bonne position ;
//   le telephone n'a jamais de calque et garde son champ de reponse ;
// - manche 2 : le jeu reessaie seul, le calque revient (toujours bloque), la
//   touche Entree le leve ;
// - manche 3 : play() ne rend jamais la main, le calque vient par la mesure
//   des 2 s, sans refus du navigateur ;
// - journal du backend de test : une ligne audio_round par manche pour
//   l'ecran, aucune pour le telephone, sans pseudo.
//
//   campagne-ref.sh <branche> --script /chemin/son-bloque-e2e.mjs /dossier/des/preuves
import { chromium, devices } from "@playwright/test"
import fs from "node:fs"
import path from "node:path"
import { seedUser } from "./testdb.mjs"
import { APP, heardTrack, newPage, sleep } from "./probe.mjs"

const OUT = process.argv[2] || "/tmp/son-bloque-e2e"
fs.mkdirSync(OUT, { recursive: true })
const BACKEND_LOG = "/opt/blindify/.test-stack/logs/backend.log"
const problems = []
const lines = []
const say = m => { console.log(m); lines.push(m) }
const ok = m => say(`  [ok] ${m}`)
const bad = m => { problems.push(m); say(`  !! ${m}`) }
const shots = []
const shot = async (page, name) => { const f = path.join(OUT, `${name}.png`); await page.screenshot({ path: f }); shots.push(f) }

// La regle d'autoplay, en plus strict que les navigateurs : tout play() d'un
// vrai extrait hors d'un geste recent (moins d'une seconde) est refuse (mode "block") ou ne rend jamais la
// main (mode "hang"). Le silence de deblocage (data:) passe.
const AUTOPLAY = `(() => {
  const real = HTMLMediaElement.prototype.play
  const S = window.__sound = { mode: "block", rejected: 0, hung: 0, allowed: 0, lastGesture: 0 }
  for (const ev of ["pointerdown", "keydown"]) window.addEventListener(ev, () => { S.lastGesture = Date.now() }, true)
  HTMLMediaElement.prototype.play = function (...a) {
    if (String(this.src || "").startsWith("data:")) return real.apply(this, a)
    // Geste de moins d'une seconde : le clic sur « Lancer la partie », plus
    // vieux, ne compte pas (l'activation de Chrome dure 5 s, plus que le 3-2-1).
    const gesture = Date.now() - S.lastGesture < 1000
    if (!gesture && S.mode === "block") {
      S.rejected++
      return Promise.reject(new DOMException("play() failed because the user didn't interact with the document first.", "NotAllowedError"))
    }
    if (!gesture && S.mode === "hang") { S.hung++; return new Promise(() => {}) }
    S.allowed++
    window.__aud = this
    return real.apply(this, a)
  }
})()`

async function until(test, ms, what) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await test()) return true
    await sleep(200)
  }
  throw new Error(what)
}

const calque = p => p.getByTestId("sound-unlock")
const calqueVisible = p => calque(p).isVisible().catch(() => false)
const sound = p => p.evaluate(() => ({ ...window.__sound }))
const audioNow = p => p.evaluate(() => (window.__aud ? { paused: window.__aud.paused, t: window.__aud.currentTime } : null))
const roundShown = p => p.evaluate(() => { const m = document.body.innerText.match(/(\d+)\s*\/\s*5\b/); return m ? Number(m[1]) : 0 })

const browser = await chromium.launch()
let host = null
let tel = null
let tel2 = null
let code = null
const logStart = fs.existsSync(BACKEND_LOG) ? fs.statSync(BACKEND_LOG).size : 0
try {
  say("== Son bloque sur l'ecran central (« Autour d'une table », hote qui presente) ==")
  host = await newPage(browser, { viewport: { width: 1440, height: 900 } }, "ecran", problems)
  await host.ctx.addInitScript(AUTOPLAY)
  const hp = host.page
  await hp.goto(`${APP}/jouer/`, { waitUntil: "networkidle", timeout: 60000 })
  await hp.locator("input:not([type=file])").first().fill("Ecran")
  await hp.getByRole("button", { name: /continuer/i }).click()
  for (let i = 0; i < 40 && !hp.__uid; i++) await sleep(250)
  if (!hp.__uid) throw new Error("ecran : aucune identite creee")
  seedUser(hp.__uid, Array.from({ length: 14 }, (_, i) => i))
  await hp.getByRole("button", { name: /^continuer$/i }).click({ timeout: 20000 })
  await hp.getByText("Créer une partie").click()
  await hp.waitForURL(/\/modes/, { timeout: 30000 })
  await hp.getByText("Autour d'une table").first().click()
  await hp.getByText("Je présente seulement").click({ timeout: 30000 })
  await hp.getByText("CODE DE LA SALLE").waitFor({ timeout: 30000 })
  code = await hp.locator("[data-code]").first().getAttribute("data-code")
  await hp.getByRole("button", { name: "5", exact: true }).click()
  await hp.getByRole("button", { name: "20s", exact: true }).click()
  say(`salle ${code}`)

  // Deux telephones : l'hote qui presente seulement en demande au moins deux.
  const join = async (name, tag) => {
    const t = await newPage(browser, { ...devices["Pixel 5"] }, tag, problems)
    await t.ctx.addInitScript(AUTOPLAY)
    await t.page.goto(`${APP}/?join=${code}`, { waitUntil: "networkidle", timeout: 60000 })
    await t.page.locator("input:not([type=file])").first().fill(name)
    await t.page.getByRole("button", { name: /continuer/i }).click()
    await t.page.getByRole("button", { name: /rejoindre la partie/i }).click().catch(() => {})
    await t.page.getByText("Tu es dans la partie").waitFor({ timeout: 60000 })
    return t
  }
  tel = await join("Zoe", "telephone")
  tel2 = await join("Max", "telephone 2")
  const tp = tel.page
  await sleep(1500)
  await hp.getByRole("button", { name: /lancer la partie/i }).click()

  // ---- manche 1 : refus du navigateur, calque, clic ----
  await until(() => calqueVisible(hp), 30000, "manche 1 : pas de calque sur l'ecran central")
  const s1 = await sound(hp)
  if (s1.rejected >= 1) ok(`manche 1 : play() refuse (${s1.rejected}), calque affiche`)
  else bad(`manche 1 : calque sans refus du navigateur (${JSON.stringify(s1)})`)
  const label = (await calque(hp).textContent())?.trim()
  if (label === "Touche l'écran pour lancer le son") ok(`texte du calque : « ${label} »`)
  else bad(`texte du calque inattendu : ${label}`)
  if (await hp.evaluate(() => document.activeElement?.getAttribute("data-testid") === "sound-unlock")) ok("le focus est sur le calque (un vrai bouton)")
  else bad("le focus n'est pas sur le calque")
  await shot(hp, "m1-calque-ecran")
  if (await calque(tp).count() === 0) ok("telephone : pas de calque")
  else bad("telephone : un calque alors que l'ecran central diffuse")
  if (await tp.getByPlaceholder(/morceau qui tourne/i).isVisible().catch(() => false)) ok("telephone : champ de reponse visible")
  else bad("telephone : pas de champ de reponse")
  await shot(tp, "m1-telephone")

  await sleep(2500)
  await hp.mouse.click(300, 650)
  await until(async () => !(await calqueVisible(hp)), 5000, "manche 1 : le calque reste apres le clic")
  // Le calque part tout de suite, le son une fois play() tenu puis le saut a la
  // position : on laisse 1 s. Sans le saut, l'extrait serait vers 1 s, pas vers 5.
  await sleep(1000)
  const a1 = await audioNow(hp)
  if (a1 && !a1.paused && a1.t > 3) ok(`manche 1 : le son part au clic, a ${a1.t.toFixed(1)} s dans l'extrait (bonne position)`)
  else bad(`manche 1 : etat du son apres le clic ${JSON.stringify(a1)}`)
  const heard = await heardTrack(hp, 6000)
  if (heard) ok("manche 1 : le son s'entend vraiment (sonde)")
  else bad("manche 1 : aucun son mesure apres le clic")
  await shot(hp, "m1-apres-clic")

  // ---- manche 2 : nouvel essai seul, toujours bloque, Entree ----
  const before2 = (await sound(hp)).rejected
  await until(async () => (await roundShown(tp)) === 2 || (await roundShown(hp)) === 2, 60000, "la manche 2 n'arrive pas")
  await until(() => calqueVisible(hp), 30000, "manche 2 : pas de calque alors que le son rebloque")
  const s2 = await sound(hp)
  if (s2.rejected > before2) ok("manche 2 : le jeu reessaie tout seul, refuse, le calque revient")
  else bad(`manche 2 : calque sans nouvel essai (${JSON.stringify(s2)})`)
  await hp.keyboard.press("Enter")
  await until(async () => !(await calqueVisible(hp)), 5000, "manche 2 : Entree ne leve pas le calque")
  const a2 = await audioNow(hp)
  if (a2 && !a2.paused) ok("manche 2 : Entree lance le son")
  else bad(`manche 2 : etat du son apres Entree ${JSON.stringify(a2)}`)

  // ---- manche 3 : play() ne rend jamais la main, la mesure des 2 s ----
  await hp.evaluate(() => { window.__sound.mode = "hang" })
  const rejectedBefore3 = (await sound(hp)).rejected
  await until(async () => (await roundShown(tp)) === 3 || (await roundShown(hp)) === 3, 60000, "la manche 3 n'arrive pas")
  await until(async () => (await sound(hp)).hung >= 1, 30000, "manche 3 : pas d'essai de lecture")
  const tHang = Date.now()
  await until(() => calqueVisible(hp), 15000, "manche 3 : pas de calque alors que rien ne tourne")
  const s3 = await sound(hp)
  if (s3.rejected === rejectedBefore3) ok(`manche 3 : rien ne tourne, calque ${((Date.now() - tHang) / 1000).toFixed(1)} s apres l'essai, sans refus du navigateur`)
  else bad(`manche 3 : refus inattendu (${JSON.stringify(s3)})`)
  await hp.evaluate(() => { window.__sound.mode = "block" })
  await hp.mouse.click(700, 450)
  await until(async () => !(await calqueVisible(hp)), 5000, "manche 3 : le calque reste apres le clic")
  ok("manche 3 : le clic leve le calque")
  await sleep(4000)

  // ---- journal du backend de test ----
  const log = fs.readFileSync(BACKEND_LOG, "utf8").slice(logStart).split("\n").filter(l => l.includes("audio_round") && l.includes(code))
  say(`lignes audio_round de la salle : ${log.length}`)
  for (const l of log) say(`    ${l.slice(0, 400)}`)
  if (log.length >= 3) ok("une ligne audio_round par manche pour l'ecran")
  else bad(`${log.length} ligne(s) audio_round, 3 attendues`)
  if (log.some(l => l.includes("not_allowed")) && log.some(l => l.includes("pending"))) ok("resultats not_allowed (manches 1-2) et pending (manche 3) au journal")
  else bad("resultats attendus absents du journal")
  if (log.every(l => l.includes("ecran"))) ok("seul l'ecran central rapporte (pas le telephone)")
  else bad("une ligne audio_round vient d'un autre appareil que l'ecran")
  if (log.every(l => !/Ecran|Zoe|Max|"userId"|127\.0\.0\.1/.test(l))) ok("aucun pseudo, identifiant ni IP dans les lignes")
  else bad("pseudo, identifiant ou IP dans une ligne audio_round")
} catch (e) {
  bad(`arret : ${e.message.split("\n")[0]}`)
  if (host) say(`    etat du son de l'ecran : ${JSON.stringify(await sound(host.page).catch(() => null))}, element : ${JSON.stringify(await audioNow(host.page).catch(() => null))}`)
  if (host) await shot(host.page, "erreur-ecran").catch(() => {})
  if (tel) await shot(tel.page, "erreur-telephone").catch(() => {})
} finally {
  await host?.ctx.close().catch(() => {})
  await tel?.ctx.close().catch(() => {})
  await tel2?.ctx.close().catch(() => {})
  await browser.close()
}
say(`\n${problems.length ? `ECHEC : ${problems.length} probleme(s)` : "OK : calque, tap, Entree, mesure des 2 s et journal verts"}`)
fs.writeFileSync(path.join(OUT, "rapport.txt"), `${lines.join("\n")}\n\ncaptures :\n${shots.join("\n")}\n`)
process.exit(problems.length ? 1 : 0)
