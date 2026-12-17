import { NextResponse } from "next/server"
import { db } from "@/lib/db"

export const runtime = "nodejs"

/* GET /api/announcement
 * ----------------------
 * PUBLIC. Returns the site-wide announcement banner configuration
 * (Admin → Settings → Announcement Banner).
 *
 * Only the banner fields are ever exposed - never arbitrary settings.
 * Reads the PlatformSetting rows directly (no getSetting cache) and lets
 * the CDN cache the response for 60s, so a banner toggle goes live
 * within a minute while the DB is hit at most once per minute.
 *
 * Response: { enabled, message, variant, href, hrefLabel }
 *   - enabled:false (and on any DB error) is the safe default: no banner.
 *   - variant is normalized to info | success | warning (default info).
 *   - href is only returned when it starts with "/" or "https://" (never
 *     javascript: or arbitrary schemes - it becomes a user-facing link).
 */
const VARIANTS = new Set(["info", "success", "warning"])

async function readBanner() {
  try {
    const keys = [
      "ANNOUNCEMENT_ENABLED",
      "ANNOUNCEMENT_MESSAGE",
      "ANNOUNCEMENT_VARIANT",
      "ANNOUNCEMENT_LINK",
      "ANNOUNCEMENT_LINK_LABEL",
    ]
    const rows = await db.platformSetting.findMany({ where: { key: { in: keys } } })
    const map = new Map(rows.map((r) => [r.key, r.value?.trim() ?? ""]))
    const enabled = map.get("ANNOUNCEMENT_ENABLED")?.toLowerCase() === "true"
    const message = map.get("ANNOUNCEMENT_MESSAGE") ?? ""
    if (!enabled || !message) return { enabled: false as const }

    let rawVariant = (map.get("ANNOUNCEMENT_VARIANT") ?? "info").toLowerCase()
    if (!VARIANTS.has(rawVariant)) rawVariant = "info"

    let href = map.get("ANNOUNCEMENT_LINK") ?? ""
    if (href && !href.startsWith("/") && !href.startsWith("https://")) href = ""
    const hrefLabel = (map.get("ANNOUNCEMENT_LINK_LABEL") ?? "").trim() || (href ? "Learn more" : "")

    return {
      enabled: true as const,
      message: message.slice(0, 200),
      variant: rawVariant as "info" | "success" | "warning",
      href,
      hrefLabel,
    }
  } catch {
    return { enabled: false as const }
  }
}

export async function GET() {
  const banner = await readBanner()
  return NextResponse.json(banner, {
    headers: {
      "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300",
    },
  })
}
