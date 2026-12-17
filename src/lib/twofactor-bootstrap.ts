import { db } from "@/lib/db"

/* ============================================================
 * ensureTwoFactorColumns (audit fix) - idempotent DDL for the User
 * TOTP columns. Production schema changes flow through runtime
 * self-heal DDL (internships-bootstrap pattern), never prisma migrate.
 *
 * Called from:
 *   - the NextAuth route handler (authorize reads twoFactorEnabled)
 *   - /api/auth/check-2fa (pre-login status probe)
 *   - /api/admin/2fa (setup/enable/disable)
 *
 * All statements are static (no user input) and memoized per instance.
 * ============================================================ */

const DDL: string[] = [
  `ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "twoFactorSecretEnc" TEXT`,
  `ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "twoFactorEnabled" BOOLEAN NOT NULL DEFAULT false`,
  `ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "twoFactorBackupCodes" TEXT`,
]

let ensured = false

export async function ensureTwoFactorColumns(): Promise<void> {
  if (ensured) return
  ensured = true
  for (const stmt of DDL) {
    try {
      await db.$executeRawUnsafe(stmt)
    } catch {
      ensured = false // retry on the next call (fresh instance will too)
      return
    }
  }
}
