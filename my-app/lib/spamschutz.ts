import { createHmac, randomBytes, timingSafeEqual } from "node:crypto"

import { NextResponse } from "next/server"

import { sendEmail } from "@/lib/email"

// Schutz für alle öffentlichen Formulare (Kontakt, Partner, Karriere, Angebot). Anlass 21.12.2026:
// Bots in echten Browsern schickten Fake-Anfragen mit fremden Adressen, um die Bestätigungsmail als Spam-Schleuder zu nutzen.

// Zeitstempel vom Server (GET /api/formular-token), HMAC-signiert, gilt ab 3 s für 24 h
const MIN_ALTER_MS = 3000
const MAX_ALTER_MS = 24 * 3600_000
const ausEnv = process.env.FORMULAR_GEHEIMNIS || process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET || ""
export const formularGeheimnis = ausEnv.length >= 32 ? ausEnv : randomBytes(32).toString("hex")

const signatur = (geheimnis: string, zeit: string) => createHmac("sha256", `formular:${geheimnis}`).update(zeit).digest("hex")

export function stelleTokenAus(geheimnis: string, jetzt = Date.now()): string {
  return `${jetzt}.${signatur(geheimnis, String(jetzt))}`
}

export function pruefeToken(token: unknown, geheimnis: string, jetzt: number): "ok" | "zu_schnell" | "ungueltig" {
  const m = typeof token === "string" ? /^(\d{1,15})\.([0-9a-f]{64})$/.exec(token) : null
  if (!m) return "ungueltig"
  if (!timingSafeEqual(Buffer.from(signatur(geheimnis, m[1]), "hex"), Buffer.from(m[2], "hex"))) return "ungueltig"
  const alter = jetzt - Number(m[1])
  if (alter < MIN_ALTER_MS) return "zu_schnell"
  return alter > MAX_ALTER_MS ? "ungueltig" : "ok"
}

/** Feste Anzahl Treffer pro Zeitfenster und Schlüssel. Im Speicher reicht: ein einzelner Container. */
export class Begrenzer {
  private treffer = new Map<string, number[]>()
  constructor(private max: number, private fensterMs: number, private maxSchluessel = 5000) {}
  erlaubt(schluessel: string, jetzt = Date.now()): boolean {
    const frisch = (this.treffer.get(schluessel) ?? []).filter((z) => jetzt - z < this.fensterMs)
    const ok = frisch.length < this.max
    if (ok) frisch.push(jetzt)
    this.treffer.delete(schluessel)
    if (this.treffer.size >= this.maxSchluessel) this.treffer.delete(this.treffer.keys().next().value!)
    this.treffer.set(schluessel, frisch)
    return ok
  }
}

/** IPv4 je Adresse, IPv6 je /64. */
export function netzSchluessel(ip: string): string {
  const adresse = ip.trim().toLowerCase().replace(/%.*$/, "")
  const v4 = /^(?:::ffff:)?(\d{1,3}(?:\.\d{1,3}){3})$/.exec(adresse)
  if (v4) return v4[1]
  if (!adresse.includes(":")) return adresse
  const [kopf, rest] = adresse.split("::")
  const vorne = kopf ? kopf.split(":") : []
  const hinten = rest === undefined ? [] : rest ? rest.split(":") : []
  const gruppen = [...vorne, ...Array(Math.max(0, 8 - vorne.length - hinten.length)).fill("0"), ...hinten]
  if (gruppen.length !== 8 || !gruppen.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return adresse
  return `${gruppen.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(":")}::/64`
}

/** Hinter Cloudflare + Traefik: CF-Connecting-IP, sonst X-Real-IP bzw. der letzte X-Forwarded-For-Eintrag (der erste ist fälschbar). */
function clientIp(h: Headers): string {
  const direkt = h.get("cf-connecting-ip")?.trim() || h.get("x-real-ip")?.trim()
  if (direkt) return direkt
  return h.get("x-forwarded-for")?.split(",").map((s) => s.trim()).filter(Boolean).at(-1) ?? "unbekannt"
}

const proIp = new Begrenzer(5, 10 * 60_000) // Formular-Absendungen je IP bzw. /64 in 10 Minuten
const STUNDE = 3600_000
// Globale Deckel, egal von wie vielen Adressen
export const deckel = {
  anfrage: new Begrenzer(30, STUNDE),
  bestaetigung: new Begrenzer(20, STUNDE),
  verdacht: new Begrenzer(20, STUNDE),
}

/**
 * Prüft Rate-Limit, Fallenfeld (`kontakt_url`) und Zeitstempel (`t`).
 * Gibt die Antwort zurück, mit der die Route sofort enden soll, oder null, wenn alles passt.
 */
export function schutzAntwort(req: Request, roh: Record<string, unknown>, jetzt = Date.now()): NextResponse | null {
  if (!proIp.erlaubt(netzSchluessel(clientIp(req.headers)), jetzt)) {
    return NextResponse.json({ success: false, error: "Zu viele Anfragen. Bitte versuchen Sie es später erneut." }, { status: 429 })
  }
  // Fallenfeld: nur hier wird Erfolg vorgetäuscht
  if (typeof roh.kontakt_url === "string" && roh.kontakt_url !== "") return NextResponse.json({ success: true })
  if (pruefeToken(roh.t, formularGeheimnis, jetzt) !== "ok") {
    return NextResponse.json(
      { success: false, error: "Das Formular ist abgelaufen oder wurde zu schnell gesendet. Bitte laden Sie die Seite neu und senden Sie erneut." },
      { status: 422 },
    )
  }
  return null
}

// Inhaltsfilter: Ein Verdacht verwirft nichts, er geht statt an High-End Homes an die Prüfadresse (SPAM_AN).
const LINK = /https?:\/\/|www\.|\b[a-z0-9-]+\.(?:com|net|org|ru|cn|xyz|top|info|biz|io|shop|online|site)\b/i
const FREMDE_SCHRIFT = /[Ѐ-ӿ؀-ۿ぀-ヿ一-鿿가-힯฀-๿]/
const DEUTSCH = new Set("der die das und ich wir sie ein eine einen für mit ist nicht bitte hallo guten tag gruß grüße ab von zu auf im in an bei habe haben möchte würde wäre interesse".split(" "))
const ENGLISCH = new Set("the my it with is to and you your this of a i we our are be have for on that was".split(" "))
// Wer wirklich etwas will, nennt fast immer eines davon, auch auf Englisch
const FACH = /entrümpel|entkern|räum|haus|wohnung|keller|dachboden|garage|abriss|sanier|umbau|ausbau|asbest|entsorg|möbel|besicht|termin|angebot|preis|kosten|qm|m²|bewerb|stelle|job|partner|gewerk|auftrag|heidelberg|mannheim|house|flat|apartment|clear|renovat|demoli|remov|dispos|quote|price|cost|offer|apply|position|contact|call/i

/** Grund des Spamverdachts oder null. `texte` = alle Freitextfelder außer Name. */
export function spamVerdacht({ name, texte }: { name: string; texte: string[] }): string | null {
  const frei = [name, ...texte].join(" ")
  if (LINK.test(frei)) return "Link"
  if (FREMDE_SCHRIFT.test(frei)) return "fremde Schrift"
  if (/\d/.test(name)) return "Ziffern im Namen"
  // je Feld: sonst hebelt ein Auswahlfeld mit Fachwort („Helfer Entrümpelung“) den Füllsatz-Check aus
  const fuellsatz = (t: string) => {
    const w = t.toLowerCase().match(/[a-zäöüß]+/g) ?? []
    return w.length >= 3 && !w.some((x) => DEUTSCH.has(x)) && w.filter((x) => ENGLISCH.has(x)).length >= 2 && !FACH.test(t)
  }
  return texte.some(fuellsatz) ? "englischer Füllsatz" : null
}

/** Verdacht an die Prüfadresse, gedeckelt. Nie an den Kunden, nie eine Bestätigung. */
export async function meldeVerdacht(grund: string, betreff: string, html: string): Promise<void> {
  console.warn(`[formular] Spamverdacht (${grund}), nicht an High-End Homes`)
  if (!deckel.verdacht.erlaubt("alle")) return
  const r = await sendEmail({ to: process.env.SPAM_AN || "schartl@horizonone.io", subject: `[Spamverdacht: ${grund}] ${betreff}`, html })
  if (!r.success) console.error("[formular] Spamverdacht-Mail fehlgeschlagen")
}

export function escapeHtml(value: unknown): string {
  if (value == null) return ""
  return String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
}

/** Bestätigung an die eingegebene Adresse: bewusst ohne Namen und ohne Nutzertext. */
export function bestaetigungHtml(titel: string, text: string, anrede = "Guten Tag,", gruss = "Mit freundlichen Grüßen"): string {
  return `<div style="font-family:Arial,sans-serif;max-width:600px;padding:32px;background:#fff;border:1px solid #eee;border-radius:12px;">
  <h2 style="margin:0 0 16px 0;color:#111827;">${titel}</h2>
  <p style="line-height:1.6;color:#444;">${anrede}</p>
  <p style="line-height:1.6;color:#444;">${text}</p>
  <p style="line-height:1.6;color:#444;margin-top:24px;">${gruss}<br/><strong>High-End Homes</strong><br/>Bennet Pfeifer<br/>bennet.pfeifer@highendhomes.de</p>
  <p style="color:#9ca3af;font-size:13px;line-height:1.5;margin-top:24px;">High-End Homes · Entkernung, Entrümpelung und Hausauflösung · Heidelberg &amp; Rhein-Neckar</p>
</div>`
}

/** Bestätigung schicken, falls der Stundendeckel es erlaubt. Fehler sind egal: Die Anfrage ist schon angekommen. */
export async function sendeBestaetigung(to: string, subject: string, html: string): Promise<void> {
  if (!deckel.bestaetigung.erlaubt("alle")) {
    console.error("[formular] Stundendeckel für Bestätigungen erreicht")
    return
  }
  await sendEmail({ to, subject, html })
}
