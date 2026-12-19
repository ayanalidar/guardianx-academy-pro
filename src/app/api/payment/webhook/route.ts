import { NextRequest, NextResponse } from "next/server"
import { timingSafeEqual, createHmac } from "crypto"
import { db } from "@/lib/db"
import { logAction } from "@/lib/audit"
import { ensureRefundColumns } from "@/lib/refunds-bootstrap"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/* ============================================================
 * POST /api/payment/webhook - Razorpay webhook receiver.
 *
 * CURRENTLY HANDLED: refund.processed  (the auto-log).
 * Everything else: acknowledged with 200 { ignored } so Razorpay
 * stops retrying - DO NOT 4xx/5xx unhandled events.
 *
 * Security model:
 *   - Signature REQUIRED. Razorpay signs the RAW request body with
 *     HMAC-SHA256 using the webhook secret (the same value entered in
 *     the Razorpay Dashboard -> Webhooks). Verification is over the
 *     raw bytes (never JSON.stringify of a re-parsed body) and uses
 *     timingSafeEqual to stay timing-attack safe.
 *   - Fail CLOSED: when RAZORPAY_WEBHOOK_SECRET is not configured the
 *     endpoint answers 503 for EVERY request. An unsigned refund feed
 *     would let anyone flip paid orders to "refunded" - that is the
 *     attack this gate exists to prevent (house rule, same posture as
 *     the revenue-digest cron refusing to run unprotected).
 *   - Enable the event: Razorpay Dashboard -> Webhooks -> Active
 *     Events -> check "Refund: Processed" (refund.processed).
 *
 * Idempotency: a refund id already recorded on its order answers
 * { duplicate: true } with 200 - Razorpay retries non-2xx responses
 * for hours, so the handler must stay replay-safe.
 *
 * Scope discipline (deliberate): the webhook ONLY logs - order status
 * flips to "refunded", the refund snapshot is stored, audit log is
 * written. Course access revocation and student messaging stay manual
 * admin decisions, surfaced by the Admin Revenue refunds section.
 * ============================================================ */

function safeEqualHex(a: string, b: string): boolean {
  const ab = Buffer.from(a, "utf8")
  const bb = Buffer.from(b, "utf8")
  if (ab.length !== bb.length || ab.length === 0) return false
  return timingSafeEqual(ab, bb)
}

interface RazorpayRefundEntity {
  id?: string
  amount?: number // paise
  currency?: string
  payment_id?: string
  speed?: string
  status?: string
  notes?: Record<string, string> | string
  created_at?: number
}

export async function POST(req: NextRequest) {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET
  if (!secret) {
    // Fail closed - misconfigured deployment must never accept refunds
    // from the open internet.
    console.error("[payment/webhook] refused: RAZORPAY_WEBHOOK_SECRET not configured")
    return NextResponse.json({ error: "Webhook not configured" }, { status: 503 })
  }

  const raw = await req.text()
  const signature = req.headers.get("x-razorpay-signature") ?? ""

  const expected = createHmac("sha256", secret).update(raw, "utf8").digest("hex")
  if (!signature || !safeEqualHex(signature, expected)) {
    // Do not leak which side mismatched. Rate limiting is left to the
    // platform edge (Razorpay retries only on 5xx; 401 responses end it).
    console.error("[payment/webhook] signature verification failed")
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 })
  }

  let body: { event?: string; payload?: any } | null = null
  try {
    body = JSON.parse(raw)
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 })
  }
  const event = body?.event ?? ""
  const payload = body?.payload ?? {}

  if (event !== "refund.processed") {
    return NextResponse.json({ ok: true, ignored: event || "unknown" })
  }

  const refund: RazorpayRefundEntity = payload?.refund?.entity ?? {}
  const payment: { id?: string; order_id?: string } = payload?.payment?.entity ?? {}
  const refundId = refund.id ?? ""
  const paymentId = refund.payment_id ?? payment.id ?? ""

  if (!refundId || !paymentId) {
    console.error("[payment/webhook] refund.processed missing ids", { refundId: !!refundId, paymentId: !!paymentId })
    return NextResponse.json({ ok: true, matched: false, reason: "missing-ids" })
  }

  await ensureRefundColumns().catch((e) =>
    console.error("[payment/webhook] refund column bootstrap failed:", e)
  )

  try {
    const order = await db.order.findFirst({
      where: { razorpayPaymentId: paymentId },
      select: { id: true, status: true, refundInfo: true, userId: true, finalAmount: true, currency: true, purpose: true },
    })

    if (!order) {
      // Real Razorpay event for a payment this platform does not know
      // (foreign environment, manual dashboard refund of a pre-platform
      // payment, or a test webhook). Log it and ACK - retries will not help.
      console.error(`[payment/webhook] refund ${refundId} for unknown payment ${paymentId}`)
      await logAction(
        null,
        "razorpay-webhook",
        "payment.refund.unknown-payment",
        "order",
        paymentId,
        { refundId, paymentId, amount: refund.amount ?? null, currency: refund.currency ?? null }
      )
      return NextResponse.json({ ok: true, matched: false })
    }

    // Replay-safe: same refund id already recorded -> ack without changes.
    if (order.refundInfo) {
      try {
        const prev = JSON.parse(order.refundInfo) as { refundId?: string }
        if (prev?.refundId === refundId) {
          return NextResponse.json({ ok: true, duplicate: true })
        }
      } catch {
        // Corrupt/legacy snapshot - fall through and overwrite honestly.
      }
    }

    const snapshot = {
      refundId,
      paymentId,
      // Razorpay amounts are PAISE; the platform's finalAmount is RUPEES.
      // Store the raw figure so conversions stay exact at display time.
      amount: typeof refund.amount === "number" ? refund.amount : null,
      currency: refund.currency ?? order.currency ?? "INR",
      speed: refund.speed ?? null,
      refundStatus: refund.status ?? "processed",
      notes: typeof refund.notes === "string" ? refund.notes.slice(0, 300) : null,
      processedAt: typeof refund.created_at === "number" ? new Date(refund.created_at * 1000).toISOString() : new Date().toISOString(),
    }

    await db.order.update({
      where: { id: order.id },
      data: {
        status: "refunded",
        refundInfo: JSON.stringify(snapshot),
      },
    })

    await logAction(
      null,
      "razorpay-webhook",
      "payment.refund.processed",
      "order",
      order.id,
      snapshot
    )

    return NextResponse.json({ ok: true, orderId: order.id, refundId })
  } catch (err: any) {
    // 500 -> Razorpay will retry with backoff; the refund id check above
    // keeps the eventual retry idempotent.
    console.error("[payment/webhook] refund processing failed:", err?.message ?? err)
    return NextResponse.json({ error: "Processing failed" }, { status: 500 })
  }
}
