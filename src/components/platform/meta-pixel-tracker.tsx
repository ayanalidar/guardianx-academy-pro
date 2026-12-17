"use client"

import * as React from "react"
import { pathToView, PUBLIC_VIEWS } from "@/lib/url-router"

/**
 * MetaPixelTracker (audit fix) - SPA-aware, admin-suppressed pixel loader.
 *
 * Problems with the previous wiring (a single unconditional
 * next/script in the root layout):
 *   1. SPA navigations (history.pushState via url-router) never fired
 *      fbq('track','PageView') - on this SPA-style site Meta recorded ~1
 *      pageview per hard entry, regardless of pages visited.
 *   2. Admin/staff views fired the pixel too, polluting ad audiences
 *      with internal traffic.
 *
 * This component:
 *   - injects the pixel base code once, ONLY when the current view is
 *     public (PUBLIC_VIEWS or the login screen or a static real page);
 *   - listens for "gx:pageview" (dispatched by url-router on every SPA
 *     push/replace) and popstate (back/forward) and fires a PageView per
 *     PUBLIC view transition - admin transitions are ignored;
 *   - renders nothing on the server (no hydration mismatch).
 *
 * The <noscript> img fallback stays in layout.tsx (static HTML, only
 * reachable by no-JS browsers).
 */

const META_PIXEL_ID = "2132310154342532"

declare global {
  interface Window {
    fbq?: ((...args: unknown[]) => void) & { queue?: unknown[]; loaded?: boolean; callMethod?: unknown }
    _fbq?: unknown
  }
}

let injected = false

function injectPixelBase() {
  if (injected || typeof window === "undefined") return
  injected = true
  /* Standard Meta Pixel base code (functionally identical to the official
   * snippet - kept in this expanded form so the linter stays happy). */
  if (!window.fbq) {
    const n: any = function (...args: unknown[]) {
      n.callMethod ? n.callMethod.apply(n, args) : n.queue.push(args)
    }
    n.push = n
    n.loaded = true
    n.version = "2.0"
    n.queue = []
    window.fbq = n
    window._fbq = n
    const t = document.createElement("script")
    t.async = true
    t.src = "https://connect.facebook.net/en_US/fbevents.js"
    const s = document.getElementsByTagName("script")[0]
    s.parentNode?.insertBefore(t, s)
  }
  window.fbq?.("init", META_PIXEL_ID)
  window.fbq?.("track", "PageView")
}

function currentPathIsPublic(): boolean {
  try {
    const view = pathToView(window.location.pathname + window.location.search)
    if (!view) {
      // Not an SPA view: a real static page (courses, blog, internships...).
      // Gated real routes have their own noindex layouts; public by default.
      return true
    }
    return PUBLIC_VIEWS.has(view.name) || view.name === "login"
  } catch {
    return true
  }
}

export function MetaPixelTracker() {
  React.useEffect(() => {
    // Initial hard load: only public surfaces load the pixel at all.
    if (currentPathIsPublic()) injectPixelBase()

    const onPageView = () => {
      if (!currentPathIsPublic()) return // staff navigation - never tracked
      if (!injected) {
        injectPixelBase()
        return // injectPixelBase already fires the initial PageView
      }
      window.fbq?.("track", "PageView")
    }

    // SPA navigations (url-router dispatches after pushState/replaceState)
    window.addEventListener("gx:pageview", onPageView)
    // Browser back/forward between SPA views
    window.addEventListener("popstate", onPageView)
    return () => {
      window.removeEventListener("gx:pageview", onPageView)
      window.removeEventListener("popstate", onPageView)
    }
  }, [])
  return null
}
