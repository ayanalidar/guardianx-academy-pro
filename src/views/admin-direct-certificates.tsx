"use client"

/**
 * AdminDirectCertsView - Admin → Direct Certificates.
 *
 * Issue verifiable certificates WITHOUT an internship enrollment:
 * the admin fills one form (student, program, grade, skills,
 * projects, dates) and presses "Issue certificate" - the record is
 * created WITH its GXI- certificateId + tamper-evident hash in that
 * single explicit action. The credential email (certificate ID +
 * verify link) goes out best-effort when an email is on the record.
 *
 * Every row offers BOTH documents the admin promised:
 *   - Certificate PDF  (same PHANTOM sheet as internship certificates)
 *   - Progress Report  (same report builder the verify page uses)
 * plus Edit (re-opens every content field - certificateId, hash and
 * issued date stay immutable, edits are audit-logged), Resend email,
 * the showPublicly verification gate (off = the id
 * answers "not found" publicly), revoke/restore (a revoked certificate
 * still verifies - honestly showing REVOKED), and delete.
 *
 * Data source: /api/admin/direct-certificates (+ /[id]).
 * Verification surface: /verify/<certificateId> - examType
 * "direct-certification" renders the internship-style card.
 */

import * as React from "react"
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query"
import { toast } from "sonner"
import { api } from "@/lib/api"
import { cn } from "@/lib/utils"
import { downloadDirectCertificatePDF, downloadVerifyReportPDF } from "@/lib/certificate-pdf"
import type { VerifyReportData } from "@/lib/certificate-pdf"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Switch } from "@/components/ui/switch"
import { Badge } from "@/components/ui/badge"
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from "@/components/ui/dropdown-menu"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Award, Plus, Loader2, Trash2, Copy, Search, Mail, Send, FileDown,
  Eye, EyeOff, Ban, RotateCcw, ShieldCheck, ScrollText, Upload, FileSpreadsheet, Pencil,
  ChevronDown, FileText, Image as ImageIcon,
} from "lucide-react"

// ============================================================
// Types
// ============================================================

type DirectCert = {
  id: string
  certificateId: string
  studentName: string
  studentEmail: string | null
  programTitle: string
  collegeName: string | null
  mentorName: string | null
  durationWeeks: number | null
  startDate: string | null
  endDate: string | null
  skills: string[]
  projects: { title: string; description: string }[]
  grade: string | null
  score: number | null
  remarks: string | null
  programDirector: string | null
  status: string // valid | revoked
  showPublicly: boolean
  certificateIssuedAt: string | null
  emailedAt: string | null
}

type IssueForm = {
  studentName: string
  studentEmail: string
  programTitle: string
  collegeName: string
  mentorName: string
  durationWeeks: string
  startDate: string
  endDate: string
  skills: string
  projectsDraft: string
  grade: string
  score: string
  remarks: string
  programDirector: string
  showPublicly: boolean
  sendEmail: boolean
}

const EMPTY_FORM: IssueForm = {
  studentName: "",
  studentEmail: "",
  programTitle: "",
  collegeName: "",
  mentorName: "",
  durationWeeks: "",
  startDate: "",
  endDate: "",
  skills: "",
  projectsDraft: "",
  grade: "",
  score: "",
  remarks: "",
  programDirector: "",
  showPublicly: true,
  sendEmail: true,
}

/** Edit dialog reuses the issue form minus the send-email switch (resending is a separate, explicit action), plus the issue date. */
type EditForm = Omit<IssueForm, "sendEmail"> & { certificateIssuedAt: string }

const EMPTY_EDIT_FORM: EditForm = {
  studentName: "",
  studentEmail: "",
  programTitle: "",
  collegeName: "",
  mentorName: "",
  durationWeeks: "",
  startDate: "",
  endDate: "",
  skills: "",
  projectsDraft: "",
  grade: "",
  score: "",
  remarks: "",
  programDirector: "",
  certificateIssuedAt: "",
  showPublicly: true,
}

const fmtDate = (iso: string | null) => {
  if (!iso) return "-"
  const d = new Date(iso)
  return isNaN(d.getTime()) ? "-" : d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })
}

/** Map a row onto the progress-report payload (same builder the verify page uses). */
function toReportData(r: DirectCert): VerifyReportData {
  return {
    // "direct" flavor: neutral wording ("the program") - never "internship",
    // never a forced "Direct Certification" label. The program title the
    // admin entered is the only printed name.
    kind: "direct",
    credentialId: r.certificateId,
    candidateName: r.studentName,
    grade: r.grade ?? null,
    score: r.score ?? null,
    issueDate: r.certificateIssuedAt,
    verifyUrl: `/verify/${r.certificateId}`,
    skills: r.skills ?? [],
    projects: (r.projects ?? []).map((p) => ({ title: p.title, description: p.description ?? "" })),
    program: {
      title: r.programTitle,
      role: r.programTitle,
      // No forced "Direct Certification" domain cell - only admin-entered facts.
      domain: null,
      company: "GuardianX Academy",
      collegeName: r.collegeName,
      durationWeeks: r.durationWeeks,
      startDate: r.startDate,
      endDate: r.endDate,
      mentorName: r.mentorName,
      programDirector: r.programDirector,
      completed: true,
    },
  }
}

// ============================================================
// View
// ============================================================

export function AdminDirectCertsView() {
  const qc = useQueryClient()
  const [search, setSearch] = React.useState("")
  const [issueOpen, setIssueOpen] = React.useState(false)
  const [form, setForm] = React.useState<IssueForm>(EMPTY_FORM)

  // --- Edit dialog state (PATCH /[id]; certificateId, hash and issued date are immutable) ---
  const [editOpen, setEditOpen] = React.useState(false)
  const [editTarget, setEditTarget] = React.useState<DirectCert | null>(null)
  const [editForm, setEditForm] = React.useState<EditForm>(EMPTY_EDIT_FORM)
  const [editResend, setEditResend] = React.useState(false)

  // --- CSV bulk upload state (validate -> preview -> commit) ---
  const [bulkOpen, setBulkOpen] = React.useState(false)
  const [bulkCsv, setBulkCsv] = React.useState("")
  const [bulkSendEmail, setBulkSendEmail] = React.useState(true)
  const [bulkPreview, setBulkPreview] = React.useState<{
    verdicts: { rowNumber: number; ok: boolean; error?: string; summary?: { studentName: string; studentEmail: string | null; programTitle: string; showPublicly: boolean; certificateIssuedAt: string } }[]
    validCount: number
    failedCount: number
  } | null>(null)
  const [bulkResult, setBulkResult] = React.useState<{
    created: number
    emailFailed: number
    results: { rowNumber: number; ok: boolean; certificateId?: string; email?: { ok: boolean; error?: string; skipped?: string }; error?: string }[]
  } | null>(null)

  const bulkFileRef = React.useRef<HTMLInputElement>(null)

  const list = useQuery({
    queryKey: ["admin-direct-certs"],
    queryFn: async () => (await api<{ certificates: DirectCert[] }>("/api/admin/direct-certificates")).certificates,
  })

  const invalidate = () => qc.invalidateQueries({ queryKey: ["admin-direct-certs"] })

  const issue = useMutation({
    mutationFn: async (f: IssueForm) =>
      api<{ ok: boolean; certificate: DirectCert; email: { ok: boolean; error?: string; skipped?: string } }>(
        "/api/admin/direct-certificates",
        { method: "POST", body: JSON.stringify(f) }
      ),
    onSuccess: (res) => {
      invalidate()
      setIssueOpen(false)
      setForm(EMPTY_FORM)
      const c = res.certificate
      if (res.email?.ok) {
        toast.success(`Certificate issued: ${c.certificateId} - emailed to ${c.studentEmail}`)
      } else if (res.email?.skipped === "no-email") {
        toast.success(`Certificate issued: ${c.certificateId} (no email on record - add one to send)`)
      } else if (res.email?.skipped === "not-requested") {
        toast.success(`Certificate issued: ${c.certificateId} (email sending was off)`)
      } else {
        toast.success(`Certificate issued: ${c.certificateId}`, {
          description: res.email?.error ? `Email failed: ${res.email.error}` : undefined,
        })
      }
    },
    onError: (e: any) => toast.error(e?.message ?? "Failed to issue the certificate"),
  })

  const patch = useMutation({
    mutationFn: async ({ id, data }: { id: string; data: Record<string, unknown> }) =>
      api<{ ok: boolean }>(`/api/admin/direct-certificates/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
    onSuccess: invalidate,
    onError: (e: any) => toast.error(e?.message ?? "Update failed"),
  })

  const saveEdit = useMutation({
    mutationFn: async ({ id, data }: { id: string; resend?: boolean; data: Record<string, unknown> }) =>
      api<{ ok: boolean; certificate: DirectCert }>(`/api/admin/direct-certificates/${id}`, {
        method: "PATCH",
        body: JSON.stringify(data),
      }),
    onSuccess: async (res, vars) => {
      invalidate()
      if (vars.resend) {
        // Chained AFTER the edit on purpose: the endpoint early-returns on
        // resendEmail:true, so edits + resend can never ride one request.
        try {
          const mail = await api<{ ok: boolean; email?: { ok?: boolean; error?: string; skipped?: string } }>(
            `/api/admin/direct-certificates/${vars.id}`,
            { method: "PATCH", body: JSON.stringify({ resendEmail: true }) }
          )
          if (mail.email?.ok) toast.success(`Certificate updated - credential re-emailed to ${res.certificate.studentEmail}`)
          else toast.success("Certificate updated", { description: mail.email?.error ?? "Could not send the credential email - use Resend email on the row." })
        } catch {
          toast.success("Certificate updated", { description: "Could not send the credential email - use Resend email on the row." })
        }
      } else {
        toast.success(`Certificate updated: ${res.certificate.certificateId}`)
      }
      setEditOpen(false)
      setEditTarget(null)
    },
    onError: (e: any) => toast.error(e?.message ?? "Update failed"),
  })

  const remove = useMutation({
    mutationFn: async (id: string) =>
      api<{ ok: boolean }>(`/api/admin/direct-certificates/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      invalidate()
      toast.success("Certificate record deleted")
    },
    onError: (e: any) => toast.error(e?.message ?? "Delete failed"),
  })

  // --- CSV bulk upload mutations ---
  const bulkValidate = useMutation({
    mutationFn: async (csv: string) =>
      api<{
        ok: boolean
        verdicts: { rowNumber: number; ok: boolean; error?: string; summary?: { studentName: string; studentEmail: string | null; programTitle: string; showPublicly: boolean; certificateIssuedAt: string } }[]
        validCount: number
        failedCount: number
      }>("/api/admin/direct-certificates/bulk", {
        method: "POST",
        body: JSON.stringify({ mode: "validate", csv }),
      }),
    onSuccess: (res) => {
      setBulkPreview(res)
      setBulkResult(null)
      if (res.validCount === 0) toast.error("No valid rows found - fix the CSV and validate again")
      else toast.success(`${res.validCount} valid row${res.validCount === 1 ? "" : "s"} ready${res.failedCount ? `, ${res.failedCount} will be skipped` : ""}`)
    },
    onError: (e: any) => toast.error(e?.message ?? "Validation failed"),
  })

  const bulkCommit = useMutation({
    mutationFn: async (csv: string) =>
      api<{
        ok: boolean
        created: number
        emailFailed: number
        results: { rowNumber: number; ok: boolean; certificateId?: string; email?: { ok: boolean; error?: string; skipped?: string }; error?: string }[]
      }>("/api/admin/direct-certificates/bulk", {
        method: "POST",
        body: JSON.stringify({ mode: "commit", csv, sendEmail: bulkSendEmail }),
      }),
    onSuccess: (res) => {
      setBulkResult(res)
      invalidate()
      toast.success(`${res.created} certificate${res.created === 1 ? "" : "s"} issued${res.emailFailed ? ` - ${res.emailFailed} email${res.emailFailed === 1 ? "" : "s"} failed` : ""}`)
    },
    onError: (e: any) => toast.error(e?.message ?? "Bulk issuance failed"),
  })

  function onBulkFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    if (file.size > 1_000_000) {
      toast.error("File exceeds 1 MB - split the upload")
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      setBulkCsv(String(reader.result ?? ""))
      setBulkPreview(null)
      setBulkResult(null)
    }
    reader.readAsText(file)
  }

  function resetBulk() {
    setBulkCsv("")
    setBulkPreview(null)
    setBulkResult(null)
    setBulkSendEmail(true)
    if (bulkFileRef.current) bulkFileRef.current.value = ""
  }

  /** Hydrate the edit dialog from the row (ISO dates -> yyyy-mm-dd for <input type="date">). */
  function openEdit(r: DirectCert) {
    setEditTarget(r)
    setEditForm({
      studentName: r.studentName ?? "",
      studentEmail: r.studentEmail ?? "",
      programTitle: r.programTitle ?? "",
      collegeName: r.collegeName ?? "",
      mentorName: r.mentorName ?? "",
      durationWeeks: r.durationWeeks != null ? String(r.durationWeeks) : "",
      startDate: r.startDate ? r.startDate.slice(0, 10) : "",
      endDate: r.endDate ? r.endDate.slice(0, 10) : "",
      skills: (r.skills ?? []).join(", "),
      projectsDraft: (r.projects ?? [])
        .map((p) => [p.title, p.description].filter(Boolean).join(" | "))
        .join("\n"),
      grade: r.grade ?? "",
      score: r.score != null ? String(r.score) : "",
      remarks: r.remarks ?? "",
      programDirector: r.programDirector ?? "",
      certificateIssuedAt: r.certificateIssuedAt ? r.certificateIssuedAt.slice(0, 10) : "",
      showPublicly: r.showPublicly,
    })
    setEditResend(false)
    setEditOpen(true)
  }

  function submitEdit() {
    if (!editTarget) return
    const lines = editForm.projectsDraft
      .split("\n").map((l) => l.trim()).filter(Boolean)
      .map((l) => {
        const [title, ...rest] = l.split("|")
        return { title: (title ?? "").trim(), description: rest.join("|").trim() }
      })
      .filter((p) => p.title)
    saveEdit.mutate({
      id: editTarget.id,
      resend: editResend,
      data: { ...editForm, projects: lines } as Record<string, unknown>,
    })
  }

  const rows = React.useMemo(() => {
    const all = list.data ?? []
    const q = search.trim().toLowerCase()
    if (!q) return all
    return all.filter(
      (r) =>
        r.studentName?.toLowerCase().includes(q) ||
        r.certificateId?.toLowerCase().includes(q) ||
        r.programTitle?.toLowerCase().includes(q) ||
        r.collegeName?.toLowerCase().includes(q)
    )
  }, [list.data, search])

  const busy = issue.isPending

  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-8">
        {/* ── Header ── */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-6">
          <div>
            <h1 className="text-2xl font-bold flex items-center gap-2">
              <Award className="h-6 w-6 text-amber-300" /> Direct Certificates
            </h1>
            <p className="text-sm text-muted-foreground mt-1">
              Issue verifiable certificates + progress reports without an internship enrollment.
              Every certificate verifies at <span className="font-mono">/verify/&lt;id&gt;</span>.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => { resetBulk(); setBulkOpen(true) }} variant="outline" className="gap-2" disabled={busy}>
              <Upload className="h-4 w-4" /> Bulk upload (CSV)
            </Button>
            <Button onClick={() => setIssueOpen(true)} className="gap-2" disabled={busy}>
              <Plus className="h-4 w-4" /> Issue certificate
            </Button>
          </div>
        </div>

        {/* ── Search ── */}
        <div className="relative mb-4 max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search student, certificate ID, program, college..."
            className="pl-9"
          />
        </div>

        {/* ── List ── */}
        {list.isLoading ? (
          <div className="flex items-center justify-center py-24 text-muted-foreground">
            <Loader2 className="h-6 w-6 animate-spin mr-2" /> Loading certificates...
          </div>
        ) : rows.length === 0 ? (
          <div className="text-center py-24 border border-dashed border-border/60 rounded-xl">
            <Award className="h-10 w-10 mx-auto text-muted-foreground/40 mb-3" />
            <p className="text-muted-foreground">
              {search ? "No certificates match your search." : "No direct certificates issued yet."}
            </p>
            {!search && (
              <Button variant="outline" className="mt-4 gap-2" onClick={() => setIssueOpen(true)}>
                <Plus className="h-4 w-4" /> Issue the first certificate
              </Button>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            {rows.map((r) => (
              <div
                key={r.id}
                className={cn(
                  "rounded-xl border border-border/60 bg-card/40 p-4",
                  r.status === "revoked" && "opacity-70 border-rose-500/30"
                )}
              >
                <div className="flex flex-col lg:flex-row lg:items-center gap-4">
                  {/* identity */}
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold">{r.studentName}</span>
                      {r.status === "revoked" ? (
                        <Badge variant="outline" className="border-rose-500/40 text-rose-300 bg-rose-500/10">REVOKED</Badge>
                      ) : r.showPublicly ? (
                        <Badge variant="outline" className="border-emerald-500/40 text-emerald-300 bg-emerald-500/10">
                          <ShieldCheck className="h-3 w-3 mr-1" /> Verifiable
                        </Badge>
                      ) : (
                        <Badge variant="outline" className="border-amber-500/40 text-amber-300 bg-amber-500/10">Hidden</Badge>
                      )}
                      {r.studentEmail && (
                        <span className="text-xs text-muted-foreground flex items-center gap-1">
                          <Mail className="h-3 w-3" /> {r.studentEmail}
                          {r.emailedAt && <span className="text-emerald-400/80"> · emailed {fmtDate(r.emailedAt)}</span>}
                        </span>
                      )}
                    </div>
                    <div className="text-sm text-muted-foreground mt-1 truncate">
                      {r.programTitle}
                      {r.collegeName ? ` · ${r.collegeName}` : ""}
                      {r.durationWeeks ? ` · ${r.durationWeeks} weeks` : ""}
                      {r.grade ? ` · Grade: ${r.grade}` : ""}
                    </div>
                    <div className="text-xs text-muted-foreground/80 mt-1 flex items-center gap-1.5 flex-wrap">
                      <span className="font-mono text-violet-300">{r.certificateId}</span>
                      <button
                        className="text-muted-foreground hover:text-foreground"
                        title="Copy certificate ID"
                        onClick={() => {
                          navigator.clipboard?.writeText(r.certificateId)
                          toast.success("Certificate ID copied")
                        }}
                      >
                        <Copy className="h-3 w-3" />
                      </button>
                      <span>· issued {fmtDate(r.certificateIssuedAt)}</span>
                    </div>
                  </div>

                  {/* actions */}
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <div className="flex items-stretch">
                      <Button
                        size="sm" variant="outline" className="gap-1.5 rounded-r-none"
                        onClick={() => downloadDirectCertificatePDF(r.certificateId)}
                        title="Download the certificate PDF (PHANTOM theme)"
                      >
                        <Award className="h-3 w-3" /> Certificate
                      </Button>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            size="sm" variant="outline"
                            className="rounded-l-none border-l-0 px-1.5"
                            title="Choose a download format (PDF / PNG / JPG)"
                          >
                            <ChevronDown className="h-3 w-3" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onSelect={() => downloadDirectCertificatePDF(r.certificateId, { format: "pdf" })}>
                            <FileText /> PDF document
                          </DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => downloadDirectCertificatePDF(r.certificateId, { format: "png" })}>
                            <ImageIcon /> PNG image
                          </DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => downloadDirectCertificatePDF(r.certificateId, { format: "jpeg" })}>
                            <ImageIcon /> JPG image
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                    <div className="flex items-stretch">
                      <Button
                        size="sm" variant="outline" className="gap-1.5 rounded-r-none"
                        onClick={async () => {
                          toast.info("Preparing report PDF...")
                          await downloadVerifyReportPDF(toReportData(r))
                          toast.success("Report opened - use Save as PDF in the print dialog.")
                        }}
                        title="Download the progress report PDF"
                      >
                        <FileDown className="h-3 w-3" /> Report
                      </Button>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            size="sm" variant="outline"
                            className="rounded-l-none border-l-0 px-1.5"
                            title="Choose a download format (PDF / PNG / JPG)"
                          >
                            <ChevronDown className="h-3 w-3" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem
                            onSelect={async () => {
                              toast.info("Preparing report PDF...")
                              await downloadVerifyReportPDF(toReportData(r), { format: "pdf" })
                              toast.success("Report opened - use Save as PDF in the print dialog.")
                            }}
                          >
                            <FileText /> PDF document
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onSelect={async () => {
                              toast.info("Preparing report image...")
                              await downloadVerifyReportPDF(toReportData(r), { format: "png" })
                              toast.success("Report PNG downloaded")
                            }}
                          >
                            <ImageIcon /> PNG image
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onSelect={async () => {
                              toast.info("Preparing report image...")
                              await downloadVerifyReportPDF(toReportData(r), { format: "jpeg" })
                              toast.success("Report JPG downloaded")
                            }}
                          >
                            <ImageIcon /> JPG image
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                    <Button
                      size="sm" variant="outline" className="gap-1.5"
                      onClick={() => openEdit(r)}
                      title="Edit the certificate content (name, program, dates, skills...)"
                    >
                      <Pencil className="h-3 w-3" /> Edit
                    </Button>
                    {r.studentEmail && (
                      <Button
                        size="sm" variant="outline" className="gap-1.5"
                        onClick={() =>
                          patch.mutate(
                            { id: r.id, data: { resendEmail: true } },
                            { onSuccess: () => toast.success("Credential email sent") }
                          )
                        }
                        title="Resend the credential email (certificate ID + verify link)"
                      >
                        <Send className="h-3 w-3" /> Resend email
                      </Button>
                    )}
                    <Button
                      size="sm" variant="ghost"
                      onClick={() =>
                        patch.mutate(
                          { id: r.id, data: { showPublicly: !r.showPublicly } },
                          { onSuccess: () => toast.success(r.showPublicly ? "Certificate hidden - it no longer verifies publicly" : "Certificate is publicly verifiable again") }
                        )
                      }
                      title={r.showPublicly ? "Hide from public verification" : "Make publicly verifiable"}
                    >
                      {r.showPublicly ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
                    </Button>
                    <Button
                      size="sm" variant="ghost"
                      onClick={() =>
                        patch.mutate(
                          { id: r.id, data: { status: r.status === "revoked" ? "valid" : "revoked" } },
                          { onSuccess: () => toast.success(r.status === "revoked" ? "Certificate restored" : "Certificate revoked - it now verifies as REVOKED") }
                        )
                      }
                      title={r.status === "revoked" ? "Restore the certificate" : "Revoke the certificate"}
                    >
                      {r.status === "revoked" ? <RotateCcw className="h-4 w-4 text-emerald-300" /> : <Ban className="h-4 w-4 text-rose-300" />}
                    </Button>
                    <Button
                      size="sm" variant="ghost"
                      onClick={() => {
                        if (confirm(`Delete the certificate for ${r.studentName} (${r.certificateId})? This cannot be undone.`)) {
                          remove.mutate(r.id)
                        }
                      }}
                      title="Delete the record"
                    >
                      <Trash2 className="h-4 w-4 text-rose-300" />
                    </Button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* ── Issue dialog ── */}
      <Dialog open={issueOpen} onOpenChange={setIssueOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Award className="h-5 w-5 text-amber-300" /> Issue a direct certificate
            </DialogTitle>
          </DialogHeader>
          <p className="text-xs text-muted-foreground -mt-1">
            Pressing <span className="text-foreground font-medium">Issue certificate</span> mints the certificate ID +
            tamper-evident hash immediately - the credential becomes verifiable at{" "}
            <span className="font-mono">/verify/&lt;id&gt;</span> the moment this is saved.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="text-sm space-y-1">
              <span className="text-muted-foreground">Student name *</span>
              <Input
                value={form.studentName}
                onChange={(e) => setForm({ ...form, studentName: e.target.value })}
                placeholder="e.g. ANANYA SHARMA"
              />
            </label>
            <label className="text-sm space-y-1">
              <span className="text-muted-foreground">Student email</span>
              <Input
                type="email"
                value={form.studentEmail}
                onChange={(e) => setForm({ ...form, studentEmail: e.target.value })}
                placeholder="student@example.com"
              />
            </label>
            <label className="text-sm space-y-1 sm:col-span-2">
              <span className="text-muted-foreground">Program title *</span>
              <Input
                value={form.programTitle}
                onChange={(e) => setForm({ ...form, programTitle: e.target.value })}
                placeholder="e.g. VAPT Bootcamp / Cyber Security Workshop"
              />
            </label>
            <label className="text-sm space-y-1">
              <span className="text-muted-foreground">College / institution</span>
              <Input
                value={form.collegeName}
                onChange={(e) => setForm({ ...form, collegeName: e.target.value })}
                placeholder="optional"
              />
            </label>
            <label className="text-sm space-y-1">
              <span className="text-muted-foreground">Mentor</span>
              <Input
                value={form.mentorName}
                onChange={(e) => setForm({ ...form, mentorName: e.target.value })}
                placeholder="optional"
              />
            </label>
            <label className="text-sm space-y-1">
              <span className="text-muted-foreground">Duration (weeks)</span>
              <Input
                type="number" min={1} max={104}
                value={form.durationWeeks}
                onChange={(e) => setForm({ ...form, durationWeeks: e.target.value })}
                placeholder="e.g. 4"
              />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="text-sm space-y-1">
                <span className="text-muted-foreground">Start date</span>
                <Input
                  type="date"
                  value={form.startDate}
                  onChange={(e) => setForm({ ...form, startDate: e.target.value })}
                />
              </label>
              <label className="text-sm space-y-1">
                <span className="text-muted-foreground">End date</span>
                <Input
                  type="date"
                  value={form.endDate}
                  onChange={(e) => setForm({ ...form, endDate: e.target.value })}
                />
              </label>
            </div>
            <label className="text-sm space-y-1">
              <span className="text-muted-foreground">Grade</span>
              <Input
                value={form.grade}
                onChange={(e) => setForm({ ...form, grade: e.target.value })}
                placeholder="e.g. Outstanding / A+ (optional)"
              />
            </label>
            <label className="text-sm space-y-1">
              <span className="text-muted-foreground">Score (0-100)</span>
              <Input
                type="number" min={0} max={100}
                value={form.score}
                onChange={(e) => setForm({ ...form, score: e.target.value })}
                placeholder="optional"
              />
            </label>
            <label className="text-sm space-y-1 sm:col-span-2">
              <span className="text-muted-foreground">Skills (comma-separated)</span>
              <Input
                value={form.skills}
                onChange={(e) => setForm({ ...form, skills: e.target.value })}
                placeholder="Network Scanning, Web VAPT, Report Writing"
              />
            </label>
            <label className="text-sm space-y-1 sm:col-span-2">
              <span className="text-muted-foreground">Projects delivered (one per line: Title | short description)</span>
              <Textarea
                rows={3}
                value={form.projectsDraft}
                onChange={(e) => setForm({ ...form, projectsDraft: e.target.value })}
                placeholder={"Recon Lab Report | full recon of the practice range\nWeb App Pentest | OWASP top-10 assessment"}
                className="font-mono text-xs"
              />
            </label>
            <label className="text-sm space-y-1 sm:col-span-2">
              <span className="text-muted-foreground">Remarks (shown on the verify card)</span>
              <Input
                value={form.remarks}
                onChange={(e) => setForm({ ...form, remarks: e.target.value })}
                placeholder="optional one-liner"
              />
            </label>
            <label className="text-sm space-y-1">
              <span className="text-muted-foreground">Program Director (signature)</span>
              <Input
                value={form.programDirector}
                onChange={(e) => setForm({ ...form, programDirector: e.target.value })}
                placeholder="default: GuardianX Academy"
              />
            </label>
            <div className="flex items-end gap-6 pb-1">
              <label className="flex items-center gap-2 text-sm">
                <Switch
                  checked={form.showPublicly}
                  onCheckedChange={(v) => setForm({ ...form, showPublicly: v })}
                />
                <span className="text-muted-foreground">Publicly verifiable</span>
              </label>
              <label className="flex items-center gap-2 text-sm">
                <Switch
                  checked={form.sendEmail}
                  onCheckedChange={(v) => setForm({ ...form, sendEmail: v })}
                />
                <span className="text-muted-foreground">Email the student</span>
              </label>
            </div>
          </div>
          <div className="flex justify-end gap-2 mt-2">
            <Button variant="outline" onClick={() => setIssueOpen(false)} disabled={busy}>Cancel</Button>
            <Button
              className="gap-2"
              disabled={busy || !form.studentName.trim() || !form.programTitle.trim()}
              onClick={() => {
                const lines = form.projectsDraft
                  .split("\n").map((l) => l.trim()).filter(Boolean)
                  .map((l) => {
                    const [title, ...rest] = l.split("|")
                    return { title: (title ?? "").trim(), description: rest.join("|").trim() }
                  })
                  .filter((p) => p.title)
                issue.mutate({ ...form, projects: lines.length ? lines : [] } as any)
              }}
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ScrollText className="h-4 w-4" />}
              Issue certificate
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* ── Edit dialog (PATCH /[id] - certificateId, hash and issued date immutable) ── */}
      <Dialog open={editOpen} onOpenChange={(o) => { setEditOpen(o); if (!o) setEditTarget(null) }}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 flex-wrap">
              <Pencil className="h-5 w-5 text-amber-300" /> Edit certificate
              {editTarget && (
                <span className="font-mono text-xs text-violet-300 font-normal">{editTarget.certificateId}</span>
              )}
            </DialogTitle>
          </DialogHeader>
          <p className="text-xs text-muted-foreground -mt-1">
            The certificate ID <span className="text-foreground font-medium">never changes</span>. The issue date is
            editable - the tamper-evident hash re-binds automatically so the credential stays verifiable at the same{" "}
            <span className="font-mono">/verify/&lt;id&gt;</span> link. Every edit is audit-logged.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="text-sm space-y-1">
              <span className="text-muted-foreground">Student name *</span>
              <Input
                value={editForm.studentName}
                onChange={(e) => setEditForm({ ...editForm, studentName: e.target.value })}
                placeholder="e.g. ANANYA SHARMA"
              />
            </label>
            <label className="text-sm space-y-1">
              <span className="text-muted-foreground">Student email</span>
              <Input
                type="email"
                value={editForm.studentEmail}
                onChange={(e) => setEditForm({ ...editForm, studentEmail: e.target.value })}
                placeholder="student@example.com"
              />
            </label>
            <label className="text-sm space-y-1 sm:col-span-2">
              <span className="text-muted-foreground">Program title *</span>
              <Input
                value={editForm.programTitle}
                onChange={(e) => setEditForm({ ...editForm, programTitle: e.target.value })}
                placeholder="e.g. VAPT Bootcamp / Cyber Security Workshop"
              />
            </label>
            <label className="text-sm space-y-1">
              <span className="text-muted-foreground">College / institution</span>
              <Input
                value={editForm.collegeName}
                onChange={(e) => setEditForm({ ...editForm, collegeName: e.target.value })}
                placeholder="optional"
              />
            </label>
            <label className="text-sm space-y-1">
              <span className="text-muted-foreground">Mentor</span>
              <Input
                value={editForm.mentorName}
                onChange={(e) => setEditForm({ ...editForm, mentorName: e.target.value })}
                placeholder="optional"
              />
            </label>
            <label className="text-sm space-y-1">
              <span className="text-muted-foreground">Duration (weeks)</span>
              <Input
                type="number" min={1} max={104}
                value={editForm.durationWeeks}
                onChange={(e) => setEditForm({ ...editForm, durationWeeks: e.target.value })}
                placeholder="e.g. 4"
              />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="text-sm space-y-1">
                <span className="text-muted-foreground">Start date</span>
                <Input
                  type="date"
                  value={editForm.startDate}
                  onChange={(e) => setEditForm({ ...editForm, startDate: e.target.value })}
                />
              </label>
              <label className="text-sm space-y-1">
                <span className="text-muted-foreground">End date</span>
                <Input
                  type="date"
                  value={editForm.endDate}
                  onChange={(e) => setEditForm({ ...editForm, endDate: e.target.value })}
                />
              </label>
            </div>
            <label className="text-sm space-y-1">
              <span className="text-muted-foreground">Grade</span>
              <Input
                value={editForm.grade}
                onChange={(e) => setEditForm({ ...editForm, grade: e.target.value })}
                placeholder="e.g. Outstanding / A+ (optional)"
              />
            </label>
            <label className="text-sm space-y-1">
              <span className="text-muted-foreground">Score (0-100)</span>
              <Input
                type="number" min={0} max={100}
                value={editForm.score}
                onChange={(e) => setEditForm({ ...editForm, score: e.target.value })}
                placeholder="optional"
              />
            </label>
            <label className="text-sm space-y-1 sm:col-span-2">
              <span className="text-muted-foreground">Skills (comma-separated)</span>
              <Input
                value={editForm.skills}
                onChange={(e) => setEditForm({ ...editForm, skills: e.target.value })}
                placeholder="Network Scanning, Web VAPT, Report Writing"
              />
            </label>
            <label className="text-sm space-y-1 sm:col-span-2">
              <span className="text-muted-foreground">Projects delivered (one per line: Title | short description)</span>
              <Textarea
                rows={3}
                value={editForm.projectsDraft}
                onChange={(e) => setEditForm({ ...editForm, projectsDraft: e.target.value })}
                placeholder={"Recon Lab Report | full recon of the practice range\nWeb App Pentest | OWASP top-10 assessment"}
                className="font-mono text-xs"
              />
            </label>
            <label className="text-sm space-y-1 sm:col-span-2">
              <span className="text-muted-foreground">Remarks (shown on the verify card)</span>
              <Input
                value={editForm.remarks}
                onChange={(e) => setEditForm({ ...editForm, remarks: e.target.value })}
                placeholder="optional one-liner"
              />
            </label>
            <label className="text-sm space-y-1">
              <span className="text-muted-foreground">Issue date</span>
              <Input
                type="date"
                value={editForm.certificateIssuedAt}
                onChange={(e) => setEditForm({ ...editForm, certificateIssuedAt: e.target.value })}
              />
            </label>
            <label className="text-sm space-y-1">
              <span className="text-muted-foreground">Program Director (signature)</span>
              <Input
                value={editForm.programDirector}
                onChange={(e) => setEditForm({ ...editForm, programDirector: e.target.value })}
                placeholder="default: GuardianX Academy"
              />
            </label>
            <div className="flex items-end gap-6 pb-1">
              <label className="flex items-center gap-2 text-sm">
                <Switch
                  checked={editForm.showPublicly}
                  onCheckedChange={(v) => setEditForm({ ...editForm, showPublicly: v })}
                />
                <span className="text-muted-foreground">Publicly verifiable</span>
              </label>
              <label className="flex items-center gap-2 text-sm">
                <Switch
                  checked={editResend}
                  onCheckedChange={setEditResend}
                />
                <span className="text-muted-foreground">Email the update</span>
              </label>
            </div>
          </div>
          <div className="flex justify-end gap-2 mt-2">
            <Button variant="outline" onClick={() => { setEditOpen(false); setEditTarget(null) }} disabled={saveEdit.isPending}>
              Cancel
            </Button>
            <Button
              className="gap-2"
              disabled={saveEdit.isPending || !editForm.studentName.trim() || !editForm.programTitle.trim()}
              onClick={submitEdit}
            >
              {saveEdit.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Pencil className="h-4 w-4" />}
              Save changes
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* ── CSV bulk upload dialog (validate -> preview -> commit) ── */}
      <Dialog open={bulkOpen} onOpenChange={setBulkOpen}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Upload className="h-5 w-5 text-amber-300" /> Bulk issue certificates (CSV)
            </DialogTitle>
          </DialogHeader>

          <p className="text-xs text-muted-foreground leading-relaxed">
            Required columns: <span className="font-mono">studentName, programTitle</span>. Optional:{" "}
            <span className="font-mono">studentEmail, collegeName, mentorName, durationWeeks, startDate, endDate,
            certificateIssuedAt, grade, score, remarks, programDirector, showPublicly</span>. Skills are
            pipe-separated (<span className="font-mono">VAPT|Burp Suite</span>); projects are semicolon-separated{" "}
            <span className="font-mono">Title :: Description</span> entries. Validate first - only valid rows
            are issued.
          </p>

          <div className="flex flex-wrap items-center gap-3">
            <Button variant="outline" size="sm" className="gap-2" onClick={() => bulkFileRef.current?.click()}>
              <FileSpreadsheet className="h-4 w-4" /> Choose CSV file
            </Button>
            <input
              ref={bulkFileRef}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={onBulkFile}
              aria-label="CSV file to bulk issue certificates"
            />
            <span className="text-xs text-muted-foreground">or paste below</span>
          </div>

          <Textarea
            value={bulkCsv}
            onChange={(e) => { setBulkCsv(e.target.value); setBulkPreview(null); setBulkResult(null) }}
            placeholder={"studentName,programTitle,studentEmail,skills\nAarav Sharma,VAPT Bootcamp,aarav@example.com,VAPT|Burp Suite\nDiya Patel,IAM & PAM Workshop,diya@example.com,IAM"}
            className="font-mono text-xs min-h-[140px]"
            spellCheck={false}
          />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Switch checked={bulkSendEmail} onCheckedChange={setBulkSendEmail} id="bulk-send-email" />
              <label htmlFor="bulk-send-email" className="text-xs text-muted-foreground cursor-pointer">
                Email credentials to students (when an email is present)
              </label>
            </div>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={!bulkCsv.trim() || bulkValidate.isPending || bulkCommit.isPending}
                onClick={() => bulkValidate.mutate(bulkCsv)}
              >
                {bulkValidate.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
                Validate
              </Button>
              <Button
                size="sm"
                disabled={!bulkPreview || bulkPreview.validCount === 0 || bulkCommit.isPending}
                onClick={() => bulkCommit.mutate(bulkCsv)}
              >
                {bulkCommit.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Award className="h-4 w-4" />}
                {bulkPreview ? `Issue ${bulkPreview.validCount} certificate${bulkPreview.validCount === 1 ? "" : "s"}` : "Issue certificates"}
              </Button>
            </div>
          </div>

          {/* Preview table */}
          {bulkPreview && !bulkResult && (
            <div className="rounded-lg border border-border/60 overflow-hidden">
              <div className="px-3 py-2 text-xs font-medium bg-muted/40 border-b border-border/60">
                Preview: {bulkPreview.validCount} valid, {bulkPreview.failedCount} will be skipped
              </div>
              <div className="max-h-64 overflow-y-auto divide-y divide-border/40">
                {bulkPreview.verdicts.filter((v) => v.rowNumber > 1).map((v) => (
                  <div key={v.rowNumber} className="flex items-start gap-3 px-3 py-2 text-xs">
                    <span className="font-mono text-muted-foreground w-10 shrink-0">#{v.rowNumber}</span>
                    {v.ok ? (
                      <>
                        <Badge variant="outline" className="border-emerald-500/40 text-emerald-300 bg-emerald-500/10 shrink-0">OK</Badge>
                        <div className="min-w-0">
                          <div className="font-medium truncate">{v.summary?.studentName} - {v.summary?.programTitle}</div>
                          <div className="text-muted-foreground truncate">
                            {v.summary?.studentEmail ?? "no email"} · {v.summary?.showPublicly ? "public" : "gated"}
                          </div>
                        </div>
                      </>
                    ) : (
                      <>
                        <Badge variant="outline" className="border-rose-500/40 text-rose-300 bg-rose-500/10 shrink-0">SKIP</Badge>
                        <div className="text-rose-300/90 min-w-0">{v.error}</div>
                      </>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Commit results */}
          {bulkResult && (
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3">
              <div className="text-sm font-medium mb-2">
                Issued {bulkResult.created} certificate{bulkResult.created === 1 ? "" : "s"}
                {bulkResult.emailFailed ? ` - ${bulkResult.emailFailed} credential email${bulkResult.emailFailed === 1 ? "" : "s"} failed (use Resend on each row)` : ""}
              </div>
              <div className="max-h-48 overflow-y-auto space-y-1">
                {bulkResult.results.map((r) => (
                  <div key={r.rowNumber} className="flex items-center gap-2 text-xs">
                    <span className="font-mono text-muted-foreground w-10 shrink-0">#{r.rowNumber}</span>
                    {r.ok ? (
                      <span className="font-mono text-emerald-300">{r.certificateId}{r.email?.ok ? " - emailed" : r.email?.skipped === "no-email" ? " - no email on record" : ""}</span>
                    ) : (
                      <span className="text-rose-300">{r.error}</span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
