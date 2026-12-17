"use client"

import * as React from "react"
import { Megaphone, X } from "lucide-react"

/**
 * Site-wide announcement banner (Admin → Settings → Announcement Banner).
 *
 * - Fetches /api/announcement once per mount (CDN-cached 60s server-side).
 * - Renders ONLY on public views - the parent (AppRoot public shell) gates it.
 * - Dismissible: the dismissal is keyed to a fingerprint of the message, so
 *   editing the message in admin re-shows the banner to everyone, while the
 *   same message stays dismissed for a visitor who closed it.
 * - No layout shift for returning visitors who dismissed it: hidden before
 *   paint via a synchronous localStorage read in useState's initializer.
 */

export interface AnnouncementBannerData {
  enabled: boolean
  message?: string
  variant?: "info" | "success" | "warning"
  href?: string
  hrefLabel?: string
}

const DISMISS_KEY = "gx-announcement-dismissed"

function fingerprint(s: string): string {
  // Cheap non-crypto hash is plenty - this only keys a dismissal.
  let h = 0
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0
  return String(h)
}

const VARIANT_STYLES: Record<"info" | "success" | "warning", { bar: string; chip: string; btn: string }> = {
  info: {
    bar: "border-violet-500/30 bg-violet-500/10 text-violet-100",
    chip: "bg-violet-500/20 text-violet-200",
    btn: "bg-violet-600 hover:bg-violet-500 text-white",
  },
  success: {
    bar: "border-emerald-500/30 bg-emerald-500/10 text-emerald-100",
    chip: "bg-emerald-500/20 text-emerald-200",
    btn: "bg-emerald-600 hover:bg-emerald-500 text-white",
  },
  warning: {
    bar: "border-amber-500/30 bg-amber-500/10 text-amber-100",
    chip: "bg-amber-500/20 text-amber-200",
    btn: "bg-amber-600 hover:bg-amber-500 text-white",
  },
}

export function AnnouncementBanner() {
  const [data, setData] = React.useState<AnnouncementBannerData | null>(null)
  const [dismissedFp, setDismissedFp] = React.useState<string | null>(null)

  // Synchronous dismissal read - avoids a flash for returning visitors.
  React.useState(() => {
    try {
      setDismissedFp(window.localStorage.getItem(DISMISS_KEY))
    } catch {
      /* private mode - never dismissed */
    }
    return null
  })

  React.useEffect(() => {
    let cancelled = false
    fetch("/api/announcement")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: AnnouncementBannerData | null) => {
        if (!cancelled) setData(d ?? { enabled: false })
      })
      .catch(() => {
        if (!cancelled) setData({ enabled: false })
      })
    return () => {
      cancelled = true
    }
  }, [])

  if (!data?.enabled || !data.message) return null
  const fp = fingerprint(data.message)
  if (dismissedFp === fp) return null

  const styles = VARIANT_STYLES[data.variant ?? "info"]
  const link = data.href && data.hrefLabel ? { href: data.href, label: data.hrefLabel } : null

  const dismiss = () => {
    try {
      window.localStorage.setItem(DISMISS_KEY, fp)
    } catch {
      /* private mode - dismissal just won't persist */
    }
    setDismissedFp(fp)
  }

  return (
    <div
      role="status"
      aria-label="Announcement"
      className={`relative z-[60] flex items-center justify-center gap-3 border-b px-4 py-2.5 pr-12 text-center text-sm ${styles.bar}`}
    >
      <span className={`hidden shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider sm:inline-flex ${styles.chip}`}>
        <Megaphone className="h-3 w-3" aria-hidden />
        Notice
      </span>
      <p className="min-w-0 flex-1 leading-snug">
        {data.message}
        {link && (
          <>
            {" "}
            <a
              href={link.href}
              target={link.href.startsWith("https://") ? "_blank" : undefined}
              rel={link.href.startsWith("https://") ? "noopener noreferrer" : undefined}
              className={`ml-1 inline-block rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${styles.btn}`}
            >
              {link.label}
            </a>
          </>
        )}
      </p>
      <button
        onClick={dismiss}
        aria-label="Dismiss announcement"
        className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1.5 opacity-70 transition hover:opacity-100"
      >
        <X className="h-4 w-4" aria-hidden />
      </button>
    </div>
  )
}
