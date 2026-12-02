"use client"

import { useEffect, useId, useState, type ReactNode } from "react"
import { PROFILE_URL_KEY, readStored } from "@/lib/soloSetup"

// Briques communes aux trois onglets du lobby solo (classique, chrono, defi).

export const FIELD_LABEL = "text-[11px] font-bold uppercase tracking-[0.22em] text-ink-2"

export function FormCard({ title, intro, children }: { title: string; intro: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-5 rounded-md border-2 border-line bg-paper-deep p-5 shadow-[4px_4px_0_rgb(var(--c-shadow)/.18)] sm:p-7">
      <div className="space-y-2">
        {/* tabIndex -1 : le focus vient ici quand un lien du formulaire change d'onglet. */}
        <h2 tabIndex={-1} className="font-display text-2xl font-semibold text-ink outline-none">{title}</h2>
        <p className="text-sm leading-relaxed text-ink-2">{intro}</p>
      </div>
      {children}
    </section>
  )
}

export interface StoredLink {
  url: string
  setUrl: (value: string) => void
  /** Lien deja connu (ecran d'entree) : on affiche une confirmation plutot que le champ. */
  showInput: boolean
  provider: "Deezer" | "Spotify" | "YouTube" | "Apple Music"
  startEditing: () => void
}

/** Lien de musique pre-rempli depuis /jouer, modifiable a la demande. */
export function useStoredLink(): StoredLink {
  const [url, setUrl] = useState("")
  // Confirmation seulement pour le lien venu de /jouer. Avant, elle dependait
  // du champ lui-meme : la premiere lettre tapee faisait disparaitre le champ.
  const [fromStore, setFromStore] = useState(false)
  const [editing, setEditing] = useState(false)
  useEffect(() => {
    const stored = readStored(PROFILE_URL_KEY)
    if (!stored) return
    setUrl(stored)
    setFromStore(true)
  }, [])
  return {
    url,
    setUrl,
    showInput: editing || !fromStore,
    provider: /deezer/i.test(url) ? "Deezer" : /youtu\.?be/i.test(url) ? "YouTube" : /music\.apple\.com/i.test(url) ? "Apple Music" : "Spotify",
    startEditing: () => setEditing(true),
  }
}

export function MusicLinkField({ id, link }: { id: string; link: StoredLink }) {
  if (!link.showInput) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-md border-[1.5px] border-sage bg-[#eef1e8] dark:bg-sage/15 px-4 py-3">
        <span className="flex items-center gap-2 text-sm font-semibold text-ink">
          <span aria-hidden className="text-base text-sage-deep-txt">✓</span> Ta musique : {link.provider}
        </span>
        <button type="button" onClick={link.startEditing} className="text-[12px] font-bold text-ink-2 underline underline-offset-2 hover:text-ink">
          Changer
        </button>
      </div>
    )
  }
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className={FIELD_LABEL}>
        Lien de playlist ou profil
      </label>
      <input
        id={id}
        type="url"
        inputMode="url"
        autoComplete="off"
        value={link.url}
        onChange={e => link.setUrl(e.target.value)}
        placeholder="https://open.spotify.com/user/... ou deezer.com/profile/..."
        className="w-full rounded-md border-[1.5px] border-[rgb(var(--c-line)/.35)] bg-well px-4 py-3 text-sm text-ink outline-none transition placeholder:italic placeholder:text-pale focus:border-terra"
      />
    </div>
  )
}

export interface PickerOption {
  label: string
  value: number
}

/** Rangee de boutons a choix unique (nombre de titres, duree du chrono). */
export function OptionPicker({ label, options, value, onChange }: {
  label: string
  options: PickerOption[]
  value: number
  onChange: (value: number) => void
}) {
  const labelId = useId()
  return (
    <div className="space-y-1.5">
      <p id={labelId} className={FIELD_LABEL}>{label}</p>
      <div role="group" aria-labelledby={labelId} className="flex gap-2">
        {options.map(opt => {
          const isActive = value === opt.value
          return (
            <button
              key={opt.value}
              type="button"
              aria-pressed={isActive}
              onClick={() => onChange(opt.value)}
              className={`flex-1 rounded-md border-[1.5px] py-2.5 font-display text-sm font-semibold transition ${
                isActive
                  ? "border-line bg-terra text-on-ink shadow-[2px_2px_0_rgb(var(--c-shadow))]"
                  : "border-[rgb(var(--c-line)/.35)] bg-well text-ink-2 hover:border-line"
              }`}
            >
              {opt.label}
            </button>
          )
        })}
      </div>
    </div>
  )
}

export const ROUND_OPTIONS: PickerOption[] = [5, 10, 15, 20].map(n => ({ label: String(n), value: n }))

/**
 * Reglages partages par les trois onglets, tenus par le lobby : changer
 * d'onglet ne perd ni le lien colle ni le nombre de titres (avant, chaque
 * formulaire avait les siens et repartait de zero).
 */
export interface SoloSettings {
  link: StoredLink
  roundCount: number
  setRoundCount: (value: number) => void
  progressive: boolean
  setProgressive: (value: boolean) => void
  duration: number
  setDuration: (value: number) => void
}

export function useSoloSettings(): SoloSettings {
  const link = useStoredLink()
  const [roundCount, setRoundCount] = useState(10)
  const [progressive, setProgressive] = useState(false)
  const [duration, setDuration] = useState(180)
  return { link, roundCount, setRoundCount, progressive, setProgressive, duration, setDuration }
}
