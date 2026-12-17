import type { MetadataRoute } from "next"
import { db } from "@/lib/db"

const BASE_URL = "https://academy.guardianx.cloud"

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const now = new Date()
  const entries: MetadataRoute.Sitemap = [
    { url: BASE_URL, lastModified: now, changeFrequency: "daily", priority: 1.0 },
    { url: `${BASE_URL}/courses`, lastModified: now, changeFrequency: "weekly", priority: 0.9 },
    { url: `${BASE_URL}/batches`, lastModified: now, changeFrequency: "weekly", priority: 0.9 },
    { url: `${BASE_URL}/instructors`, lastModified: now, changeFrequency: "monthly", priority: 0.8 },
    { url: `${BASE_URL}/events`, lastModified: now, changeFrequency: "weekly", priority: 0.8 },
    { url: `${BASE_URL}/learning-paths`, lastModified: now, changeFrequency: "monthly", priority: 0.8 },
    { url: `${BASE_URL}/cyber-range`, lastModified: now, changeFrequency: "monthly", priority: 0.8 },
    { url: `${BASE_URL}/blog`, lastModified: now, changeFrequency: "weekly", priority: 0.8 },
    { url: `${BASE_URL}/pricing`, lastModified: now, changeFrequency: "monthly", priority: 0.7 },
    { url: `${BASE_URL}/hiring`, lastModified: now, changeFrequency: "weekly", priority: 0.8 },
    { url: `${BASE_URL}/placements`, lastModified: now, changeFrequency: "weekly", priority: 0.8 },
    { url: `${BASE_URL}/internships`, lastModified: now, changeFrequency: "weekly", priority: 0.8 },
    { url: `${BASE_URL}/contact`, lastModified: now, changeFrequency: "yearly", priority: 0.5 },
    { url: `${BASE_URL}/verify`, lastModified: now, changeFrequency: "yearly", priority: 0.5 },
    { url: `${BASE_URL}/institutions`, lastModified: now, changeFrequency: "monthly", priority: 0.7 },
    { url: `${BASE_URL}/institutions/schools`, lastModified: now, changeFrequency: "monthly", priority: 0.7 },
    { url: `${BASE_URL}/institutions/colleges`, lastModified: now, changeFrequency: "monthly", priority: 0.7 },
    { url: `${BASE_URL}/institutions/universities`, lastModified: now, changeFrequency: "monthly", priority: 0.7 },
    { url: `${BASE_URL}/institutions/open-schooling`, lastModified: now, changeFrequency: "monthly", priority: 0.7 },
    { url: `${BASE_URL}/corporate-training`, lastModified: now, changeFrequency: "monthly", priority: 0.7 },
    { url: `${BASE_URL}/cyber-quiz`, lastModified: now, changeFrequency: "monthly", priority: 0.8 },
    { url: `${BASE_URL}/tools/password-checker`, lastModified: now, changeFrequency: "yearly", priority: 0.6 },
    { url: `${BASE_URL}/security`, lastModified: now, changeFrequency: "yearly", priority: 0.4 },
    // Public SPA bridge routes (catch-all) - real crawlable URLs since the
    // path-routing migration.
    { url: `${BASE_URL}/exams`, lastModified: now, changeFrequency: "weekly", priority: 0.7 },
    { url: `${BASE_URL}/credentials`, lastModified: now, changeFrequency: "monthly", priority: 0.6 },
    { url: `${BASE_URL}/support`, lastModified: now, changeFrequency: "monthly", priority: 0.6 },
    { url: `${BASE_URL}/skill-tree`, lastModified: now, changeFrequency: "monthly", priority: 0.6 },
    { url: `${BASE_URL}/about`, lastModified: now, changeFrequency: "yearly", priority: 0.5 },
    { url: `${BASE_URL}/privacy`, lastModified: now, changeFrequency: "yearly", priority: 0.3 },
    { url: `${BASE_URL}/terms`, lastModified: now, changeFrequency: "yearly", priority: 0.3 },
  ]

  try {
    const [courses, blogPosts, events, instructors, batches, certs, partnerItems] = await Promise.all([
      db.course.findMany({ where: { published: true }, select: { slug: true, updatedAt: true } }).catch(() => []),
      db.blogPost.findMany({ where: { published: true }, select: { slug: true, updatedAt: true } }).catch(() => []),
      db.event.findMany({ where: { published: true }, select: { slug: true, updatedAt: true } }).catch(() => []),
      db.user.findMany({ where: { role: "INSTRUCTOR" }, select: { id: true, updatedAt: true } }).catch(() => []),
      db.trainingBatch.findMany({ where: { published: true }, select: { id: true, updatedAt: true } }).catch(() => []),
      db.guardianCertification.findMany({ where: { published: true }, select: { slug: true, updatedAt: true } }).catch(() => []),
      // MoU partner institution profiles (CMS-driven, bridge-routed)
      db.siteContent
        .findFirst({ where: { page: "institutions", section: "partners", key: "items" } })
        .catch(() => null),
    ])

    // Partner profile URLs mirror partnerSlugOf() in institution-proof.tsx.
    const rawPartners = partnerItems?.value
    if (Array.isArray(rawPartners)) {
      const norm = (s: string) => s.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")
      for (const p of rawPartners as any[]) {
        if (!p || typeof p !== "object") continue
        if (typeof p.name !== "string" || !p.name.trim()) continue
        const slug = typeof p.slug === "string" && p.slug.trim() ? p.slug.trim().toLowerCase() : norm(p.name)
        if (!slug) continue
        entries.push({ url: `${BASE_URL}/institutions/${encodeURIComponent(slug)}`, lastModified: partnerItems?.updatedAt ?? now, changeFrequency: "monthly" as const, priority: 0.6 })
      }
    }

    for (const c of courses) {
      entries.push({ url: `${BASE_URL}/courses/${encodeURIComponent(c.slug)}`, lastModified: c.updatedAt, changeFrequency: "weekly" as const, priority: 0.9 })
    }
    for (const b of batches) {
      entries.push({ url: `${BASE_URL}/batches/${encodeURIComponent(b.id)}`, lastModified: b.updatedAt, changeFrequency: "weekly" as const, priority: 0.8 })
    }
    for (const b of blogPosts) {
      entries.push({ url: `${BASE_URL}/blog/${encodeURIComponent(b.slug)}`, lastModified: b.updatedAt, changeFrequency: "monthly" as const, priority: 0.7 })
    }
    for (const e of events) {
      entries.push({ url: `${BASE_URL}/events/${encodeURIComponent(e.slug)}`, lastModified: e.updatedAt, changeFrequency: "weekly" as const, priority: 0.7 })
    }
    for (const i of instructors) {
      entries.push({ url: `${BASE_URL}/instructors/${encodeURIComponent(i.id)}`, lastModified: i.updatedAt, changeFrequency: "monthly" as const, priority: 0.6 })
    }
    for (const cert of certs) {
      entries.push({ url: `${BASE_URL}/cert/${encodeURIComponent(cert.slug)}`, lastModified: cert.updatedAt, changeFrequency: "monthly" as const, priority: 0.7 })
    }
  } catch (e) {
    // DB failed - still return static routes
  }

  return entries
}
