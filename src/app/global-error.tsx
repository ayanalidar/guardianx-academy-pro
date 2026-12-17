"use client"

import * as React from "react"

/**
 * global-error.tsx (audit fix) - the LAST-RESORT boundary.
 *
 * Fires when the ROOT layout itself fails (error.tsx cannot catch that).
 * Must render its own <html> and <body>. Inline styles only, so it works
 * even when every CSS chunk is gone.
 */
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  React.useEffect(() => {
    console.error("[app-global-error]", error)
  }, [error])

  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#0b0714",
          color: "#faf7f5",
          fontFamily: "system-ui, -apple-system, 'Segoe UI', sans-serif",
        }}
      >
        <div style={{ maxWidth: "440px", padding: "24px", textAlign: "center" }}>
          <p
            style={{
              fontSize: "11px",
              letterSpacing: "0.35em",
              color: "#f59e0b",
              fontFamily: "ui-monospace, Menlo, monospace",
            }}
          >
            · CRITICAL FAULT ·
          </p>
          <h1 style={{ fontSize: "38px", margin: "10px 0", fontWeight: 800 }}>GuardianX Academy</h1>
          <p style={{ fontSize: "14px", lineHeight: 1.6, color: "rgba(250,247,245,0.7)" }}>
            The application failed to start. This incident has been logged.
            Retry below, or come back in a few minutes.
          </p>
          <button
            onClick={reset}
            style={{
              marginTop: "20px",
              background: "#7c3aed",
              color: "#fff",
              border: "none",
              borderRadius: "10px",
              padding: "11px 24px",
              fontSize: "14px",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Retry
          </button>
        </div>
      </body>
    </html>
  )
}
