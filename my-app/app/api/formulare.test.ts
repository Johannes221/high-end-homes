import { tmpdir } from "node:os"

import { NextRequest } from "next/server"
import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/lib/email", () => ({ sendEmail: vi.fn(async () => ({ success: true })) }))
vi.mock("@/lib/prisma", () => ({ prisma: { quoteRequest: { create: vi.fn(async () => ({ id: 7 })) } } }))

import { sendEmail } from "@/lib/email"
import { prisma } from "@/lib/prisma"
import { formularGeheimnis, stelleTokenAus } from "@/lib/spamschutz"

import { POST as contact } from "./contact/route"
import { POST as karriere } from "./karriere/route"
import { POST as partner } from "./partner/route"
import { POST as quote } from "./quote/route"

const mails = vi.mocked(sendEmail)
const anlegen = vi.mocked(prisma.quoteRequest.create)
let ipZaehler = 0
const t = () => stelleTokenAus(formularGeheimnis, Date.now() - 10_000)
function req(body: Record<string, unknown>, ip = `10.0.0.${++ipZaehler}`) {
  return new NextRequest("http://localhost/api/x", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json", "x-real-ip": ip },
  })
}
const empfaenger = () => mails.mock.calls.map((c) => c[0].to)

beforeEach(() => {
  mails.mockClear()
  anlegen.mockClear()
  process.env.CONTACT_EMAIL = "kunde@highendhomes.test"
  process.env.NOTIFICATION_EMAIL = "kunde@highendhomes.test"
  process.env.QUOTE_ARCHIVE_DIR = `${tmpdir()}/heh-quotes-test`
})

const kontakt = { name: "Anna Müller", email: "anna@example.de", phone: "", message: "Bitte Angebot für Entrümpelung <b>Keller</b>." }

describe("Kontakt", () => {
  it("Fallenfeld: Bot sieht Erfolg, keine Mail", async () => {
    const r = await contact(req({ ...kontakt, t: t(), kontakt_url: "http://bot" }))
    expect(r.status).toBe(200)
    expect(mails).not.toHaveBeenCalled()
  })
  it("ohne Zeitstempel oder mit fester Kennung: abgelehnt, keine Mail", async () => {
    expect((await contact(req(kontakt))).status).toBe(422)
    expect((await contact(req({ ...kontakt, t: "hhh-kontakt" }))).status).toBe(422)
    expect((await contact(req({ ...kontakt, t: stelleTokenAus(formularGeheimnis) }))).status).toBe(422)
    expect(mails).not.toHaveBeenCalled()
  })
  it("Spamverdacht: nur an die Prüfadresse, keine Bestätigung, Bot sieht Erfolg", async () => {
    const r = await contact(req({ name: "Araceli Koelpin", email: "opfer@hotmail.com", message: "My dog loves to play with it.", t: t() }))
    expect(r.status).toBe(200)
    expect(empfaenger()).toEqual(["schartl@horizonone.io"])
  })
  it("echte Anfrage: an Kunde, Bestätigung ohne Nutzertext, HTML maskiert", async () => {
    const r = await contact(req({ ...kontakt, t: t() }))
    expect(r.status).toBe(200)
    expect(empfaenger()).toEqual(["kunde@highendhomes.test", "anna@example.de"])
    expect(mails.mock.calls[0][0].html).toContain("&lt;b&gt;Keller")
    const bestaetigung = mails.mock.calls[1][0].html
    expect(bestaetigung).not.toContain("Keller")
    expect(bestaetigung).not.toContain("Anna")
  })
  it("Rate-Limit je IP", async () => {
    const ip = "10.9.9.9"
    for (let i = 0; i < 5; i++) await contact(req({ ...kontakt, t: t() }, ip))
    expect((await contact(req({ ...kontakt, t: t() }, ip))).status).toBe(429)
  })
})

describe("Partner", () => {
  const p = { company: "Muster Bau GmbH", contact: "Karl Meier", trade: "Trockenbau", email: "karl@musterbau.de", website: "https://musterbau.de" }
  it("echte Anfrage mit Website-Feld geht durch, Bestätigung ohne Namen", async () => {
    expect((await partner(req({ ...p, t: t() }))).status).toBe(200)
    expect(empfaenger()).toEqual(["kunde@highendhomes.test", "karl@musterbau.de"])
    expect(mails.mock.calls[1][0].html).not.toMatch(/Karl|Muster/)
  })
  it("Spamverdacht nur an Prüfadresse", async () => {
    await partner(req({ ...p, contact: "Araceli Koelpin", message: "My dog loves to play with it.", t: t() }))
    expect(empfaenger()).toEqual(["schartl@horizonone.io"])
  })
  it("ohne Zeitstempel abgelehnt", async () => {
    expect((await partner(req(p))).status).toBe(422)
    expect(mails).not.toHaveBeenCalled()
  })
})

describe("Karriere", () => {
  const k = { position: "Helfer Entrümpelung", name: "Jonas Weber", email: "jonas@example.de", message: "Ich habe Erfahrung im Umzug." }
  it("echte Bewerbung, Bestätigung ohne Namen", async () => {
    expect((await karriere(req({ ...k, t: t() }))).status).toBe(200)
    expect(empfaenger()).toEqual(["kunde@highendhomes.test", "jonas@example.de"])
    expect(mails.mock.calls[1][0].html).not.toContain("Jonas")
  })
  it("Spamverdacht nur an Prüfadresse", async () => {
    await karriere(req({ ...k, name: "Araceli Koelpin", message: "My dog loves to play with it.", t: t() }))
    expect(empfaenger()).toEqual(["schartl@horizonone.io"])
  })
})

describe("Angebot", () => {
  const a = { type: "Entrümpelung", name: "Eva Schmitt", email: "eva@example.de", notes: "Dachboden und Keller", squareMeters: 80 }
  it("echte Anfrage: gespeichert, Mail an Kunde und Bestätigung ohne Namen", async () => {
    expect((await quote(req({ ...a, t: t() }))).status).toBe(200)
    expect(anlegen).toHaveBeenCalledOnce()
    await vi.waitFor(() => expect(mails).toHaveBeenCalledTimes(2))
    expect(empfaenger()).toEqual(["kunde@highendhomes.test", "eva@example.de"])
    expect(mails.mock.calls[1][0].html).not.toContain("Eva")
  })
  it("Spamverdacht: nicht gespeichert, nur Prüfadresse", async () => {
    const r = await quote(req({ ...a, name: "Araceli Koelpin", notes: "My dog loves to play with it.", t: t() }))
    expect(r.status).toBe(200)
    expect(anlegen).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(mails).toHaveBeenCalledOnce())
    expect(empfaenger()).toEqual(["schartl@horizonone.io"])
  })
  it("ohne Zeitstempel abgelehnt, nichts gespeichert", async () => {
    expect((await quote(req(a))).status).toBe(422)
    expect(anlegen).not.toHaveBeenCalled()
  })
})
