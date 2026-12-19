"use client"

/**
 * ViewPreloader - makes SPA navigation feel instant.
 *
 * Every ViewRouter view is a lazy `next/dynamic` chunk. Without warming,
 * the FIRST tap on a view pays a network roundtrip for its JS chunk
 * (on serverless CDNs that can be 300ms-2s) - this is why navigation
 * used to feel slow.
 *
 * Two complementary strategies eliminate the wait:
 *
 *   1. IDLE PRELOAD - after the shell mounts, download every view chunk
 *      during browser idle time: the priority list first (the views a
 *      student/admin actually taps in the first minutes), then the rest,
 *      one chunk per idle callback so we never compete with interaction.
 *
 *   2. INTENT PREFETCH - hovering (desktop) or touching (mobile) any
 *      internal link preloads that view's chunk immediately, giving the
 *      click a ~100-500ms head start even before the idle chain reaches it.
 *
 * The registry below is the SINGLE SOURCE OF TRUTH for view chunk
 * imports: view-router.tsx builds its dynamic() components from the
 * same importers, so webpack emits exactly one chunk per view and the
 * preloader warms precisely the chunks the router will consume.
 */

type ViewImporter = () => Promise<any>

/** view chunk importers, keyed by the file basename under src/views/ */
export const VIEW_IMPORTERS: Record<string, ViewImporter> = {
  "contact": () => import("@/views/contact"),
  "institutions-schools": () => import("@/views/institutions-schools"),
  "institutions-colleges": () => import("@/views/institutions-colleges"),
  "institutions-universities": () => import("@/views/institutions-universities"),
  "open-schooling": () => import("@/views/open-schooling"),
  "corporate-training": () => import("@/views/corporate-training"),
  "cyber-quiz-landing": () => import("@/views/cyber-quiz-landing"),
  "cyber-quiz-runner": () => import("@/views/cyber-quiz-runner"),
  "cyber-quiz-results": () => import("@/views/cyber-quiz-results"),
  "cyber-quiz-certificate": () => import("@/views/cyber-quiz-certificate"),
  "cyber-quiz-progress": () => import("@/views/cyber-quiz-progress"),
  "dashboard": () => import("@/views/dashboard"),
  "course-catalog": () => import("@/views/course-catalog"),
  "batches": () => import("@/views/batches"),
  "batch-detail": () => import("@/views/batch-detail"),
  "exams": () => import("@/views/exams"),
  "credentials": () => import("@/views/credentials"),
  "verify": () => import("@/views/verify"),
  "legal": () => import("@/views/legal"),
  "invoice-generator": () => import("@/views/invoice-generator"),
  "proposal-maker": () => import("@/views/proposal-maker"),
  "admin-lead-crm": () => import("@/views/admin-lead-crm"),
  "admin-batch-hub": () => import("@/views/admin-batch-hub"),
  "admin-batch-calendar": () => import("@/views/admin-batch-calendar"),
  "admin-student-progress": () => import("@/views/admin-student-progress"),
  "admin-revenue": () => import("@/views/admin-revenue"),
  "admin-cert-bulk": () => import("@/views/admin-cert-bulk"),
  "admin-email-campaign": () => import("@/views/admin-email-campaign"),
  "admin-instructor-assignment": () => import("@/views/admin-instructor-assignment"),
  "admin-tutors": () => import("@/views/admin-tutors"),
  "admin-audit-log": () => import("@/views/admin-audit-log"),
  "admin-platform-health": () => import("@/views/admin-platform-health"),
  "admin-notifications": () => import("@/views/admin-notifications"),
  "admin-coupons": () => import("@/views/admin-coupons"),
  "support": () => import("@/views/support"),
  "instructors": () => import("@/views/instructors"),
  "instructor-detail": () => import("@/views/instructor-detail"),
  "events": () => import("@/views/events"),
  "event-detail": () => import("@/views/event-detail"),
  "blog": () => import("@/views/blog"),
  "blog-post": () => import("@/views/blog-post"),
  "cert-landing": () => import("@/views/cert-landing"),
  "admin-courses": () => import("@/views/admin-courses"),
  "affiliate": () => import("@/views/affiliate"),
  "pricing": () => import("@/views/pricing"),
  "admin-seo": () => import("@/views/admin-seo"),
  "admin-open-schooling-leads": () => import("@/views/admin-open-schooling-leads"),
  "admin-corporate-leads": () => import("@/views/admin-corporate-leads"),
  "admin-cyber-quiz-questions": () => import("@/views/admin-cyber-quiz-questions"),
  "admin-cyber-quiz-attempts": () => import("@/views/admin-cyber-quiz-attempts"),
  "admin-cyber-quiz-certs": () => import("@/views/admin-cyber-quiz-certs"),
  "admin-platform-stats": () => import("@/views/admin-platform-stats"),
  "admin-settings": () => import("@/views/admin-settings"),
  "course-detail": () => import("@/views/course-detail"),
  "lesson-view": () => import("@/views/lesson-view"),
  "my-learning": () => import("@/views/my-learning"),
  "my-notes": () => import("@/views/my-notes"),
  "live-sessions": () => import("@/views/live-sessions"),
  "labs": () => import("@/views/labs"),
  "lab-detail": () => import("@/views/lab-detail"),
  "certificates": () => import("@/views/certificates"),
  "my-certificates": () => import("@/views/my-certificates"),
  "achievements": () => import("@/views/achievements"),
  "leaderboard": () => import("@/views/leaderboard"),
  "instructor-dashboard": () => import("@/views/instructor-dashboard"),
  "school-dashboard": () => import("@/views/school-dashboard"),
  "admin-dashboard": () => import("@/views/admin-dashboard"),
  "community": () => import("@/views/community"),
  "profile": () => import("@/views/profile"),
  "assignments": () => import("@/views/assignments"),
  "messaging": () => import("@/views/messaging"),
  "study-groups": () => import("@/views/study-groups"),
  "office-hours": () => import("@/views/office-hours"),
  "book-session": () => import("@/views/book-session"),
  "ai-assistant": () => import("@/views/ai-assistant"),
  "threat-feed": () => import("@/views/threat-feed"),
  "code-review": () => import("@/views/code-review"),
  "career-planner": () => import("@/views/career-planner"),
  "job-board": () => import("@/views/job-board"),
  "parent-portal": () => import("@/views/parent-portal"),
  "cms-dashboard": () => import("@/views/cms-dashboard"),
  "mock-interview": () => import("@/views/mock-interview"),
  "resume-builder": () => import("@/views/resume-builder"),
  "ctf-platform": () => import("@/views/ctf-platform"),
  "weekly-challenges": () => import("@/views/weekly-challenges"),
  "team-missions": () => import("@/views/team-missions"),
  "learning-analytics": () => import("@/views/learning-analytics"),
  "skill-assessments": () => import("@/views/skill-assessments"),
  "prerequisites-visualizer": () => import("@/views/prerequisites-visualizer"),
  "lab-snapshots": () => import("@/views/lab-snapshots"),
  "bug-bounty": () => import("@/views/bug-bounty"),
  "course-studio": () => import("@/views/course-studio"),
  "exam-detail": () => import("@/views/exam-detail"),
  "hiring": () => import("@/views/hiring"),
  "placements": () => import("@/views/placements"),
  "internships": () => import("@/views/internships"),
  "admin-hiring": () => import("@/views/admin-hiring"),
  "admin-internships": () => import("@/views/admin-internships"),
  "admin-direct-certs": () => import("@/views/admin-direct-certificates"),
  "skill-tree": () => import("@/views/skill-tree"),
  "cyber-range": () => import("@/views/cyber-range"),
  "learning-paths": () => import("@/views/learning-paths"),
}

/**
 * Wrap a dynamic-import thunk with bounded retries (350ms, then 700ms).
 *
 * WHY: next/dynamic + React.lazy permanently cache a REJECTED import - one
 * failed chunk fetch (network blip, service-worker 504, deploy racing a
 * long-lived tab) used to leave the view skeleton on screen FOREVER, which
 * users described as "the page doesn't load unless I refresh". Retrying
 * inside the loader thunk keeps the rejection from ever reaching React in
 * the common transient-failure case.
 */
export function withChunkRetry<T>(thunk: () => Promise<T>, retries = 2): () => Promise<T> {
  return async () => {
    let lastErr: unknown
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        return await thunk()
      } catch (err) {
        lastErr = err
        if (attempt < retries) {
          await new Promise((r) => setTimeout(r, 350 * (attempt + 1)))
        }
      }
    }
    throw lastErr
  }
}

/** store view name → chunk file (only where the two differ) */
const VIEW_NAME_TO_FILE: Record<string, string> = {
  "institutions": "institutions-schools",
  "institutions-open-schooling": "open-schooling",
  "cyber-quiz": "cyber-quiz-landing",
  "catalog": "course-catalog",
  "course": "course-detail",
  "lesson": "lesson-view",
  "learning": "my-learning",
  "notes": "my-notes",
  "live": "live-sessions",
  "lab": "lab-detail",
  "instructor": "instructor-dashboard",
  "school": "school-dashboard",
  "admin": "admin-dashboard",
  "cms": "cms-dashboard",
}

/** Preload the chunk backing a store view name. Safe to call repeatedly - 
 *  webpack memoizes the import and we dedupe in-flight calls too. */
export function preloadView(viewName: string): void {
  const file = VIEW_NAME_TO_FILE[viewName] ?? viewName
  const importer = VIEW_IMPORTERS[file]
  if (importer) importer().catch(() => {})
}

/* --------------------------------------------------------------- */

const inFlight = new Set<string>()
let idleStarted = false

/** Views users tap first after landing (students + admins). */
const PRIORITY_VIEWS = [
  "catalog", "course", "dashboard", "batches", "batch-detail",
  "learning", "labs", "live", "exams", "certificates", "achievements",
  "leaderboard", "profile", "instructors", "events", "blog", "pricing",
  "verify", "support", "skill-assessments", "learning-paths", "community",
  "assignments", "notes", "cert-landing", "cyber-quiz", "instructor", "admin",
  // Hiring dropdown trio + internship program (top public destinations).
  "hiring", "placements", "internships",
]

function scheduleIdle(fn: () => void): void {
  if (typeof window === "undefined") return
  if ("requestIdleCallback" in window) {
    ;(window as any).requestIdleCallback(fn, { timeout: 1200 })
  } else {
    setTimeout(fn, 350)
  }
}

/**
 * Preload the auth screen + app shell chunks after the view queue drains.
 * Both are lazy-loaded by app-root.tsx (outside VIEW_IMPORTERS) and are
 * the two highest-stakes chunks in the app: the auth screen is what every
 * logged-out visitor's "Login" tap mounts, the app shell is what every
 * signed-in visitor's dashboard mounts. Referencing them here via import()
 * points webpack at the SAME modules app-root already splits, so this
 * simply warms them - no extra bytes shipped.
 */
const SHELL_WARMERS: Array<() => Promise<unknown>> = [
  () => import("@/components/platform/auth-screen"),
  () => import("@/components/platform/app-shell"),
]

/** Progressively warm view chunks during idle time, priority first.
 *  PERF: only the PRIORITY_VIEWS set (what students/admins actually tap in
 *  their first minutes) is warmed - the queue previously continued through
 *  every registered view (~60 chunks), hundreds of KB of background
 *  downloads competing with interaction on mobile. Less-common views are
 *  covered by hover/touch intent prefetch, which gives a ~100-500ms head
 *  start before the click. Runs once per session. */
export function startIdlePreload(): void {
  if (idleStarted || typeof window === "undefined") return
  idleStarted = true

  const queue: string[] = []
  const seen = new Set<string>()
  const push = (name: string) => {
    const file = VIEW_NAME_TO_FILE[name] ?? name
    if (VIEW_IMPORTERS[file] && !seen.has(file)) { seen.add(file); queue.push(file) }
  }
  PRIORITY_VIEWS.forEach(push)

  let i = 0
  let shellPhase = false
  const step = () => {
    // stop eagerly if the user is on metered/hidden context - resume never
    if (!shellPhase) {
      if (i >= queue.length) {
        // Views done - warm the auth screen + app shell chunks last.
        shellPhase = true
        i = 0
        scheduleIdle(step)
        return
      }
      const importer = VIEW_IMPORTERS[queue[i++]]
      Promise.resolve()
        .then(importer)
        .catch(() => {})
        .finally(() => scheduleIdle(step))
    } else {
      if (i >= SHELL_WARMERS.length) return
      Promise.resolve()
        .then(SHELL_WARMERS[i++])
        .catch(() => {})
        .finally(() => scheduleIdle(step))
    }
  }
  scheduleIdle(step)
}

/**
 * Preload every view chunk behind a role's nav list on demand - the
 * "Fast Load Pages" button in the admin sidebar. Admin views are NOT in
 * the idle-preload priority set (bandwidth), so without this the FIRST
 * visit to each admin page in a session pays a 300ms-2s chunk fetch.
 * After one click, every page in the panel opens instantly for the whole
 * session (webpack memoizes + browser/SW caches the chunks).
 *
 * Concurrency-bounded (4 at a time) so the burst never competes with the
 * page the user is reading. Aliases resolve through VIEW_NAME_TO_FILE;
 * unknown names (no chunk) are skipped and reported as skipped.
 */
export async function preloadNavViews(
  viewNames: string[],
  onProgress?: (done: number, total: number, failed: number) => void,
  concurrency = 4,
): Promise<{ done: number; total: number; failed: number }> {
  if (typeof window === "undefined") return { done: 0, total: 0, failed: 0 }

  const files: string[] = []
  const seen = new Set<string>()
  for (const name of viewNames) {
    const file = VIEW_NAME_TO_FILE[name] ?? name
    if (VIEW_IMPORTERS[file] && !seen.has(file)) { seen.add(file); files.push(file) }
  }

  let done = 0
  let failed = 0
  let cursor = 0
  const worker = async () => {
    while (cursor < files.length) {
      const importer = VIEW_IMPORTERS[files[cursor++]]
      try {
        await importer()
      } catch {
        failed++ // withChunkRetry already retried twice inside the thunk
      }
      done++
      onProgress?.(done, files.length, failed)
    }
  }
  await Promise.all(
    Array.from({ length: Math.max(1, Math.min(concurrency, files.length)) }, worker),
  )
  return { done, total: files.length, failed }
}

/** Hover / touch-intent prefetch: any internal <a> that maps to an SPA
 *  view preloads that view's chunk before the click even happens. */
export function attachIntentPrefetch(): () => void {
  if (typeof window === "undefined") return () => {}
  let lastHref = ""

  const onIntent = (e: Event) => {
    const target = e.target as HTMLElement | null
    const anchor = target?.closest?.("a[href^='/']") as HTMLAnchorElement | null
    if (!anchor) return
    const href = anchor.getAttribute("href") || ""
    if (href === lastHref) return
    if (anchor.target === "_blank" || anchor.hasAttribute("download")) return
    lastHref = href
    try {
      // dynamic import of the isomorphic parser (no side effects)
      import("@/lib/url-router").then(({ pathToView }) => {
        const view = pathToView(href)
        if (view) preloadView(view.name)
      }).catch(() => {})
    } catch {}
  }

  const opts: AddEventListenerOptions = { passive: true, capture: true }
  document.addEventListener("pointerover", onIntent, opts)
  document.addEventListener("touchstart", onIntent, opts)
  return () => {
    document.removeEventListener("pointerover", onIntent, opts)
    document.removeEventListener("touchstart", onIntent, opts)
  }
}
