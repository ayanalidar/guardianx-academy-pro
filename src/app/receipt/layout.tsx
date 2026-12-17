import type { Metadata } from "next"

/**
 * Receipt pages render buyer PII keyed by an unguessable order id from
 * receipt emails - they must never enter the search index (audit fix).
 */
export const metadata: Metadata = {
  title: "Payment Receipt · GuardianX Academy",
  robots: { index: false, follow: false },
}

export default function ReceiptLayout({ children }: { children: React.ReactNode }) {
  return children
}
