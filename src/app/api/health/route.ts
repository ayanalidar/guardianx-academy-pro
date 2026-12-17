import { NextResponse, after } from "next/server"
import { promises as fs } from "fs"
import path from "path"
import { db } from "@/lib/db"
import { ensureTable } from "@/lib/db-safe"
import { getCurrentUser } from "@/lib/session"
import { maybeOpportunisticSweep, synthesizeWatchdogBoard } from "@/lib/watchdog"

// Uses Prisma/Node APIs - pin the Node.js runtime explicitly.
export const runtime = "nodejs";


/**
 * Health endpoint - the single source of truth for "is the platform OK".
 *
 * Used by two self-healing loops:
 *  - Host watchdog (scripts/watchdog.py): restarts next/postgres when this
 *    reports unhealthy, and re-seeds the DB when it reports zero courses.
 *  - Client VersionWatch: polls buildId so long-lived SPA tabs reload
 *    themselves after a redeploy instead of running stale code.
 *
 * Always answers 200 with { ok: true|false } so both watchers can parse the
 * body even when subsystems are down (a 5xx would tell them "down" without
 * telling them WHY).
 */

export const dynamic = "force-dynamic"

let cachedBuildId: string | null = null
let buildIdRead = false

/**
 * One-shot schema self-sync (per serverless instance): sync the course
 * storage tables to the current Prisma schema (idempotent ADD COLUMN IF
 * NOT EXISTS / CREATE TABLE IF NOT EXISTS). Runs on the first health hit
 * after a deploy - monitors poll constantly, so production converges
 * within seconds of going live instead of failing on first write.
 */
let schemaSynced = false
async function syncSchemaOnce(): Promise<boolean> {
  if (schemaSynced) return true
  try {
    await Promise.all([
      ensureTable("Course"),
      ensureTable("Module"),
      ensureTable("Lesson"),
      ensureTable("AuthoredCourse"),
      ensureTable("TrainingBatch"),
      ensureTable("SecurityEvent"),
      // 2026-12 audit: prod predates SystemEvent.source and the AuditLog
      // table (both from f34e16b) - watchdog event writes were silently
      // dropped and audit-log reads 500'd. Ensured here so every health
      // poll (the most-hit endpoint) keeps the schema whole.
      ensureTable("SystemEvent"),
      ensureTable("AuditLog"),
    ])
    schemaSynced = true
  } catch {
    // Never break health over a failed sync - the write paths retry it.
  }
  return schemaSynced
}

async function readBuildId(): Promise<string | null> {
  if (buildIdRead) return cachedBuildId
  try {
    cachedBuildId = (await fs.readFile(path.join(process.cwd(), ".next", "BUILD_ID"), "utf8")).trim()
  } catch {
    cachedBuildId = null
  }
  buildIdRead = true
  return cachedBuildId
}

/**
 * Host-level self-healing state, written every cycle by the host watchdog
 * (ops/watchdog.py, v3/v4). Surfaced here so /status and admins can see the
 * platform is being actively supervised - probe results, repairs, sweep.
 * Missing/stale file means the host watchdog is not running - on serverless
 * (Vercel) it never exists, so we fall back to the Watchdog v4 DB-synthesized
 * board (PlatformSetting state + SystemEvent history). It must NEVER break
 * the health response itself.
 */
async function readWatchdog(): Promise<Record<string, any> | null> {
  try {
    const raw = await fs.readFile("/home/z/my-project/watchdog-status.json", "utf8")
    const w = JSON.parse(raw)
    const ageSec = Math.max(0, Math.round(Date.now() / 1000 - (w.ts ?? 0)))
    const probes = (w.probes ?? {}) as Record<string, { ok?: boolean }>
    const probeEntries = Object.entries(probes)
    return {
      version: w.version ?? null,
      running: ageSec < 180,
      ageSec,
      startIso: w.startIso ?? null,
      cycle: w.cycle ?? 0,
      healthy: w.healthy ?? null,
      backoffSec: w.backoffSec ?? null,
      probesTotal: probeEntries.length,
      probesOk: probeEntries.filter(([, r]) => r?.ok).length,
      sweep: w.sweep ?? null,
      repairs: w.repairs ?? null,
      lastAction: Array.isArray(w.actions) && w.actions.length ? w.actions[w.actions.length - 1] : null,
    }
  } catch {
    // No host status file (serverless, or host watchdog not running) - fall
    // through to the v4 DB-synthesized board below.
  }
  try {
    return await synthesizeWatchdogBoard()
  } catch {
    return null
  }
}

export async function GET(req: Request) {
  const payload: Record<string, any> = {
    ok: true,
    service: "guardianx-academy",
    buildId: await readBuildId(),
    time: new Date().toISOString(),
    uptimeSec: Math.round(process.uptime()),
  }

  try {
    const t0 = Date.now()
    await db.$queryRaw`SELECT 1`
    payload.db = { ok: true, latencyMs: Date.now() - t0 }
    // Row counts power the watchdog's auto-reseed trigger (empty DB → seed).
    const [courses, users, exams] = await Promise.all([
      db.course.count(),
      db.user.count(),
      db.exam.count(),
    ])
    payload.counts = { courses, users, exams }
    payload.schema = { synced: await syncSchemaOnce() }
  } catch (e: any) {
    payload.ok = false
    payload.db = { ok: false, error: String(e?.message ?? e).slice(0, 200) }
  }

  // ?probe=courses - deep diagnostic: run the EXACT query /api/courses uses
  // (take 1) and surface the raw Prisma error. Purpose: when production code
  // (auto-deployed latest) meets an older database schema, the catalog 500s
  // with a generic "Internal server error" and the real cause only shows in
  // host logs. This probe makes the cause visible from the outside so the
  // fix (schema sync) can be targeted. Prisma error codes: P2021 table
  // missing, P2022 column missing, P2023 relation issues.
  const url = new URL(req.url)
  if (url.searchParams.get("probe") === "courses") {
    try {
      const t0 = Date.now()
      const rows = await db.course.findMany({
        where: { published: true },
        include: {
          instructor: { select: { id: true, name: true, title: true, avatar: true } },
          modules: { select: { id: true, lessons: { select: { id: true } } } },
          _count: { select: { enrollments: true } },
        },
        orderBy: { studentsCount: "desc" },
        take: 1,
      })
      payload.probe = { query: "courses", ok: true, ms: Date.now() - t0, rows: rows.length }
    } catch (e: any) {
      payload.probe = {
        query: "courses",
        ok: false,
        name: e?.name ?? null,
        code: e?.code ?? null,
        message: String(e?.message ?? e).slice(0, 500),
      }
    }
  }

  // Watchdog v4: opportunistic supervision. While ANY client (VersionWatch,
  // uptime monitor, a /status viewer) polls health, run a full sweep when the
  // last one is >5 min stale. Runs after the response is sent; no-ops when
  // paused, fresh, or the DB is unreachable.
  after(() => maybeOpportunisticSweep().catch(() => {}))

  // audit fix V-02: the full payload (uptime, DB latency, row counts, schema
  // state, probe errors, watchdog board) is operations data. Anonymous callers
  // get the minimal liveness shape the client VersionWatch needs (ok, buildId,
  // time); the host watchdog (x-watchdog-token: CRON_SECRET) and ADMIN sessions
  // still receive everything.
  const url2 = new URL(req.url)
  const isOpsProbe = url2.searchParams.get("probe") === "courses"
  const watchdogHeader = req.headers.get("x-watchdog-token")
  const watchdogOk = !!process.env.CRON_SECRET && !!watchdogHeader && watchdogHeader === process.env.CRON_SECRET
  let privileged = watchdogOk
  if (!privileged) {
    try {
      const viewer = await getCurrentUser()
      privileged = !!viewer && (viewer.role === "ADMIN" || viewer.role === "SUPER_ADMIN")
    } catch {
      privileged = false
    }
  }
  if (!privileged) {
    const minimal: Record<string, any> = {
      ok: payload.ok,
      service: payload.service,
      buildId: payload.buildId, // client VersionWatch reload signal
      time: payload.time,
    }
    // ?status=1 - the PUBLIC /status page asks for the watchdog verdict so
    // it can show the green banner. Booleans ONLY (running/healthy): no
    // counts, latencies, route lists or repair details - those stay
    // admin-gated. VersionWatch polls do not pass this flag, so the cheap
    // anonymous shape is unchanged for them.
    if (url.searchParams.get("status") === "1") {
      const board = await readWatchdog().catch(() => null)
      minimal.watchdog = board
        ? { running: board.running === true, healthy: board.healthy !== false }
        : null
    }
    if (isOpsProbe) minimal.probe = { note: "auth required for probe detail" }
    return NextResponse.json(minimal, { headers: { "Cache-Control": "no-store" } })
  }

  // The board is ops data AND costs 2-3 DB reads - compute it only for
  // privileged viewers so anonymous VersionWatch polls stay ultra-cheap.
  payload.watchdog = await readWatchdog()
  return NextResponse.json(payload, { headers: { "Cache-Control": "no-store" } })
}
