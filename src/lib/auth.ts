import type { NextAuthOptions } from "next-auth"
import CredentialsProvider from "next-auth/providers/credentials"
import GoogleProvider from "next-auth/providers/google"
import GitHubProvider from "next-auth/providers/github"
import EmailProvider from "next-auth/providers/email"
import bcrypt from "bcryptjs"
import { db } from "@/lib/db"
import { sendEmail, magicLinkEmailTemplate } from "@/lib/email"
import { requireSecret } from "@/lib/secrets"
import { getSettings } from "@/lib/settings"
import { prismaAuthAdapter, oauthPlaceholderHash } from "@/lib/auth-adapter"
import { logSecurityEvent } from "@/lib/security-log"

// ---------------------------------------------------------------------------
// Rate limiting for login attempts (in-memory, per IP)
// ---------------------------------------------------------------------------
const LOGIN_RATE_LIMIT_WINDOW = 60 * 1000 // 1 minute
const LOGIN_RATE_LIMIT_MAX = 10 // 10 login attempts per minute per IP
const loginRateLimitMap = new Map<string, { count: number; resetAt: number }>()

function checkLoginRateLimit(ip: string): boolean {
  const now = Date.now()
  const entry = loginRateLimitMap.get(ip)
  if (!entry || now > entry.resetAt) {
    loginRateLimitMap.set(ip, { count: 1, resetAt: now + LOGIN_RATE_LIMIT_WINDOW })
    return true
  }
  if (entry.count >= LOGIN_RATE_LIMIT_MAX) return false
  entry.count++
  return true
}

function clientIpFromAuthorizeReq(req: unknown): string {
  return (
    (req as any)?.headers?.["x-forwarded-for"]?.split(",")[0]?.trim() || "unknown"
  )
}

/**
 * Extract network metadata from the authorize() callback request. Works for
 * both NextAuth v4 shapes: a Web Headers object (.get) and raw node headers
 * (indexed). Used to attribute login events in the SecurityEvent log -
 * note we capture the ATTEMPTED EMAIL only; passwords are never logged.
 */
function authEventMeta(req: unknown): {
  ip?: string
  userAgent?: string
  country?: string
  city?: string
} {
  try {
    const h = (req as any)?.headers
    if (!h) return {}
    const get = (k: string): string | undefined =>
      typeof h?.get === "function" ? h.get(k) ?? undefined : h?.[k] ?? undefined
    const xff = get("x-forwarded-for")
    return {
      ip: xff ? String(xff).split(",")[0].trim() : get("x-real-ip") || undefined,
      userAgent: get("user-agent") || undefined,
      country: get("x-vercel-ip-country") || undefined,
      city: get("x-vercel-ip-city") || undefined,
    }
  } catch {
    return {}
  }
}

// ---------------------------------------------------------------------------
// Credentials provider - email + password for students/instructors/admins.
// Module-scope const: it is stateless (rate-limit map lives above) and shared
// by both the dynamic options and the fallback options below.
// ---------------------------------------------------------------------------
const credentialsProvider = CredentialsProvider({
  id: "credentials",
  name: "Credentials",
  credentials: {
    email: { label: "Email", type: "email" },
    password: { label: "Password", type: "password" },
    // TOTP second factor (audit fix: 2FA for admin accounts). Sent by the
    // login screen ONLY after /api/auth/check-2fa reports the account
    // requires it - regular students never see the code field.
    totpCode: { label: "Two-factor code", type: "text" },
    backupCode: { label: "Backup code", type: "text" },
  },
  async authorize(credentials, req) {
    const meta = authEventMeta(req)
    if (!credentials?.email || !credentials?.password) {
      void logSecurityEvent({ type: "login_failed", ...meta, details: { reason: "missing_credentials" } })
      return null
    }
    // Rate limit by IP to prevent brute-force attacks
    if (!checkLoginRateLimit(clientIpFromAuthorizeReq(req))) {
      void logSecurityEvent({ type: "login_rate_limited", ...meta, email: credentials.email, details: { reason: "rate_limited" } })
      return null
    }
    try {
      const user = await db.user.findUnique({ where: { email: credentials.email } })
      if (!user) {
        void logSecurityEvent({ type: "login_failed", ...meta, email: credentials.email, details: { reason: "unknown_email" } })
        return null
      }
      const ok = bcrypt.compareSync(credentials.password, user.passwordHash)
      if (!ok) {
        void logSecurityEvent({ type: "login_failed", ...meta, email: credentials.email, details: { reason: "bad_password" } })
        return null
      }

      // ── TOTP second factor (audit fix) ──
      // When the account has 2FA enabled, the password alone is NOT enough:
      // a valid 6-digit TOTP code (or a single-use backup code) is required.
      // Wrong/missing code returns null exactly like a bad password - the
      // response never reveals which factor failed.
      if (user.twoFactorEnabled) {
        const { decryptSecret, verifyTotp, hashBackupCode } = await import("@/lib/totp")
        const totpCode = String(credentials.totpCode || "").replace(/\s+/g, "")
        const backupCode = String(credentials.backupCode || "").trim()
        let secondFactorOk = false

        if (/^\d{6}$/.test(totpCode) && user.twoFactorSecretEnc) {
          const secret = decryptSecret(user.twoFactorSecretEnc)
          if (secret) secondFactorOk = verifyTotp(secret, totpCode)
        } else if (backupCode && user.twoFactorBackupCodes) {
          // Single-use backup code: match by hash, then burn it.
          try {
            const list: Array<{ hash: string; used?: boolean }> = JSON.parse(user.twoFactorBackupCodes)
            const hit = list.find((c) => !c?.used && c?.hash === hashBackupCode(backupCode))
            if (hit) {
              hit.used = true
              await db.user.update({
                where: { id: user.id },
                data: { twoFactorBackupCodes: JSON.stringify(list) },
              })
              secondFactorOk = true
            }
          } catch {
            secondFactorOk = false
          }
        }

        if (!secondFactorOk) {
          void logSecurityEvent({
            type: "login_failed",
            ...meta,
            email: credentials.email,
            details: { reason: "bad_2fa_code", userId: user.id, role: user.role },
          })
          return null
        }
      }

      void logSecurityEvent({
        type: "login_success",
        ...meta,
        email: user.email,
        details: { userId: user.id, role: user.role, twoFactor: !!user.twoFactorEnabled },
      })
      return {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
      } as any
    } catch (error) {
      // A DB hiccup must NOT throw out of authorize(): next-auth would
      // redirect with the raw error message in the URL. Returning null
      // degrades to "invalid credentials" and keeps the failure contained.
      console.error("[auth] credentials authorize failed:", error)
      return null
    }
  },
})

// ---------------------------------------------------------------------------
// School-login credentials provider - schoolCode + adminEmail + password.
// Used by the "School Portal" tab on the login screen. Each school/college/
// university has a unique schoolCode for login.
// ---------------------------------------------------------------------------
const schoolLoginProvider = CredentialsProvider({
  id: "school-login",
  name: "School Portal",
  credentials: {
    schoolCode: { label: "School Code", type: "text" },
    adminEmail: { label: "Admin Email", type: "email" },
    password: { label: "Password", type: "password" },
  },
  async authorize(credentials, req) {
    const meta = authEventMeta(req)
    if (!credentials?.schoolCode || !credentials?.adminEmail || !credentials?.password) {
      void logSecurityEvent({ type: "login_failed", ...meta, details: { reason: "missing_credentials", portal: "school" } })
      return null
    }
    try {
      const school = await db.school.findUnique({
        where: { schoolCode: credentials.schoolCode.toUpperCase() },
      })
      if (!school) {
        void logSecurityEvent({ type: "login_failed", ...meta, email: credentials.adminEmail, details: { reason: "unknown_school_code", portal: "school" } })
        return null
      }
      if (school.status !== "active") {
        void logSecurityEvent({ type: "login_failed", ...meta, email: credentials.adminEmail, details: { reason: "school_inactive", portal: "school" } })
        return null
      }
      // Verify admin email matches
      if (school.adminEmail.toLowerCase() !== credentials.adminEmail.toLowerCase()) {
        void logSecurityEvent({ type: "login_failed", ...meta, email: credentials.adminEmail, details: { reason: "admin_email_mismatch", portal: "school", schoolCode: credentials.schoolCode.toUpperCase() } })
        return null
      }
      const ok = bcrypt.compareSync(credentials.password, school.passwordHash)
      if (!ok) {
        void logSecurityEvent({ type: "login_failed", ...meta, email: credentials.adminEmail, details: { reason: "bad_password", portal: "school" } })
        return null
      }
      // Find or create the User record linked to this school for the admin
      let adminUser = await db.user.findUnique({ where: { email: school.adminEmail } })
      if (!adminUser) {
        adminUser = await db.user.create({
          data: {
            email: school.adminEmail,
            name: school.adminName,
            passwordHash: school.passwordHash,
            role: "SCHOOL_ADMIN",
            schoolId: school.id,
            title: `Administrator, ${school.name}`,
          },
        })
        // Link to school as SCHOOL_ADMIN member
        await db.schoolMember.create({
          data: { schoolId: school.id, userId: adminUser.id, role: "SCHOOL_ADMIN" },
        })
      } else if (adminUser.role !== "SCHOOL_ADMIN") {
        // Upgrade existing user to school admin + link school
        await db.user.update({
          where: { id: adminUser.id },
          data: { role: "SCHOOL_ADMIN", schoolId: school.id },
        })
      }
      void logSecurityEvent({
        type: "login_success",
        ...meta,
        email: adminUser.email,
        details: { userId: adminUser.id, role: "SCHOOL_ADMIN", portal: "school" },
      })
      return {
        id: adminUser.id,
        email: adminUser.email,
        name: adminUser.name,
        role: "SCHOOL_ADMIN" as const,
        schoolId: school.id,
      } as any
    } catch (error) {
      // Same containment as the credentials provider above.
      console.error("[auth] school-login authorize failed:", error)
      return null
    }
  },
})

// ---------------------------------------------------------------------------
// Callbacks - identical for every option variant (module-scope const).
// ---------------------------------------------------------------------------
const authCallbacks: NextAuthOptions["callbacks"] = {
  async signIn({ user, account }) {
    // For Google OAuth: create or link the user in our DB
    if (account?.provider === "google" && user.email) {
      const existing = await db.user.findUnique({ where: { email: user.email } })
      if (!existing) {
        // Auto-create a new STUDENT account for Google sign-ins.
        // passwordHash is a non-guessable sentinel - credentials login
        // for OAuth-only accounts is impossible.
        await db.user.create({
          data: {
            email: user.email,
            name: user.name || "Google User",
            passwordHash: oauthPlaceholderHash(),
            role: "STUDENT",
            title: "Student",
            avatar: user.image || null,
          },
        })
      }
    }
    // For Email (magic link): auto-create a STUDENT account on first login
    if (account?.provider === "email" && user.email) {
      const existing = await db.user.findUnique({ where: { email: user.email.toLowerCase() } })
      if (!existing) {
        await db.user.create({
          data: {
            email: user.email.toLowerCase(),
            name: user.name || user.email.split("@")[0],
            passwordHash: oauthPlaceholderHash(),
            role: "STUDENT",
            title: "Student",
          },
        })
      }
    }
    return true
  },
  async jwt({ token, user, account }) {
    if (user) {
      token.role = (user as any).role
      token.schoolId = (user as any).schoolId
    }
    // For Google OAuth: look up the user's role from DB
    if (account?.provider === "google" && user?.email) {
      const dbUser = await db.user.findUnique({ where: { email: user.email } })
      if (dbUser) {
        token.role = dbUser.role
        token.sub = dbUser.id
      }
    }
    return token
  },
  async session({ session, token }) {
    if (session.user && token.sub) {
      ;(session.user as any).id = token.sub
      ;(session.user as any).role = token.role
      ;(session.user as any).schoolId = token.schoolId
    }
    return session
  },
}

// ---------------------------------------------------------------------------
// Redirect callback - keeps users on the host they are actually browsing.
//
// next-auth v4 resolves its base URL from NEXTAUTH_URL / VERCEL_URL, which on
// this deployment is guardianx-academy-pro.vercel.app. Its DEFAULT redirect
// callback then rewrites every callbackUrl that does not start with that base
// back to it - so a client signing in on www.academy.guardianx.cloud was
// bounced to guardianx-academy-pro.vercel.app after login AND logout.
//
// This callback instead rewrites known-GuardianX hosts to the CURRENT request
// origin (captured per request in the route handler), and keeps relative URLs
// on that origin too. Foreign hosts are never redirected to (anti-open-
// redirect) - they collapse to the request origin root.
// ---------------------------------------------------------------------------
const CUSTOM_HOST_SUFFIXES = ["guardianx.cloud"]
const TRUSTED_HOSTS = new Set([
  "guardianx-academy-pro.vercel.app",
  "localhost",
  "127.0.0.1",
])

function isKnownGuardianXHost(host: string): boolean {
  const h = host.toLowerCase()
  return (
    TRUSTED_HOSTS.has(h) ||
    CUSTOM_HOST_SUFFIXES.some((s) => h === s || h.endsWith(`.${s}`)) ||
    // Vercel preview/branch deployments of this project
    h.endsWith(".vercel.app")
  )
}

function hostSafeRedirect(requestOrigin: string): NonNullable<NextAuthOptions["callbacks"]>["redirect"] {
  return async ({ url }) => {
    let origin = requestOrigin
    try {
      origin = new URL(requestOrigin).origin
    } catch {
      /* keep requestOrigin as-is */
    }
    // Relative URLs always stay on the current host
    if (url.startsWith("/")) {
      try {
        return new URL(url, origin).toString()
      } catch {
        return origin
      }
    }
    try {
      const target = new URL(url)
      if (isKnownGuardianXHost(target.host) || target.origin === origin) {
        // Same property, different host (e.g. the vercel.app URL coming from
        // NEXTAUTH_URL or a stale callback-url cookie) -> stay on the host
        // the user is browsing.
        return `${origin}${target.pathname}${target.search}${target.hash}`
      }
      return origin
    } catch {
      return origin
    }
  }
}

// ---------------------------------------------------------------------------
// Cookie security - use secure:true + __Secure-/__Host- name prefixes in
// production (HTTPS), plain names + secure:false in dev.
// (Audit fix: browsers enforce that __Secure-/__Host- prefixed cookies are
// only ever set over HTTPS - defense-in-depth even if `secure` were lost.
// The middleware already accepts both the plain and prefixed session names.)
// ---------------------------------------------------------------------------
const useSecureCookies = process.env.NODE_ENV === "production"
const authCookies: NextAuthOptions["cookies"] = {
  sessionToken: {
    name: useSecureCookies ? `__Secure-next-auth.session-token` : `next-auth.session-token`,
    options: {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      secure: useSecureCookies,
    },
  },
  csrfToken: {
    // __Host- prefix requires: secure, path=/, no Domain attribute - all true here.
    name: useSecureCookies ? `__Host-next-auth.csrf-token` : `next-auth.csrf-token`,
    options: {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      secure: useSecureCookies,
    },
  },
  callbackUrl: {
    name: useSecureCookies ? `__Secure-next-auth.callback-url` : `next-auth.callback-url`,
    options: {
      sameSite: "lax",
      path: "/",
      secure: useSecureCookies,
    },
  },
}

/**
 * Canonical origin for URLs we generate ourselves (magic-link login emails).
 * NEXTAUTH_URL on this deployment still points at the vercel.app deployment
 * URL; emailed links built from it would log clients in on the wrong host
 * (the session cookie would be scoped to that host and be lost on the
 * redirect to the main domain). Until NEXTAUTH_URL is corrected in the
 * deployment environment, we build email links on the canonical custom
 * domain directly.
 */
export const CANONICAL_AUTH_ORIGIN =
  process.env.NEXTAUTH_URL && !process.env.NEXTAUTH_URL.includes(".vercel.app")
    ? process.env.NEXTAUTH_URL.replace(/\/+$/, "")
    : "https://academy.guardianx.cloud"

function canonicalizeAuthUrl(url: string): string {
  try {
    const u = new URL(url)
    if (u.origin === CANONICAL_AUTH_ORIGIN) return url
    return `${CANONICAL_AUTH_ORIGIN}${u.pathname}${u.search}`
  } catch {
    return url
  }
}

/**
 * buildAuthOptions() - assembles the full options from live settings.
 * The ONLY dynamic part is the optional Google / Email providers; every
 * thing else (adapter, callbacks, cookies) is module-scope and shared.
 */
async function buildAuthOptions(callbacks: NextAuthOptions["callbacks"]): Promise<NextAuthOptions> {
  const s = await getSettings([
    "GOOGLE_CLIENT_ID",
    "GOOGLE_CLIENT_SECRET",
    "SMTP_HOST",
    "SMTP_PORT",
    "SMTP_USER",
    "SMTP_PASSWORD",
    "EMAIL_FROM",
  ])

  const googleConfigured = !!(s.GOOGLE_CLIENT_ID && s.GOOGLE_CLIENT_SECRET)
  const githubConfigured = !!(s.GITHUB_CLIENT_ID && s.GITHUB_CLIENT_SECRET)
  const smtpConfigured = !!(s.SMTP_HOST && s.SMTP_USER && s.SMTP_PASSWORD)

  return {
    // Custom Prisma adapter - REQUIRED by next-auth v4 whenever the Email
    // (magic link) provider is registered. Without it, assertConfig()
    // fails with MissingAdapter and EVERY auth endpoint (including plain
    // email+password login!) renders the built-in
    // "Server error / There is a problem with the server configuration."
    // page. It is always registered (not just when SMTP exists) so the
    // auth surface has ONE consistent behavior, and it is deliberately
    // JWT-friendly: sessions stay "jwt", no Account/Session tables exist.
    adapter: prismaAuthAdapter,

    providers: [
      credentialsProvider,
      schoolLoginProvider,

      // Google OAuth provider - "Sign in with Google" button
      // allowDangerousEmailAccountLinking FALSE (audit fix C-04):
      //   Google sign-in no longer auto-links onto an existing
      //   credentials/school account with the same email. Users whose
      //   email was originally registered with a password continue to
      //   sign in with their password or magic link; a Google login for
      //   that email gets OAuthAccountNotLinked instead of silently
      //   inheriting the account. Brand-new emails still auto-create
      //   STUDENT accounts via the signIn callback.
      // Registered only when configured (DB → env fallback) so that the
      // login UI can hide the button when Google OAuth is not set up.
      ...(googleConfigured
        ? [
            GoogleProvider({
              clientId: s.GOOGLE_CLIENT_ID!,
              clientSecret: s.GOOGLE_CLIENT_SECRET!,
              allowDangerousEmailAccountLinking: false,
            }),
          ]
        : []),

      // GitHub OAuth provider - "Sign in with GitHub" button. Same
      // no-auto-linking rule as Google (audit fix C-04): an email that was
      // originally registered with a password keeps requiring that password;
      // GitHub sign-in for it answers OAuthAccountNotLinked instead of
      // silently inheriting the account. Brand-new emails auto-create
      // STUDENT accounts via the shared signIn callback. Registered only
      // when configured (Admin → Settings → OAuth, or env) so the login UI
      // hides the button until the keys exist.
      ...(githubConfigured
        ? [
            GitHubProvider({
              clientId: s.GITHUB_CLIENT_ID!,
              clientSecret: s.GITHUB_CLIENT_SECRET!,
              allowDangerousEmailAccountLinking: false,
            }),
          ]
        : []),

      // Email (magic link) provider - passwordless login
      // User enters email → gets a login link → clicks → logged in
      // Requires SMTP settings (Platform Settings DB → env fallback):
      // SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD
      // If SMTP not configured, the provider is silently skipped.
      // NOTE: this provider REQUIRES the adapter above - that requirement
      // is why login broke platform-wide when SMTP was configured without
      // one (see the adapter comment block).
      ...(smtpConfigured
        ? [
            EmailProvider({
              server: {
                host: s.SMTP_HOST!,
                port: parseInt(s.SMTP_PORT || "465", 10),
                auth: {
                  user: s.SMTP_USER!,
                  pass: s.SMTP_PASSWORD!,
                },
              },
              from: s.EMAIL_FROM || s.SMTP_USER || undefined,
              maxAge: 24 * 60 * 60, // 24 hours
              // Custom sendMagicLink - uses our branded email template.
              // The login URL is rebuilt on the canonical origin so the
              // callback (and therefore the session cookie) lands on the
              // custom domain, not the vercel.app deployment URL.
              async sendVerificationRequest({ identifier: email, url }) {
                const loginUrl = canonicalizeAuthUrl(url)
                // Look up the user to personalize the email
                const user = await db.user.findUnique({ where: { email: email.toLowerCase() } })
                const name = user?.name || "there"
                await sendEmail({
                  to: email,
                  subject: "Your GuardianX Academy login link",
                  html: magicLinkEmailTemplate(name, loginUrl),
                })
              },
              // Auto-create a STUDENT account on first magic-link login
              // (handled by the signIn callback + adapter createUser).
            }),
          ]
        : []),
    ],

    session: { strategy: "jwt", maxAge: 7 * 24 * 60 * 60 }, // audit fix: 7d (default 30d)
    // requireSecret throws in production if NEXTAUTH_SECRET is missing -
    // getAuthOptions() catches that and degrades gracefully (see below).
    // In dev, a random ephemeral secret is used (with a loud warning) so
    // the server still boots - but JWTs won't survive a restart.
    secret: requireSecret("NEXTAUTH_SECRET"),
    pages: { signIn: "/" },
    callbacks,
    cookies: authCookies,
  }
}

/**
 * getAuthOptions() - builds NextAuth options dynamically per request.
 *
 * Google OAuth + SMTP credentials are read from the Platform Settings DB
 * (admin-configurable via Admin → Settings) with env-var fallback, so saving
 * keys in the admin panel takes effect on the NEXT request - no redeploy.
 * getSettings() caches values in memory for 5 minutes, so this costs 0-1 DB
 * queries per auth call.
 *
 * FALLBACK GUARANTEE: if anything above throws (settings DB unavailable in a
 * bad way, NEXTAUTH_SECRET unset in production, …), we still return a valid
 * options object with the two credentials providers so that:
 *   - a transient settings problem can never take down password login again
 *   - a missing production secret surfaces as next-auth's own logged
 *     MissingSecret error (server logs say exactly what's wrong) instead of
 *     an unhandled route-handler 500.
 */
export async function getAuthOptions(requestOrigin?: string): Promise<NextAuthOptions> {
  // The redirect callback is installed only when the caller could capture the
  // real request origin (the [...nextauth] route handler). Other callers
  // (getServerSession consumers) never trigger redirects, so the default is
  // fine for them.
  const callbacks: NextAuthOptions["callbacks"] = requestOrigin
    ? { ...authCallbacks, redirect: hostSafeRedirect(requestOrigin) }
    : authCallbacks

  try {
    return await buildAuthOptions(callbacks)
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error(
      "[auth] getAuthOptions() failed - falling back to credentials-only options:",
      error
    )
    return {
      adapter: prismaAuthAdapter,
      providers: [credentialsProvider, schoolLoginProvider],
      session: { strategy: "jwt", maxAge: 7 * 24 * 60 * 60 }, // audit fix: 7d
      secret: process.env.NEXTAUTH_SECRET || process.env.AUTH_SECRET,
      pages: { signIn: "/" },
      callbacks,
      cookies: authCookies,
    }
  }
}
