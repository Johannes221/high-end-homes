import { NextRequest, NextResponse } from "next/server"

import { sendEmail } from "@/lib/email"
import { bestaetigungHtml, deckel, escapeHtml as escape, meldeVerdacht, schutzAntwort, sendeBestaetigung, spamVerdacht } from "@/lib/spamschutz"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "")

export async function POST(req: NextRequest) {
  try {
    const body = await req.json()
    const schutz = schutzAntwort(req, body ?? {})
    if (schutz) return schutz

    const company = text(body.company, 150)
    const contact = text(body.contact, 100)
    const trade = text(body.trade, 100)
    const employees = text(body.employees, 40)
    const region = text(body.region, 120)
    const email = text(body.email, 200)
    const phone = text(body.phone, 40)
    const website = text(body.website, 200)
    const message = text(body.message, 5000)

    if (!company || !contact || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !trade) {
      return NextResponse.json(
        { error: "Firma, Ansprechpartner, E-Mail und Gewerk sind erforderlich." },
        { status: 400 },
      )
    }

    const recipient = process.env.PARTNERS_EMAIL || process.env.CONTACT_EMAIL || "bennet.pfeifer@highendhomes.de"

    const html = `
      <h2 style="font-family:Arial,sans-serif;">Neue Partner-Anfrage – ${escape(trade)}</h2>
      <table style="border-collapse:collapse;font-family:Arial,sans-serif;font-size:14px;">
        <tr><td style="padding:6px 12px;color:#555;">Firma</td><td style="padding:6px 12px;"><strong>${escape(company)}</strong></td></tr>
        <tr><td style="padding:6px 12px;color:#555;">Ansprechpartner</td><td style="padding:6px 12px;">${escape(contact)}</td></tr>
        <tr><td style="padding:6px 12px;color:#555;">Gewerk</td><td style="padding:6px 12px;">${escape(trade)}</td></tr>
        <tr><td style="padding:6px 12px;color:#555;">Mitarbeiter</td><td style="padding:6px 12px;">${escape(employees) || "-"}</td></tr>
        <tr><td style="padding:6px 12px;color:#555;">Region</td><td style="padding:6px 12px;">${escape(region) || "-"}</td></tr>
        <tr><td style="padding:6px 12px;color:#555;">E-Mail</td><td style="padding:6px 12px;">${escape(email)}</td></tr>
        <tr><td style="padding:6px 12px;color:#555;">Telefon</td><td style="padding:6px 12px;">${escape(phone) || "-"}</td></tr>
        <tr><td style="padding:6px 12px;color:#555;">Website</td><td style="padding:6px 12px;">${escape(website) || "-"}</td></tr>
      </table>
      ${
        message
          ? `<h3 style="font-family:Arial,sans-serif;margin-top:24px;">Nachricht</h3>
             <p style="font-family:Arial,sans-serif;font-size:14px;white-space:pre-wrap;">${escape(message)}</p>`
          : ""
      }
      <p style="color:#999;font-size:12px;margin-top:32px;">Eingegangen ${new Date().toLocaleString("de-DE")}</p>
    `
    const betreff = `Partner-Anfrage – ${trade} – ${company}`

    // Website-Feld bewusst nicht im Filter: Partner nennen ihre Website zu Recht
    const verdacht = spamVerdacht({ name: contact, texte: [company, trade, region, message] })
    if (verdacht) {
      await meldeVerdacht(verdacht, betreff, html)
      return NextResponse.json({ success: true })
    }

    if (!deckel.anfrage.erlaubt("alle")) {
      console.error("[partner] Stundendeckel für Anfrage-Mails erreicht")
      return NextResponse.json({ error: "Zu viele Anfragen. Bitte versuchen Sie es später erneut." }, { status: 429 })
    }

    const internal = await sendEmail({ to: recipient, subject: betreff, html })

    if (!internal.success) {
      return NextResponse.json({ error: "Mailversand fehlgeschlagen." }, { status: 500 })
    }

    await sendeBestaetigung(
      email,
      "Deine Partner-Anfrage bei High-End Homes",
      bestaetigungHtml("Anfrage erhalten", "danke für deine Anfrage. Wir melden uns innerhalb weniger Tage, um die nächsten Schritte zu besprechen.", "Hallo,", "Viele Grüße"),
    )

    return NextResponse.json({ success: true })
  } catch (err) {
    console.error("[partner] error:", err instanceof Error ? err.message : "unbekannt")
    return NextResponse.json({ error: "Interner Serverfehler" }, { status: 500 })
  }
}
