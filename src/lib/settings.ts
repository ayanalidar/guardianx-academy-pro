import { db } from "@/lib/db"

/**
 * Platform Settings - admin-configurable values stored in the DB.
 *
 * The admin enters Razorpay keys, SMTP settings, CRM webhook token, etc.
 * via the Platform Settings admin page. This helper reads from the DB
 * first, falls back to env vars if not found.
 *
 * In-memory cache: 5 minutes - avoids hitting the DB on every request.
 */

const CACHE_TTL = 5 * 60 * 1000 // 5 minutes
const _cache = new Map<string, { value: string | null; expiresAt: number }>()

/**
 * Get a single setting value by key.
 * Checks DB first → falls back to process.env → returns null.
 */
export async function getSetting(key: string): Promise<string | null> {
  // Check cache
  const cached = _cache.get(key)
  if (cached && Date.now() < cached.expiresAt) {
    return cached.value
  }

  try {
    const row = await db.platformSetting.findUnique({
      where: { key },
      select: { value: true },
    })
    const value = row?.value || process.env[key] || null

    // Cache the result
    _cache.set(key, { value, expiresAt: Date.now() + CACHE_TTL })
    return value
  } catch {
    // DB not available - fall back to env var
    return process.env[key] || null
  }
}

/**
 * Get multiple settings at once (reduces DB round trips).
 */
export async function getSettings(keys: string[]): Promise<Record<string, string | null>> {
  const result: Record<string, string | null> = {}
  const uncached: string[] = []

  // Check cache first
  for (const key of keys) {
    const cached = _cache.get(key)
    if (cached && Date.now() < cached.expiresAt) {
      result[key] = cached.value
    } else {
      uncached.push(key)
    }
  }

  if (uncached.length === 0) return result

  // Fetch uncached from DB
  try {
    const rows = await db.platformSetting.findMany({
      where: { key: { in: uncached } },
      select: { key: true, value: true },
    })
    const dbMap = new Map(rows.map((r) => [r.key, r.value]))

    for (const key of uncached) {
      const value = dbMap.get(key) || process.env[key] || null
      result[key] = value
      _cache.set(key, { value, expiresAt: Date.now() + CACHE_TTL })
    }
  } catch {
    // DB not available - fall back to env vars
    for (const key of uncached) {
      result[key] = process.env[key] || null
      _cache.set(key, { value: process.env[key] || null, expiresAt: Date.now() + CACHE_TTL })
    }
  }

  return result
}

/**
 * Check if a setting is configured (non-empty).
 */
export async function isSettingConfigured(key: string): Promise<boolean> {
  const v = await getSetting(key)
  return !!v && v.trim().length > 0
}

/**
 * Clear the in-memory cache (called when a setting is updated).
 */
export function clearSettingsCache(): void {
  _cache.clear()
}

/**
 * All known setting keys + their metadata (for the admin UI).
 */
export const SETTING_DEFINITIONS = [
  // Payment (Razorpay)
  { key: "RAZORPAY_KEY_ID", label: "Razorpay Key ID", category: "payment", isSecret: false, placeholder: "rzp_live_xxxxxxxxxxxx", description: "From razorpay.com → API Keys" },
  { key: "RAZORPAY_KEY_SECRET", label: "Razorpay Key Secret", category: "payment", isSecret: true, placeholder: "••••••••••••••••", description: "From razorpay.com → API Keys" },

  // Payment (PayPal - international clients)
  { key: "PAYPAL_CLIENT_ID", label: "PayPal Client ID", category: "payment", isSecret: false, placeholder: "AXxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx", description: "From developer.paypal.com → Apps & Credentials → Live (or Sandbox) → REST API credentials" },
  { key: "PAYPAL_CLIENT_SECRET", label: "PayPal Client Secret", category: "payment", isSecret: true, placeholder: "••••••••••••••••", description: "Paired with the Client ID from developer.paypal.com" },
  { key: "PAYPAL_ENV", label: "PayPal Environment", category: "payment", isSecret: false, placeholder: "live", description: "live or sandbox. Sandbox uses the test credentials and never charges real money" },
  { key: "PAYPAL_FX_RATE", label: "INR per 1 USD (PayPal FX rate)", category: "payment", isSecret: false, placeholder: "87", description: "Courses are priced in INR. International clients pay in USD converted at this rate (e.g. 87 means ₹4,350 becomes $50)" },

  // EMI / Installment plans (all values editable here - no redeploy needed)
  { key: "EMI_ENABLED", label: "EMI Plans Enabled", category: "payment", isSecret: false, placeholder: "true", description: "Show Pay in 2 / Pay in 3 installment options at checkout. Defaults to true when unset" },
  { key: "EMI_MIN_AMOUNT", label: "EMI Minimum Course Amount (₹)", category: "payment", isSecret: false, placeholder: "1000", description: "Installment options are hidden for courses whose final price is below this amount. Default 1000" },
  { key: "EMI_PLAN_2_SPLIT", label: "Pay in 2 - split %", category: "payment", isSecret: false, placeholder: "50,50", description: "Comma-separated percentages for the 2-installment plan. Defaults to 50,50" },
  { key: "EMI_PLAN_3_SPLIT", label: "Pay in 3 - split %", category: "payment", isSecret: false, placeholder: "40,30,30", description: "Comma-separated percentages for the 3-installment plan. Defaults to 40,30,30" },
  { key: "EMI_DUE_GAP_DAYS", label: "Days Between Installments", category: "payment", isSecret: false, placeholder: "30", description: "Each installment becomes due this many days after purchase. Default 30" },
  { key: "EMI_REMINDERS_ENABLED", label: "EMI Email Reminders", category: "payment", isSecret: false, placeholder: "true", description: "Daily cron emails students 3 days and 1 day before each installment is due, and 3 days after it becomes overdue. Default true" },

  // Receipts & tax (printed on payment receipts - email, receipt page and PDF)
  { key: "RECEIPT_COMPANY_NAME", label: "Receipt - Company Name", category: "payment", isSecret: false, placeholder: "GuardianX Academy", description: "Legal/trading name printed on receipts. Default GuardianX Academy" },
  { key: "RECEIPT_GSTIN", label: "Receipt - GSTIN", category: "payment", isSecret: false, placeholder: "01ABCDE1234F2Z5", description: "GSTIN printed on receipts. When set, a GST-included tax line is shown at the rate below; leave empty to omit tax lines" },
  { key: "RECEIPT_TAX_RATE", label: "Receipt - Tax Rate %", category: "payment", isSecret: false, placeholder: "18", description: "Rate used for the 'tax included' line on receipts (prices are tax-inclusive). Default 18" },
  { key: "RECEIPT_ADDRESS", label: "Receipt - Registered Address", category: "payment", isSecret: false, placeholder: "Nooripora, Baramulla, Kashmir 193401", description: "Address block printed on receipts" },
  { key: "RECEIPT_SUPPORT_EMAIL", label: "Receipt - Support Email", category: "payment", isSecret: false, placeholder: "academy@guardianx.in", description: "Contact email printed on receipts for billing queries" },
  { key: "RECEIPT_FOOTER_NOTE", label: "Receipt - Footer Note", category: "payment", isSecret: false, placeholder: "This is an electronically generated receipt...", description: "Small print at the bottom of every receipt" },

  // Upcoming events (rendered in the 'Upcoming at GuardianX' block of every
  // payment confirmation email - admin-managed, leave title empty to skip)
  { key: "EVENT_1_TITLE", label: "Event 1 - Title", category: "events", isSecret: false, placeholder: "Free Live Webinar: Ethical Hacking 101", description: "Shown in the 'Upcoming at GuardianX' section of payment confirmation emails. Leave empty to skip this event" },
  { key: "EVENT_1_DATE", label: "Event 1 - Date / Time", category: "events", isSecret: false, placeholder: "Sat, Oct 5 - 7:00 PM IST", description: "Free-text date shown under the event title" },
  { key: "EVENT_1_LINK", label: "Event 1 - Link (optional)", category: "events", isSecret: false, placeholder: "https://academy.guardianx.cloud/...", description: "Optional URL - a 'Details' link is added when it starts with http(s)://" },
  { key: "EVENT_2_TITLE", label: "Event 2 - Title", category: "events", isSecret: false, placeholder: "New Batch: CEH v13 Prep - starts Nov 1", description: "Second upcoming event. Leave empty to skip" },
  { key: "EVENT_2_DATE", label: "Event 2 - Date / Time", category: "events", isSecret: false, placeholder: "Nov 1, 2026", description: "Free-text date shown under the event title" },
  { key: "EVENT_2_LINK", label: "Event 2 - Link (optional)", category: "events", isSecret: false, placeholder: "https://academy.guardianx.cloud/...", description: "Optional URL - a 'Details' link is added when it starts with http(s)://" },
  { key: "EVENT_3_TITLE", label: "Event 3 - Title", category: "events", isSecret: false, placeholder: "Capture The Flag - Autumn Edition", description: "Third upcoming event. Leave empty to skip" },
  { key: "EVENT_3_DATE", label: "Event 3 - Date / Time", category: "events", isSecret: false, placeholder: "Nov 15 - 16 (online)", description: "Free-text date shown under the event title" },
  { key: "EVENT_3_LINK", label: "Event 3 - Link (optional)", category: "events", isSecret: false, placeholder: "https://academy.guardianx.cloud/...", description: "Optional URL - a 'Details' link is added when it starts with http(s)://" },

  // Email (Hostinger Mail API - preferred, then SMTP fallback)
  { key: "MAIL_API_TOKEN", label: "Hostinger Mail API Token", category: "email", isSecret: true, placeholder: "paste your API token", description: "hPanel → API access → API token (Mail API). Preferred transport - plain HTTPS, no mailbox password. The mailbox Resource ID is auto-discovered from this token" },
  { key: "MAIL_MAILBOX_RESOURCE_ID", label: "Mailbox Resource ID (optional)", category: "email", isSecret: false, placeholder: "AC1a2b3c4d5e6f7g", description: "Leave empty to auto-discover. Only set if your token manages several mailboxes (hPanel → API access, or GET api.mail.hostinger.com/api/v1/me)" },
  { key: "SMTP_HOST", label: "SMTP Host (fallback)", category: "email", isSecret: false, placeholder: "smtp.hostinger.com", description: "Optional fallback used only when the Mail API fails. Hostinger hPanel → Emails → SMTP config" },
  { key: "SMTP_PORT", label: "SMTP Port", category: "email", isSecret: false, placeholder: "465", description: "465 (SSL) or 587 (STARTTLS)" },
  { key: "SMTP_USER", label: "Sender Email", category: "email", isSecret: false, placeholder: "noreply@academy.guardianx.cloud", description: "The mailbox to send from" },
  { key: "SMTP_PASSWORD", label: "Sender Password", category: "email", isSecret: true, placeholder: "••••••••••", description: "The mailbox password" },
  { key: "EMAIL_FROM", label: "From Display", category: "email", isSecret: false, placeholder: "GuardianX Academy <noreply@academy.guardianx.cloud>", description: "How the sender name appears" },
  { key: "EMAIL_TO_ADMINS", label: "Admin Notification Emails", category: "email", isSecret: false, placeholder: "admin@academy.guardianx.cloud", description: "Where lead notifications are sent (comma-separated)" },

  // CRM Webhook
  { key: "CRM_WEBHOOK_SECRET", label: "CRM Webhook Token", category: "crm", isSecret: true, placeholder: "••••••••••••••••", description: "Token the Google Apps Scripts use (rotate it if it ever leaks)" },

  // Error Tracking (Sentry)
  { key: "SENTRY_DSN", label: "Sentry DSN", category: "tracking", isSecret: false, placeholder: "https://xxx@sentry.io/xxx", description: "From sentry.io → project settings" },

  // Google OAuth
  { key: "GOOGLE_CLIENT_ID", label: "Google Client ID", category: "auth", isSecret: false, placeholder: "xxx.apps.googleusercontent.com", description: "From Google Cloud Console → APIs & Services → Credentials (OAuth 2.0 Client ID)" },
  { key: "GOOGLE_CLIENT_SECRET", label: "Google Client Secret", category: "auth", isSecret: true, placeholder: "••••••••••", description: "From Google Cloud Console → Credentials. The callback URL shown in the panel above must be registered as an Authorized redirect URI." },

  // GitHub OAuth ("Sign in with GitHub" - optional, provider registers only when both keys are set)
  { key: "GITHUB_CLIENT_ID", label: "GitHub Client ID", category: "auth", isSecret: false, placeholder: "Iv1.xxxxxxxxxxxxxxxx", description: "From github.com → Settings → Developer settings → OAuth Apps → New OAuth App. Callback URL: https://academy.guardianx.cloud/api/auth/callback/github" },
  { key: "GITHUB_CLIENT_SECRET", label: "GitHub Client Secret", category: "auth", isSecret: true, placeholder: "••••••••••••••••", description: "From the same GitHub OAuth App page (generate a client secret)" },

  // Weekly revenue digest (Monday 09:00 IST cron)
  { key: "REVENUE_DIGEST_TO", label: "Weekly Revenue Digest - Send To", category: "email", isSecret: false, placeholder: "owner@guardianx.in", description: "Email address that receives the Monday 9 AM revenue digest. Leave empty to disable the digest entirely" },
  { key: "REVENUE_DIGEST_ENABLED", label: "Weekly Revenue Digest - Enabled", category: "email", isSecret: false, placeholder: "true", description: "Set false to pause the digest without clearing the recipient. Default true" },

  // Site-wide announcement banner (top of every public page)
  { key: "ANNOUNCEMENT_ENABLED", label: "Banner - Enabled", category: "site", isSecret: false, placeholder: "false", description: "Set true to show the announcement banner site-wide. Default false" },
  { key: "ANNOUNCEMENT_MESSAGE", label: "Banner - Message", category: "site", isSecret: false, placeholder: "New Year batch enrolment is open — seats limited", description: "One line shown in the banner on every public page" },
  { key: "ANNOUNCEMENT_VARIANT", label: "Banner - Style", category: "site", isSecret: false, placeholder: "info", description: "info (violet) | success (green) | warning (amber). Default info" },
  { key: "ANNOUNCEMENT_LINK", label: "Banner - Link URL (optional)", category: "site", isSecret: false, placeholder: "https://academy.guardianx.cloud/batches", description: "Optional URL the banner's button opens. Internal paths like /batches work too" },
  { key: "ANNOUNCEMENT_LINK_LABEL", label: "Banner - Link Label (optional)", category: "site", isSecret: false, placeholder: "View batches", description: "Button text for the banner link. Shown only when a link URL is set" },
]

export type SettingCategory = "payment" | "email" | "crm" | "tracking" | "auth" | "events" | "site"

export const CATEGORY_META: Record<SettingCategory, { label: string; icon: string; color: string; note?: string }> = {
  payment: { label: "Payments (Razorpay + PayPal)", icon: "💳", color: "text-emerald-300" },
  email: { label: "Email (Hostinger Mail API / SMTP)", icon: "📧", color: "text-cyan-300", note: "Preferred: paste the Mail API token - it works alone (mailbox auto-discovered). SMTP fields are optional fallback. Use Test to send a real email" },
  crm: { label: "CRM Webhook", icon: "🔗", color: "text-violet-300" },
  tracking: { label: "Error Tracking (Sentry)", icon: "🔴", color: "text-rose-300", note: "Requires redeploy to activate (Sentry loads at server start)" },
  auth: { label: "OAuth (Google + GitHub)", icon: "🔵", color: "text-blue-300", note: "No redeploy needed. The callback URL shown in Admin → Settings → OAuth must be registered as an Authorized redirect URI in Google Cloud Console (Google) or in the GitHub OAuth App settings (GitHub: /api/auth/callback/github). Each provider activates only when its Client ID + Secret are both set" },
  events: { label: "Upcoming Events (receipt emails)", icon: "📅", color: "text-amber-300", note: "Optional - shown in the 'Upcoming at GuardianX' block of every payment confirmation email. Fill events 1/2/3; leave a title empty to skip that event. Changes apply to the next email immediately" },
  site: { label: "Announcement Banner", icon: "📣", color: "text-fuchsia-300", note: "Optional banner shown at the top of every public page. Set Enabled=true, write a one-line message, save - it appears within a minute. Visitors can dismiss it; changing the message re-shows it to everyone" },
}

/* ============================================================
 * Auto-seed gate for sample-data bootstraps
 *
 * The bootstraps (internships / placements / live feed) used to
 * auto-seed clearly-marked sample rows "whenever the table was
 * empty" - which meant deleting every sample row resurrected the
 * whole sample dataset on the next request. These flags make the
 * auto-seed a ONE-TIME opportunity per environment: once the flag
 * row exists, the bootstrap never seeds again, so admin deletions
 * stick permanently. (Explicit admin seed actions are separate.)
 *
 * Read directly (NOT through getSetting's 5-min cache) so the
 * deleted-then-stays-deleted behavior is honoured immediately.
 * These keys are deliberately NOT in SETTING_DEFINITIONS, so the
 * Platform Settings admin UI never shows them.
 * ============================================================ */

/** Auto-seed flags use this key prefix. */
export const AUTO_SEED_FLAG_PREFIX = "seed.auto."

/** Returns true when the one-time auto-seed opportunity is already consumed. */
export async function isAutoSeedConsumed(module: string): Promise<boolean> {
  try {
    const row = await db.platformSetting.findUnique({
      where: { key: `${AUTO_SEED_FLAG_PREFIX}${module}` },
      select: { key: true },
    })
    return !!row
  } catch {
    // If the settings table itself is unavailable, err on the side of
    // not re-seeding (avoids resurrection loops during DB hiccups).
    return true
  }
}

/** Marks the one-time auto-seed opportunity as consumed (idempotent). */
export async function markAutoSeedConsumed(module: string): Promise<void> {
  await db.platformSetting.upsert({
    where: { key: `${AUTO_SEED_FLAG_PREFIX}${module}` },
    create: { key: `${AUTO_SEED_FLAG_PREFIX}${module}`, value: new Date().toISOString(), category: "seed" },
    update: { value: new Date().toISOString() },
  })
}
