import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireAdmin, withErrorHandler } from "@/lib/session"
import { logAction } from "@/lib/audit"
import { ensureDirectCertificateTables } from "@/lib/direct-certs-bootstrap"
import {
  mintUniqueDirectCertificateId,
  generateDirectCertHash,
} from "@/lib/direct-certs"
import { projectsJson } from "@/lib/internship-projects"

export const runtime = "nodejs"
export const maxDuration = 60

/* ============================================================
 * POST /api/admin/direct-certificates/bulk - CSV bulk issuance.
 *
 * Two-phase, admin-gated (requireAdmin), audit-logged:
 *   { mode: "validate", csv }  -> parse + validate ONLY. No writes.
 *                                 Per-row verdicts the admin UI previews.
 *   { mode: "commit", csv, sendEmail? }
 *                              -> same parse + validate, then issue every
 *                                 VALID row exactly like the single-issue
 *                                 POST does (unique GXI- id, tamper-evident
 *                                 hash, audit log, best-effort credential
 *                                 email). Invalid rows are skipped, never
 *                                 half-created.
 *
 * CSV contract (header row required, case-insensitive, BOM tolerated):
 *   studentName*      required
 *   programTitle*     required - the ONLY title printed on the PDF
 *   studentEmail      optional; credential email goes here
 *   collegeName, mentorName, grade, remarks, programDirector  optional text
 *   durationWeeks     optional int 1..104
 *   startDate, endDate, certificateIssuedAt   optional dates
 *                     (yyyy-mm-dd or any JS-parseable form)
 *   skills            optional, PIPE-separated (commas split CSV fields):
 *                     "VAPT|Burp Suite|IAM"
 *   projects          optional, semicolon-separated "Title :: Description"
 *                     entries: "Port scan lab :: nmap sweep of the DMZ; ..."
 *   showPublicly      optional true/false (default true - consent gate)
 *
 * Hard limits: 400 rows max per file, 1 MB csv max. Exactly-once-ish:
 * a re-uploaded identical file WILL issue a second certificate set (the
 * admin committed it deliberately); the preview shows what will happen.
 * ============================================================ */

const MAX_ROWS = 400
const MAX_CSV_BYTES = 1_000_000

interface ParsedRow {
  rowNumber: number
  studentName?: string
  programTitle?: string
  studentEmail?: string
  collegeName?: string
  mentorName?: string
  durationWeeks?: number
  startDate?: Date | null
  endDate?: Date | null
  certificateIssuedAt?: Date | null
  skills?: string[]
  projects?: { title: string; description: string }[]
  grade?: string
  score?: number | null
  remarks?: string
  programDirector?: string
  showPublicly?: boolean
}

interface RowVerdict {
  rowNumber: number
  ok: boolean
  error?: string
  /** normalized payload summary for the preview table */
  summary?: {
    studentName: string
    studentEmail: string | null
    programTitle: string
    showPublicly: boolean
    certificateIssuedAt: string
  }
}

/* ----------------------------- CSV parser -------------------------------
 * RFC-4180-ish: quoted fields, embedded commas/newlines, doubled quotes,
 * CRLF or LF line endings, optional UTF-8 BOM. Deliberately dependency-
 * free (the bundle already ships enough JSON).
 * ---------------------------------------------------------------------- */
export function parseCsv(input: string): string[][] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input
  const rows: string[][] = []
  let row: string[] = []
  let field = ""
  let inQuotes = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        field += ch
      }
    } else if (ch === '"') {
      inQuotes = true
    } else if (ch === ",") {
      row.push(field)
      field = ""
    } else if (ch === "\n") {
      row.push(field)
      field = ""
      rows.push(row)
      row = []
    } else if (ch === "\r") {
      // \r\n -> the \n handles the row break; lone \r inside a field is kept
      if (text[i + 1] !== "\n") field += ch
    } else {
      field += ch
    }
  }
  // final field/row (no trailing newline)
  if (field.length > 0 || row.length > 0) {
    row.push(field)
    rows.push(row)
  }
  return rows.filter((r) => r.some((c) => c.trim().length > 0))
}

function strOrNull(v: string | undefined): string | null {
  const s = (v ?? "").trim()
  return s.length > 0 ? s : null
}

function dateOrNull(v: string | undefined): Date | null {
  const s = (v ?? "").trim()
  if (!s) return null
  const d = new Date(s)
  return isNaN(d.getTime()) ? null : d
}

function intOrNull(v: string | undefined, min: number, max: number): number | null {
  const s = (v ?? "").trim()
  if (!s) return null
  const n = parseInt(s, 10)
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.trunc(n))) : null
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

/** Parse `Title :: Description; Title2 :: Description2` into entries. */
function parseProjectsCsv(v: string | undefined): { title: string; description: string }[] {
  const s = (v ?? "").trim()
  if (!s) return []
  return s
    .split(";")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const idx = entry.indexOf("::")
      const title = (idx === -1 ? entry : entry.slice(0, idx)).trim()
      const description = idx === -1 ? "" : entry.slice(idx + 2).trim()
      return { title, description }
    })
    .filter((p) => p.title.length > 0)
    .slice(0, 25)
}

function validateRow(row: ParsedRow): string | null {
  if (!row.studentName) return "studentName is required"
  if (row.studentName.length > 120) return "studentName is too long (max 120)"
  if (!row.programTitle) return "programTitle is required"
  if (row.programTitle.length > 160) return "programTitle is too long (max 160)"
  if (row.studentEmail && !EMAIL_RE.test(row.studentEmail)) {
    return `invalid email "${row.studentEmail}"`
  }
  return null
}

function parseAndValidate(csv: string): { verdicts: RowVerdict[]; parsed: ParsedRow[] } {
  const rows = parseCsv(csv)
  if (rows.length < 1) {
    return { verdicts: [{ rowNumber: 1, ok: false, error: "CSV is empty" }], parsed: [] }
  }

  // Header row -> column index map (case-insensitive, trimmed).
  const header = rows[0].map((h) => h.trim().toLowerCase())
  const col = (name: string) => header.indexOf(name)
  const requiredCols = ["studentname", "programtitle"]
  const missing = requiredCols.filter((c) => !header.includes(c))
  if (missing.length > 0) {
    return {
      verdicts: [
        {
          rowNumber: 1,
          ok: false,
          error: `Missing required column(s): ${missing.join(", ")}. Header must include studentName and programTitle.`,
        },
      ],
      parsed: [],
    }
  }

  const dataRows = rows.slice(1)
  if (dataRows.length > MAX_ROWS) {
    return {
      verdicts: [
        {
          rowNumber: 1,
          ok: false,
          error: `Too many rows: ${dataRows.length}. Maximum is ${MAX_ROWS} per upload.`,
        },
      ],
      parsed: [],
    }
  }

  const parsed: ParsedRow[] = []
  const verdicts: RowVerdict[] = []
  const seen = new Set<string>() // in-file duplicate detection

  dataRows.forEach((cells, idx) => {
    const rowNumber = idx + 2 // 1-based, accounting for the header row
    const get = (name: string) => {
      const i = col(name)
      return i >= 0 && i < cells.length ? cells[i] : ""
    }
    const row: ParsedRow = {
      rowNumber,
      studentName: strOrNull(get("studentname")) ?? undefined,
      programTitle: strOrNull(get("programtitle")) ?? undefined,
      studentEmail: strOrNull(get("studentemail")) ?? undefined,
      collegeName: strOrNull(get("collegename")) ?? undefined,
      mentorName: strOrNull(get("mentorname")) ?? undefined,
      durationWeeks: intOrNull(get("durationweeks"), 1, 104) ?? undefined,
      startDate: dateOrNull(get("startdate")),
      endDate: dateOrNull(get("enddate")),
      certificateIssuedAt: dateOrNull(get("certificateissuedat")),
      skills: (get("skills") || "")
        .split("|")
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 25),
      projects: parseProjectsCsv(get("projects")),
      grade: strOrNull(get("grade")) ?? undefined,
      score: intOrNull(get("score"), 0, 100),
      remarks: strOrNull(get("remarks")) ?? undefined,
      programDirector: strOrNull(get("programdirector")) ?? undefined,
      showPublicly: (() => {
        const v = (get("showpublicly") || "").trim().toLowerCase()
        if (v === "") return undefined
        return v === "true" || v === "1" || v === "yes"
      })(),
    }

    const err = validateRow(row)
    if (!err) {
      const dupKey = `${(row.studentName ?? "").toLowerCase()}|${(row.programTitle ?? "").toLowerCase()}|${(row.studentEmail ?? "").toLowerCase()}`
      if (seen.has(dupKey)) {
        verdicts.push({ rowNumber, ok: false, error: "Duplicate of an earlier row in this file (same student + program + email)" })
        return
      }
      seen.add(dupKey)
    }
    if (err) {
      verdicts.push({ rowNumber, ok: false, error: err })
    } else {
      verdicts.push({
        rowNumber,
        ok: true,
        summary: {
          studentName: row.studentName!,
          studentEmail: row.studentEmail ?? null,
          programTitle: row.programTitle!,
          showPublicly: row.showPublicly ?? true,
          certificateIssuedAt: (row.certificateIssuedAt ?? new Date()).toISOString(),
        },
      })
      parsed.push(row)
    }
  })

  return { verdicts, parsed }
}

export const POST = withErrorHandler(async (req: NextRequest) => {
  const admin = await requireAdmin()
  if (admin instanceof NextResponse) return admin

  await ensureDirectCertificateTables()

  const body = (await req.json().catch(() => null)) as
    | { mode?: string; csv?: string; sendEmail?: boolean }
    | null
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 })
  }
  const csv = typeof body.csv === "string" ? body.csv : ""
  if (!csv.trim()) return NextResponse.json({ error: "csv is required" }, { status: 400 })
  if (csv.length > MAX_CSV_BYTES) {
    return NextResponse.json({ error: "CSV exceeds 1 MB - split the upload" }, { status: 413 })
  }
  const mode = body.mode === "commit" ? "commit" : "validate"

  const { verdicts, parsed } = parseAndValidate(csv)
  const validCount = verdicts.filter((v) => v.ok).length
  const failedCount = verdicts.filter((v) => !v.ok && v.rowNumber > 1).length
  const headerError = verdicts.find((v) => v.rowNumber === 1 && !v.ok)?.error

  // Header/shape problems abort both modes with 400.
  if (headerError || parsed.length === 0) {
    return NextResponse.json(
      {
        ok: false,
        mode,
        error: headerError ?? "No valid rows found in the CSV",
        verdicts,
        validCount: 0,
        failedCount,
      },
      { status: 400 }
    )
  }

  if (mode === "validate") {
    return NextResponse.json({ ok: true, mode, verdicts, validCount, failedCount, willEmail: !!body.sendEmail })
  }

  /* ------------------------------ commit ------------------------------ */
  const sendEmail = body.sendEmail !== false
  const results: {
    rowNumber: number
    ok: boolean
    certificateId?: string
    email?: { ok: boolean; error?: string; skipped?: string }
    error?: string
  }[] = []
  let created = 0

  // Sequential inserts: mintUniqueDirectCertificateId must see previously
  // minted ids to avoid collisions, and the audit log stays per-row.
  for (const row of parsed) {
    try {
      const certificateId = await mintUniqueDirectCertificateId()
      const issuedAt = row.certificateIssuedAt ?? new Date()

      const createdRow = await db.directCertificate.create({
        data: {
          certificateId,
          studentName: row.studentName!,
          studentEmail: (row.studentEmail ?? "").toLowerCase() || null,
          programTitle: row.programTitle!,
          collegeName: row.collegeName ?? null,
          mentorName: row.mentorName ?? null,
          durationWeeks: row.durationWeeks ?? null,
          startDate: row.startDate ?? null,
          endDate: row.endDate ?? null,
          skills: JSON.stringify((row.skills ?? []).slice(0, 25)),
          projects: projectsJson(row.projects ?? []),
          grade: (row.grade ?? "").slice(0, 60) || null,
          score: row.score ?? null,
          remarks: (row.remarks ?? "").slice(0, 400) || null,
          programDirector: (row.programDirector ?? "").slice(0, 120) || null,
          showPublicly: row.showPublicly ?? true,
          // Placeholder binding replaced right below once the row id exists -
          // the HMAC covers certificateId|recordId|domain|issuedAt.
          verificationHash: await generateDirectCertHash(certificateId, "pending", issuedAt),
          certificateIssuedAt: issuedAt,
        },
      })

      // Re-bind the hash to the real record id (same as the single-issue POST).
      const verificationHash = await generateDirectCertHash(certificateId, createdRow.id, issuedAt)
      const rowFinal = await db.directCertificate.update({
        where: { id: createdRow.id },
        data: { verificationHash },
      })

      await logAction(
        admin.id ?? null,
        admin.email ?? admin.name ?? "admin",
        "direct-certificate.bulk-issue",
        "directCertificate",
        rowFinal.id,
        { studentName: row.studentName, programTitle: row.programTitle, certificateId, batch: true }
      )

      let email: { ok: boolean; error?: string; skipped?: string } = {
        ok: false,
        skipped: "not-requested",
      }
      if (sendEmail && rowFinal.studentEmail) {
        const { emailDirectCertificate } = await import("@/lib/direct-cert-email")
        email = await emailDirectCertificate(rowFinal.id).catch((e) => ({
          ok: false,
          error: e?.message ?? "email failed",
        }))
      }

      results.push({ rowNumber: row.rowNumber, ok: true, certificateId, email })
      created += 1
    } catch (e: any) {
      results.push({
        rowNumber: row.rowNumber,
        ok: false,
        error: e?.message ?? "issuance failed",
      })
    }
  }

  const committed = results.filter((r) => r.ok).length
  return NextResponse.json({
    ok: committed > 0,
    mode,
    verdicts,
    validCount,
    failedCount,
    results,
    created: committed,
    emailFailed: results.filter((r) => r.ok && r.email && !r.email.ok && !r.email.skipped).length,
  })
})
