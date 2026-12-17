import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "crypto"
import { requireSecret } from "@/lib/secrets"

/* ============================================================
 * TOTP two-factor authentication (audit fix: admin accounts had
 * only email+password).
 *
 * Zero new dependencies - pure node:crypto:
 *   - RFC 6238 TOTP (HMAC-SHA1, 6 digits, 30s step, +/-1 window)
 *   - RFC 4648 base32 secret encoding (Google Authenticator format)
 *   - AES-256-GCM encryption-at-rest for the stored secret
 *   - Single-use backup codes stored as SHA-256 hashes
 *
 * Flow:
 *   1. POST /api/admin/2fa {action:"setup"}  → secret generated,
 *      encrypted + stored (PENDING - login unchanged), otpauth:// URI +
 *      QR returned for the authenticator app.
 *   2. POST /api/admin/2fa {action:"enable", code} → first valid TOTP
 *      confirms possession; twoFactorEnabled=true; 8 backup codes are
 *      returned ONCE.
 *   3. Login: password + 6-digit code (or a backup code).
 *   4. POST /api/admin/2fa {action:"disable", code|password}.
 * ============================================================ */

/* ------------------------------ base32 ---------------------------------- */

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"

export function base32Encode(buf: Buffer): string {
  let bits = 0
  let value = 0
  let out = ""
  for (const byte of buf) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) out += BASE32_ALPHABET[(value << (5 - bits)) & 31]
  return out
}

function base32Decode(s: string): Buffer {
  const clean = s.toUpperCase().replace(/[^A-Z2-7]/g, "")
  let bits = 0
  let value = 0
  const out: number[] = []
  for (const ch of clean) {
    value = (value << 5) | BASE32_ALPHABET.indexOf(ch)
    bits += 5
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff)
      bits -= 8
    }
  }
  return Buffer.from(out)
}

/* ------------------------------- TOTP ----------------------------------- */

const STEP_SECONDS = 30
const DIGITS = 6

function hotp(secret: Buffer, counter: number): string {
  const buf = Buffer.alloc(8)
  buf.writeUInt32BE(Math.floor(counter / 0x100000000), 0)
  buf.writeUInt32BE(counter % 0x100000000, 4)
  const digest = createHmac("sha1", secret).update(buf).digest()
  const offset = digest[digest.length - 1]! & 0x0f
  const code =
    ((digest[offset]! & 0x7f) << 24) |
    ((digest[offset + 1]! & 0xff) << 16) |
    ((digest[offset + 2]! & 0xff) << 8) |
    (digest[offset + 3]! & 0xff)
  return String(code % 10 ** DIGITS).padStart(DIGITS, "0")
}

/** Verify a 6-digit TOTP code with a +/-1 step window. */
export function verifyTotp(base32Secret: string, code: string, window = 1): boolean {
  const norm = String(code || "").replace(/\s+/g, "")
  if (!/^\d{6}$/.test(norm)) return false
  const secret = base32Decode(base32Secret)
  const counter = Math.floor(Date.now() / 1000 / STEP_SECONDS)
  for (let drift = -window; drift <= window; drift++) {
    const candidate = hotp(secret, counter + drift)
    const a = Buffer.from(candidate)
    const b = Buffer.from(norm)
    if (a.length === b.length && timingSafeEqual(a, b)) return true
  }
  return false
}

/** Fresh 160-bit secret (base32, Google Authenticator compatible). */
export function generateTotpSecret(): string {
  return base32Encode(randomBytes(20))
}

/** otpauth:// URI for authenticator apps + the QR code. */
export function otpauthUri(secret: string, account: string, issuer = "GuardianX Academy"): string {
  const label = encodeURIComponent(`${issuer}:${account}`)
  const params = new URLSearchParams({
    secret,
    issuer,
    algorithm: "SHA1",
    digits: String(DIGITS),
    period: String(STEP_SECONDS),
  })
  return `otpauth://totp/${label}?${params.toString()}`
}

/* ------------------------ secret encryption at rest ---------------------- */

function encryptionKey(): Buffer {
  // Keyed off NEXTAUTH_SECRET (fail-fast in production via requireSecret).
  // The domain separation keeps 2FA ciphertexts distinct from every other
  // HMAC use of the same secret.
  return createHash("sha256")
    .update(`${requireSecret("NEXTAUTH_SECRET")}|gx-2fa-at-rest`)
    .digest()
}

/** AES-256-GCM. Output: v1.<iv>.<tag>.<ciphertext> (base64url parts). */
export function encryptSecret(plaintext: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv)
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()])
  const tag = cipher.getAuthTag()
  return ["v1", iv.toString("base64url"), tag.toString("base64url"), ct.toString("base64url")].join(".")
}

export function decryptSecret(payload: string): string | null {
  try {
    const [version, ivB64, tagB64, ctB64] = payload.split(".")
    if (version !== "v1" || !ivB64 || !tagB64 || !ctB64) return null
    const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(ivB64, "base64url"))
    decipher.setAuthTag(Buffer.from(tagB64, "base64url"))
    return Buffer.concat([decipher.update(Buffer.from(ctB64, "base64url")), decipher.final()]).toString("utf8")
  } catch {
    return null
  }
}

/* ---------------------------- backup codes ------------------------------- */

export function generateBackupCodes(count = 8): { plain: string[]; hashes: string[] } {
  const plain: string[] = []
  for (let i = 0; i < count; i++) {
    const raw = randomBytes(6).toString("hex").toUpperCase() // 12 hex chars
    const formatted = `${raw.slice(0, 6)}-${raw.slice(6)}`
    plain.push(formatted)
  }
  return { plain, hashes: plain.map(hashBackupCode) }
}

export function hashBackupCode(code: string): string {
  return createHash("sha256")
    .update(String(code || "").trim().toUpperCase().replace(/\s+/g, ""))
    .digest("hex")
}
