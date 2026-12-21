import { NextResponse } from "next/server"

import { formularGeheimnis, stelleTokenAus } from "@/lib/spamschutz"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

// Signierter Zeitstempel, den jedes Formular beim Laden holt
export function GET() {
  return NextResponse.json({ t: stelleTokenAus(formularGeheimnis) }, { headers: { "cache-control": "no-store" } })
}
