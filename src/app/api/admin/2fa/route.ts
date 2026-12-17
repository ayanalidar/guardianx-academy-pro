import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireAdmin, withErrorHandler } from "@/lib/session"
import { logAction } from "@/lib/audit"
import {
  decryptSecret,
  encryptSecret,
  generateBackupCodes,
  generateTotpSecret,
  otpauthUri,
  verifyTotp,
} from "@/lib/totp"

export const runtime = "nodejs"

/* ============================================================
 * /api/admin/2fa - TOTP two-factor management for the signed-in
 * admin account (audit fix: admin logins were password-only).
 *
 * GET  → { enabled, pendingSetup, backupCodesRemaining }
 * POST { action: "setup" }            → otpauth URI + QR PNG data URL
 *                                      (secret stored PENDING; login
 *                                       unchanged until "enable")
 * POST { action: "enable", code }     → verify first code, enable,
 *                                       return 8 one-time backup codes
 * POST { action: "disable", code?, password? } → clear 2FA
 *
 * Every action is audit-logged. Self-heals the TOTP columns first.
 * ============================================================ */

async function QRCodePngDataUrl(value: string): Promise<string | null> {
  try {
    const QRCode = (await import("qrcode")).default
    return await QRCode.toDataURL(value, {
      margin: 1,
      width: 320,
      color: { dark: "#0b0714", light: "#ffffff" },
    })
  } catch {
    return null
  }
}

export const GET = withErrorHandler(async () => {
  const user = await requireAdmin()
  if (user instanceof NextResponse) return user

  const { ensureTwoFactorColumns } = await import("@/lib/twofactor-bootstrap")
  await ensureTwoFactorColumns().catch(() => null)

  const row = await db.user.findUnique({
    where: { id: user.id },
    select: { twoFactorEnabled: true, twoFactorSecretEnc: true, twoFactorBackupCodes: true },
  })

  let remaining = 0
  if (row?.twoFactorBackupCodes) {
    try {
      const list: Array<{ hash: string; used?: boolean }> = JSON.parse(row.twoFactorBackupCodes)
      remaining = list.filter((c) => !c?.used).length
    } catch {
      remaining = 0
    }
  }

  return NextResponse.json({
    enabled: !!row?.twoFactorEnabled,
    pendingSetup: !row?.twoFactorEnabled && !!row?.twoFactorSecretEnc,
    backupCodesRemaining: remaining,
  })
})

export const POST = withErrorHandler(async (req: NextRequest) => {
  const user = await requireAdmin()
  if (user instanceof NextResponse) return user

  const { ensureTwoFactorColumns } = await import("@/lib/twofactor-bootstrap")
  await ensureTwoFactorColumns().catch(() => null)

  const body = await req.json().catch(() => null)
  const action = String(body?.action || "")

  const row = await db.user.findUnique({
    where: { id: user.id },
    select: {
      email: true,
      passwordHash: true,
      twoFactorEnabled: true,
      twoFactorSecretEnc: true,
    },
  })
  if (!row) return NextResponse.json({ error: "Account not found" }, { status: 404 })

  /* ── setup: generate + store a PENDING secret ── */
  if (action === "setup") {
    if (row.twoFactorEnabled) {
      return NextResponse.json({ error: "Two-factor is already enabled" }, { status: 400 })
    }
    const secret = generateTotpSecret()
    await db.user.update({
      where: { id: user.id },
      data: { twoFactorSecretEnc: encryptSecret(secret) },
    })
    const uri = otpauthUri(secret, row.email)
    await logAction(user.id ?? null, user.email ?? "admin", "2fa.setup", "User", user.id, {})
    return NextResponse.json({
      otpauthUri: uri,
      secret, // shown for manual entry; encrypted at rest in the DB
      qrDataUrl: await QRCodePngDataUrl(uri),
    })
  }

  /* ── enable: confirm possession with a first valid code ── */
  if (action === "enable") {
    const code = String(body?.code || "").replace(/\s+/g, "")
    if (!row.twoFactorSecretEnc) {
      return NextResponse.json({ error: "Run setup first" }, { status: 400 })
    }
    const secret = decryptSecret(row.twoFactorSecretEnc)
    if (!secret || !verifyTotp(secret, code)) {
      return NextResponse.json({ error: "Invalid code - check your authenticator app and try again" }, { status: 400 })
    }
    const { plain, hashes } = generateBackupCodes(8)
    await db.user.update({
      where: { id: user.id },
      data: {
        twoFactorEnabled: true,
        twoFactorBackupCodes: JSON.stringify(hashes.map((h) => ({ hash: h }))),
      },
    })
    await logAction(user.id ?? null, user.email ?? "admin", "2fa.enable", "User", user.id, {})
    return NextResponse.json({ enabled: true, backupCodes: plain })
  }

  /* ── disable: requires a valid code OR the account password ── */
  if (action === "disable") {
    const code = String(body?.code || "").replace(/\s+/g, "")
    const password = String(body?.password || "")
    let authorized = false

    if (code && row.twoFactorSecretEnc) {
      const secret = decryptSecret(row.twoFactorSecretEnc)
      authorized = !!secret && verifyTotp(secret, code)
    }
    if (!authorized && password) {
      const bcrypt = (await import("bcryptjs")).default
      authorized = bcrypt.compareSync(password, row.passwordHash)
    }
    if (!authorized) {
      return NextResponse.json({ error: "Provide a valid 2FA code or your password to disable" }, { status: 400 })
    }

    await db.user.update({
      where: { id: user.id },
      data: {
        twoFactorEnabled: false,
        twoFactorSecretEnc: null,
        twoFactorBackupCodes: null,
      },
    })
    await logAction(user.id ?? null, user.email ?? "admin", "2fa.disable", "User", user.id, {})
    return NextResponse.json({ enabled: false })
  }

  return NextResponse.json({ error: "Unknown action" }, { status: 400 })
})
