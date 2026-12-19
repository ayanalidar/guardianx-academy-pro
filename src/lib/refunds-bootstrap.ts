import { db } from "@/lib/db"

/* ============================================================
 * Refund auto-log bootstrap - schema resilience.
 *
 * Mirrors src/lib/direct-certs-bootstrap.ts (house pattern): the
 * project deploys with `prisma generate && next build` (no
 * `db push` runs on Vercel), so the refund webhook calls
 * ensureRefundColumns() first:
 *
 *   1. Probe the Order table with a cheap query (memoized per lambda).
 *   2. If Prisma reports the refundInfo column missing (P2022), run
 *      idempotent ALTER TABLE ADD COLUMN IF NOT EXISTS matching
 *      prisma/schema.prisma EXACTLY, then retry once.
 * ============================================================ */

let columnsReady = false

const DDL: string[] = [
  // --- column-drift insurance (Postgres 9.6+ ADD COLUMN IF NOT EXISTS) ---
  `ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "refundInfo" TEXT`,
]

export async function ensureRefundColumns(): Promise<void> {
  if (columnsReady) return
  try {
    await db.order.findFirst({ select: { id: true, refundInfo: true } })
    columnsReady = true
    return
  } catch (err: any) {
    const code = err?.code as string | undefined
    if (code !== "P2022" && code !== "P2021") {
      // Not a schema-drift problem (network/timeout/...) - do not try to
      // self-heal; the caller's normal error handling takes over.
      throw err
    }
  }

  for (const ddl of DDL) {
    await db.$executeRawUnsafe(ddl)
  }

  // Retry the probe once - memoize only on success.
  await db.order.findFirst({ select: { id: true, refundInfo: true } })
  columnsReady = true
}
