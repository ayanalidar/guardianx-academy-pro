import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { normalizeProjectEntries } from "@/lib/internship-projects"

export const runtime = "nodejs"

/**
 * GET /api/credentials/verify/[credentialId]
 *
 * PUBLIC endpoint - no auth required. Anyone (employer, recruiter,
 * registrar) can verify a GuardianX credential by its public
 * `credentialId` (e.g. `GX-CERT-2025-XXXX`).
 *
 * Response shape (always 200 unless server error):
 *   { valid: true,  credential: {...} } - found + active (status === "valid")
 *   { valid: false, credential: {...} } - found but revoked / expired / suspended
 *   { valid: false, credential: null   } - not found
 *
 * `credential` (when present) is safe to display publicly - it contains
 * the candidate name, certification name, score, issue/expiry dates,
 * status, skillsAssessed, and examType. It does NOT leak the user's
 * internal DB id, email, or any PII beyond the candidate name as it
 * appears on the certificate.
 */
export async function GET(req: Request, { params }: { params: Promise<{ credentialId: string }> }) {
  try {
    // Rate limit: public endpoint used to guess credential IDs
    const { rateLimit, getClientIp } = await import("@/lib/session")
    if (!rateLimit(`cred-verify:${getClientIp(req as any)}`, { max: 30, windowMs: 60 * 1000 })) {
      return NextResponse.json({ valid: false, error: "Too many requests" }, { status: 429 })
    }
    const { credentialId } = await params

    /* ── Tamper-evidence enforcement (audit fix) ──
     * Every family stores an HMAC over its identity fields (IDs + issue
     * date). Previously the main verify card NEVER recomputed it - the
     * hash was decorative here. Now: when a stored hash EXISTS and does
     * not match the recomputed value, the credential answers with
     * valid:false + status "integrity_failed" instead of a green card.
     * Null/absent hashes are legacy rows and keep verifying (the hash
     * binds record identity, not every display field - scope documented
     * in lib/credentials.ts).
     */
    const { verifyVerificationHash } = await import("@/lib/credentials")

    // ── Check GuardianCredential (GX-CERT-XXXX format) ──
    const cred = await db.guardianCredential.findUnique({
      where: { credentialId },
      include: { certification: true },
    })

    if (cred) {
      const integrityOk = await verifyVerificationHash(
        cred.verificationHash,
        cred.credentialId,
        cred.userId,
        cred.certificationId,
        cred.issueDate
      )
      return NextResponse.json({
        valid: cred.status === "valid" && integrityOk,
        credential: {
          credentialId: cred.credentialId,
          candidateName: cred.candidateName,
          certificationName: cred.certification.name,
          certificationSlug: cred.certification.slug,
          certificationLevel: cred.certification.level,
          score: cred.score,
          issueDate: cred.issueDate,
          expiryDate: cred.expiryDate,
          status: !integrityOk ? "integrity_failed" : cred.status,
          skillsAssessed: JSON.parse(cred.skillsAssessed || "[]"),
          examType: cred.examType,
          // Human-facing canonical link - the verify page for this credential.
          // Previously absent, which meant the "Open certificate" button never
          // rendered for exam credentials.
          verificationUrl: `/verify/${cred.credentialId}`,
          // NOTE: verificationHash is intentionally NOT returned publicly - 
          // it is a server-side integrity value, not a display field.
        },
      })
    }

    // ── Check CyberQuizCertificate (GX-QUIZ-XXXX format) ──
    if (credentialId.startsWith("GX-QUIZ-")) {
      const quizCert = await db.cyberQuizCertificate.findUnique({
        where: { credentialId },
      })

      if (quizCert) {
        // Quiz hashes are a dedicated HMAC over
        // credentialId|attemptId|orderId|email|percentage (see
        // cyber-quiz/verify-payment) - recompute exactly that input.
        const { createHmac, timingSafeEqual } = await import("crypto")
        const { getSigningSecret } = await import("@/lib/credentials")
        let integrityOk = true
        if (quizCert.verificationHash) {
          try {
            const expected = createHmac("sha256", await getSigningSecret())
              .update(`${quizCert.credentialId}|${quizCert.attemptId}|${quizCert.orderId ?? ""}|${quizCert.email}|${quizCert.percentage}`)
              .digest("hex")
            const a = Buffer.from(expected, "hex")
            const b = Buffer.from(quizCert.verificationHash.trim().toLowerCase(), "hex")
            integrityOk = a.length === b.length && timingSafeEqual(a, b)
          } catch {
            integrityOk = true // secret unavailable mid-flight - do not brick verification
          }
        }
        return NextResponse.json({
          valid: quizCert.status === "valid" && integrityOk,
          credential: {
            credentialId: quizCert.credentialId,
            candidateName: quizCert.candidateName,
            certificationName: "Cyber Security Foundation",
            certificationSlug: "cyber-security-foundation",
            certificationLevel: quizCert.difficulty,
            score: quizCert.score,
            totalQuestions: quizCert.totalQuestions,
            percentage: quizCert.percentage,
            issueDate: quizCert.issueDate,
            expiryDate: null,
            status: !integrityOk ? "integrity_failed" : quizCert.status,
            examType: "online-quiz",
            // verificationHash intentionally omitted (server-side only)
            // OVERRIDE the stored value: old rows point at /verify?id=… (the
            // verification page itself - circular). "Open certificate" must
            // open the FULL certificate page, not the verifier again.
            verificationUrl: `/cyber-quiz/certificate/${quizCert.credentialId}`,
          },
        })
      }
    }

    // ── Check course-completion Certificate (GX-… format) ──
    // The /verify page must be universal: dashboard-issued course
    // certificates (Certificate table) were previously NOT verifiable here
    // at all - pasting their ID returned "not found".
    const courseCert = await db.certificate.findUnique({
      where: { certificateId: credentialId },
      include: {
        user: { select: { name: true } },
        course: {
          select: {
            title: true,
            shortName: true,
            level: true,
            category: true,
            durationHours: true,
            tags: true,
            certBody: true,
            toolsCovered: true,
            instructor: { select: { name: true } },
            modules: { select: { title: true }, orderBy: { order: "asc" } },
          },
        },
      },
    })

    if (courseCert) {
      // Integrity seal: hash binds certificateId|userId|courseId|issuedAt.
      const integrityOk = await verifyVerificationHash(
        courseCert.verificationHash,
        courseCert.certificateId,
        courseCert.userId,
        courseCert.courseId,
        courseCert.issuedAt
      )
      // Course-authoritative skills: course tags (comma separated) + tools
      // covered (JSON array), merged + de-duplicated, capped at 25 like the
      // internship skills. Empty course fields honestly yield an empty list -
      // nothing is fabricated for the report.
      const tagList = courseCert.course.tags
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean)
      let toolList: string[] = []
      try {
        const parsed = JSON.parse(courseCert.course.toolsCovered || "[]")
        if (Array.isArray(parsed)) toolList = parsed.map((t) => String(t).trim()).filter(Boolean)
      } catch {
        /* malformed JSON - keep empty */
      }
      const seenSkills = new Set<string>()
      const skills = [...tagList, ...toolList]
        .filter((s) => {
          const k = s.toLowerCase()
          if (seenSkills.has(k)) return false
          seenSkills.add(k)
          return true
        })
        .slice(0, 25)

      return NextResponse.json({
        valid: integrityOk,
        credential: {
          credentialId: courseCert.certificateId,
          candidateName: courseCert.user.name,
          certificationName: courseCert.course.title,
          certificationSlug: courseCert.course.shortName,
          certificationLevel: courseCert.course.level,
          score: courseCert.score,
          issueDate: courseCert.issuedAt,
          expiryDate: null,
          status: integrityOk ? "valid" : "integrity_failed",
          examType: "course-completion",
          skillsAssessed: skills,
          // Course report data (mirrors internshipDetails) - feeds the verify
          // page's course-details + curriculum sections and the downloadable
          // course report PDF. Derived live from the course, so every
          // previously-issued certificate gains the report automatically.
          courseDetails: {
            category: courseCert.course.category,
            level: courseCert.course.level,
            durationHours: courseCert.course.durationHours,
            instructorName: courseCert.course.instructor?.name ?? null,
            certBody: courseCert.course.certBody ?? null,
            curriculum: courseCert.course.modules.map((m) => ({ title: m.title })),
          },
          verificationUrl: `/verify/${courseCert.certificateId}`,
        },
      })
    }

    // ── Check Internship OFFER letter (GXI-OFF-… format) ──
    // Must run BEFORE the GXI- certificate branch: offer refs share the GXI
    // prefix but are NOT certificates. The verify page renders this as an
    // offer verification - honest, amber-toned, and explicitly stating that
    // the certificate is issued separately upon completion (an ongoing
    // student never surfaces a certificate here).
    if (credentialId.startsWith("GXI-OFF-")) {
      // Self-heal first: on a drifted prod DB the offerRef column may not
      // exist yet - bootstrap before the lookup (memoized per instance).
      const { ensureInternshipTables } = await import("@/lib/internships-bootstrap")
      await ensureInternshipTables().catch(() => null)
      let oRecord = await db.internshipRecord
        .findUnique({ where: { offerRef: credentialId } })
        .catch((e: any) => {
          // Schema drift (P2021/P2022): heal the offer columns targeted and
          // retry ONCE before answering not-found - the shared DDL loop may
          // have aborted before reaching the offer statements.
          console.warn("[cred-verify] offer lookup failed, healing + retry:", e?.code ?? e?.message)
          return (async () => {
            for (const stmt of [
              `ALTER TABLE "InternshipRecord" ADD COLUMN IF NOT EXISTS "offerRef" TEXT`,
              `ALTER TABLE "InternshipRecord" ADD COLUMN IF NOT EXISTS "offerSentAt" TIMESTAMP(3)`,
              `CREATE UNIQUE INDEX IF NOT EXISTS "InternshipRecord_offerRef_key" ON "InternshipRecord"("offerRef")`,
            ]) {
              await db.$executeRawUnsafe(stmt).catch(() => null)
            }
            return db.internshipRecord.findUnique({ where: { offerRef: credentialId } }).catch(() => null)
          })()
        })

      if (oRecord) {
        const internship = await db.internship.findUnique({
          where: { id: oRecord.internshipId },
          select: {
            title: true, company: true, domain: true, mode: true,
            collegeName: true, collegeCity: true, durationWeeks: true,
          },
        })

        return NextResponse.json({
          valid: true,
          credential: {
            credentialId: oRecord.offerRef!,
            candidateName: oRecord.studentName,
            certificationName: internship?.title ?? oRecord.role,
            certificationSlug: "internship-offer",
            certificationLevel: internship?.domain ?? "Internship",
            score: null,
            grade: null,
            issueDate: (oRecord.startDate ?? oRecord.createdAt).toISOString(),
            expiryDate: null,
            status: "valid",
            skillsAssessed: [],
            examType: "internship-offer",
            offerDetails: {
              role: oRecord.role,
              company: internship?.company ?? null,
              collegeName: internship?.collegeName ?? null,
              collegeCity: internship?.collegeCity ?? null,
              durationWeeks: internship?.durationWeeks ?? null,
              mode: internship?.mode ?? null,
              startDate: oRecord.startDate?.toISOString() ?? null,
              endDate: oRecord.endDate?.toISOString() ?? null,
              internshipStatus: oRecord.status,
              // honest cross-state: the completion certificate, when issued,
              // verifies separately under its own ID
              certificateIssued: !!oRecord.certificateId,
            },
            verificationUrl: `/verify/${oRecord.offerRef}`,
          },
        })
      }
      // Unknown offer refs fall through to not-found (anti-enumeration)
      return NextResponse.json({ valid: false, credential: null })
    }

    // ── Check Internship certificate (GXI-… format, /internships page) ──
    // Internship certificates verify with the same public flow. Only
    // showcased records (showPublicly consent gate) are verifiable -
    // everything else answers "not found" (anti-enumeration).
    if (credentialId.startsWith("GXI-")) {
      const iRecord = await db.internshipRecord.findUnique({
        where: { certificateId: credentialId },
      }).catch(() => null)

      // certificateId guard: ongoing records without an issued certificate
      // can never match the lookup - defense in depth for the nullable type.
      if (iRecord && iRecord.showPublicly && iRecord.certificateId) {
        // Integrity seal: hash binds certificateId|recordId|internshipId|issuedAt.
        const integrityOk = iRecord.verificationHash
          ? await verifyVerificationHash(
              iRecord.verificationHash,
              iRecord.certificateId,
              iRecord.id,
              iRecord.internshipId,
              iRecord.certificateIssuedAt ?? iRecord.createdAt
            )
          : true // legacy rows without a hash keep verifying
        const internship = await db.internship.findUnique({
          where: { id: iRecord.internshipId },
          select: {
            title: true, company: true, domain: true,
            collegeName: true, collegeCity: true, durationWeeks: true,
          },
        })

        let iSkills: string[] = []
        try {
          const parsed = JSON.parse(iRecord.skills)
          if (Array.isArray(parsed)) iSkills = parsed.slice(0, 25)
        } catch { /* keep empty */ }

        return NextResponse.json({
          valid: integrityOk,
          credential: {
            credentialId: iRecord.certificateId,
            candidateName: iRecord.studentName,
            certificationName: internship?.title ?? iRecord.role,
            certificationSlug: "internship-program",
            certificationLevel: internship?.domain ?? "Internship",
            score: null, // internship certificates carry a letter grade
            grade: iRecord.grade,
            issueDate: iRecord.certificateIssuedAt,
            expiryDate: null,
            status: integrityOk ? "valid" : "integrity_failed",
            skillsAssessed: iSkills,
            examType: "internship",
            // Progress report: the projects the intern delivered during the
            // program (healed/normalized - legacy "[object Object]" rows render
            // clean). Shown by the verify view as a progress-report section.
            projects: normalizeProjectEntries(iRecord.projects),
            // internship-specific extras for the verify view
            internshipDetails: {
              role: iRecord.role,
              mentorName: iRecord.mentorName,
              programDirector: iRecord.programDirector ?? null,
              company: internship?.company ?? null,
              collegeName: internship?.collegeName ?? null,
              collegeCity: internship?.collegeCity ?? null,
              durationWeeks: internship?.durationWeeks ?? null,
              startDate: iRecord.startDate?.toISOString() ?? null,
              endDate: iRecord.endDate?.toISOString() ?? null,
              completed: iRecord.status === "completed",
            },
            // NOTE: unlike other credential types, "Open certificate" must NOT
            // point back at /verify/<id> (circular - this page IS the verifier).
            // The full certificate + downloadable PDF live on the public
            // internships page under this student's record.
            verificationUrl: `/internships`,
          },
        })
      }
      // GXI- ids that miss the internship table fall through to the
      // DIRECT-certificate table below (both share the GXI- family).
      const direct = await (async () => {
        // Self-heal: a fresh deploy may not have the table yet (no db push
        // on Vercel) - the memoized bootstrap DDL repairs it before the
        // first lookup instead of answering 500 (offer-deployment lesson).
        const { ensureDirectCertificateTables } = await import("@/lib/direct-certs-bootstrap")
        await ensureDirectCertificateTables()
        return db.directCertificate
          .findUnique({ where: { certificateId: credentialId } })
          .catch(() => null)
      })()

      // FOUND (valid or revoked): revoked cards still answer - honestly -
      // so an employer never accepts a dead credential as valid. Hidden
      // (showPublicly=false) ones stay indistinguishable from not-found
      // (anti-enumeration).
      if (direct && direct.showPublicly && direct.certificateId) {
        const { mapDirectCertToVerifyPayload, verifyDirectCertHash } = await import("@/lib/direct-certs")
        const payload = mapDirectCertToVerifyPayload(direct)
        // Integrity seal: hash binds certificateId|recordId|"direct-certificate"|issuedAt.
        if (direct.verificationHash) {
          const ok = await verifyDirectCertHash(
            direct.verificationHash,
            direct.certificateId,
            direct.id,
            direct.certificateIssuedAt
          ).catch(() => true)
          if (!ok) {
            payload.valid = false
            payload.credential.status = "integrity_failed"
          }
        }
        return NextResponse.json(payload)
      }

      return NextResponse.json({ valid: false, credential: null })
    }

    // ── Not found in any table ──
    return NextResponse.json({ valid: false, credential: null })
  } catch (err) {
    console.error("[api/credentials/verify] error:", err)
    return NextResponse.json(
      { valid: false, credential: null, error: "Verification failed" },
      { status: 500 }
    )
  }
}
