import type { Metadata } from "next"

/**
 * /status is an internal ops dashboard (audit fix: it previously inherited
 * the homepage title and was indexable). Ops pages do not belong in the
 * public index.
 */
export const metadata: Metadata = {
  title: "System Status · GuardianX Academy",
  robots: { index: false, follow: false },
}

export default function StatusLayout({ children }: { children: React.ReactNode }) {
  return children
}
