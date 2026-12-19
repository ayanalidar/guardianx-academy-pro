"use client"

import { create } from "zustand"
import {
  pushViewToUrl,
  replaceViewInUrl,
  readViewFromUrl,
} from "@/lib/url-router"

export type View =
  | { name: "home" }
  | { name: "contact" }
  | { name: "login" }
  | { name: "internships" }
  | { name: "institutions" }
  | { name: "institutions-schools" }
  | { name: "institutions-colleges" }
  | { name: "institutions-universities" }
  | { name: "institutions-open-schooling" }
  // Public profile page for one signed MoU partner institution,
  // e.g. /institutions/orchid-university (slug = explicit CMS slug or
  // kebab-cased partner name; see profilePathOf in institution-proof.tsx).
  | { name: "institution-detail"; slug: string }
  | { name: "corporate-training" }
  | { name: "password-checker" }
  | { name: "cyber-quiz" }
  | { name: "cyber-quiz-runner"; difficulty: "Easy" | "Hard" | "Advanced" }
  | { name: "cyber-quiz-results"; attemptId: string; resultToken?: string }
  | { name: "cyber-quiz-certificate"; credentialId: string }
  | { name: "cyber-quiz-progress"; credentialId: string }
  | { name: "dashboard" }
  | { name: "catalog" }
  | { name: "batches" }
  | { name: "batch-detail"; batchSlug: string }
  | { name: "course"; courseId: string }
  | { name: "lesson"; lessonId: string; courseId: string }
  | { name: "learning" }
  | { name: "notes" }
  | { name: "live" }
  | { name: "labs" }
  | { name: "lab"; labSlug: string }
  | { name: "certificates" }
  | { name: "achievements" }
  | { name: "leaderboard" }
  | { name: "instructor" }
  | { name: "school" }
  | { name: "admin" }
  | { name: "community" }
  | { name: "profile" }
  | { name: "assignments" }
  | { name: "messaging" }
  | { name: "study-groups" }
  | { name: "office-hours" }
  | { name: "book-session" }
  | { name: "auth" }
  // New feature views
  | { name: "ai-assistant" }
  | { name: "threat-feed" }
  | { name: "code-review" }
  | { name: "career-planner" }
  | { name: "job-board" }
  | { name: "mock-interview" }
  | { name: "resume-builder" }
  | { name: "ctf-platform" }
  | { name: "weekly-challenges" }
  | { name: "team-missions" }
  | { name: "learning-analytics" }
  | { name: "skill-assessments" }
  | { name: "prerequisites-visualizer" }
  | { name: "lab-snapshots" }
  | { name: "cyber-range" }
  | { name: "learning-paths" }
  | { name: "skill-tree" }
  | { name: "bug-bounty" }
  | { name: "parent-portal" }
  | { name: "course-studio" }
  | { name: "cms" }
  // Exam platform
  | { name: "exams" }
  | { name: "exam-detail"; examId: string }
  | { name: "credentials" }
  | { name: "my-certificates" }
  | { name: "verify"; credentialId?: string }
  | { name: "invoice-generator" }
  | { name: "proposal-maker" }
  | { name: "admin-lead-crm" }
  | { name: "admin-batch-hub"; batchId?: string }
  | { name: "admin-batch-calendar" }
  | { name: "admin-student-progress" }
  | { name: "admin-revenue" }
  | { name: "admin-cert-bulk" }
  | { name: "admin-email-campaign" }
  | { name: "admin-instructor-assignment" }
  | { name: "admin-tutors" }
  | { name: "admin-audit-log" }
  | { name: "admin-platform-health" }
  | { name: "admin-notifications" }
  | { name: "admin-coupons" }
  | { name: "admin-open-schooling-leads" }
  | { name: "admin-corporate-leads" }
  | { name: "admin-cyber-quiz-questions" }
  | { name: "admin-cyber-quiz-attempts" }
  | { name: "admin-cyber-quiz-certs" }
  | { name: "admin-platform-stats" }
  | { name: "admin-settings" }
  | { name: "support" }
  // Public instructors + events (master-prompt §25 / §36)
  | { name: "instructors" }
  | { name: "instructor-detail"; instructorId: string }
  | { name: "legal"; pageType: "about" | "privacy" | "terms" | "faq" | "refund" | "cookies" | "conduct" }
  | { name: "events" }
  | { name: "event-detail"; eventSlug: string }
  | { name: "blog" }
  | { name: "blog-post"; slug: string }
  | { name: "cert-landing"; certSlug: string }
  | { name: "admin-courses" }
  | { name: "affiliate" }
  | { name: "pricing" }
  | { name: "admin-seo" }
  | { name: "hiring" }
  | { name: "placements" }
  | { name: "admin-hiring" }
  | { name: "admin-internships" }
  | { name: "admin-direct-certs" }

interface AppState {
  view: View
  sidebarOpen: boolean
  /** When a logged-out user tries to access a protected view, we store
   *  that intended view here so the AuthScreen can (a) show a contextual
   *  "log in to access X" message and (b) redirect the user back to X
   *  after a successful login instead of the role dashboard. Cleared
   *  after a successful redirect or when the user navigates away. */
  pendingView: View | null
  navigate: (view: View) => void
  setSidebarOpen: (open: boolean) => void
  setPendingView: (view: View | null) => void
}

/* --------------------------------------------------------------- *
 *  SSR safety: initialize with `home` so the server-rendered HTML  *
 *  matches the first client render. The page.tsx component calls   *
 *  `hydrateFromHash()` in a useEffect after mount to sync the     *
 *  store with any deep-link URL hash (e.g. user opened            *
 *  `/#/batches` directly). This avoids hydration mismatches.     *
 * --------------------------------------------------------------- */
const initialView: View = { name: "home" }

export const useAppStore = create<AppState>((set) => ({
  view: initialView,
  sidebarOpen: false,
  pendingView: null,
  navigate: (view) => {
    set({ view, sidebarOpen: false })
    if (typeof window !== "undefined") {
      // Push the new view into the URL as a REAL path (no more `#/hash`
      // URLs) so the address bar updates and the back button works.
      pushViewToUrl(view)
      window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior })
      // Dispatch a custom event for components that might not re-render
      window.dispatchEvent(new CustomEvent("guardianx-navigate", { detail: view }))
    }
  },
  setSidebarOpen: (sidebarOpen) => set({ sidebarOpen }),
  setPendingView: (pendingView) => set({ pendingView }),
}))

/** Read the current URL (path-based; legacy hashes supported) and sync the
 *  store. Deep links + refresh + direct-URL entry work without causing SSR
 *  mismatches. Returns the hydrated view. */
export function hydrateFromUrl(): View {
  if (typeof window === "undefined") return { name: "home" }
  const fromUrl = readViewFromUrl()
  const current = useAppStore.getState().view
  if (JSON.stringify(fromUrl) !== JSON.stringify(current)) {
    useAppStore.setState({ view: fromUrl, sidebarOpen: false })
    window.dispatchEvent(new CustomEvent("guardianx-navigate", { detail: fromUrl }))
  }
  // Normalize the URL so the address bar shows the clean canonical path.
  replaceViewInUrl(fromUrl)
  return fromUrl
}

/** Back-compat alias (pre-path-routing name). */
export const hydrateFromHash = hydrateFromUrl

/* --------------------------------------------------------------- *
 *  Browser back/forward support. When the user hits back/forward, *
 *  the URL hash changes; we sync the store to match. We attach    *
 *  the listeners at module load (client-only) so they're active    *
 *  before any navigation happens.                                 *
 * --------------------------------------------------------------- */
if (typeof window !== "undefined") {
  const onUrlChange = () => {
    const next = readViewFromUrl()
    const current = useAppStore.getState().view
    // Only update if the parsed view actually differs - avoids loops
    if (JSON.stringify(next) !== JSON.stringify(current)) {
      useAppStore.setState({ view: next, sidebarOpen: false })
      window.dispatchEvent(new CustomEvent("guardianx-navigate", { detail: next }))
      window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior })
    }
  }

  // Back/forward now works across real paths (popstate) and, for legacy
  // `#/…` bookmarks, across hash changes during the same session.
  window.addEventListener("popstate", onUrlChange)
  window.addEventListener("hashchange", onUrlChange)
}
