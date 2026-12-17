import { NextRequest, NextResponse } from "next/server"
import { timingSafeEqual } from "crypto"
import { db } from "@/lib/db"
import { sendEmail, weeklyDigestEmailTemplate } from "@/lib/email"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/* GET|POST /api/cron/revenue-digest
 * ---------------------------------
 * Vercel Cron (Mondays 03:30 UTC = 09:00 IST) - see vercel.json "crons".
 * Secured with the CRON_SECRET env var (same pattern as the other crons):
 * Vercel sends `Authorization: Bearer <CRON_SECRET>`; the endpoint refuses
 * to run unprotected (401 when CRON_SECRET is unset).
 *
 * Purpose: Monday-morning owner digest. Revenue, paid orders, new students,
 * new leads - each vs the previous week - plus quiz-cert purchases,
 * abandoned checkouts and top courses by revenue.
 *
 * Config (Admin → Settings / PlatformSetting rows):
 *   REVENUE_DIGEST_TO      - recipient email. No row / empty = skipped.
 *   REVENUE_DIGEST_ENABLED - "false" disables the run (kill switch).
 *
 * Exactly-once: one digest per ISO week. The subject embeds the Monday of
 * the current week; an EmailLog row (type "digest") with the same subject
 * means the week was already sent. Failed sends are NOT logged, so a
 * re-run (or manual trigger) retries the same week until it succeeds.
 */

async function getSetting(key: string): Promise<string | null> {
  try {
    const row = await db.platformSetting.findUnique({ where: { key } })
    return row?.value?.trim() || null
  } catch {
    return null
  }
}

/** Monday (UTC) of the week containing `d`, as an ISO date string. */
function mondayOf(d: Date): string {
  const day = d.getUTCDay() // 0=Sun .. 6=Sat
  const back = (day + 6) % 7 // Mon=0 .. Sun=6
  const mon = new Date(d)
  mon.setUTCDate(mon.getUTCDate() - back)
  return mon.toISOString().slice(0, 10)
}

function authorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET
  if (!secret) return false // cron not configured - refuse to run unprotected
  const header = req.headers.get("authorization") || ""
  const expected = `Bearer ${secret}`
  if (header.length !== expected.length) return false
  try {
    return timingSafeEqual(Buffer.from(header), Buffer.from(expected))
  } catch {
    return false
  }
}

async function runDigest() {
  // Kill switch
  if ((await getSetting("REVENUE_DIGEST_ENABLED")) === "false") {
    return { skipped: "REVENUE_DIGEST_ENABLED is off", sent: false }
  }
  // Recipient
  const to = await getSetting("REVENUE_DIGEST_TO")
  if (!to || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) {
    return { skipped: "REVENUE_DIGEST_TO is not set to a valid email", sent: false }
  }

  // Week window + subject-level exactly-once
  const now = new Date()
  const weekKey = mondayOf(now)
  const subject = `Weekly revenue digest — w/c ${weekKey}`
  const alreadySent = await db.emailLog
    .findFirst({ where: { type: "digest", subject } })
    .catch(() => null)
  if (alreadySent) {
    return { skipped: `digest for w/c ${weekKey} already sent`, sent: false, deduped: true }
  }

  const wEnd = now
  const wStart = new Date(now.getTime() - 7 * 86_400_000)
  const pStart = new Date(now.getTime() - 14 * 86_400_000)

  // Paid orders across both windows in one query (academy-scale volume).
  // Currency split (reaudit-3 fix): Razorpay rows are INR, PayPal rows are
  // USD - summing them into one figure mislabeled every dollar as a rupee.
  // The headline KPIs are INR-only; international (PayPal) revenue gets its
  // own footnote in the email. Order COUNTS are currency-neutral and keep
  // counting every paid order.
  type PaidOrderRow = {
    finalAmount: number | null
    purpose: string
    currency: string
    courseId: string | null
    createdAt: Date
    course: { title: string } | null
  }
  const paidOrders: PaidOrderRow[] = await db.order
    .findMany({
      where: { status: "paid", createdAt: { gte: pStart, lt: wEnd } },
      select: {
        finalAmount: true,
        purpose: true,
        currency: true,
        courseId: true,
        createdAt: true,
        course: { select: { title: true } },
      },
    })
    .catch((): PaidOrderRow[] => [])
  const inThisWeek = (o: { createdAt: Date }) => o.createdAt >= wStart

  let revenue = 0
  let revenuePrev = 0
  let orders = 0
  let ordersPrev = 0
  let quizCerts = 0
  let intlRevenue = 0
  let intlRevenuePrev = 0
  let intlOrders = 0
  let intlOrdersPrev = 0
  const byCourse = new Map<string, { title: string; orders: number; revenue: number }>()
  for (const o of paidOrders) {
    const amount = o.finalAmount ?? 0
    const isIntl = o.currency !== "INR"
    const thisWeek = inThisWeek(o)
    if (thisWeek) {
      orders += 1
      if (isIntl) {
        intlRevenue += amount
        intlOrders += 1
      } else {
        revenue += amount
        if (o.purpose === "QUIZ_CERT") quizCerts += 1
      }
    } else {
      ordersPrev += 1
      if (isIntl) {
        intlRevenuePrev += amount
        intlOrdersPrev += 1
      } else {
        revenuePrev += amount
      }
    }
    // Top courses: paid INR COURSE-purpose orders in THIS week only
    // (per-course revenue must stay single-currency to stay truthful).
    if (thisWeek && !isIntl && o.purpose !== "QUIZ_CERT" && o.course?.title) {
      const row = byCourse.get(o.courseId ?? o.course.title) ?? {
        title: o.course.title,
        orders: 0,
        revenue: 0,
      }
      row.orders += 1
      row.revenue += amount
      byCourse.set(o.courseId ?? o.course.title, row)
    }
  }
  const topCourses = [...byCourse.values()].sort((a, b) => b.revenue - a.revenue).slice(0, 5)

  const [newUsers, newUsersPrev, newLeads, newLeadsPrev, abandoned] = await Promise.all([
    db.user.count({ where: { createdAt: { gte: wStart, lt: wEnd } } }).catch(() => 0),
    db.user.count({ where: { createdAt: { gte: pStart, lt: wStart } } }).catch(() => 0),
    db.lead.count({ where: { createdAt: { gte: wStart, lt: wEnd } } }).catch(() => 0),
    db.lead.count({ where: { createdAt: { gte: pStart, lt: wStart } } }).catch(() => 0),
    // Abandoned checkouts (reaudit-3 fix): plain COURSE-purpose orders only,
    // matching the recovery cron's scope. Counting every status-created row
    // inflated the number with EMI installment siblings 2..N (created
    // upfront, paid later by design) and quiz-cert carts (own flow).
    db.order
      .count({ where: { purpose: "COURSE", status: "created", createdAt: { gte: wStart, lt: wEnd } } })
      .catch(() => 0),
  ])

  const weekStartLabel = new Date(weekKey + "T00:00:00Z").toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  })

  const html = weeklyDigestEmailTemplate({
    weekStart: weekStartLabel,
    revenue,
    revenuePrev,
    orders,
    ordersPrev,
    newUsers,
    newUsersPrev,
    newLeads,
    newLeadsPrev,
    quizCerts,
    abandoned,
    intl:
      intlRevenue || intlRevenuePrev || intlOrders || intlOrdersPrev
        ? {
            revenue: intlRevenue,
            revenuePrev: intlRevenuePrev,
            orders: intlOrders,
            ordersPrev: intlOrdersPrev,
          }
        : undefined,
    topCourses,
  })

  const sentOk = await sendEmail({ to, subject, html, type: "digest" })
  if (!sentOk) {
    return { error: "sendEmail failed - not logged, will retry on next trigger", sent: false }
  }
  // Exactly-once marker (sendEmail does not auto-log).
  await db.emailLog
    .create({ data: { toEmail: to, subject, body: html, type: "digest", status: "sent" } })
    .catch(() => null)

  return {
    ok: true,
    sent: true,
    to,
    week: weekKey,
    revenue,
    revenuePrev,
    orders,
    newUsers,
    newLeads,
    topCourses: topCourses.map((c) => c.title),
  }
}

export async function GET(req: NextRequest) {
  if (!authorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  const result = await runDigest()
  return NextResponse.json(result)
}

export async function POST(req: NextRequest) {
  return GET(req)
}
