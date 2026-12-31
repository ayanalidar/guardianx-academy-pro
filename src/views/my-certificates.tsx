"use client"

/**
 * MyCertificatesView - the student's credential wallet.
 *
 * One unified surface for EVERY verifiable credential GuardianX Academy
 * issues, sourced from /api/my-credentials:
 *   - course-completion certificates      (GX-…)
 *   - cybersecurity quiz certificates     (GX-QUIZ-…)
 *   - internship certificates             (GXI-…)
 *   - direct certificates                 (GXI-…, bootcamps/workshops)
 *   - internship offer letters            (GXI-OFF-…)
 *
 * Per row: public verify link, copyable credential ID, PDF download
 * (where the credential family supports one) and a LinkedIn "Add to
 * profile" deep-link that opens LinkedIn's certification form
 * pre-filled with the credential's real data. Offer letters are
 * intentionally NOT LinkedIn-linkable - an offer is not a certification.
 */

import * as React from "react"
import { useQuery } from "@tanstack/react-query"
import { motion } from "framer-motion"
import { api } from "@/lib/api"
import { useAppStore } from "@/store/app-store"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Award, Target, Briefcase, BadgeCheck, FileText, ShieldCheck, Clock,
  Copy, Check, ExternalLink, Download, Linkedin, Search, Lock, ChevronDown, ImageIcon,
} from "lucide-react"
import { toast } from "sonner"
import { cn } from "@/lib/utils"
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from "@/components/ui/dropdown-menu"
import {
  downloadCertificatePDF,
  downloadInternshipCertificatePDF,
  downloadDirectCertificatePDF,
  downloadQuizCertificatePDF,
} from "@/lib/certificate-pdf"

interface LinkedInPayload {
  name: string
  organizationName: string
  issueYear: number
  issueMonth: number
  certUrl: string
  certId: string
}

interface WalletRow {
  kind: "course" | "quiz" | "internship" | "direct" | "offer"
  id: string
  credentialId: string | null
  title: string
  subtitle?: string | null
  issuedAt: string | null
  status: string
  verifyUrl: string | null
  downloadable: boolean
  linkedin: LinkedInPayload | null
}

const KIND_META: Record<
  WalletRow["kind"],
  { label: string; icon: React.ElementType; tint: string }
> = {
  course: { label: "Course certificate", icon: Award, tint: "text-amber-300 bg-amber-500/10 border-amber-500/30" },
  quiz: { label: "Quiz certificate", icon: Target, tint: "text-violet-300 bg-violet-500/10 border-violet-500/30" },
  internship: { label: "Internship certificate", icon: Briefcase, tint: "text-sky-300 bg-sky-500/10 border-sky-500/30" },
  direct: { label: "Program certificate", icon: BadgeCheck, tint: "text-emerald-300 bg-emerald-500/10 border-emerald-500/30" },
  offer: { label: "Offer letter", icon: FileText, tint: "text-slate-300 bg-slate-500/10 border-slate-500/30" },
}

const FILTERS: { key: WalletRow["kind"] | "all"; label: string }[] = [
  { key: "all", label: "All" },
  { key: "course", label: "Course" },
  { key: "quiz", label: "Quiz" },
  { key: "internship", label: "Internship" },
  { key: "direct", label: "Programs" },
  { key: "offer", label: "Offers" },
]

function formatDate(iso: string | null): string {
  if (!iso) return "-"
  const d = new Date(iso)
  return isNaN(d.getTime())
    ? "-"
    : d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })
}

function StatusBadge({ status }: { status: string }) {
  const map: Record<string, { label: string; className: string }> = {
    valid: { label: "Valid", className: "border-emerald-500/40 text-emerald-300 bg-emerald-500/10" },
    revoked: { label: "Revoked", className: "border-red-500/40 text-red-300 bg-red-500/10" },
    ongoing: { label: "Ongoing", className: "border-amber-500/40 text-amber-300 bg-amber-500/10" },
    completed: { label: "Completed", className: "border-sky-500/40 text-sky-300 bg-sky-500/10" },
  }
  const m = map[status] ?? { label: status, className: "border-muted-foreground/40 text-muted-foreground bg-muted/10" }
  return (
    <Badge variant="outline" className={cn("text-[10px] font-mono", m.className)}>
      {m.label}
    </Badge>
  )
}

export function MyCertificatesView() {
  const { navigate } = useAppStore()
  const [filter, setFilter] = React.useState<(typeof FILTERS)[number]["key"]>("all")
  const [copied, setCopied] = React.useState<string | null>(null)

  const { data, isLoading, error } = useQuery<{ credentials: WalletRow[] }>({
    queryKey: ["my-credentials-wallet"],
    queryFn: () => api("/api/my-credentials"),
  })

  const all = data?.credentials ?? []
  const rows = filter === "all" ? all : all.filter((r) => r.kind === filter)

  function copyId(row: WalletRow) {
    if (!row.credentialId) return
    navigator.clipboard?.writeText(row.credentialId)
    setCopied(row.id)
    toast.success("Credential ID copied")
    setTimeout(() => setCopied(null), 2000)
  }

  /* LinkedIn "Add to profile" deep link - same no-API-key pattern as the
   * certificates page: opens LinkedIn's certification form pre-filled
   * with the credential's real name, issuer, issue date and public
   * verify URL. */
  function addToLinkedIn(row: WalletRow) {
    if (!row.linkedin) return
    const origin = typeof window !== "undefined"
      ? window.location.origin
      : "https://academy.guardianx.cloud"
    const p = row.linkedin
    const params = new URLSearchParams({
      startTask: "CERTIFICATION_NAME",
      name: p.name,
      organizationName: p.organizationName,
      issueYear: String(p.issueYear),
      issueMonth: String(p.issueMonth),
      certUrl: p.certUrl.replace("{origin}", origin),
      certId: p.certId,
    })
    window.open(
      `https://www.linkedin.com/profile/add?${params.toString()}`,
      "_blank",
      "noopener,noreferrer"
    )
  }

  type DocFormat = "pdf" | "png" | "jpeg"

  async function download(row: WalletRow, format: DocFormat = "pdf") {
    try {
      toast.info(format === "pdf" ? "Preparing certificate PDF..." : "Preparing certificate image...")
      const opts = { format }
      switch (row.kind) {
        case "course":
          await downloadCertificatePDF(row.id, opts)
          break
        case "quiz":
          if (row.credentialId) await downloadQuizCertificatePDF(row.credentialId, opts)
          break
        case "internship":
          if (row.credentialId) await downloadInternshipCertificatePDF(row.credentialId, opts)
          break
        case "direct":
          if (row.credentialId) await downloadDirectCertificatePDF(row.credentialId, opts)
          break
        default:
          return
      }
      toast.success(
        format === "pdf"
          ? "Certificate opened - choose \"Save as PDF\" to download"
          : `Certificate ${format.toUpperCase()} downloaded`
      )
    } catch (e) {
      console.error("[my-certificates] download failed:", e)
      toast.error("Download failed. Please try again.")
    }
  }

  return (
    <div className="relative min-h-screen">
      <div className="absolute inset-0 bg-mesh opacity-40 pointer-events-none" />
      <div className="absolute top-0 right-1/4 w-[420px] h-[380px] bg-emerald-500/5 blur-[120px] rounded-full pointer-events-none" />

      <div className="relative z-10 mx-auto max-w-5xl px-4 sm:px-6 lg:px-8 py-8 lg:py-12">
        {/* Header */}
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }}>
          <div className="flex items-center gap-3 mb-3">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 pulse-dot" />
            <span className="text-[10px] font-mono text-emerald-300/80 tracking-[0.3em]">
              CREDENTIAL WALLET
            </span>
          </div>
          <h1 className="text-[clamp(2rem,5vw,3.25rem)] font-bold leading-[1.02] tracking-[-0.03em] mb-3">
            My certificates
          </h1>
          <p className="text-muted-foreground max-w-2xl mb-8 text-sm lg:text-base leading-relaxed">
            Every credential you have earned at GuardianX Academy - course, quiz, internship and
            program certificates - verifiable by employers in one place.
          </p>
        </motion.div>

        {/* Filters */}
        <div className="flex flex-wrap gap-2 mb-6" role="tablist" aria-label="Filter credentials by type">
          {FILTERS.map((f) => (
            <button
              key={f.key}
              role="tab"
              aria-selected={filter === f.key}
              onClick={() => setFilter(f.key)}
              className={cn(
                "text-xs font-mono px-3 py-1.5 rounded-full border transition-colors",
                filter === f.key
                  ? "border-emerald-500/50 bg-emerald-500/10 text-emerald-300"
                  : "border-border text-muted-foreground hover:text-foreground hover:border-muted-foreground/50"
              )}
            >
              {f.label}
            </button>
          ))}
        </div>

        {/* Body */}
        {isLoading ? (
          <div className="space-y-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <Skeleton key={i} className="h-24 w-full rounded-xl" />
            ))}
          </div>
        ) : error ? (
          <div className="rounded-xl border border-red-500/30 bg-red-500/5 p-8 text-center">
            <Lock className="h-8 w-8 text-red-300 mx-auto mb-3" aria-hidden />
            <p className="text-sm text-muted-foreground">
              Could not load your credentials. Please refresh and try again.
            </p>
          </div>
        ) : rows.length === 0 ? (
          <div className="rounded-xl border border-border bg-muted/5 p-10 text-center">
            <ShieldCheck className="h-10 w-10 text-muted-foreground/50 mx-auto mb-4" aria-hidden />
            <h2 className="text-lg font-semibold mb-2">
              {filter === "all" ? "No credentials yet" : `No ${FILTERS.find((f) => f.key === filter)?.label.toLowerCase()} credentials yet`}
            </h2>
            <p className="text-sm text-muted-foreground max-w-md mx-auto mb-6">
              Complete a course, pass a cybersecurity quiz, or finish an internship program -
              every credential you earn lands here automatically.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <Button onClick={() => navigate({ name: "catalog" })} className="gap-2">
                <Award className="h-4 w-4" aria-hidden /> Browse courses
              </Button>
              <Button variant="outline" onClick={() => navigate({ name: "cyber-quiz" })} className="gap-2">
                <Target className="h-4 w-4" aria-hidden /> Take the quiz
              </Button>
            </div>
          </div>
        ) : (
          <ul className="space-y-3">
            {rows.map((row, i) => {
              const meta = KIND_META[row.kind]
              const Icon = meta.icon
              const pending = !row.credentialId
              return (
                <motion.li
                  key={row.id}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.25, delay: Math.min(i * 0.04, 0.3) }}
                  className="rounded-xl border border-border bg-card/60 backdrop-blur-sm p-4 sm:p-5 hover:border-muted-foreground/40 transition-colors"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center gap-4">
                    <div
                      className={cn(
                        "shrink-0 h-11 w-11 rounded-lg border flex items-center justify-center",
                        meta.tint
                      )}
                      aria-hidden
                    >
                      <Icon className="h-5 w-5" />
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 mb-1">
                        <span className="text-[10px] font-mono uppercase tracking-wider text-muted-foreground">
                          {meta.label}
                        </span>
                        <StatusBadge status={row.status} />
                      </div>
                      <h3 className="font-semibold leading-snug truncate">{row.title}</h3>
                      {row.subtitle && (
                        <p className="text-xs text-muted-foreground mt-0.5 truncate">{row.subtitle}</p>
                      )}
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-2 text-xs text-muted-foreground">
                        <span className="inline-flex items-center gap-1.5">
                          <Clock className="h-3 w-3" aria-hidden /> {formatDate(row.issuedAt)}
                        </span>
                        {row.credentialId && (
                          <button
                            onClick={() => copyId(row)}
                            className="inline-flex items-center gap-1.5 font-mono hover:text-foreground transition-colors"
                            title="Copy credential ID"
                          >
                            {row.credentialId}
                            {copied === row.id ? (
                              <Check className="h-3 w-3 text-emerald-400" aria-hidden />
                            ) : (
                              <Copy className="h-3 w-3" aria-hidden />
                            )}
                          </button>
                        )}
                      </div>
                      {pending && (
                        <p className="text-xs text-amber-300/90 mt-2">
                          Certificate not issued yet - it appears here the moment your program
                          administrator issues it.
                        </p>
                      )}
                      {row.status === "revoked" && (
                        <p className="text-xs text-red-300 mt-2">
                          This credential has been revoked by the issuer.
                        </p>
                      )}
                    </div>

                    <div className="shrink-0 flex flex-wrap items-center gap-2">
                      {row.verifyUrl && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="gap-1.5"
                          onClick={() => navigate({ name: "verify", credentialId: row.credentialId! })}
                        >
                          <ExternalLink className="h-3.5 w-3.5" aria-hidden /> Verify
                        </Button>
                      )}
                      {row.downloadable && (
                        <div className="flex items-stretch">
                          <Button size="sm" variant="outline" className="gap-1 rounded-r-none" onClick={() => download(row)}>
                            <Download className="h-3.5 w-3.5" aria-hidden /> PDF
                          </Button>
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button
                                size="sm" variant="outline"
                                className="rounded-l-none border-l-0 px-1"
                                title="Choose a download format (PDF / PNG / JPG)"
                              >
                                <ChevronDown className="h-3.5 w-3.5" aria-hidden />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem onSelect={() => download(row, "pdf")}>
                                <FileText /> PDF document
                              </DropdownMenuItem>
                              <DropdownMenuItem onSelect={() => download(row, "png")}>
                                <ImageIcon /> PNG image
                              </DropdownMenuItem>
                              <DropdownMenuItem onSelect={() => download(row, "jpeg")}>
                                <ImageIcon /> JPG image
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>
                      )}
                      {row.linkedin && (
                        <Button
                          size="sm"
                          className="gap-1.5 bg-[#0A66C2] hover:bg-[#0A66C2]/90 text-white"
                          onClick={() => addToLinkedIn(row)}
                          aria-label={"Add " + row.linkedin.name + " to your LinkedIn profile"}
                          title="Add to LinkedIn"
                        >
                          <Linkedin className="h-3.5 w-3.5" aria-hidden /> LinkedIn
                        </Button>
                      )}
                    </div>
                  </div>
                </motion.li>
              )
            })}
          </ul>
        )}

        {/* Footer note */}
        {!isLoading && all.length > 0 && (
          <p className="text-xs text-muted-foreground mt-8 flex items-center gap-2">
            <Search className="h-3.5 w-3.5" aria-hidden />
            Anyone can confirm these credentials at /verify - each ID resolves to a public,
            tamper-evident verification card.
          </p>
        )}
      </div>
    </div>
  )
}
