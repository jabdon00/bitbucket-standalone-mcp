import { test } from "node:test";
import assert from "node:assert/strict";
import {
  formatReviewNote,
  validateCommentBody,
  buildFinalCommentBody,
  normalizeRuleId,
  type ReviewNote,
} from "./review-notes.js";
import { buildCommentPayload } from "./tools/comments.js";

// ---- helpers -------------------------------------------------------------

/** Verify a body conforms to the contract template. */
function assertConforms(body: string, severityWord: "Critical" | "Warning") {
  assert.match(
    body,
    new RegExp(`^#[A-Za-z0-9-]+ ${severityWord} — .+\\n`),
    `expected "#<Rule-ID> ${severityWord} — summary." header, got:\n${body}`,
  );
  assert.match(body, /• What is wrong: .+/);
  assert.match(body, /• Why it matters: .+/);
  assert.match(body, /• Suggested change: .+/);
  const bulletOrder = ["What is wrong:", "Why it matters:", "Suggested change:"];
  let idx = -1;
  for (const label of bulletOrder) {
    const found = body.indexOf(`• ${label}`);
    assert.ok(found > idx, `bullet ${label} missing or out of order in:\n${body}`);
    idx = found;
  }
  assert.ok(body.length < 350, `body over 350 chars (${body.length}):\n${body}`);
}

// ---- 1. Critical finding ---------------------------------------------------
test("Critical finding renders the exact Review Note template", () => {
  const note: ReviewNote = {
    ruleId: "AS-09",
    severity: "CRITICAL",
    summary: "formValuesRef.current! can be null on this execution path",
    whatIsWrong:
      "useLogic.tsx:182 dereferences formValuesRef.current! without a null guard before building the filter",
    whyItMatters: "The task list throws a runtime error when a task opens",
    suggestedChange: "Guard formValuesRef.current before constructing the filter",
  };
  const r = formatReviewNote(note);
  assert.equal(r.ok, true);
  const body = r.body!;
  assertConforms(body, "Critical");
  assert.ok(body.startsWith("#AS-09 Critical — formValuesRef.current! can be null on this execution path."));
  assert.match(body, /• What is wrong: useLogic\.tsx:182 dereferences/);
  assert.match(body, /• Why it matters: The task list throws a runtime error/);
  assert.match(body, /• Suggested change: Guard formValuesRef\.current before constructing/);
});

// ---- 2. Warning (High) finding --------------------------------------------
test("Warning (High) finding renders the Review Note template", () => {
  const note: ReviewNote = {
    ruleId: "CS-11",
    severity: "WARNING",
    summary: "Inconsistent quotaTypeIds across sibling table hooks",
    whatIsWrong:
      "quotaTable/useLogic.tsx uses gender quotaTypeId 1/2 but this file uses 3/4",
    whyItMatters: "The ID sets resolve to different domains per provinceTargets/useLogic.tsx:457-465",
    suggestedChange: "Extract a QUOTA_TYPE_* constant and use it in both files",
  };
  const r = formatReviewNote(note);
  assert.equal(r.ok, true);
  assertConforms(r.body!, "Warning");
  assert.ok(r.body!.startsWith("#CS-11 Warning — Inconsistent quotaTypeIds across sibling table hooks."));
});

// ---- 3. Suggestion (medium/low) rendering ---------------------------------
test("Suggestion finding renders a body the formatter owns (never posted by policy, but structured)", () => {
  const note: ReviewNote = {
    ruleId: "TC-01",
    severity: "SUGGESTION",
    summary: "Implementation diverges from the referenced Jira task",
    whatIsWrong: "The PR omits the success state required by the task",
    whyItMatters: "A reviewer cannot tell whether the task is complete",
    suggestedChange: "n/a",
  };
  const r = formatReviewNote(note);
  assert.equal(r.ok, true);
  assert.ok(r.body!.startsWith("#TC-01 Suggestion — Implementation diverges from the referenced Jira task."));
  assert.match(r.body!, /• Suggested change: n\/a/);
});

// ---- 4. finding with inline location --------------------------------------
test("structured finding with inline location builds a payload with the anchor and the rendered body", () => {
  const input = {
    projectKey: "USDMF",
    repoSlug: "tata_karen",
    prId: 191,
    reviewRuleId: "AS-09",
    reviewSeverity: "WARNING",
    reviewSummary: "formValuesRef.current! can be null on this execution path",
    reviewWhatIsWrong:
      "useLogic.tsx:182 dereferences formValuesRef.current! without a null guard",
    reviewWhyItMatters: "The task list throws a runtime error when a task opens",
    reviewSuggestedChange: "Guard formValuesRef.current before constructing the filter",
    anchoredToFile: "src/useLogic.tsx",
    line: 182,
    lineType: "ADDED",
    anchorType: "LINE",
    diffType: "EFFECTIVE",
    fileType: "TO",
  };
  const r = buildCommentPayload(input);
  assert.equal(r.ok, true);
  const payload = r.payload!;
  const anchor = payload.anchor as {
    path?: string;
    line?: number;
    lineType?: string;
    diffType?: string;
    fileType?: string;
  };
  assertConforms(payload.text as string, "Warning");
  assert.equal(anchor.path, "src/useLogic.tsx");
  assert.equal(anchor.line, 182);
  assert.equal(anchor.lineType, "ADDED");
  assert.equal(anchor.diffType, "EFFECTIVE");
  assert.equal(anchor.fileType, "TO");
});

// ---- 5. finding without a valid inline location ---------------------------
test("inline finding without a valid line is refused, not downgraded to a global comment", () => {
  const input = {
    projectKey: "USDMF",
    repoSlug: "tata_karen",
    prId: 191,
    reviewRuleId: "AS-09",
    reviewSeverity: "WARNING",
    reviewSummary: "formValuesRef.current! can be null on this execution path",
    reviewWhatIsWrong: "dereferences formValuesRef.current! without a guard",
    reviewWhyItMatters: "The task list throws a runtime error",
    reviewSuggestedChange: "Guard formValuesRef.current",
    anchoredToFile: "src/useLogic.tsx",
    // NOTE: no line provided
  };
  const r = buildCommentPayload(input);
  assert.equal(r.ok, false);
  assert.match(r.error!, /line is required for inline comments/);
  assert.equal(r.payload, undefined);
});

// ---- 6. multiple findings -------------------------------------------------
test("multiple findings each render their own independent body", () => {
  const f1: ReviewNote = {
    ruleId: "AS-09",
    severity: "WARNING",
    summary: "formValuesRef.current! can be null on this execution path",
    whatIsWrong: "useLogic.tsx:182 dereferences formValuesRef.current! without a guard",
    whyItMatters: "The task list throws a runtime error",
    suggestedChange: "Guard formValuesRef.current",
  };
  const f2: ReviewNote = {
    ruleId: "CS-03",
    severity: "WARNING",
    summary: "Options are numeric but the field stores strings",
    whatIsWrong: "data.tsx:227 options are numeric 1/2 while line 113 stores 'Male'/'Female'",
    whyItMatters: "Reopening an inquiry leaves the gender field blank",
    suggestedChange: "Map here too: gender === 'Male' ? 1 : 2",
  };
  const b1 = formatReviewNote(f1);
  const b2 = formatReviewNote(f2);
  assert.equal(b1.ok, true);
  assert.equal(b2.ok, true);
  assert.notEqual(b1.body, b2.body);
  assertConforms(b1.body!, "Warning");
  assertConforms(b2.body!, "Warning");
});

// ---- 7. Markdown / code content inside a finding ---------------------------
test("Markdown and inline code inside a finding survive into the final body", () => {
  const note: ReviewNote = {
    ruleId: "RT-05",
    severity: "CRITICAL",
    summary: "A raw API filter can be sent as null after a refresh",
    whatIsWrong:
      "`formValuesRef.current!` can be `null`; `!` is stripped at compile time",
    whyItMatters: "Toast `چیزی یافت نشد` on null filter payload",
    suggestedChange:
      'Guard: `if (!formValuesRef.current) return;` or seed from `tableData[0]`',
  };
  const r = formatReviewNote(note);
  assert.equal(r.ok, true, r.error);
  const body = r.body!;
  assert.match(body, /`formValuesRef\.current!` can be `null`/);
  assert.match(body, /`چیزی یافت نشد`/);
  assert.match(body, /`if \(!formValuesRef\.current\) return;`/);
});

// ---- 8. publication failure: free-form body is refused --------------------
test("a raw LLM free-form response (the observed bug) is refused and never posted", () => {
  const freeForm = `**Critical**

PersonnelInterviewCandidateFilter: formValuesRef.current!,

formValuesRef is initialized to null...

Fix: either guard the call...

The currently-shown value...`;
  const r = validateCommentBody(freeForm);
  assert.equal(r.ok, false);
  assert.match(r.error!, /does not match the required Review Note template/);

  const viaPayload = buildCommentPayload({
    projectKey: "USDMF",
    repoSlug: "tata_karen",
    prId: 191,
    text: freeForm,
    anchoredToFile: "src/useLogic.tsx",
    line: 182,
  });
  assert.equal(viaPayload.ok, false);
  assert.equal(viaPayload.payload, undefined);
});

// ---- 9. successful publication via legacy conformant text ----------------
test("a conformant legacy text body is accepted and posted", () => {
  const conformant =
    "#AS-09 Warning — formValuesRef.current! can be null on this execution path.\n• What is wrong: useLogic.tsx:182 dereferences formValuesRef.current! without a guard.\n• Why it matters: The task list throws a runtime error when a task opens.\n• Suggested change: Guard formValuesRef.current before constructing the filter.";
  const v = validateCommentBody(conformant);
  assert.equal(v.ok, true);
  const payload = buildCommentPayload({
    projectKey: "USDMF",
    repoSlug: "tata_karen",
    prId: 191,
    text: conformant,
    anchoredToFile: "src/useLogic.tsx",
    line: 182,
    lineType: "ADDED",
    anchorType: "LINE",
    diffType: "EFFECTIVE",
    fileType: "TO",
  });
  assert.equal(payload.ok, true);
  assertConforms(payload.payload!.text as string, "Warning");
});

// ---- 10. malformed / incomplete finding input ------------------------------
test("malformed finding input is rejected with a clear error", () => {
  // missing rule ID
  let r = formatReviewNote({
    ruleId: "",
    severity: "CRITICAL",
    summary: "x",
    whatIsWrong: "y",
    whyItMatters: "z",
    suggestedChange: "w",
  });
  assert.equal(r.ok, false);
  assert.match(r.error!, /invalid rule ID/);

  // bad severity
  r = formatReviewNote({
    ruleId: "AS-09",
    severity: "FATAL" as any,
    summary: "x",
    whatIsWrong: "y",
    whyItMatters: "z",
    suggestedChange: "w",
  });
  assert.equal(r.ok, false);
  assert.match(r.error!, /invalid severity/);

  // null finding
  r = formatReviewNote(null as any);
  assert.equal(r.ok, false);

  // empty / missing structured data
  const missing = buildFinalCommentBody({ text: "   " });
  assert.equal(missing.ok, false);
});

// ---- 11. structured fields override raw text (model cannot bypass) ---------
test("providing structured fields overrides any raw free-form text - the body is rendered deterministically", () => {
  const input = {
    projectKey: "USDMF",
    repoSlug: "tata_karen",
    prId: 191,
    // Model tries to inject free-form markdown via `text`:
    text: "**Critical**\n\nhere is free-form prose...\nFix: do something",
    reviewRuleId: "AS-09",
    reviewSeverity: "WARNING",
    reviewSummary: "formValuesRef.current! can be null on this execution path",
    reviewWhatIsWrong: "useLogic.tsx:182 dereferences formValuesRef.current! without a guard",
    reviewWhyItMatters: "The task list throws a runtime error",
    reviewSuggestedChange: "Guard formValuesRef.current",
    anchoredToFile: "src/useLogic.tsx",
    line: 182,
  };
  const r = buildCommentPayload(input);
  assert.equal(r.ok, true);
  const body = r.payload!.text as string;
  assertConforms(body, "Warning");
  assert.ok(body.startsWith("#AS-09 Warning — "));
  assert.ok(!body.includes("**Critical**"));
  assert.ok(!body.includes("free-form prose"));
  assert.ok(!body.includes("Fix: do something"));
});

// ---- additional: rule-ID normalization ------------------------------------
test("rule ID is normalized to a safe ASCII #token and never the Jira bracket form", () => {
  assert.equal(normalizeRuleId("AS-09"), "AS-09");
  assert.equal(normalizeRuleId("#AS-09"), "AS-09");
  assert.equal(normalizeRuleId("[AS-09]"), "AS-09");
  assert.equal(normalizeRuleId("  AS 09 "), "AS09");
  assert.equal(normalizeRuleId(""), "");
  assert.equal(normalizeRuleId("###"), "");
  const note: ReviewNote = {
    ruleId: "[AS-09]",
    severity: "WARNING",
    summary: "x",
    whatIsWrong: "y",
    whyItMatters: "z",
    suggestedChange: "w",
  };
  const r = formatReviewNote(note);
  assert.equal(r.ok, true);
  assert.ok(r.body!.startsWith("#AS-09 Warning — "));
  assert.ok(!r.body!.includes("[AS-09]"));
});
