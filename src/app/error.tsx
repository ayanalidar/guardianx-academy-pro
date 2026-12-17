"use client"

import * as React from "react"

/**
 * Root error boundary (audit fix).
 *
 * Previously only not-found.tsx existed - a server-component or render
 * error anywhere fell through to Next.js's default unstyled 500 page.
 * This boundary keeps the incident branded, explains it honestly and
 * offers a one-click recovery (reload) plus the two top destinations.
 */
export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  React.useEffect(() => {
    // Surface the failure for server-side logs (the boundary swallows it
    // from the console in production).
    console.error("[app-error-boundary]", error)
  }, [error])

  return (
    <div
      style={{
        minHeight: "100vh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "#0b0714",
        color: "#faf7f5",
        fontFamily: "system-ui, -apple-system, 'Segoe UI', sans-serif",
        padding: "24px",
      }}
    >
      <div style={{ maxWidth: "460px", width: "100%", textAlign: "center" }}>
        <p
          style={{
            fontSize: "11px",
            letterSpacing: "0.35em",
            color: "#f59e0b",
            margin: "0 0 12px",
            fontFamily: "ui-monospace, 'SF Mono', Menlo, monospace",
          }}
        >
          · SYSTEM FAULT ·
        </p>
        <h1 style={{ fontSize: "44px", margin: "0 0 8px", fontWeight: 800, color: "#e11d2e" }}>
          500
        </h1>
        <h2 style={{ fontSize: "20px", margin: "0 0 12px", fontWeight: 700 }}>
          Something broke on our side
        </h2>
        <p style={{ fontSize: "14px", lineHeight: 1.6, color: "rgba(250,247,245,0.7)", margin: "0 0 28px" }}>
          GuardianX Academy hit an unexpected error while rendering this page.
          It has been logged - try again, and if it persists please reach out
          to support.
        </p>
        <div style={{ display: "flex", gap: "12px", justifyContent: "center", flexWrap: "wrap" }}>
          <button
            onClick={reset}
            style={{
              background: "#7c3aed",
              color: "#fff",
              border: "none",
              borderRadius: "10px",
              padding: "11px 22px",
              fontSize: "14px",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Try again
          </button>
          <a
            href="/"
            style={{
              background: "transparent",
              color: "#faf7f5",
              border: "1px solid rgba(250,247,245,0.3)",
              borderRadius: "10px",
              padding: "11px 22px",
              fontSize: "14px",
              fontWeight: 600,
              textDecoration: "none",
            }}
          >
            Go home
          </a>
        </div>
        {error?.digest ? (
          <p
            style={{
              marginTop: "24px",
              fontSize: "11px",
              fontFamily: "ui-monospace, Menlo, monospace",
              color: "rgba(250,247,245,0.4)",
            }}
          >
            ref: {error.digest}
          </p>
        ) : null}
      </div>
    </div>
  )
}
