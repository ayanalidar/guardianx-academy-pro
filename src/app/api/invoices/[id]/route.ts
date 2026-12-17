import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireAdmin, withErrorHandler, readJsonBody } from "@/lib/session"
import { parseInvoicePayload, computeTotals, computeEmiPlan } from "@/lib/invoice-utils"
import { logAction } from "@/lib/audit"

export const runtime = "nodejs"

/**
 * GET /api/invoices/[id] - ADMIN. Load one invoice (for re-editing).
 */
export const GET = withErrorHandler(async (_req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const currentUser = await requireAdmin()
  if (currentUser instanceof NextResponse) return currentUser

  const { id } = await params
  const invoice = await db.invoice.findUnique({ where: { id } })
  if (!invoice) return NextResponse.json({ error: "Invoice not found" }, { status: 404 })
  return NextResponse.json({ invoice })
})

/**
 * PATCH /api/invoices/[id] - ADMIN. Update an invoice.
 * Supports quick status changes ({ status: "Paid" }) and full edits.
 * Money columns are recomputed when items/rates change.
 */
export const PATCH = withErrorHandler(async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const currentUser = await requireAdmin()
  if (currentUser instanceof NextResponse) return currentUser

  const { id } = await params
  const { data: body, error: bodyError } = await readJsonBody<any>(req, { maxBytes: 512 * 1024 })
  if (bodyError) return bodyError

  const existing = await db.invoice.findUnique({ where: { id } })
  if (!existing) return NextResponse.json({ error: "Invoice not found" }, { status: 404 })

  const { data, error } = parseInvoicePayload(body, { partial: true })
  if (error || !data) {
    return NextResponse.json({ error: error || "Invalid invoice payload" }, { status: 400 })
  }

  // Renumber only if the number actually changed and is free
  if (data.number !== undefined && data.number !== existing.number) {
    const clash = await db.invoice.findUnique({ where: { number: data.number } })
    if (clash) {
      return NextResponse.json({ error: `Invoice number ${data.number} already exists` }, { status: 409 })
    }
  }

  // Recompute totals when any money-affecting field changed
  const affectsTotals =
    data.items !== undefined ||
    data.discountRate !== undefined ||
    data.taxRate !== undefined ||
    data.roundingAdjustment !== undefined

  let totalsPatch: { subtotal?: number; taxAmount?: number; total?: number } = {}
  if (affectsTotals) {
    const items = JSON.parse(data.items ?? existing.items)
    const totals = computeTotals(
      items,
      data.discountRate ?? existing.discountRate,
      data.taxRate ?? existing.taxRate,
      data.roundingAdjustment ?? existing.roundingAdjustment,
    )
    totalsPatch = { subtotal: totals.subtotal, taxAmount: totals.taxAmount, total: totals.total }
  }

  // EMI plan is server-derived from the (recomputed) total - refresh it when
  // the total or any EMI input changed. Client-sent emiPlan is always ignored.
  const emiAffected =
    affectsTotals ||
    data.emiEnabled !== undefined ||
    data.emiSplit !== undefined ||
    data.emiDue1 !== undefined ||
    data.emiDue2 !== undefined ||
    data.emiPaidCount !== undefined

  let emiPlanPatch: string | null | undefined = undefined
  if (emiAffected) {
    const enabled = data.emiEnabled ?? existing.emiEnabled
    const plan = enabled
      ? computeEmiPlan(
          totalsPatch.total ?? existing.total,
          data.emiSplit ?? existing.emiSplit,
          data.emiDue1 !== undefined ? data.emiDue1 : existing.emiDue1,
          data.emiDue2 !== undefined ? data.emiDue2 : existing.emiDue2,
          data.emiPaidCount ?? existing.emiPaidCount,
        )
      : null
    emiPlanPatch = plan ? JSON.stringify(plan) : null
  }

  const invoice = await db.invoice.update({
    where: { id },
    data: { ...data, ...totalsPatch, ...(emiPlanPatch !== undefined ? { emiPlan: emiPlanPatch } : {}) },
  })
  // Audit trail (audit fix): financial-record edits must be traceable.
  await logAction(
    currentUser.id ?? null,
    currentUser.email ?? currentUser.name ?? "admin",
    "invoice.update",
    "Invoice",
    id,
    { number: invoice.number, fields: Object.keys(data ?? {}), total: invoice.total },
  )
  return NextResponse.json({ invoice })
})

/**
 * DELETE /api/invoices/[id] - ADMIN. Remove a saved invoice.
 */
export const DELETE = withErrorHandler(async (_req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const currentUser = await requireAdmin()
  if (currentUser instanceof NextResponse) return currentUser

  const { id } = await params
  const existing = await db.invoice.findUnique({ where: { id }, select: { id: true, number: true } })
  if (!existing) return NextResponse.json({ error: "Invoice not found" }, { status: 404 })
  await db.invoice.delete({ where: { id } })
  // Audit trail (audit fix): deleting a financial record must leave a trace.
  await logAction(
    currentUser.id ?? null,
    currentUser.email ?? currentUser.name ?? "admin",
    "invoice.delete",
    "Invoice",
    id,
    { number: existing.number },
  )
  return NextResponse.json({ ok: true })
})
