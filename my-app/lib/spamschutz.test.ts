import { describe, expect, it, vi } from "vitest"

vi.mock("@/lib/email", () => ({ sendEmail: vi.fn() }))

import { Begrenzer, netzSchluessel, pruefeToken, spamVerdacht, stelleTokenAus } from "./spamschutz"

const G = "x".repeat(40)

describe("Zeitstempel", () => {
  it("gilt ab 3 Sekunden", () => {
    const t = stelleTokenAus(G, 1_000_000)
    expect(pruefeToken(t, G, 1_000_000 + 2999)).toBe("zu_schnell")
    expect(pruefeToken(t, G, 1_000_000 + 3000)).toBe("ok")
  })
  it("fehlt, ist gefälscht oder zu alt: ungültig", () => {
    const t = stelleTokenAus(G, 1_000_000)
    expect(pruefeToken(undefined, G, 1_010_000)).toBe("ungueltig")
    expect(pruefeToken("hhh-kontakt-2026", G, 1_010_000)).toBe("ungueltig")
    expect(pruefeToken(t, "y".repeat(40), 1_010_000)).toBe("ungueltig")
    expect(pruefeToken(`999000.${t.split(".")[1]}`, G, 1_010_000)).toBe("ungueltig")
    expect(pruefeToken(t, G, 1_000_000 + 25 * 3600_000)).toBe("ungueltig")
  })
})

describe("spamVerdacht", () => {
  it("erkennt die Bot-Muster", () => {
    expect(spamVerdacht({ name: "Araceli Koelpin", texte: ["My dog loves to play with it."] })).toBe("englischer Füllsatz")
    expect(spamVerdacht({ name: "Araceli Koelpin", texte: ["Helfer Entrümpelung", "My dog loves to play with it."] })).toBe("englischer Füllsatz")
    expect(spamVerdacht({ name: "Max123", texte: [""] })).toBe("Ziffern im Namen")
    expect(spamVerdacht({ name: "Max", texte: ["Besuchen Sie https://spam.example"] })).toBe("Link")
    expect(spamVerdacht({ name: "Иван", texte: [""] })).toBe("fremde Schrift")
  })
  it("lässt echte Anfragen durch", () => {
    expect(spamVerdacht({ name: "Anna Müller", texte: ["Wir brauchen eine Entrümpelung der Wohnung im 3. OG."] })).toBeNull()
    expect(spamVerdacht({ name: "John Smith", texte: ["I need a quote for clearing my house in Heidelberg."] })).toBeNull()
    expect(spamVerdacht({ name: "Peter", texte: [""] })).toBeNull()
  })
})

describe("Begrenzer", () => {
  it("sperrt nach max Treffern im Fenster", () => {
    const b = new Begrenzer(2, 1000)
    expect(b.erlaubt("a", 0)).toBe(true)
    expect(b.erlaubt("a", 1)).toBe(true)
    expect(b.erlaubt("a", 2)).toBe(false)
    expect(b.erlaubt("b", 2)).toBe(true)
    expect(b.erlaubt("a", 1001)).toBe(true)
  })
  it("fasst IPv6 je /64 zusammen", () => {
    expect(netzSchluessel("2001:db8:1:2:aaaa::1")).toBe(netzSchluessel("2001:db8:1:2:bbbb::9"))
    expect(netzSchluessel("::ffff:1.2.3.4")).toBe("1.2.3.4")
  })
})
