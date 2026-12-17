import { db } from "@/lib/db"

/* ============================================================
 * ensureSearchIndexes (audit fix) - idempotent DDL that adds the
 * missing hot-path indexes the Prisma schema now declares.
 *
 * WHY: production runs on Vercel Postgres and schema changes flow
 * through runtime self-heal DDL (internships-bootstrap pattern), not
 * prisma migrate. These indexes back the hottest queries:
 *   - Order(userId,status) / Order(createdAt)      my-orders + revenue
 *   - QuizAttempt(userId,quizId) / (createdAt)     attempt history
 *   - ExamAttempt(examId,userId) / (status)        exam start/submit
 *   - Lead(status) / (assignedTo) / (createdAt)    CRM filters
 *   - Certificate(userId)                          my certificates
 *   - GuardianCredential(userId)                   credentials view
 *   - EmailLog(toEmail) / (sentAt)                 log lookups
 *   - AffiliateClick(affiliateId,createdAt)        retention cron
 *
 * All statements are static (no user input) and IF NOT EXISTS, so the
 * first admin request after deploy heals a drifted database safely.
 * Triggered from admin routes only (least privilege).
 * ============================================================ */

const INDEX_DDL: string[] = [
  `CREATE INDEX IF NOT EXISTS "Order_userId_status_idx" ON "Order"("userId", "status")`,
  `CREATE INDEX IF NOT EXISTS "Order_createdAt_idx" ON "Order"("createdAt")`,
  `CREATE INDEX IF NOT EXISTS "QuizAttempt_userId_quizId_idx" ON "QuizAttempt"("userId", "quizId")`,
  `CREATE INDEX IF NOT EXISTS "QuizAttempt_createdAt_idx" ON "QuizAttempt"("createdAt")`,
  `CREATE INDEX IF NOT EXISTS "ExamAttempt_examId_userId_idx" ON "ExamAttempt"("examId", "userId")`,
  `CREATE INDEX IF NOT EXISTS "ExamAttempt_status_idx" ON "ExamAttempt"("status")`,
  `CREATE INDEX IF NOT EXISTS "Lead_status_idx" ON "Lead"("status")`,
  `CREATE INDEX IF NOT EXISTS "Lead_assignedTo_idx" ON "Lead"("assignedTo")`,
  `CREATE INDEX IF NOT EXISTS "Lead_createdAt_idx" ON "Lead"("createdAt")`,
  `CREATE INDEX IF NOT EXISTS "Certificate_userId_idx" ON "Certificate"("userId")`,
  `CREATE INDEX IF NOT EXISTS "GuardianCredential_userId_idx" ON "GuardianCredential"("userId")`,
  `CREATE INDEX IF NOT EXISTS "EmailLog_toEmail_idx" ON "EmailLog"("toEmail")`,
  `CREATE INDEX IF NOT EXISTS "EmailLog_sentAt_idx" ON "EmailLog"("sentAt")`,
  `CREATE INDEX IF NOT EXISTS "AffiliateClick_affiliateId_createdAt_idx" ON "AffiliateClick"("affiliateId", "createdAt")`,
]

let ensured = false

export async function ensureSearchIndexes(): Promise<void> {
  if (ensured) return
  ensured = true
  for (const stmt of INDEX_DDL) {
    try {
      await db.$executeRawUnsafe(stmt)
    } catch {
      // Missing table / permission hiccup - non-fatal; the next cold
      // start retries (ensured resets per instance).
      ensured = false
      return
    }
  }
}
