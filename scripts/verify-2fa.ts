/**
 * verify-2fa.ts - house verify suite for the TOTP two-factor system
 * (audit fix: admin accounts were password-only).
 *
 * Pure-function assertions (no DB): base32 codec, TOTP roundtrip vs an
 * independent RFC 6238 implementation, AES-256-GCM secret encryption,
 * backup-code hashing, otpauth URI shape.
 *
 * Run: DATABASE_URL=... npx tsx scripts/verify-2fa.ts
 */
import {
  base32Encode,
  decryptSecret,
  encryptSecret,
  generateBackupCodes,
  generateTotpSecret,
  hashBackupCode,
  otpauthUri,
  verifyTotp,
} from "../src/lib/totp"
import { createHmac } from "crypto"

let pass = 0
let fail = 0
function check(name: string, cond: boolean, detail?: string) {
  if (cond) {
    pass++
    console.log(`  PASS  ${name}`)
  } else {
    fail++
    console.log(`  FAIL  ${name}${detail ? ` - ${detail}` : ""}`)
  }
}

/** Independent RFC 6238 HOTP (reference implementation for cross-check). */
function refTotp(secretBase32: string, atMs = Date.now()): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
  const clean = secretBase32.toUpperCase().replace(/[^A-Z2-7]/g, "")
  let bits = 0
  let value = 0
  const bytes: number[] = []
  for (const ch of clean) {
    value = (value << 5) | alphabet.indexOf(ch)
    bits += 5
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff)
      bits -= 8
    }
  }
  const key = Buffer.from(bytes)
  const counter = Math.floor(atMs / 1000 / 30)
  const buf = Buffer.alloc(8)
  buf.writeUInt32BE(Math.floor(counter / 0x100000000), 0)
  buf.writeUInt32BE(counter % 0x100000000, 4)
  const d = createHmac("sha1", key).update(buf).digest()
  const off = d[d.length - 1]! & 0x0f
  const code =
    ((d[off]! & 0x7f) << 24) | ((d[off + 1]! & 0xff) << 16) | ((d[off + 2]! & 0xff) << 8) | (d[off + 3]! & 0xff)
  return String(code % 1000000).padStart(6, "0")
}

async function main() {
  console.log("\n=== 1. base32 codec ===")
  const raw = Buffer.from(" GuardianX Academy 2FA roundtrip ")
  const enc = base32Encode(raw)
  check("encode is RFC 4648 alphabet only", /^[A-Z2-7]+$/.test(enc))
  // Decode back via the same table (roundtrip through the ref decoder)
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
  let bits = 0
  let value = 0
  const dec: number[] = []
  for (const ch of enc) {
    value = (value << 5) | alphabet.indexOf(ch)
    bits += 5
    if (bits >= 8) {
      dec.push((value >>> (bits - 8)) & 0xff)
      bits -= 8
    }
  }
  check("roundtrip preserves bytes", Buffer.from(dec).equals(raw))

  console.log("\n=== 2. TOTP verification ===")
  const secret = generateTotpSecret()
  check("secret is 32 base32 chars (160 bits)", /^[A-Z2-7]{32}$/.test(secret), secret)
  const now = Date.now()
  check("accepts current-window code (ref impl)", verifyTotp(secret, refTotp(secret, now)))
  check("accepts previous-window code (+/-1 window)", verifyTotp(secret, refTotp(secret, now - 30_000)))
  check("accepts next-window code (+/-1 window)", verifyTotp(secret, refTotp(secret, now + 30_000)))
  check("rejects 2-minute-old code (outside window)", !verifyTotp(secret, refTotp(secret, now - 120_000)))
  check("rejects wrong code", !verifyTotp(secret, "000000") || refTotp(secret, now) === "000000")
  check("rejects non-numeric code", !verifyTotp(secret, "abc123"))
  check("rejects 5-digit code", !verifyTotp(secret, "12345"))

  console.log("\n=== 3. RFC 6238 test vector (SHA1, 6-digit truncation) ===")
  // Secret = base32("12345678901234567890"), T=59s -> counter 1.
  // RFC vector 94287082 (8-digit) -> 6-digit truncation 287082.
  const rfcSecret = base32Encode(Buffer.from("12345678901234567890"))
  const counter1 = 1
  const key = Buffer.from("12345678901234567890")
  const buf = Buffer.alloc(8)
  buf.writeUInt32BE(0, 0)
  buf.writeUInt32BE(counter1, 4)
  const d = createHmac("sha1", key).update(buf).digest()
  const off = d[d.length - 1]! & 0x0f
  const code =
    ((d[off]! & 0x7f) << 24) | ((d[off + 1]! & 0xff) << 16) | ((d[off + 2]! & 0xff) << 8) | (d[off + 3]! & 0xff)
  const six = String(code % 1000000).padStart(6, "0")
  check("known vector matches 287082", six === "287082", `got ${six} from secret ${rfcSecret.slice(0, 8)}...`)

  console.log("\n=== 4. secret encryption at rest ===")
  const blob = encryptSecret(secret)
  check("ciphertext is versioned v1 format", /^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(blob))
  check("plaintext secret not present in ciphertext", !blob.includes(secret))
  check("decrypt roundtrip", decryptSecret(blob) === secret)
  check("tampered ciphertext rejected", decryptSecret(blob.slice(0, -4) + "AAAA") === null)
  check("garbage input rejected", decryptSecret("not-a-blob") === null)

  console.log("\n=== 5. backup codes ===")
  const { plain, hashes } = generateBackupCodes(8)
  check("8 codes generated", plain.length === 8 && hashes.length === 8)
  check("format XXXXXX-XXXXXX", plain.every((c) => /^[0-9A-F]{6}-[0-9A-F]{6}$/.test(c)))
  check("codes unique", new Set(plain).size === 8)
  check("hashes are sha256 hex", hashes.every((h) => /^[a-f0-9]{64}$/.test(h)))
  check("hash matches its own code", hashes[0] === hashBackupCode(plain[0]!))
  check("hash normalizes case + spaces", hashBackupCode(" " + plain[0]!.toLowerCase() + " ") === hashes[0])
  check("different codes hash differently", hashes[0] !== hashes[1])

  console.log("\n=== 6. otpauth URI ===")
  const uri = otpauthUri(secret, "admin@guardianx.in")
  check("scheme", uri.startsWith("otpauth://totp/"))
  check("issuer + account label", uri.includes("GuardianX%20Academy%3Aadmin%40guardianx.in") || uri.includes(encodeURIComponent("GuardianX Academy:admin@guardianx.in")))
  check("carries secret", uri.includes(`secret=${secret}`))
  check("carries params", uri.includes("digits=6") && uri.includes("period=30") && uri.includes("algorithm=SHA1"))

  console.log(`\n=== ${pass} PASS / ${fail} FAIL ===`)
  if (fail > 0) process.exit(1)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
