/**
 * Deterministic Review Notes formatter.
 *
 * This module is the SINGLE SOURCE OF TRUTH for the final comment body that
 * `bb_create_pull_request_comment` sends to Bitbucket. The model / agent is
 * never trusted to decide the final comment structure: it supplies a
 * NORMALIZED finding object and this module renders the body from the exact
 * template defined by the pr-review skill contract (references/pr-posting.md
 * "Finding body"). Free-form Markdown produced by the model is either run
 * through the same deterministic renderer (structured path) or rejected by a
 * strict validator (legacy `text` path) - it is never posted as-is.
 */

export type ReviewSeverity = "CRITICAL" | "WARNING" | "SUGGESTION"

/** Normalized, structure-only representation of one finding. */
export interface ReviewNote {
  /** Rule ID token, e.g. "AS-09". Rendered as "#AS-09" (never "[AS-09]"). */
  ruleId: string
  severity: ReviewSeverity
  /** One-line summary (<=15 words). */
  summary: string
  /** The defect as the code currently is, with file:line evidence. */
  whatIsWrong: string
  /** The user-visible consequence. */
  whyItMatters: string
  /** One concrete fix, or "n/a". */
  suggestedChange: string
}

export const SEVERITY_WORD: Record<ReviewSeverity, string> = {
  CRITICAL: "Critical",
  WARNING: "Warning",
  SUGGESTION: "Suggestion",
}

export const SEVERITIES: ReviewSeverity[] = ["CRITICAL", "WARNING", "SUGGESTION"]

const MAX_BODY_CHARS = 350

/**
 * Normalize a rule-ID raw token into the safe ASCII `X-Y` form.
 * - Strips leading `#`, `[`, `]`, whitespace and any Jira auto-link bracket form.
 * - Keeps only ASCII alphanumerics and `-` (rule IDs like "AS-09", "CS-11", "TC-01").
 * Returns an empty string when nothing usable remains.
 */
export function normalizeRuleId(raw: unknown): string {
  if (typeof raw !== "string") return ""
  const cleaned = raw
    .replace(/^[\s#\[\]]+/, "")
    .replace(/[\s#\[\]]+$/, "")
  const token = cleaned.replace(/[^A-Za-z0-9-]/g, "")
  return token
}

/** Render the canonical `#<Rule-ID> Severity — summary.` header line. */
export function formatHeader(note: ReviewNote): string {
  const id = normalizeRuleId(note.ruleId)
  const sev = SEVERITY_WORD[note.severity] ?? SEVERITY_WORD.WARNING
  let summary = (note.summary ?? "").trim()
  if (!summary.endsWith(".")) summary += "."
  return `#${id} ${sev} — ${summary}`
}

/**
 * Deterministically render the final comment body from a normalized finding.
 * This is the ONLY way a body is produced for the structured path. The output
 * is the exact single template from the contract:
 *
 *   #<Rule-ID> Severity — one-line summary.
 *   • What is wrong: <...>
 *   • Why it matters: <...>
 *   • Suggested change: <... | n/a>
 *
 * Returns `{ ok: true, body }` on success, or `{ ok: false, error }` when the
 * normalized finding is malformed or the rendered body would exceed the
 * contract's 350-character limit (we do not silently truncate - truncation
 * would corrupt the contract).
 */
export function formatReviewNote(note: ReviewNote): { ok: boolean; body?: string; error?: string } {
  if (!note || typeof note !== "object") {
    return { ok: false, error: "finding is not an object" }
  }
  const id = normalizeRuleId(note.ruleId)
  if (!id) {
    return { ok: false, error: `invalid rule ID: ${JSON.stringify(note.ruleId)}` }
  }
  if (!SEVERITIES.includes(note.severity)) {
    return {
      ok: false,
      error: `invalid severity: ${JSON.stringify(note.severity)} (expected one of ${SEVERITIES.join(", ")})`,
    }
  }
  const header = formatHeader(note)
  const what = (note.whatIsWrong ?? "").trim()
  const why = (note.whyItMatters ?? "").trim()
  const suggested = (note.suggestedChange ?? "").trim() || "n/a"
  const body = [
    header,
    `• What is wrong: ${what}`,
    `• Why it matters: ${why}`,
    `• Suggested change: ${suggested}`,
  ]
    .join("\n")
    .trim()

  if (body.length >= MAX_BODY_CHARS) {
    return {
      ok: false,
      error: `rendered comment body is ${body.length} characters (max ${MAX_BODY_CHARS - 1}): reduce the finding clauses or drop it`,
    }
  }
  return { ok: true, body }
}

const HEADER_RE = /^#[A-Za-z0-9-]+ (Critical|Warning) — /u

const BULLET_LABELS = ["What is wrong:", "Why it matters:", "Suggested change:"] as const

/**
 * Strictly validate a raw free-form body against the contract, for the legacy
 * `text`-only path. A body must:
 *   1. start with `#<Rule-ID> Severity — ` (Severity = Critical/Warning);
 *   2. contain the three bullets `• What is wrong: / • Why it matters: /
 *      • Suggested change:` in order;
 *   3. be under 350 characters.
 * This makes it impossible for model/libre-form Markdown (e.g. a `**Critical**`
 * heading with prose paragraphs and a `Fix:` label) to be passed through as the
 * published comment body.
 */
export function validateCommentBody(text: unknown): { ok: boolean; body?: string; error?: string } {
  if (typeof text !== "string" || text.trim().length === 0) {
    return { ok: false, error: "comment body is empty" }
  }
  const body = text.trim()
  if (body.length >= MAX_BODY_CHARS) {
    return {
      ok: false,
      error: `comment body is ${body.length} characters (max ${MAX_BODY_CHARS - 1})`,
    }
  }
  if (!HEADER_RE.test(body)) {
    return {
      ok: false,
      error:
        "comment body does not match the required Review Note template: first line must be `#<Rule-ID> Severity — one-line summary.` (ASCII rule ID, severity Critical/Warning, em-dash). Free-form finding text is not an accepted comment body.",
    }
  }
  const lines = body.split("\n").map((l) => l.trim())
  let idx = 0
  for (const label of BULLET_LABELS) {
    const found = lines.findIndex((l) => l.startsWith(`• ${label}`))
    if (found === -1) {
      return {
        ok: false,
        error: `comment body is missing the required bullet "• ${label}"`,
      }
    }
    if (found < idx) {
      return {
        ok: false,
        error:
          "comment body bullets are out of order: expected What is wrong → Why it matters → Suggested change",
      }
    }
    idx = found
  }
  return { ok: true, body }
}

/**
 * Build the final, validated comment body for publication.
 *
 * - If structured finding fields (`reviewRuleId`, `reviewSeverity`, ...) are
 *   supplied, the body is rendered deterministically by `formatReviewNote` and
 *   any raw `text` argument is ignored for the body - the model cannot affect
 *   the structure.
 * - If only a raw `text` is supplied (legacy callers), it is strictly validated
 *   with `validateCommentBody`; a non-conformant body is rejected and NOT posted.
 */
export function buildFinalCommentBody(input: Record<string, unknown>): {
  ok: boolean
  body?: string
  error?: string
} {
  const hasStructured =
    input.reviewRuleId !== undefined ||
    input.reviewSeverity !== undefined ||
    input.reviewSummary !== undefined
  if (hasStructured) {
    const note: ReviewNote = {
      ruleId: (input.reviewRuleId as string) ?? "",
      severity: (input.reviewSeverity as ReviewSeverity) ?? "WARNING",
      summary: (input.reviewSummary as string) ?? "",
      whatIsWrong: (input.reviewWhatIsWrong as string) ?? "",
      whyItMatters: (input.reviewWhyItMatters as string) ?? "",
      suggestedChange: (input.reviewSuggestedChange as string) ?? "",
    }
    return formatReviewNote(note)
  }
  return validateCommentBody(input.text)
}
