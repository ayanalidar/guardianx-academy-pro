import { notFound } from "next/navigation"
import type { Metadata } from "next"
import { AppRoot } from "@/components/platform/app-root"
import { pathToView, viewTitle, viewDescription, PUBLIC_VIEWS } from "@/lib/url-router"
import { db } from "@/lib/db"

/**
 * Catch-all bridge route - gives EVERY SPA view a real, crawlable URL.
 *
 * e.g. /skill-assessments, /dashboard, /lab/<slug>, /cyber-quiz/start/Easy
 *
 * The path is parsed into a View on the server (unknown paths → branded
 * 404), then AppRoot hydrates the SPA store and renders the view with the
 * exact same session/shell logic as the root route. Real dedicated pages
 * (e.g. /courses/[slug], /blog/[slug]) take precedence over this route - 
 * Next.js matches specific segments before the catch-all.
 *
 * SEO: metadata is content-aware. Detail views resolve their DB row so the
 * bridge URL carries the item's REAL title/description, and detail views
 * that have a dedicated route emit a canonical pointing there - this kills
 * the old duplicate-URL pair (/course/<x> vs /courses/<slug>).
 *
 * This is what replaces the old hash URLs (`/#/skill-assessments`):
 * legacy links are rewritten to these clean paths on first load.
 */

export const dynamic = "force-dynamic"

interface Props {
  params: Promise<{ gx: string[] }>
}

function viewFromSegments(segments: string[]) {
  // Next.js already decodes each segment; rejoin for the parser.
  const path = "/" + segments.join("/")
  return pathToView(path)
}

/* ---------- content resolvers (fail-open: null → generic metadata) ---------- */

/**
 * Resolve a verify-page credential (any of the 5 families) to the PUBLIC
 * program name only. Used exclusively for link-preview metadata (og:title /
 * og:description) - deliberately NO holder name (a shared link preview
 * should not scatter student names across LinkedIn/WhatsApp servers) and no
 * validity verdict (previews go stale; the page itself is the source of
 * truth). Same family order as the verify endpoint.
 */
async function resolveVerifyCredential(credentialId: string): Promise<{ name: string } | null> {
  try {
    const cred = await db.guardianCredential.findUnique({
      where: { credentialId },
      select: { certification: { select: { name: true } } },
    })
    if (cred) return { name: cred.certification.name }
  } catch { /* fail-open */ }
  try {
    const courseCert = await db.certificate.findUnique({
      where: { certificateId: credentialId },
      select: { course: { select: { title: true } } },
    })
    if (courseCert) return { name: courseCert.course.title }
  } catch { /* fail-open */ }
  if (credentialId.startsWith("GX-QUIZ-")) {
    try {
      const quiz = await db.cyberQuizCertificate.findUnique({
        where: { credentialId },
        select: { credentialId: true },
      })
      if (quiz) return { name: "Cyber Security Foundation" }
    } catch { /* fail-open */ }
  }
  if (credentialId.startsWith("GXI-")) {
    // GXI- family, THREE possible rows (mirror of the verify endpoint):
    //   1. InternshipRecord by offerRef  - an OFFER LETTER (role preview)
    //   2. InternshipRecord by certificateId - an internship CERTIFICATE
    //   3. DirectCertificate by certificateId - a direct certificate
    // The earlier internship-by-offerRef lookup I shipped first was wrong
    // (certificateId and offerRef are different columns) - cert IDs fell
    // through to generic metadata. showPublicly consent gate applies to
    // both internship shapes (anti-enumeration parity).
    try {
      const offer = await db.internshipRecord.findUnique({
        where: { offerRef: credentialId },
        select: { role: true, internshipId: true, showPublicly: true },
      })
      if (offer && offer.showPublicly) {
        const internship = await db.internship
          .findUnique({ where: { id: offer.internshipId }, select: { title: true } })
          .catch(() => null)
        return { name: internship?.title ?? offer.role }
      }
    } catch { /* fail-open */ }
    try {
      const record = await db.internshipRecord.findUnique({
        where: { certificateId: credentialId },
        select: { role: true, internshipId: true, showPublicly: true },
      })
      if (record && record.showPublicly) {
        const internship = await db.internship
          .findUnique({ where: { id: record.internshipId }, select: { title: true } })
          .catch(() => null)
        return { name: internship?.title ?? record.role }
      }
    } catch { /* fail-open */ }
    try {
      // Fresh deploys may not have the table yet - bootstrap before lookup
      // (same self-heal as the verify endpoint).
      const { ensureDirectCertificateTables } = await import("@/lib/direct-certs-bootstrap")
      await ensureDirectCertificateTables()
      const direct = await db.directCertificate
        .findUnique({ where: { certificateId: credentialId }, select: { programTitle: true, showPublicly: true } })
        .catch(() => null)
      // Anti-enumeration parity: hidden direct certs stay indistinguishable
      // from not-found (no name leaks into link previews either).
      if (direct && direct.showPublicly) return { name: direct.programTitle }
    } catch { /* fail-open */ }
  }
  return null
}

async function resolveCourse(slugOrId: string) {
  return db.course
    .findFirst({
      where: { OR: [{ slug: slugOrId }, { id: slugOrId }], published: true },
      select: { slug: true, title: true, shortName: true, description: true },
    })
    .catch(() => null)
}

async function resolveBlogPost(slugOrId: string) {
  const bySlug = await db.blogPost
    .findFirst({
      where: { OR: [{ slug: slugOrId }, { id: slugOrId }], published: true },
      select: { slug: true, title: true, excerpt: true },
    })
    .catch(() => null)
  return bySlug
}

async function resolveEvent(slugOrId: string) {
  return db.event
    .findFirst({
      where: { OR: [{ slug: slugOrId }, { id: slugOrId }], published: true },
      select: { slug: true, title: true, description: true },
    })
    .catch(() => null)
}

async function resolveCert(slug: string) {
  return db.guardianCertification
    .findFirst({
      where: { OR: [{ slug }, { id: slug }], published: true },
      select: { slug: true, name: true, description: true, level: true },
    })
    .catch(() => null)
}

/**
 * Resolve a MoU partner institution profile from the CMS "institutions"
 * page (section partners / key items). Mirrors partnerSlugOf() in
 * institution-proof.tsx: explicit CMS slug wins, else kebab-cased name.
 * Fail-open: any DB/parse hiccup returns undefined → generic metadata.
 */
async function resolvePartnerProfile(slug: string) {
  const row = await db.siteContent
    .findFirst({ where: { page: "institutions", section: "partners", key: "items" } })
    .catch(() => null)
  const raw = row?.value
  const items = Array.isArray(raw) ? (raw as any[]) : []
  const norm = (s: string) =>
    s.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")
  return items.find((it) => {
    if (!it || typeof it !== "object") return false
    if (typeof it.name !== "string" || !it.name.trim()) return false
    const s =
      typeof it.slug === "string" && it.slug.trim()
        ? it.slug.trim().toLowerCase()
        : norm(it.name)
    return s === slug.trim().toLowerCase()
  })
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { gx } = await params
  const view = viewFromSegments(gx)
  if (!view) {
    return { title: "Page Not Found", robots: { index: false, follow: true } }
  }
  const selfPath = "/" + gx.join("/")

  // Detail views with a DEDICATED route → canonical points there and the
  // title/description come from the real DB row.
  try {
    if (view.name === "course") {
      const c = await resolveCourse(view.courseId)
      if (c) {
        return {
          title: c.shortName ? `${c.title} (${c.shortName})` : c.title,
          description: c.description ?? undefined,
          alternates: { canonical: `/courses/${c.slug}` },
          openGraph: { title: c.title, description: c.description ?? undefined, images: ["/og-default.png"] },
        }
      }
    }
    if (view.name === "blog-post") {
      const p = await resolveBlogPost(view.slug)
      if (p) {
        return {
          title: p.title,
          description: p.excerpt || undefined,
          alternates: { canonical: `/blog/${p.slug}` },
          openGraph: { title: p.title, description: p.excerpt ?? undefined, type: "article", images: ["/og-default.png"] },
        }
      }
    }
    if (view.name === "event-detail") {
      const e = await resolveEvent(view.eventSlug)
      if (e) {
        return {
          title: e.title,
          description: e.description?.slice(0, 160) || undefined,
          alternates: { canonical: `/events/${e.slug}` },
          openGraph: { title: e.title, description: e.description ?? undefined, images: ["/og-default.png"] },
        }
      }
    }
    // Views WITHOUT a dedicated route → self-canonical + real row content.
    if (view.name === "institution-detail") {
      const p = await resolvePartnerProfile(view.slug)
      if (p) {
        const desc =
          (typeof p.about === "string" && p.about.trim().slice(0, 160)) ||
          `${p.name} is an official MoU partner of GuardianX Academy - certification training, internship cohorts and placement support delivered on their campus.`
        return {
          title: `${p.name} - MoU Partner Institution`,
          description: desc,
          alternates: { canonical: selfPath },
          openGraph: { title: `${p.name} - GuardianX Academy`, description: desc, images: ["/og-default.png"] },
        }
      }
      return {
        title: viewTitle(view),
        description: viewDescription(view),
        alternates: { canonical: selfPath },
      }
    }
    if (view.name === "cert-landing") {
      const cert = await resolveCert(view.certSlug)
      if (cert) {
        return {
          title: `${cert.name} Certification`,
          description: cert.description ?? undefined,
          alternates: { canonical: `/cert/${cert.slug}` },
          openGraph: { title: `${cert.name} - GuardianX Academy`, description: cert.description ?? undefined, images: ["/og-default.png"] },
        }
      }
      return {
        title: viewTitle(view),
        description: viewDescription(view),
        alternates: { canonical: selfPath },
      }
    }
    // Verify page deep links (/verify/<credentialId>): content-aware link
    // previews. Program name only - never the holder name (privacy in
    // previews) and never a validity verdict (previews go stale).
    if (view.name === "verify" && "credentialId" in view && view.credentialId) {
      const c = await resolveVerifyCredential(view.credentialId)
      if (c) {
        const title = `${c.name} — Credential Verification | GuardianX Academy`
        const desc = `Credential ID ${view.credentialId} · ${c.name} · Issued by GuardianX Academy. Employers and registrars can verify its authenticity in seconds.`
        return {
          title,
          description: desc,
          alternates: { canonical: selfPath },
          openGraph: { title, description: desc, images: ["/og-default.png"] },
        }
      }
    }
  } catch {
    // DB hiccup → fall through to generic view metadata (never 500).
  }

  // Gated views (audit fix): anything that is not a public view (and not
  // the login screen, which stays indexable) renders an auth-gate shell
  // for crawlers - it must never enter the search index.
  if (!PUBLIC_VIEWS.has(view.name) && view.name !== "login") {
    return {
      title: viewTitle(view),
      description: viewDescription(view),
      alternates: { canonical: selfPath },
      robots: { index: false, follow: false },
    }
  }

  return {
    title: viewTitle(view),
    description: viewDescription(view),
    alternates: { canonical: selfPath },
  }
}

export default async function BridgePage({ params }: Props) {
  const { gx } = await params
  const view = viewFromSegments(gx)
  if (!view) notFound()
  return <AppRoot initialView={view} />
}
