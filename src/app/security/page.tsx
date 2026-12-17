import type { Metadata } from "next"
import Link from "next/link"

export const metadata: Metadata = {
  title: "Responsible Disclosure & Security · GuardianX Academy",
  description:
    "How to responsibly report security vulnerabilities to GuardianX Academy: scope, safe harbour, reporting guidelines and our response commitments.",
  alternates: { canonical: "/security" },
}

/**
 * /security - public vulnerability disclosure policy.
 *
 * Static, standalone (same family as /status): server-rendered, no auth.
 * Follows RFC 9116 (security.txt) which lives at
 * /.well-known/security.txt.
 */

const SECTIONS: { id: string; title: string; body: React.ReactNode }[] = [
  {
    id: "scope",
    title: "Scope",
    body: (
      <ul className="space-y-2 text-slate-300">
        <li>· <span className="text-slate-100">https://academy.guardianx.cloud</span> and all its subpaths, including API endpoints</li>
        <li>· <span className="text-slate-100">https://www.guardianx.in</span> and all its subpaths</li>
        <li>· Any GuardianX Academy-owned subdomain ending in <span className="text-slate-100">guardianx.cloud</span> or <span className="text-slate-100">guardianx.in</span></li>
      </ul>
    ),
  },
  {
    id: "out-of-scope",
    title: "Out of scope",
    body: (
      <ul className="space-y-2 text-slate-300">
        <li>· Automated scanner noise (mass scans, generic banner grabs) with no demonstrated impact</li>
        <li>· Social engineering, phishing, or physical attacks against our staff or students</li>
        <li>· Denial-of-service, spam, or brute-force resource exhaustion</li>
        <li>· Reports from automated tools (Nessus, Nikto, generic LFI/XSS payloads) with no proof of exploitability</li>
        <li>· Self-XSS, CSRF logout, missing security headers rated informational, or cookie flags without demonstrated impact</li>
        <li>· Compromising your own student/admin account (test accounts you own) without crossing an authorization boundary</li>
      </ul>
    ),
  },
  {
    id: "how-to-report",
    title: "How to report",
    body: (
      <div className="space-y-3 text-slate-300">
        <p>
          Email <span className="font-medium text-cyan-300">academy@guardianx.in</span> with the subject
          starting <span className="text-slate-100">[SECURITY]</span>. Include:
        </p>
        <ul className="space-y-2">
          <li>· The affected URL(s) and the exact endpoint or parameter</li>
          <li>· Step-by-step reproduction (HTTP requests, payloads, screenshots)</li>
          <li>· The security impact you believe the issue has</li>
          <li>· Your name/handle and (optionally) a link you would like credited in our hall of fame</li>
        </ul>
        <p>Please do not include live credentials of other users, and stop as soon as you have demonstrated the issue.</p>
      </div>
    ),
  },
  {
    id: "safe-harbour",
    title: "Safe harbour",
    body: (
      <p className="text-slate-300">
        We will not pursue legal action against researchers who make a good-faith effort to comply with
        this policy during their research. We consider activities inconsistent with this policy (e.g.
        accessing data that is not yours, degrading service, spam) to be unauthorized. If you are unsure
        whether something is in scope, email us first — we would rather answer a question than chase an incident.
      </p>
    ),
  },
  {
    id: "response",
    title: "Our commitments",
    body: (
      <ul className="space-y-2 text-slate-300">
        <li>· Acknowledgement of your report within <span className="text-slate-100">72 hours</span></li>
        <li>· A triage verdict (accepted / out of scope / needs more info) within <span className="text-slate-100">7 days</span></li>
        <li>· A fix or mitigation plan communicated before public disclosure; we ask for <span className="text-slate-100">90 days</span> before you publish</li>
        <li>· Credit in our hall of fame below (unless you prefer to stay anonymous)</li>
      </ul>
    ),
  },
]

export default function SecurityPage() {
  return (
    <div className="min-h-screen bg-[#0B0F1A] px-4 py-10 text-slate-200">
      <div className="mx-auto max-w-3xl">
        <header className="mb-10">
          <div className="mb-3 text-xs font-semibold uppercase tracking-[0.25em] text-cyan-400">
            GuardianX Academy
          </div>
          <h1 className="text-3xl font-bold tracking-tight text-white sm:text-4xl">
            Responsible Disclosure &amp; Security Policy
          </h1>
          <p className="mt-3 max-w-2xl text-slate-400">
            We train cybersecurity professionals — we hold our own platform to the same standard.
            If you find a vulnerability in a GuardianX property, tell us and we will fix it.
          </p>
        </header>

        <nav className="mb-10 rounded-xl border border-slate-800 bg-slate-900/60 p-5">
          <h2 className="mb-3 text-xs font-semibold uppercase tracking-[0.2em] text-cyan-400">On this page</h2>
          <ul className="grid gap-2 text-sm sm:grid-cols-2">
            {SECTIONS.map((s) => (
              <li key={s.id}>
                <a href={`#${s.id}`} className="text-slate-300 underline-offset-4 hover:text-cyan-300 hover:underline">
                  {s.title}
                </a>
              </li>
            ))}
          </ul>
          <p className="mt-4 text-sm text-slate-400">
            Machine-readable version:{" "}
            <a
              href="/.well-known/security.txt"
              className="font-mono text-cyan-300 underline-offset-4 hover:underline"
            >
              /.well-known/security.txt
            </a>
          </p>
        </nav>

        <main className="space-y-10">
          {SECTIONS.map((s) => (
            <section key={s.id} id={s.id} className="scroll-mt-8 rounded-xl border border-slate-800 bg-slate-900/60 p-6">
              <h2 className="mb-4 text-lg font-semibold text-white">{s.title}</h2>
              <div className="text-sm leading-relaxed">{s.body}</div>
            </section>
          ))}

          <section id="hall-of-fame" className="scroll-mt-8 rounded-xl border border-slate-800 bg-slate-900/60 p-6">
            <h2 className="mb-4 text-lg font-semibold text-white">Hall of fame</h2>
            <p className="text-sm leading-relaxed text-slate-300">
              Researchers who responsibly disclosed issues to us are credited here with our thanks.
              <span className="mt-3 block rounded-lg border border-dashed border-slate-700 bg-slate-950/50 p-4 text-slate-400">
                No public disclosures credited yet — be the first:{" "}
                <span className="font-medium text-cyan-300">academy@guardianx.in</span>
              </span>
            </p>
          </section>
        </main>

        <footer className="mt-12 border-t border-slate-800 pt-6 text-sm text-slate-500">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <Link href="/" className="text-cyan-300 underline-offset-4 hover:underline">
              ← Back to GuardianX Academy
            </Link>
            <Link href="/status" className="text-slate-400 underline-offset-4 hover:text-cyan-300 hover:underline">
              Platform status
            </Link>
            <Link href="/verify" className="text-slate-400 underline-offset-4 hover:text-cyan-300 hover:underline">
              Verify a credential
            </Link>
          </div>
        </footer>
      </div>
    </div>
  )
}
