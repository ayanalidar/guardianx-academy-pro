import { NextRequest, NextResponse } from "next/server"
import bcrypt from "bcryptjs"
import { db } from "@/lib/db"
import { ensureTable } from "@/lib/db-safe"
import { requireAdmin, requireRole, withErrorHandler } from "@/lib/session"
import { logAction } from "@/lib/audit"

// Uses Prisma/Node APIs - pin the Node.js runtime explicitly.
export const runtime = "nodejs";


// GET /api/admin/instructors - list all instructors with their profiles + workload
export const GET = withErrorHandler(async () => {
  const currentUser = await requireRole(["INSTRUCTOR", "ADMIN", "SUPER_ADMIN"])
  if (currentUser instanceof NextResponse) return currentUser

  const instructors = await db.user.findMany({
    where: { role: "INSTRUCTOR" },
    include: {
      instructorProfile: true,
      taughtCourses: { select: { id: true, title: true } },
      _count: { select: { taughtCourses: true } },
    },
    orderBy: { createdAt: "desc" },
  })

  // Count current batches per instructor via live sessions they host
  const instructorIds = instructors.map((i) => i.id)
  const liveSessions = await db.liveSession.groupBy({
    by: ["hostId"],
    where: { hostId: { in: instructorIds }, status: "live" },
    _count: { id: true },
  })
  const liveCountMap = new Map(liveSessions.map((l) => [l.hostId, l._count.id]))

  // Audit fix: an INSTRUCTOR-session may use this list for workload views,
  // but must not see other instructors' contact PII - phone/email are
  // stripped for everyone below the ADMIN tier.
  const isFullAdmin = currentUser.role === "ADMIN" || currentUser.role === "SUPER_ADMIN"

  const result = instructors.map((u) => ({
    id: u.id,
    name: u.name,
    email: isFullAdmin ? u.email : null,
    avatar: u.avatar,
    title: u.title,
    bio: u.bio,
    role: u.role,
    profile: u.instructorProfile
      ? {
          phone: isFullAdmin ? u.instructorProfile.phone : null,
          expertise: safeParse(u.instructorProfile.expertise, []),
          yearsExperience: u.instructorProfile.yearsExperience,
          certifications: safeParse(u.instructorProfile.certifications, []),
          pastExperience: safeParse(u.instructorProfile.pastExperience, []),
          linkedinUrl: u.instructorProfile.linkedinUrl,
          maxBatches: u.instructorProfile.maxBatches,
        }
      : null,
    currentBatches: liveCountMap.get(u.id) ?? 0,
    taughtCourses: u._count.taughtCourses,
    createdAt: u.createdAt,
  }))

  return NextResponse.json({ instructors: result, count: result.length })
})

// POST /api/admin/instructors - create a new instructor (User + InstructorProfile)
export const POST = withErrorHandler(async (req: NextRequest) => {
  const currentUser = await requireAdmin()
  if (currentUser instanceof NextResponse) return currentUser

  const body = await req.json().catch(() => null)
  if (!body) return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 })

  const {
    name,
    email,
    phone,
    title,
    bio,
    expertise,
    yearsExperience,
    certifications,
    avatar,
    linkedinUrl,
    maxBatches,
    password,
    pastExperience,
  } = body as {
    name?: string
    email?: string
    phone?: string
    title?: string
    bio?: string
    expertise?: string[]
    yearsExperience?: number
    certifications?: string[]
    avatar?: string
    linkedinUrl?: string
    maxBatches?: number
    password?: string
    pastExperience?: Array<{ role?: string; org?: string; period?: string; details?: string }>
  }

  if (!name?.trim()) return NextResponse.json({ error: "Name required" }, { status: 400 })
  if (!email?.trim()) return NextResponse.json({ error: "Email required" }, { status: 400 })

  const existing = await db.user.findUnique({ where: { email: email.trim().toLowerCase() } })
  if (existing) return NextResponse.json({ error: "Email already in use" }, { status: 409 })

  // Require a password - no hardcoded default (security fix: S27)
  if (!password || password.length < 6) {
    return NextResponse.json({ error: "Password is required (min 6 characters)" }, { status: 400 })
  }

  const passwordHash = bcrypt.hashSync(password, 10)

  // Drifted prod DBs may lack the InstructorProfile table or the newer
  // pastExperience column - self-heal BEFORE the first write.
  try {
    await ensureTable("InstructorProfile")
  } catch (err) {
    console.error("[admin/instructors] InstructorProfile self-heal failed:", err)
  }

  const user = await db.user.create({
    data: {
      name: name.trim(),
      email: email.trim().toLowerCase(),
      passwordHash,
      role: "INSTRUCTOR",
      avatar: avatar?.trim() || null,
      title: title?.trim() || "Security Instructor",
      bio: bio?.trim() || null,
      instructorProfile: {
        create: {
          phone: phone?.trim() || null,
          expertise: JSON.stringify(expertise ?? []),
          yearsExperience: Number(yearsExperience) || 0,
          certifications: JSON.stringify(certifications ?? []),
          pastExperience: JSON.stringify(pastExperience ?? []),
          linkedinUrl: linkedinUrl?.trim() || null,
          maxBatches: Number(maxBatches) || 3,
        },
      },
    },
    include: { instructorProfile: true },
  })

  await logAction(
    currentUser.id,
    currentUser.name,
    "instructor.create",
    "User",
    user.id,
    { email: user.email, name: user.name, role: "INSTRUCTOR" },
  )

  return NextResponse.json(
    {
      instructor: {
        id: user.id,
        name: user.name,
        email: user.email,
        avatar: user.avatar,
        title: user.title,
        bio: user.bio,
        profile: user.instructorProfile
          ? {
              phone: user.instructorProfile.phone,
              expertise: safeParse(user.instructorProfile.expertise, []),
              yearsExperience: user.instructorProfile.yearsExperience,
              certifications: safeParse(user.instructorProfile.certifications, []),
              pastExperience: safeParse(user.instructorProfile.pastExperience, []),
              linkedinUrl: user.instructorProfile.linkedinUrl,
              maxBatches: user.instructorProfile.maxBatches,
            }
          : null,
        currentBatches: 0,
        taughtCourses: 0,
        createdAt: user.createdAt,
      },
    },
    { status: 201 },
  )
})

function safeParse<T>(value: string | null | undefined, fallback: T): T {
  if (!value) return fallback
  try {
    return JSON.parse(value) as T
  } catch {
    return fallback
  }
}
