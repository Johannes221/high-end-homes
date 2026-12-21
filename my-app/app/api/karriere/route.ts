import { NextRequest, NextResponse } from "next/server"

import { sendEmail } from "@/lib/email"
import { bestaetigungHtml, deckel, escapeHtml as escape, meldeVerdacht, schutzAntwort, sendeBestaetigung, spamVerdacht } from "@/lib/spamschutz"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

type AttachmentInput = {
  name?: string
  mime?: string
  data?: string
}

const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "")

export async function POST(req: NextRequest) {
  try {
    const body = await req.json()
    const schutz = schutzAntwort(req, body ?? {})
    if (schutz) return schutz

    const position = text(body.position, 120)
    const name = text(body.name, 100)
    const email = text(body.email, 200)
    const phone = text(body.phone, 40)
    const experience = text(body.experience, 200)
    const availability = text(body.availability, 100)
    const message = text(body.message, 5000)
    const attachment = body.attachment as AttachmentInput | undefined

    if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !position) {
      return NextResponse.json(
        { error: "Name, E-Mail und Position sind erforderlich." },
        { status: 400 },
      )
    }

    const recipient = process.env.CAREERS_EMAIL || process.env.CONTACT_EMAIL || "bennet.pfeifer@highendhomes.de"

    const attachments =
      typeof attachment?.data === "string" && typeof attachment.name === "string"
        ? [
            {
              filename: attachment.name.slice(0, 150),
              content: Buffer.from(attachment.data, "base64"),
            },
          ]
        : undefined

    const html = `
      <h2 style="font-family:Arial,sans-serif;">Neue Bewerbung – ${escape(position)}</h2>
      <table style="border-collapse:collapse;font-family:Arial,sans-serif;font-size:14px;">
        <tr><td style="padding:6px 12px;color:#555;">Name</td><td style="padding:6px 12px;"><strong>${escape(name)}</strong></td></tr>
        <tr><td style="padding:6px 12px;color:#555;">E-Mail</td><td style="padding:6px 12px;">${escape(email)}</td></tr>
        <tr><td style="padding:6px 12px;color:#555;">Telefon</td><td style="padding:6px 12px;">${escape(phone) || "-"}</td></tr>
        <tr><td style="padding:6px 12px;color:#555;">Verfügbar ab</td><td style="padding:6px 12px;">${escape(availability) || "-"}</td></tr>
        <tr><td style="padding:6px 12px;color:#555;">Erfahrung</td><td style="padding:6px 12px;">${escape(experience) || "-"}</td></tr>
      </table>
      ${
        message
          ? `<h3 style="font-family:Arial,sans-serif;margin-top:24px;">Nachricht</h3>
             <p style="font-family:Arial,sans-serif;font-size:14px;white-space:pre-wrap;">${escape(message)}</p>`
          : ""
      }
      <p style="color:#999;font-size:12px;margin-top:32px;">Eingegangen ${new Date().toLocaleString("de-DE")}</p>
    `
    const betreff = `Bewerbung – ${position} – ${name}`

    // Verdacht: ohne Anhang an die Prüfadresse, keine Bestätigung
    const verdacht = spamVerdacht({ name, texte: [position, experience, availability, message] })
    if (verdacht) {
      await meldeVerdacht(verdacht, betreff, html)
      return NextResponse.json({ success: true })
    }

    if (!deckel.anfrage.erlaubt("alle")) {
      console.error("[karriere] Stundendeckel für Anfrage-Mails erreicht")
      return NextResponse.json({ error: "Zu viele Anfragen. Bitte versuchen Sie es später erneut." }, { status: 429 })
    }

    const internal = await sendEmail({ to: recipient, subject: betreff, html, attachments })

    if (!internal.success) {
      return NextResponse.json({ error: "Mailversand fehlgeschlagen." }, { status: 500 })
    }

    await sendeBestaetigung(
      email,
      "Deine Bewerbung bei High-End Homes",
      bestaetigungHtml("Bewerbung erhalten", "danke für deine Bewerbung. Wir schauen uns deine Unterlagen an und melden uns innerhalb weniger Tage bei dir.", "Hallo,", "Viele Grüße"),
    )

    return NextResponse.json({ success: true })
  } catch (err) {
    console.error("[karriere] error:", err instanceof Error ? err.message : "unbekannt")
    return NextResponse.json({ error: "Interner Serverfehler" }, { status: 500 })
  }
}
