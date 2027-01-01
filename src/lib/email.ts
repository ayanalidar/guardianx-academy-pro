import nodemailer, { type Transporter } from "nodemailer"
import { getSettings } from "@/lib/settings"

/**
 * GuardianX email service - dual-transport transactional email.
 *
 * Transports, in order of preference:
 *
 *   1. Hostinger Mail API  - settings MAIL_API_TOKEN (+ optional
 *      MAIL_MAILBOX_RESOURCE_ID). Plain HTTPS POST to
 *      https://api.mail.hostinger.com - the most reliable option from
 *      serverless (Vercel) and needs no mailbox password. If the mailbox
 *      Resource ID is not set, it is auto-discovered from the token via
 *      GET /api/v1/me and cached. Docs: https://api.mail.hostinger.com
 *
 *   2. SMTP via nodemailer - settings SMTP_HOST/PORT/USER/PASSWORD.
 *      Classic fallback; also used as an automatic fallback when the
 *      Mail API attempt fails.
 *
 * Settings are read from the Platform Settings DB (admin-configurable)
 * first, falling back to env vars. If no transport is configured, emails
 * are silently skipped (a warning is logged).
 */

const MAIL_API_BASE = "https://api.mail.hostinger.com"

/**
 * Official social handles - rendered in every email footer.
 * Single source of truth for transactional/bulk email branding.
 */
export const EMAIL_SOCIAL_LINKS: { label: string; href: string }[] = [
  { label: "LinkedIn", href: "https://www.linkedin.com/company/guardianx-academy/" },
  { label: "YouTube", href: "https://www.youtube.com/@guardianx-academy" },
  { label: "Instagram", href: "https://www.instagram.com/guardianx.academy" },
  { label: "WhatsApp", href: "https://whatsapp.com/channel/0029VbBpCY98KMqcAkZuIJ1e" },
]

/**
 * Email-safe social-links row (table-based, text links - no images, so it
 * renders even when the client blocks remote content).
 *
 * theme "dark"  - for the dark branded shells (links violet #a78bfa)
 * theme "light" - for light backgrounds like the receipt (links deep purple #2e1065)
 */
export function emailSocialLinksHtml(theme: "dark" | "light" = "dark"): string {
  const linkColor = theme === "dark" ? "#a78bfa" : "#2e1065"
  const sepColor = theme === "dark" ? "#1f2937" : "#d8d2ee"
  const cells = EMAIL_SOCIAL_LINKS.map(
    (s, i) =>
      `<td style="padding: 0 10px;"><a href="${s.href}" target="_blank" rel="noopener noreferrer" style="color: ${linkColor}; font-size: 12px; font-weight: 600; text-decoration: none; letter-spacing: 0.04em;">${s.label}</a></td>` +
      (i < EMAIL_SOCIAL_LINKS.length - 1
        ? `<td style="color: ${sepColor}; font-size: 11px; padding: 0;">|</td>`
        : ""),
  ).join("")
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin: 18px auto 0; text-align: center;"><tr>${cells}</tr></table>`
}

/**
 * Branded shell for plain-text emails. sendEmailDetailed() routes every
 * body-only message through this so transactional mail (enrollments,
 * contact auto-replies, campaigns, reminders...) carries the GuardianX
 * brand header and the social-links footer instead of a bare <pre>.
 */
export function brandedTextEmailShell(body: string): string {
  // Body is plain text composed by the system/admins - escape it so angle
  // brackets etc. render literally instead of being parsed as HTML.
  const safe = body
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
  return `
<div style="font-family: -apple-system, BlinkMacSystemFont, sans-serif; max-width: 600px; margin: 0 auto; background: #0a0a0f; padding: 40px; border-radius: 12px;">
  <div style="text-align: center; margin-bottom: 28px;">
    <h1 style="color: #ffffff; font-size: 24px; margin: 0;">Guardian<span style="color: #a78bfa;">X</span> Academy</h1>
    <p style="color: #6b7280; font-size: 12px; letter-spacing: 0.2em; text-transform: uppercase; margin-top: 4px;">Secure · Learn · Defend</p>
  </div>
  <div style="color: #9ca3af; font-size: 14px; line-height: 1.7; white-space: pre-wrap;">${safe}</div>
  <hr style="border: none; border-top: 1px solid #1f2937; margin: 32px 0 20px;" />
  <p style="color: #4b5563; font-size: 11px; text-align: center; margin: 0 0 4px;">GuardianX Academy · Cyber Security Training in India · <a href="https://academy.guardianx.cloud" style="color: #6b7280; text-decoration: none;">academy.guardianx.cloud</a></p>
  ${emailSocialLinksHtml("dark")}
</div>
`
}

export interface EmailAttachment {
  /** File name shown in the mail client */
  filename: string
  /** Buffer or base64-encoded string */
  content: string | Buffer
  contentType?: string
  /** Content-ID for inline images - reference from HTML as <img src="cid:logo"> */
  cid?: string
}

interface EmailSettings {
  api: { token: string; mailboxResourceId: string } | null
  smtp: { host: string; port: number; user: string; pass: string } | null
  from: string
  admins: string
}

interface OutgoingMessage {
  to: string
  subject: string
  html: string
  text: string
  attachments?: EmailAttachment[]
}

export interface SendEmailResult {
  ok: boolean
  /** Which transport actually carried (or last-tried) the message */
  transport?: "mail-api" | "smtp"
  /** Transport-specific detail: mailbox resource id / smtp host */
  detail?: string
  /** Human-readable failure reason (last error when fallback was used) */
  error?: string
}

let _transporter: Transporter | null = null
let _cachedSettings: EmailSettings | null = null
let _settingsCheckedAt = 0
let _mailboxIdCache: { id: string; address: string; at: number } | null = null
const SETTINGS_CACHE_TTL = 5 * 60 * 1000 // 5 minutes

/** Fetch email transport settings from DB (via getSettings) → fall back to env vars */
async function getEmailSettings(): Promise<EmailSettings | null> {
  // Check cache
  if (_cachedSettings && Date.now() - _settingsCheckedAt < SETTINGS_CACHE_TTL) {
    return _cachedSettings
  }

  const s = await getSettings([
    "MAIL_API_TOKEN", "MAIL_MAILBOX_RESOURCE_ID",
    "SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASSWORD",
    "EMAIL_FROM", "EMAIL_TO_ADMINS",
  ])

  const apiToken = s.MAIL_API_TOKEN || process.env.MAIL_API_TOKEN || ""
  const apiMailbox = (s.MAIL_MAILBOX_RESOURCE_ID || process.env.MAIL_MAILBOX_RESOURCE_ID || "").trim()
  const host = s.SMTP_HOST || process.env.SMTP_HOST
  const port = parseInt(s.SMTP_PORT || process.env.SMTP_PORT || "465", 10)
  const user = s.SMTP_USER || process.env.SMTP_USER
  const pass = s.SMTP_PASSWORD || process.env.SMTP_PASSWORD
  const from = s.EMAIL_FROM || process.env.EMAIL_FROM || user || "noreply@guardianx.cloud"
  const admins = s.EMAIL_TO_ADMINS || process.env.EMAIL_TO_ADMINS || ""

  const api = apiToken ? { token: apiToken, mailboxResourceId: apiMailbox } : null
  const smtp = host && user && pass ? { host, port, user, pass } : null

  if (!api && !smtp) {
    _cachedSettings = null
    _settingsCheckedAt = Date.now()
    return null
  }

  _cachedSettings = { api, smtp, from, admins }
  _settingsCheckedAt = Date.now()
  return _cachedSettings
}

/** Clear the cached transporter + settings (called when admin updates settings) */
export function clearEmailCache() {
  _transporter = null
  _cachedSettings = null
  _settingsCheckedAt = 0
  _mailboxIdCache = null
}

async function getTransporter(smtp: { host: string; port: number; user: string; pass: string }): Promise<Transporter> {
  if (_transporter) return _transporter
  _transporter = nodemailer.createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.port === 465,
    auth: { user: smtp.user, pass: smtp.pass },
  })
  return _transporter
}

/** Extract the bare address out of "Name <addr>" or "addr" */
function extractAddress(from: string): string {
  const m = from.match(/<([^>]+)>/)
  return (m ? m[1] : from).trim()
}

/** Extract the display name out of "Name <addr>" ("" when absent) */
function extractDisplayName(from: string): string {
  const m = from.match(/^\s*"?([^"<]+?)"?\s*<[^>]+>\s*$/)
  return m ? m[1].trim() : ""
}

/**
 * Auto-discover which mailbox the API token can send from (GET /api/v1/me).
 * Prefers the mailbox matching the configured From address; falls back to
 * the first mailbox. Result is cached for SETTINGS_CACHE_TTL.
 */
async function resolveMailboxResourceId(token: string, preferAddress: string): Promise<{ id: string; address: string; error?: string }> {
  if (_mailboxIdCache && Date.now() - _mailboxIdCache.at < SETTINGS_CACHE_TTL) {
    return { id: _mailboxIdCache.id, address: _mailboxIdCache.address }
  }
  try {
    const res = await fetch(`${MAIL_API_BASE}/api/v1/me`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10_000),
    })
    if (!res.ok) {
      const body = await res.text().catch(() => "")
      return { id: "", address: "", error: `Mail API /me failed (${res.status}): ${body.slice(0, 200)}` }
    }
    const json = await res.json().catch(() => null)
    // The /me schema is loosely typed ("data: object") - parse defensively.
    const root = json?.data ?? json ?? {}
    const list: { resourceId?: string; address?: string }[] = Array.isArray(root?.mailboxes)
      ? root.mailboxes
      : Array.isArray(root?.account?.mailboxes)
        ? root.account.mailboxes
        : []
    const mailboxes = list
      .filter((m) => m?.resourceId)
      .map((m) => ({ id: String(m.resourceId), address: String(m.address || "") }))
    if (mailboxes.length === 0) {
      return { id: "", address: "", error: "Mail API /me returned no mailboxes - paste the mailbox Resource ID in Settings" }
    }
    const preferred =
      mailboxes.find((m) => preferAddress && m.address.toLowerCase() === preferAddress.toLowerCase()) || mailboxes[0]
    _mailboxIdCache = { id: preferred.id, address: preferred.address, at: Date.now() }
    return preferred
  } catch (e: any) {
    return { id: "", address: "", error: e?.message || "Mail API /me request failed" }
  }
}

/** Send via the Hostinger Mail API (POST /api/v1/mailboxes/{id}/send) */
async function sendViaMailApi(settings: EmailSettings, msg: OutgoingMessage): Promise<SendEmailResult> {
  const api = settings.api!
  if (!api.mailboxResourceId) {
    const discovered = await resolveMailboxResourceId(api.token, extractAddress(settings.from))
    if (!discovered.id) return { ok: false, transport: "mail-api", error: discovered.error }
    api.mailboxResourceId = discovered.id
  }

  const payload: Record<string, unknown> = {
    to: [msg.to],
    subject: msg.subject,
  }
  const displayName = extractDisplayName(settings.from)
  if (displayName) payload.displayName = displayName
  if (msg.html) payload.html = msg.html
  if (msg.text) payload.text = msg.text
  if (msg.attachments?.length) {
    payload.attachments = msg.attachments.map((a) => ({
      filename: a.filename,
      content: Buffer.isBuffer(a.content) ? a.content.toString("base64") : a.content,
      ...(a.contentType ? { contentType: a.contentType } : {}),
      ...(a.cid ? { cid: a.cid } : {}),
    }))
  }

  try {
    const res = await fetch(
      `${MAIL_API_BASE}/api/v1/mailboxes/${encodeURIComponent(api.mailboxResourceId)}/send`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${api.token}`, "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(15_000),
      },
    )
    if (!res.ok) {
      const body = await res.text().catch(() => "")
      return {
        ok: false,
        transport: "mail-api",
        detail: api.mailboxResourceId,
        error: `Mail API ${res.status}: ${body.slice(0, 300)}`,
      }
    }
    return { ok: true, transport: "mail-api", detail: api.mailboxResourceId }
  } catch (e: any) {
    return { ok: false, transport: "mail-api", detail: api.mailboxResourceId, error: e?.message || "Mail API request failed" }
  }
}

/** Send via classic SMTP (nodemailer) */
async function sendViaSmtp(settings: EmailSettings, msg: OutgoingMessage): Promise<SendEmailResult> {
  const smtp = settings.smtp!
  try {
    const t = await getTransporter(smtp)
    await t.sendMail({
      from: settings.from,
      to: msg.to,
      subject: msg.subject,
      html: msg.html,
      text: msg.text,
      attachments: msg.attachments?.map((a) => ({
        filename: a.filename,
        content: a.content,
        contentType: a.contentType,
        cid: a.cid,
        // nodemailer treats raw strings as utf8 - flag base64 strings explicitly
        ...(Buffer.isBuffer(a.content) ? {} : { encoding: "base64" as const }),
      })),
    })
    return { ok: true, transport: "smtp", detail: smtp.host }
  } catch (err: any) {
    return { ok: false, transport: "smtp", detail: smtp.host, error: err?.message || "SMTP send failed" }
  }
}

/** Check if email is configured (checks DB first, then env) */
export async function isEmailConfigured(): Promise<boolean> {
  const settings = await getEmailSettings()
  return !!settings && (!!settings.api || !!settings.smtp)
}

/**
 * Send an email with detailed transport reporting. Prefers the Hostinger
 * Mail API when MAIL_API_TOKEN is set; automatically falls back to SMTP on
 * API failure when SMTP credentials exist.
 */
export async function sendEmailDetailed({
  to, subject, html, text, body, attachments, type: _t, userId: _u,
}: {
  to: string; subject: string; html?: string; text?: string; body?: string
  attachments?: EmailAttachment[]; type?: string; userId?: string
}): Promise<SendEmailResult> {
  const settings = await getEmailSettings()
  if (!settings || (!settings.api && !settings.smtp)) {
    console.warn("[email] No transport configured (Mail API / SMTP) - skipping email to:", to)
    return { ok: false, error: "No email transport configured" }
  }

  const msg: OutgoingMessage = {
    to,
    // Header-injection defense: subjects can embed user input (contact form,
    // lead forms). Strip CR/LF so no transport can fold them into extra
    // headers, and cap the length. Transports MIME-encode, but belt + braces.
    subject: subject.replace(/[\r\n]+/g, " ").trim().slice(0, 300),
    html: html || (body ? brandedTextEmailShell(body) : ""),
    text: text || body || (html ? html.replace(/<[^>]*>/g, "") : ""),
    attachments,
  }

  if (settings.api) {
    const apiResult = await sendViaMailApi(settings, msg)
    if (apiResult.ok) return apiResult
    console.error("[email] Mail API send failed:", apiResult.error)
    if (!settings.smtp) return apiResult
    console.warn("[email] Falling back to SMTP")
    const smtpResult = await sendViaSmtp(settings, msg)
    return smtpResult.ok
      ? { ...smtpResult, error: apiResult.error }
      : { ok: false, error: `Mail API: ${apiResult.error} | SMTP: ${smtpResult.error}` }
  }

  return sendViaSmtp(settings, msg)
}

/** Send an email (boolean convenience wrapper around sendEmailDetailed) */
export async function sendEmail({
  to, subject, html, text, body, type: _t, userId: _u,
}: {
  to: string; subject: string; html?: string; text?: string; body?: string; type?: string; userId?: string
}): Promise<boolean> {
  const result = await sendEmailDetailed({ to, subject, html, text, body })
  return result.ok
}

/** Send a notification email to the admin team */
export async function notifyAdmins(subject: string, html: string): Promise<boolean> {
  const settings = await getEmailSettings()
  if (!settings?.admins) return false
  return sendEmail({ to: settings.admins, subject, html })
}

/**
 * Generate a magic-link email HTML template.
 */
export function magicLinkEmailTemplate(name: string, link: string): string {
  return `
<div style="font-family: -apple-system, BlinkMacSystemFont, sans-serif; max-width: 600px; margin: 0 auto; background: #0a0a0f; padding: 40px; border-radius: 12px;">
  <div style="text-align: center; margin-bottom: 32px;">
    <h1 style="color: #ffffff; font-size: 24px; margin: 0;">Guardian<span style="color: #a78bfa;">X</span> Academy</h1>
    <p style="color: #6b7280; font-size: 12px; letter-spacing: 0.2em; text-transform: uppercase; margin-top: 4px;">Secure · Learn · Defend</p>
  </div>
  <h2 style="color: #ffffff; font-size: 20px; margin-bottom: 16px;">Sign in to GuardianX</h2>
  <p style="color: #9ca3af; font-size: 14px; line-height: 1.6;">Hi ${name},</p>
  <p style="color: #9ca3af; font-size: 14px; line-height: 1.6;">Click the button below to sign in to your GuardianX Academy account. This link expires in 24 hours and can only be used once.</p>
  <div style="text-align: center; margin: 32px 0;">
    <a href="${link}" style="display: inline-block; background: linear-gradient(135deg, #7c3aed, #8b5cf6); color: #ffffff; font-size: 16px; font-weight: 600; padding: 14px 32px; border-radius: 8px; text-decoration: none;">Sign in to GuardianX</a>
  </div>
  <p style="color: #6b7280; font-size: 12px; line-height: 1.6;">If you didn't request this login link, you can safely ignore this email. Your account is safe.</p>
  <hr style="border: none; border-top: 1px solid #1f2937; margin: 32px 0;" />
  <p style="color: #4b5563; font-size: 11px; text-align: center; margin: 0 0 4px;">GuardianX Academy · Cyber Security Training in India · <a href="https://academy.guardianx.cloud" style="color: #6b7280; text-decoration: none;">academy.guardianx.cloud</a></p>
  ${emailSocialLinksHtml("dark")}
</div>
`
}

/**
 * Post-registration "confirm your email" template. The button is a real
 * one-click sign-in link (next-auth magic-link flow) - clicking it both
 * proves mailbox ownership and signs the user in, with no password.
 */
export function emailVerificationEmailTemplate(name: string, link: string): string {
  return `
<div style="font-family: -apple-system, BlinkMacSystemFont, sans-serif; max-width: 600px; margin: 0 auto; background: #0a0a0f; padding: 40px; border-radius: 12px;">
  <div style="text-align: center; margin-bottom: 32px;">
    <h1 style="color: #ffffff; font-size: 24px; margin: 0;">Guardian<span style="color: #a78bfa;">X</span> Academy</h1>
    <p style="color: #6b7280; font-size: 12px; letter-spacing: 0.2em; text-transform: uppercase; margin-top: 4px;">Secure · Learn · Defend</p>
  </div>
  <h2 style="color: #ffffff; font-size: 20px; margin-bottom: 16px;">Confirm your email address</h2>
  <p style="color: #9ca3af; font-size: 14px; line-height: 1.6;">Hi ${name},</p>
  <p style="color: #9ca3af; font-size: 14px; line-height: 1.6;">Welcome to GuardianX Academy! Tap the button below to confirm this email address and jump straight into your account - no password needed for this one-time link.</p>
  <div style="text-align: center; margin: 32px 0;">
    <a href="${link}" style="display: inline-block; background: linear-gradient(135deg, #7c3aed, #8b5cf6); color: #ffffff; font-size: 16px; font-weight: 600; padding: 14px 32px; border-radius: 8px; text-decoration: none;">Confirm my email &amp; sign in</a>
  </div>
  <p style="color: #6b7280; font-size: 12px; line-height: 1.6;">This link expires in 24 hours and can only be used once. After it expires you can still sign in normally with your email and password, or request a fresh one-time login link from the sign-in page.</p>
  <p style="color: #6b7280; font-size: 12px; line-height: 1.6;">Didn't create this account? You can safely ignore this email - nothing else will happen.</p>
  <hr style="border: none; border-top: 1px solid #1f2937; margin: 32px 0 20px;" />
  <p style="color: #4b5563; font-size: 11px; text-align: center; margin: 0 0 4px;">GuardianX Academy · Cyber Security Training in India · <a href="https://academy.guardianx.cloud" style="color: #6b7280; text-decoration: none;">academy.guardianx.cloud</a></p>
  ${emailSocialLinksHtml("dark")}
</div>
`
}

/**
 * Generate a lead notification email HTML template.
 */
export function leadNotificationEmailTemplate(type: string, fields: { label: string; value: string }[]): string {
  const rows = fields.map(f => `<tr><td style="color: #6b7280; font-size: 12px; padding: 4px 0; text-transform: uppercase; letter-spacing: 0.1em;">${f.label}</td><td style="color: #ffffff; font-size: 14px; padding: 4px 0 4px 16px;">${f.value}</td></tr>`).join("")
  return `
<div style="font-family: -apple-system, BlinkMacSystemFont, sans-serif; max-width: 600px; margin: 0 auto; background: #0a0a0f; padding: 40px; border-radius: 12px;">
  <div style="text-align: center; margin-bottom: 32px;">
    <h1 style="color: #ffffff; font-size: 24px; margin: 0;">Guardian<span style="color: #a78bfa;">X</span> Academy</h1>
  </div>
  <h2 style="color: #a78bfa; font-size: 18px; margin-bottom: 16px;">New ${type}</h2>
  <table style="width: 100%; border-collapse: collapse;">${rows}</table>
  <p style="color: #6b7280; font-size: 12px; margin-top: 24px;">View this lead in the admin panel at academy.guardianx.cloud</p>
</div>
`
}

export interface WeeklyDigestCourseRow {
  title: string
  orders: number
  revenue: number
}

export interface WeeklyDigestData {
  weekStart: string // human label, e.g. "15 Dec 2026"
  revenue: number
  revenuePrev: number
  orders: number
  ordersPrev: number
  newUsers: number
  newUsersPrev: number
  newLeads: number
  newLeadsPrev: number
  quizCerts: number
  abandoned: number
  /** International (PayPal/USD) orders, reported separately so the
   *  INR-labeled KPIs above stay truthful. Omitted when zero. */
  intl?: { revenue: number; revenuePrev: number; orders: number; ordersPrev: number }
  topCourses: WeeklyDigestCourseRow[]
}

function delta(cur: number, prev: number): { text: string; color: string } {
  if (prev === 0) return { text: cur > 0 ? "new" : "—", color: "#9ca3af" }
  const pct = Math.round(((cur - prev) / prev) * 100)
  if (pct === 0) return { text: "0%", color: "#9ca3af" }
  const up = pct > 0
  return { text: `${up ? "▲" : "▼"} ${Math.abs(pct)}%`, color: up ? "#34d399" : "#f87171" }
}

const inr = (n: number) => `₹${new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(Math.round(n))}`
const usd = (n: number) =>
  `$${new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n)}`

/**
 * Monday-morning owner digest: last week vs the week before, top courses,
 * pipeline adds. Plain summary email - no PII beyond aggregate counts.
 */
export function weeklyDigestEmailTemplate(d: WeeklyDigestData): string {
  const kpi = (
    label: string,
    value: string,
    cur: number,
    prev: number
  ) => {
    const dl = delta(cur, prev)
    return `<td style="width: 50%; padding: 8px;">
      <div style="background: #111827; border: 1px solid #1f2937; border-radius: 10px; padding: 16px;">
        <div style="color: #6b7280; font-size: 11px; text-transform: uppercase; letter-spacing: 0.15em;">${label}</div>
        <div style="color: #ffffff; font-size: 22px; font-weight: 700; margin-top: 6px;">${value}</div>
        <div style="color: ${dl.color}; font-size: 12px; margin-top: 4px;">vs last week: ${dl.text}</div>
      </div>
    </td>`
  }
  const courseRows = d.topCourses.length
    ? d.topCourses
        .map(
          (c, i) => `<tr>
            <td style="color: #9ca3af; font-size: 13px; padding: 8px 0; border-bottom: 1px solid #1f2937;">${i + 1}. ${c.title}</td>
            <td style="color: #ffffff; font-size: 13px; padding: 8px 0 8px 12px; border-bottom: 1px solid #1f2937; text-align: right;">${c.orders} order${c.orders === 1 ? "" : "s"}</td>
            <td style="color: #a78bfa; font-size: 13px; padding: 8px 0 8px 12px; border-bottom: 1px solid #1f2937; text-align: right; font-weight: 600;">${inr(c.revenue)}</td>
          </tr>`
        )
        .join("")
    : `<tr><td style="color: #6b7280; font-size: 13px; padding: 12px 0;">No paid course orders this week.</td></tr>`
  return `
<div style="font-family: -apple-system, BlinkMacSystemFont, sans-serif; max-width: 600px; margin: 0 auto; background: #0a0a0f; padding: 40px; border-radius: 12px;">
  <div style="text-align: center; margin-bottom: 32px;">
    <h1 style="color: #ffffff; font-size: 24px; margin: 0;">Guardian<span style="color: #a78bfa;">X</span> Academy</h1>
    <p style="color: #6b7280; font-size: 12px; letter-spacing: 0.2em; text-transform: uppercase; margin-top: 4px;">Weekly Revenue Digest</p>
  </div>
  <h2 style="color: #ffffff; font-size: 18px; margin-bottom: 4px;">Week of ${d.weekStart}</h2>
  <p style="color: #6b7280; font-size: 13px; margin-bottom: 24px;">Everything that happened on the platform in the last 7 days, compared with the week before.</p>
  <table style="width: 100%; border-collapse: separate; border-spacing: 4px;">
    <tr>
      ${kpi("Revenue (paid)", inr(d.revenue), d.revenue, d.revenuePrev)}
      ${kpi("Paid orders", String(d.orders), d.orders, d.ordersPrev)}
    </tr>
    <tr>
      ${kpi("New students", String(d.newUsers), d.newUsers, d.newUsersPrev)}
      ${kpi("New leads", String(d.newLeads), d.newLeads, d.newLeadsPrev)}
    </tr>
  </table>
  <div style="background: #111827; border: 1px solid #1f2937; border-radius: 10px; padding: 14px 16px; margin-top: 16px;">
    <div style="color: #6b7280; font-size: 11px; text-transform: uppercase; letter-spacing: 0.15em;">Also this week</div>
    <div style="color: #9ca3af; font-size: 13px; margin-top: 8px; line-height: 1.7;">
      · Quiz-certificate purchases: <span style="color: #ffffff;">${d.quizCerts}</span><br/>
      · Checkouts started but not completed: <span style="color: #f59e0b;">${d.abandoned}</span> <span style="color: #6b7280;">(recovery emails send automatically)</span>${d.intl ? `<br/>· International (PayPal) revenue, not in the figures above: <span style="color: #ffffff;">${usd(d.intl.revenue)}</span> this week vs ${usd(d.intl.revenuePrev)} last week (${d.intl.orders} order${d.intl.orders === 1 ? "" : "s"} vs ${d.intl.ordersPrev})` : ""}
    </div>
  </div>
  <h3 style="color: #a78bfa; font-size: 14px; text-transform: uppercase; letter-spacing: 0.15em; margin: 28px 0 8px;">Top courses by revenue</h3>
  <table style="width: 100%; border-collapse: collapse;">${courseRows}</table>
  <div style="text-align: center; margin: 32px 0 8px;">
    <a href="https://academy.guardianx.cloud/admin-dashboard" style="display: inline-block; background: linear-gradient(135deg, #7c3aed, #8b5cf6); color: #ffffff; font-size: 14px; font-weight: 600; padding: 12px 28px; border-radius: 8px; text-decoration: none;">Open the admin dashboard</a>
  </div>
  <hr style="border: none; border-top: 1px solid #1f2937; margin: 24px 0;" />
  <p style="color: #4b5563; font-size: 11px; text-align: center; margin: 0 0 4px;">You are receiving this because REVENUE_DIGEST_TO is set in Admin → Settings. Set REVENUE_DIGEST_ENABLED=false to stop these emails.</p>
  ${emailSocialLinksHtml("dark")}
</div>
`
}

/**
 * Generate a tamper-evident verification hash for a certificate.
 * Used by the certificate issuance + verification endpoints.
 *
 * SECURITY (hardened): now a keyed HMAC-SHA256 (was an unkeyed SHA-256 over
 * guessable fields, which anyone could forge). Re-exported from
 * @/lib/credentials so issuance and verification always share one
 * implementation. verifyVerificationHash() accepts legacy unkeyed hashes
 * for certificates issued before this change.
 */
export {
  generateVerificationHash,
  verifyVerificationHash,
  legacyVerificationHash,
  generateCredentialId,
  isPlausibleCredentialId,
  getSigningSecret,
} from "@/lib/credentials"
