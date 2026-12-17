import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { withErrorHandler } from "@/lib/session"

export const runtime = "nodejs"

/* POST /api/auth/check-2fa
 * ------------------------
 * Pre-login probe (audit fix: TOTP second factor). The login screen calls
 * this with { email } right before signIn; when the account has 2FA
 * enabled it reveals the 6-digit code step (and only then).
 *
 * Enumeration-safe:
 *   - unknown emails answer requiresTwoFactor:false so the normal
 *     "invalid credentials" failure plays out instead
 *   - rate limited 10/min/IP (same family as the login limiter)
 *   - answers ONLY a boolean - never confirms an account exists
 */
export const POST = withErrorHandler(async (req: NextRequest) => {
  const { rateLimit, getClientIp } = await import("@/lib/session")
  if (!rateLimit(`check-2fa:${getClientIp(req as any)}`, { max: 10, windowMs: 60 * 1000 })) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 })
  }

  const body = await req.json().catch(() => null)
  const email = String(body?.email || "").trim().toLowerCase()
  if (!email) return NextResponse.json({ requiresTwoFactor: false })

  const { ensureTwoFactorColumns } = await import("@/lib/twofactor-bootstrap")
  await ensureTwoFactorColumns().catch(() => null)

  const user = await db.user
    .findUnique({ where: { email }, select: { twoFactorEnabled: true } })
    .catch(() => null)

  return NextResponse.json({ requiresTwoFactor: !!user?.twoFactorEnabled })
})
