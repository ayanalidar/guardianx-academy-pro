"use client"

import * as React from "react"
import {
  Shield, ShieldCheck, Eye, EyeOff, Copy, RefreshCw, AlertTriangle,
  CheckCircle2, Globe, Zap, Cpu, Lock, X,
} from "lucide-react"
import { useAppStore } from "@/store/app-store"
import { toast } from "sonner"

/* ============================================================================
 * Password Strength Checker - free security tool.
 *
 * 100% CLIENT-SIDE: the password never leaves this component. No API, no
 * logging, no telemetry on the input. A zxcvbn-style estimator written from
 * scratch (no dependency): charset entropy as the floor, then penalties for
 * dictionary words, leetspeak, sequences, keyboard walks, repeats and dates.
 * ==========================================================================*/

// ── Common passwords / words (subset of top leaked lists, ~180 entries) ────
const COMMON = [
  "password", "passw0rd", "p@ssword", "123456", "123456789", "12345678", "12345",
  "1234567", "1234567890", "qwerty", "qwertyuiop", "qwerty123", "abc123", "111111",
  "123123", "000000", "654321", "666666", "888888", "asdfgh", "asdfghjkl", "zxcvbnm",
  "letmein", "welcome", "welcome1", "monkey", "dragon", "sunshine", "princess",
  "football", "baseball", "superman", "batman", "trustno1", "iloveyou", "starwars",
  "whatever", "admin", "admin123", "root", "toor", "login", "guest", "master",
  "hello", "freedom", "qazwsx", "michael", "jennifer", "jordan", "harley", "ranger",
  "hunter", "buster", "soccer", "hockey", "killer", "george", "sexy", "andrew",
  "charlie", "thomas", "robert", "access", "love", "secret", "summer", "ashley",
  "bailey", "passwird", "shadow", "superstar", "asdf1234", "1q2w3e4r", "1qaz2wsx",
  "india", "bharat", "krishna", "rama", "sita", "ganesha", "shiva", "mumbai",
  "delhi", "bangalore", "chennai", "kolkata", "hyderabad", "pune", "jaipur",
  "google", "facebook", "amazon", "apple", "samsung", "netflix", "spotify",
  "cyber", "cyber123", "hacker", "security", "guardian", "hack", "root123",
]
const COMMON_SET = new Set(COMMON)

// Words we look for INSIDE the password (min length so "a" in "pass" is not it)
const EMBEDDED = ["password", "qwerty", "letmein", "welcome", "admin", "login",
  "iloveyou", "monkey", "dragon", "football", "summer", "winter", "spring",
  "shadow", "master", "hello", "freedom", "secret", "india", "bharat", "cyber",
  "hacker", "security", "guardian", "google", "facebook", "amazon", "netflix",
  "mumbai", "delhi", "chennai", "cricket", "salman", "shahrukh", "virat", "dhoni"]

const KEYBOARD_ROWS = ["`1234567890-=", "qwertyuiop[]\\", "asdfghjkl;'", "zxcvbnm,./"]

const LEET: Record<string, string> = {
  "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t",
  "@": "a", "$": "s", "!": "i", "8": "b", "9": "g", "6": "b",
}

function unleet(s: string): string {
  return s
    .toLowerCase()
    .split("")
    .map((c) => LEET[c] ?? c)
    .join("")
}

interface Analysis {
  score: 0 | 1 | 2 | 3 | 4
  entropyBits: number
  guesses: number
  warnings: string[]
  suggestions: string[]
  crackTimes: { throttled: string; unthrottled: string; bcrypt: string; gpu: string }
}

function charsetPoolSize(pw: string): number {
  let pool = 0
  if (/[a-z]/.test(pw)) pool += 26
  if (/[A-Z]/.test(pw)) pool += 26
  if (/[0-9]/.test(pw)) pool += 10
  if (/[^a-zA-Z0-9]/.test(pw)) pool += 33
  return pool
}

function hasSequence(s: string, n = 4): boolean {
  // alphabetical / numeric runs of n+ consecutive code points, forwards or
  // backwards (abcd, 4321), and keyboard walks of n+ keys along a row.
  const lower = s.toLowerCase()
  for (let i = 0; i + n <= lower.length; i++) {
    let run = true
    let runDown = true
    for (let k = 1; k < n; k++) {
      const a = lower.charCodeAt(i + k - 1)
      const b = lower.charCodeAt(i + k)
      if (b !== a + 1) run = false
      if (b !== a - 1) runDown = false
    }
    if (run || runDown) return true
  }
  for (const row of KEYBOARD_ROWS) {
    for (let i = 0; i + n <= lower.length; i++) {
      const frag = lower.slice(i, i + n)
      if (row.includes(frag) || row.includes([...frag].reverse().join(""))) return true
    }
  }
  return false
}

function hasRepeat(pw: string): boolean {
  // aaa.. or abab.. or abcabc..
  const s = pw.toLowerCase()
  if (/(.)\1{2,}/.test(s)) return true
  if (/^(.{2,4}?)\1+/.test(s)) return true
  return false
}

function humanTime(seconds: number): string {
  if (!isFinite(seconds)) return "eternity"
  if (seconds < 1) return "instantly"
  const units: [number, string][] = [
    [60, "second"], [60, "minute"], [24, "hour"], [365, "day"],
    [100, "year"], [1e6, "century"],
  ]
  let v = seconds
  let name = "second"
  for (const [factor, label] of units) {
    name = label
    if (v < factor) break
    v = v / factor
    if (label === "year") {
      if (v >= 1e9) return `${fmt(v / 1e9)} billion years`
      if (v >= 1e6) return `${fmt(v / 1e6)} million years`
      name = "year"
    }
  }
  const n = v >= 10 ? Math.round(v) : Math.round(v * 10) / 10
  return `${n} ${name}${n === 1 ? "" : "s"}`
}

function fmt(n: number): string {
  return new Intl.NumberFormat("en-IN", { maximumFractionDigits: 1 }).format(n)
}

function analyze(pw: string): Analysis {
  const warnings: string[] = []
  const suggestions: string[] = []
  if (!pw) {
    return {
      score: 0, entropyBits: 0, guesses: 1, warnings: [], suggestions: [],
      crackTimes: { throttled: "—", unthrottled: "—", bcrypt: "—", gpu: "—" },
    }
  }

  const pool = charsetPoolSize(pw)
  let bits = pw.length * Math.log2(Math.max(pool, 2))

  const norm = unleet(pw)
  let dictionaryHit = COMMON_SET.has(norm)
  if (!dictionaryHit) {
    for (const w of EMBEDDED) {
      if (norm.includes(w) && w.length >= 4) {
        dictionaryHit = true
        warnings.push(`Contains a common word ("${w}") — attackers try these first.`)
        bits -= Math.min(w.length * 2.5, 14)
        break
      }
    }
  }
  if (dictionaryHit && warnings.length === 0) {
    warnings.push("This is one of the world's most-used passwords.")
  }

  if (pw.length < 8) {
    warnings.push("Shorter than 8 characters — too short for any modern account.")
    suggestions.push("Use at least 12–16 characters.")
    bits -= (8 - pw.length) * 4
  } else if (pw.length < 12) {
    suggestions.push("Aim for 14+ characters; length is the strongest lever.")
  }

  if (pool <= 36 && pw.length < 16) {
    suggestions.push("Mix uppercase, digits and symbols to widen the character pool.")
  }
  if (/^[0-9]+$/.test(pw)) {
    warnings.push("Digits only — extremely easy to crack.")
    bits -= 10
  }

  if (hasSequence(pw)) {
    warnings.push("Contains a sequence or keyboard walk (like “abcd”, “1234”, “qwerty”).")
    bits -= 12
  }
  if (hasRepeat(pw)) {
    warnings.push("Contains repeated characters or patterns (like “aaa”, “abcabc”).")
    bits -= 10
  }
  if (/(19|20)\d{2}/.test(pw)) {
    warnings.push("Contains a year — birthdays and years are guessed early.")
    bits -= 6
  }

  bits = Math.max(bits, 1)
  let guesses = Math.pow(2, bits)
  if (dictionaryHit) guesses = Math.min(guesses, 100)

  const score: 0 | 1 | 2 | 3 | 4 =
    guesses < 1e3 ? 0 : guesses < 1e6 ? 1 : guesses < 1e8 ? 2 : guesses < 1e10 ? 3 : 4

  if (score < 3 && !suggestions.some((s) => s.includes("passphrase"))) {
    suggestions.push("Or switch to a passphrase: 4–5 random words are easy to remember and far harder to crack.")
  }

  return {
    score,
    entropyBits: bits,
    guesses,
    warnings: [...new Set(warnings)],
    suggestions: [...new Set(suggestions)],
    crackTimes: {
      throttled: humanTime(guesses / (100 / 3600)), // 100 guesses/hour
      unthrottled: humanTime(guesses / 10), // 10 guesses/second
      bcrypt: humanTime(guesses / 20000), // bcrypt, 20k guesses/sec rig
      gpu: humanTime(guesses / 1e11), // fast hash, 100 billion/sec rig
    },
  }
}

// ── Passphrase generator ───────────────────────────────────────────────────
const WORDS = [
  "anchor", "atlas", "bamboo", "beacon", "brisk", "cadet", "canyon", "cedar",
  "cipher", "cobalt", "comet", "coral", "crane", "crisp", "cypress", "dahlia",
  "delta", "denim", "docket", "domino", "eagle", "ember", "falcon", "fathom",
  "fjord", "flint", "forge", "fresco", "garnet", "gasket", "glacier", "granite",
  "harbor", "hazel", "helix", "heron", "hollow", "indigo", "ivory", "jasper",
  "juniper", "kernel", "kestrel", "lagoon", "lantern", "larch", "lichen", "lunar",
  "magnet", "mantis", "maple", "marble", "meadow", "mercury", "mica", "mosaic",
  "nebula", "nickel", "nomad", "oasis", "obsidian", "onyx", "opal", "orbit",
  "otter", "pebble", "pelican", "pepper", "quartz", "quiver", "raven", "reef",
  "ripple", "rocket", "rustic", "saffron", "sage", "salmon", "sandal", "satin",
  "scarlet", "sequoia", "shale", "sienna", "silver", "sleet", "sonnet", "spruce",
  "stellar", "summit", "sundial", "tandem", "teak", "thistle", "thunder", "tiger",
  "timber", "topaz", "tulip", "tundra", "urchin", "valley", "velvet", "vertex",
  "vessel", "violet", "vortex", "walnut", "warden", "willow", "wombat", "zenith",
  "zephyr", "zinnia", "acorn", "alloy", "amber", "anvil", "arrow", "aspen",
]

function randomPassphrase(): string {
  const pick = (n: number) => {
    const buf = new Uint32Array(n)
    crypto.getRandomValues(buf)
    return Array.from(buf, (v) => WORDS[v % WORDS.length])
  }
  const words = pick(4)
  const digits = String(crypto.getRandomValues(new Uint32Array(1))[0] % 100).padStart(2, "0")
  return [...words.slice(0, 3), digits, words[3]].join("-")
}

// ── View ────────────────────────────────────────────────────────────────────
const SCORE_META = [
  { label: "Very weak", color: "bg-red-500", text: "text-red-400" },
  { label: "Weak", color: "bg-orange-500", text: "text-orange-400" },
  { label: "Fair", color: "bg-yellow-400", text: "text-yellow-300" },
  { label: "Strong", color: "bg-lime-500", text: "text-lime-400" },
  { label: "Excellent", color: "bg-emerald-500", text: "text-emerald-400" },
]

export function PasswordCheckerView() {
  const navigate = useAppStore((s) => s.navigate)
  const [pw, setPw] = React.useState("")
  const [show, setShow] = React.useState(false)
  const [passphrase, setPassphrase] = React.useState("")

  const result = React.useMemo(() => analyze(pw), [pw])
  const meta = SCORE_META[pw ? result.score : 0]

  const copyPassphrase = async () => {
    try {
      await navigator.clipboard.writeText(passphrase)
      toast.success("Passphrase copied", { description: "Paste it into your password manager — then clear the clipboard." })
    } catch {
      toast.error("Copy failed", { description: "Select the text and copy manually." })
    }
  }

  return (
    <div className="min-h-screen bg-[#0B0F1A] px-4 pb-24 pt-10 text-slate-200">
      <div className="mx-auto max-w-3xl">
        {/* Header */}
        <div className="mb-8 text-center">
          <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-cyan-500/30 bg-cyan-500/10 px-4 py-1.5 text-xs font-semibold uppercase tracking-[0.2em] text-cyan-300">
            <Shield className="h-3.5 w-3.5" aria-hidden /> Free Security Tool
          </div>
          <h1 className="text-3xl font-bold tracking-tight text-white sm:text-4xl">
            Password Strength Checker
          </h1>
          <p className="mx-auto mt-3 max-w-xl text-slate-400">
            Find out how long your password would survive a real attack — before an
            attacker does. Built by GuardianX Academy, India&apos;s hands-on cybersecurity school.
          </p>
        </div>

        {/* Privacy banner */}
        <div className="mb-6 flex items-start gap-3 rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-4">
          <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" aria-hidden />
          <p className="text-sm leading-relaxed text-emerald-200/90">
            <span className="font-semibold">100% offline in your browser.</span> The
            password you type is never sent to any server, never logged, never stored.
            Still — test a password you&apos;re <em>considering</em>, not your real one.
          </p>
        </div>

        {/* Input */}
        <div className="relative mb-6">
          <input
            type={show ? "text" : "password"}
            value={pw}
            onChange={(e) => setPw(e.target.value)}
            placeholder="Type a password to analyze…"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            aria-label="Password to analyze"
            className="w-full rounded-xl border border-slate-700 bg-slate-900/80 px-4 py-4 pr-24 font-mono text-lg text-white placeholder:text-slate-600 focus:border-cyan-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/20"
          />
          <div className="absolute right-3 top-1/2 flex -translate-y-1/2 items-center gap-1">
            {pw && (
              <button
                onClick={() => setPw("")}
                aria-label="Clear password"
                className="rounded-lg p-2 text-slate-500 transition hover:bg-slate-800 hover:text-slate-300"
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            )}
            <button
              onClick={() => setShow((v) => !v)}
              aria-label={show ? "Hide password" : "Show password"}
              className="rounded-lg p-2 text-slate-500 transition hover:bg-slate-800 hover:text-slate-300"
            >
              {show ? <EyeOff className="h-4 w-4" aria-hidden /> : <Eye className="h-4 w-4" aria-hidden />}
            </button>
          </div>
        </div>

        {/* Score bar */}
        {pw ? (
          <div className="mb-6 rounded-xl border border-slate-800 bg-slate-900/60 p-5">
            <div className="mb-3 flex items-center justify-between">
              <span className={`text-sm font-semibold ${meta.text}`}>{meta.label}</span>
              <span className="font-mono text-xs text-slate-500">
                {Math.round(result.entropyBits)} bits of entropy
              </span>
            </div>
            <div className="flex gap-1.5" role="meter" aria-valuemin={0} aria-valuemax={4} aria-valuenow={result.score} aria-label={`Strength: ${meta.label}`}>
              {[0, 1, 2, 3, 4].map((i) => (
                <div
                  key={i}
                  className={`h-2.5 flex-1 rounded-full transition-colors ${i <= result.score ? meta.color : "bg-slate-800"}`}
                />
              ))}
            </div>

            {/* Crack times */}
            <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
              {[
                { icon: Globe, label: "Online attack (rate-limited)", value: result.crackTimes.throttled },
                { icon: Zap, label: "Online attack (no limits)", value: result.crackTimes.unthrottled },
                { icon: Lock, label: "Stolen DB, bcrypt", value: result.crackTimes.bcrypt },
                { icon: Cpu, label: "Stolen DB, fast hash + GPUs", value: result.crackTimes.gpu },
              ].map(({ icon: Icon, label, value }) => (
                <div key={label} className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
                  <Icon className="mb-2 h-4 w-4 text-cyan-400" aria-hidden />
                  <div className="text-[10px] uppercase tracking-wider text-slate-500">{label}</div>
                  <div className="mt-1 text-sm font-semibold text-slate-100">{value}</div>
                </div>
              ))}
            </div>

            {/* Warnings + suggestions */}
            {(result.warnings.length > 0 || result.suggestions.length > 0) && (
              <div className="mt-5 space-y-2">
                {result.warnings.map((w) => (
                  <div key={w} className="flex items-start gap-2 text-sm text-red-300">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" aria-hidden /> {w}
                  </div>
                ))}
                {result.suggestions.map((s) => (
                  <div key={s} className="flex items-start gap-2 text-sm text-slate-300">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" aria-hidden /> {s}
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="mb-6 rounded-xl border border-dashed border-slate-800 bg-slate-900/30 p-8 text-center text-sm text-slate-500">
            Start typing above — the analysis updates live.
          </div>
        )}

        {/* Passphrase generator */}
        <div className="mb-10 rounded-xl border border-slate-800 bg-slate-900/60 p-6">
          <h2 className="mb-2 text-lg font-semibold text-white">Need a strong one? Generate a passphrase</h2>
          <p className="mb-4 text-sm text-slate-400">
            Four random words and a number: memorable for you, brutal for a cracking rig.
            Generated with your browser&apos;s cryptographic random source — this page never talks to a server.
          </p>
          <div className="flex flex-col gap-3 sm:flex-row">
            <div className="flex-1 truncate rounded-lg border border-slate-700 bg-slate-950/70 px-4 py-3 font-mono text-base text-cyan-200">
              {passphrase || <span className="text-slate-600">Click “Generate”…</span>}
            </div>
            <button
              onClick={() => setPassphrase(randomPassphrase())}
              className="inline-flex items-center justify-center gap-2 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-4 py-3 text-sm font-semibold text-cyan-300 transition hover:bg-cyan-500/20"
            >
              <RefreshCw className="h-4 w-4" aria-hidden /> Generate
            </button>
            {passphrase && (
              <button
                onClick={copyPassphrase}
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-violet-600 to-violet-500 px-4 py-3 text-sm font-semibold text-white transition hover:from-violet-500 hover:to-violet-400"
              >
                <Copy className="h-4 w-4" aria-hidden /> Copy
              </button>
            )}
          </div>
        </div>

        {/* Learn more */}
        <div className="grid gap-4 sm:grid-cols-3">
          {[
            { t: "Length beats complexity", d: "A 16-character passphrase is stronger than “P@ss1!” ever will be. Every added character multiplies the search space." },
            { t: "Never reuse passwords", d: "One breach on any site unlocks every account sharing that password. A password manager makes uniqueness free." },
            { t: "Turn on 2FA everywhere", d: "Even a strong password can be phished. A second factor stops 99% of automated account takeover." },
          ].map((c) => (
            <div key={c.t} className="rounded-xl border border-slate-800 bg-slate-900/40 p-5">
              <h3 className="mb-2 text-sm font-semibold text-white">{c.t}</h3>
              <p className="text-xs leading-relaxed text-slate-400">{c.d}</p>
            </div>
          ))}
        </div>

        <div className="mt-10 text-center">
          <button
            onClick={() => navigate({ name: "cyber-quiz" })}
            className="rounded-lg bg-gradient-to-r from-violet-600 to-violet-500 px-6 py-3 text-sm font-semibold text-white transition hover:from-violet-500 hover:to-violet-400"
          >
            Test yourself: free Cyber Awareness Quiz →
          </button>
        </div>
      </div>
    </div>
  )
}
