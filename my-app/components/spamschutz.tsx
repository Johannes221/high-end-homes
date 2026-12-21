"use client"

import { useEffect, useRef, useState } from "react"

/**
 * Bot-Schutz für jedes öffentliche Formular: holt beim Laden einen signierten Zeitstempel vom Server
 * und liefert ein für Menschen unsichtbares Fallenfeld. `schutz()` kommt mit in den JSON-Body.
 */
export function useSpamschutz() {
  const [t, setT] = useState("")
  const falleRef = useRef<HTMLInputElement>(null)

  const holeToken = () =>
    fetch("/api/formular-token", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: { t?: string }) => setT(d.t ?? ""))
      .catch(() => {})

  useEffect(() => {
    holeToken()
  }, [])

  const falle = (
    <div aria-hidden="true" style={{ position: "absolute", left: "-10000px", width: 1, height: 1, overflow: "hidden" }}>
      <label>
        Bitte leer lassen
        <input ref={falleRef} type="text" name="kontakt_url" tabIndex={-1} autoComplete="off" defaultValue="" />
      </label>
    </div>
  )

  return {
    schutz: () => ({ t, kontakt_url: falleRef.current?.value ?? "" }),
    falle,
    /** nach einer Ablehnung (abgelaufen/zu schnell) frischen Zeitstempel holen */
    erneuern: holeToken,
  }
}
