import { NextRequest, NextResponse } from "next/server"

import { sendEmail } from "@/lib/email"
import { bestaetigungHtml, deckel, escapeHtml, meldeVerdacht, schutzAntwort, sendeBestaetigung, spamVerdacht } from "@/lib/spamschutz"

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "")

export async function POST(req: NextRequest) {
  try {
    const roh = await req.json()
    const schutz = schutzAntwort(req, roh ?? {})
    if (schutz) return schutz

    const name = text(roh.name, 100)
    const email = text(roh.email, 200)
    const phone = text(roh.phone, 40)
    const message = text(roh.message, 5000)
    const service = text(roh.service, 120)

    if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !message) {
      return NextResponse.json(
        { error: "Name, E-Mail und Nachricht sind erforderlich" },
        { status: 400 }
      )
    }

    const html = `
        <h2>Neue Kontaktanfrage</h2>
        ${service ? `<p><strong>Service:</strong> ${escapeHtml(service)}</p>` : ""}
        <p><strong>Name:</strong> ${escapeHtml(name)}</p>
        <p><strong>E-Mail:</strong> ${escapeHtml(email)}</p>
        ${phone ? `<p><strong>Telefon:</strong> ${escapeHtml(phone)}</p>` : ""}
        <p><strong>Nachricht:</strong></p>
        <p>${escapeHtml(message).replace(/\n/g, "<br>")}</p>
        <hr>
        <p style="color: #666; font-size: 12px;">Gesendet am ${new Date().toLocaleString("de-DE")}</p>
      `
    const betreff = service ? `Neue Kontaktanfrage - ${service}` : "Neue Kontaktanfrage"

    // Spamverdacht: nicht an High-End Homes, keine Bestätigung, Bot sieht Erfolg
    const verdacht = spamVerdacht({ name, texte: [message, service] })
    if (verdacht) {
      await meldeVerdacht(verdacht, betreff, html)
      return NextResponse.json({ success: true })
    }

    if (!deckel.anfrage.erlaubt("alle")) {
      console.error("[contact] Stundendeckel für Anfrage-Mails erreicht")
      return NextResponse.json({ error: "Zu viele Anfragen. Bitte versuchen Sie es später erneut." }, { status: 429 })
    }

    // Interne Benachrichtigung
    await sendEmail({
      to: process.env.CONTACT_EMAIL || "bennet.pfeifer@highendhomes.de",
      subject: betreff,
      html,
    })

    // Bestätigung ohne Namen und Nutzertext (sonst Spam-Schleuder an fremde Adressen)
    await sendeBestaetigung(
      email,
      "Ihre Kontaktanfrage bei High-End Homes",
      bestaetigungHtml("Ihre Kontaktanfrage bei High-End Homes", "vielen Dank für Ihre Nachricht. Wir haben Ihre Kontaktanfrage erhalten und melden uns zeitnah bei Ihnen."),
    )

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error("Error processing contact form:", error instanceof Error ? error.message : "unbekannt")
    return NextResponse.json(
      { error: "Interner Serverfehler" },
      { status: 500 }
    )
  }
}
