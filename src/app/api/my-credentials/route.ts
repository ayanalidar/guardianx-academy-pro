import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getCurrentUser } from "@/lib/session"

export const runtime = "nodejs"

/* ============================================================
 * GET /api/my-credentials - the signed-in student's credential wallet.
 *
 * One unified read across every verifiable credential family the
 * platform issues, matched to the session user:
 *   1. course      - Certificate (course completion; matched by userId)
 *   2. quiz        - CyberQuizCertificate (guest purchases: matched by
 *                    email CASE-INSENSITIVELY - guest emails are stored
 *                    exactly as typed on the checkout form)
 *   3. internship  - InternshipRecord (matched by studentId OR email;
 *                    emits one row per credential - the issued
 *                    certificate, and a placeholder row when the
 *                    internship is still ongoing without one)
 *   4. direct      - DirectCertificate (bootcamps/workshops; matched by
 *                    studentEmail case-insensitively)
 *   5. offer       - the same InternshipRecord's GXI-OFF- offer letter
 *                    (verifies as an OFFER, never as a certificate)
 *
 * Privacy: only the caller's own rows are ever returned - every family
 * filters on the session user's id or their own email. Consent gates
 * (showPublicly) only hide rows from the PUBLIC verify surfaces; the
 * owner always sees their own record. Sample/demo rows are excluded.
 *
 * Every row carries a LinkedIn "Add to profile" payload so the wallet
 * UI can deep-link into LinkedIn's pre-filled certification form (same
 * pattern as the certificates page - no API key involved).
 * ============================================================ */

type WalletKind = "course" | "quiz" | "internship" | "direct" | "offer"

interface WalletRow {
  kind: WalletKind
  /** row key (PK) for React lists */
  id: string
  /** public credential id (GX- / GX-QUIZ- / GXI- / GXI-OFF-); null only
   *  for internship rows whose certificate has not been issued yet */
  credentialId: string | null
  title: string
  subtitle?: string | null
  issuedAt: string | null
  /** valid | revoked | ongoing | completed (internship lifecycle) */
  status: string
  /** public verify URL path; null when nothing is verifiable yet */
  verifyUrl: string | null
  downloadable: boolean
  linkedin: {
    name: string
    organizationName: string
    issueYear: number
    issueMonth: number
    certUrl: string
    certId: string
  } | null
}

function linkedinPayload(
  name: string,
  credentialId: string,
  issuedAt: Date | null
): WalletRow["linkedin"] {
  const issued = issuedAt ? new Date(issuedAt) : null
  const safe = issued && !isNaN(issued.getTime()) ? issued : null
  return {
    name,
    organizationName: "GuardianX Academy",
    issueYear: safe ? safe.getFullYear() : new Date().getFullYear(),
    issueMonth: safe ? safe.getMonth() + 1 : new Date().getMonth() + 1,
    // The client swaps {origin} for window.location.origin before opening
    // LinkedIn - the server never trusts Host headers for URL building.
    certUrl: "{origin}/verify/" + encodeURIComponent(credentialId),
    certId: credentialId,
  }
}

export async function GET() {
  const user = await getCurrentUser()
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const email = (user.email ?? "").trim()
  const emailCase = { equals: email, mode: "insensitive" as const }

  try {
    const [courseCerts, quizCerts, internshipRecords, directCerts] = await Promise.all([
      db.certificate.findMany({
        where: { userId: user.id },
        select: {
          id: true,
          certificateId: true,
          issuedAt: true,
          score: true,
          course: { select: { title: true, shortName: true } },
        },
        orderBy: { issuedAt: "desc" },
      }),
      // Quiz certificates are bought by GUESTS before signup - the email
      // was typed on the checkout form. Case-insensitive match (reaudit
      // finding): "Student@Gmail.com" must find the row stored as
      // "student@gmail.com" and vice versa.
      email
        ? db.cyberQuizCertificate.findMany({
            where: { email: emailCase },
            select: {
              id: true,
              credentialId: true,
              candidateName: true,
              difficulty: true,
              percentage: true,
              issueDate: true,
              status: true,
            },
            orderBy: { issueDate: "desc" },
          })
        : Promise.resolve([]),
      email
        ? db.internshipRecord.findMany({
            where: {
              isSample: false,
              OR: [{ studentId: user.id }, { studentEmail: emailCase }],
            },
            select: {
              id: true,
              studentName: true,
              role: true,
              status: true,
              internshipId: true,
              certificateId: true,
              offerRef: true,
              certificateIssuedAt: true,
              createdAt: true,
            },
            orderBy: { createdAt: "desc" },
          })
        : Promise.resolve([]),
      email
        ? db.directCertificate.findMany({
            where: { isSample: false, studentEmail: emailCase },
            select: {
              id: true,
              certificateId: true,
              programTitle: true,
              collegeName: true,
              grade: true,
              status: true,
              showPublicly: true,
              certificateIssuedAt: true,
            },
            orderBy: { certificateIssuedAt: "desc" },
          })
        : Promise.resolve([]),
    ])

    const rows: WalletRow[] = []

    // InternshipRecord.internshipId is a PLAIN reference (no Prisma
    // relation), so the display context (internship title + college) is
    // resolved with one batched read over the referenced rows.
    const internshipIds = Array.from(
      new Set(internshipRecords.map((r) => r.internshipId).filter(Boolean))
    )
    const internshipContext = new Map<
      string,
      { title: string | null; collegeName: string | null }
    >()
    if (internshipIds.length > 0) {
      const internships = await db.internship.findMany({
        where: { id: { in: internshipIds } },
        select: { id: true, title: true, collegeName: true },
      })
      for (const i of internships) {
        internshipContext.set(i.id, { title: i.title ?? null, collegeName: i.collegeName ?? null })
      }
    }
    const ctxOf = (internshipId: string) =>
      internshipContext.get(internshipId) ?? { title: null, collegeName: null }

    for (const c of courseCerts) {
      rows.push({
        kind: "course",
        id: c.id,
        credentialId: c.certificateId,
        title: c.course.title,
        subtitle: c.course.shortName || null,
        issuedAt: c.issuedAt.toISOString(),
        status: "valid",
        verifyUrl: "/verify/" + encodeURIComponent(c.certificateId),
        downloadable: true,
        linkedin: linkedinPayload(c.course.title, c.certificateId, c.issuedAt),
      })
    }

    for (const q of quizCerts) {
      const valid = q.status === "valid"
      rows.push({
        kind: "quiz",
        id: q.id,
        credentialId: q.credentialId,
        title: "Cybersecurity Quiz - " + q.difficulty,
        subtitle: "Scored " + q.percentage + "% - issued to " + q.candidateName,
        issuedAt: q.issueDate.toISOString(),
        status: q.status,
        verifyUrl: "/verify/" + encodeURIComponent(q.credentialId),
        downloadable: valid,
        linkedin: valid
          ? linkedinPayload("Cybersecurity Quiz - " + q.difficulty, q.credentialId, q.issueDate)
          : null,
      })
    }

    for (const r of internshipRecords) {
      const ctx = ctxOf(r.internshipId)
      // The internship certificate (GXI-…), when issued.
      if (r.certificateId) {
        rows.push({
          kind: "internship",
          id: r.id + ":cert",
          credentialId: r.certificateId,
          title: r.role || ctx.title || "Internship",
          subtitle: ctx.collegeName || null,
          issuedAt: (r.certificateIssuedAt ?? r.createdAt).toISOString(),
          status: r.status === "completed" ? "valid" : r.status,
          verifyUrl: "/verify/" + encodeURIComponent(r.certificateId),
          downloadable: true,
          linkedin: linkedinPayload(
            r.role || "Internship",
            r.certificateId,
            r.certificateIssuedAt ?? r.createdAt
          ),
        })
      } else {
        // Ongoing / not-yet-issued: honest placeholder, nothing verifiable.
        rows.push({
          kind: "internship",
          id: r.id + ":pending",
          credentialId: null,
          title: r.role || ctx.title || "Internship",
          subtitle: ctx.collegeName || null,
          issuedAt: null,
          status: r.status === "completed" ? "completed" : r.status,
          verifyUrl: null,
          downloadable: false,
          linkedin: null,
        })
      }
      // The offer letter (GXI-OFF-…), when generated.
      if (r.offerRef) {
        rows.push({
          kind: "offer",
          id: r.id + ":offer",
          credentialId: r.offerRef,
          title: "Offer letter - " + (r.role || ctx.title || "Internship"),
          subtitle: ctx.collegeName || null,
          issuedAt: r.createdAt.toISOString(),
          status: "valid",
          verifyUrl: "/verify/" + encodeURIComponent(r.offerRef),
          downloadable: false,
          // An offer is not a certification - no LinkedIn deep-link.
          linkedin: null,
        })
      }
    }

    for (const d of directCerts) {
      const valid = d.status === "valid"
      rows.push({
        kind: "direct",
        id: d.id,
        credentialId: d.certificateId,
        title: d.programTitle,
        subtitle: d.collegeName || d.grade || null,
        issuedAt: d.certificateIssuedAt.toISOString(),
        status: d.status,
        verifyUrl: "/verify/" + encodeURIComponent(d.certificateId),
        // Revoked credentials never print (PDF endpoint refuses them), and
        // the PDF also honors the consent gate - mirror both rules here.
        downloadable: valid && d.showPublicly,
        linkedin: valid
          ? linkedinPayload(d.programTitle, d.certificateId, d.certificateIssuedAt)
          : null,
      })
    }

    // Newest first across families (nulls last).
    rows.sort((a, b) => (b.issuedAt ?? "").localeCompare(a.issuedAt ?? ""))

    return NextResponse.json({ credentials: rows })
  } catch (err) {
    console.error("[my-credentials] failed:", err)
    return NextResponse.json({ error: "Failed to load credentials" }, { status: 500 })
  }
}
