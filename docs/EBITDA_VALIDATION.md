# EBITDA module — regulatory validation results (2026-12-04, app 1.67.0)

Each checklist item from docs/EBITDA.md is tied to the automated test that proves it. "PASS" means the test ran and passed on
this date; it is evidence that VaultBook applies the rule as designed, **not** a legal or audit opinion that a company's
EBITDA presentation complies with SEC rules or US GAAP. Items left to professional judgment are listed at the end.

Commands and results (this session):
- `node app/tests/run-node.js` → **309 passed, 0 failed** (EB-01 … EB-33 are the EBITDA engine tests).
- `node app/tests/dev/ebitda_ui.js "$PWD/app/index.html"` → **47 passed, 0 failed** (screens, drill-down, CSV/Excel/PDF files).
- `python3 app/tools/build-site.py --check` → up to date.
- Browser `app/tests/tests.html` (Chromium) → 304 passed, 5 failed; the same 5 fail on unchanged main (1.66.0), none are EBITDA tests.
- NOT RUN here: `app/tests/dev/e2e_playwright.py` and the axe audit (Python Playwright / axe-core not installed in this sandbox).

| ID | Rule (source) | Tier | Evidence | Result |
|---|---|---|---|---|
| EB-C01 | Start from net income in the books (C&DI 103.01/103.02) | Mandatory | EB-04 (equals `R.pnl`), check in every report; UI "net income is the first line" | PASS |
| EB-C02 | Reconciliation ties (Reg G 244.100(a)(2)) | Mandatory | EB-04, EB-05 (monthly/quarterly), EB-14 (EB-C02A), EB-29 class tie, EB-26 bridge tie, EB-28 budget tie | PASS |
| EB-C03 | EBITDA = only I, T, D, A (C&DI 103.01) | Mandatory | fixed roles; EB-08 refuses other roles ("ebitdar") | PASS |
| EB-C04 | Other adjustments → "Adjusted EBITDA" (C&DI 103.01; S-K 10(e)(1)(ii)(E)) | Mandatory | report titles fixed; EB-20 refuses an adjustment titled "EBITDA" | PASS |
| EB-C05 | Never change transactions | Mandatory | EB-10, EB-24, EB-33 (transactions byte-identical); UI integrity check | PASS |
| EB-C06 | Only approved add-backs | Mandatory | EB-13 (status in input ignored), EB-14, EB-16 (edit removes approval); UI draft/approve; mutation test fails 2 tests | PASS |
| EB-C07 | Description, category, audit trail | Mandatory | EB-09, EB-14, EB-16, EB-20, EB-21, EB-33; `verifyAudit` clean | PASS |
| EB-C08 | No double counting | Mandatory | EB-17 (mapped line, same line twice, mapping changed later), EB-18 (voided line); mutation test fails 1 test | PASS |
| EB-C09 | Non-GAAP labels and basis on reports and exports | Mandatory | UI: notice on report, CSV/Excel/PDF contain "Non-GAAP measure" | PASS |
| EB-C10 | Cash basis not called GAAP | Mandatory | EB-06 | PASS |
| EB-C11 | GAAP measure first, equal prominence (S-K 10(e)(1)(i)(A); C&DI 102.10) | Conditional | net income row first and bold like EBITDA; dashboard net income tile first (UI test) | PASS |
| EB-C12 | Usefulness statement by management (S-K 10(e)(1)(i)(C)) | Conditional | EB-19, UI "SEC profile flags missing statement" | PASS |
| EB-C13 | Two-year recurrence (S-K 10(e)(1)(ii)(B)) | Conditional | EB-19 (warn; blocks approval under SEC profile) | PASS |
| EB-C14 | Not net of tax (C&DI 102.11) | Conditional | adjustments are pre-tax amounts; no tax-netting field exists | PASS (by design) |
| EB-C15 | Recurring cash opex warning (C&DI 100.01) | Best practice | EB-23 | PASS |
| EB-C16 | No individually tailored principles (C&DI 100.04) | Best practice | category list has no recognition changes; "Other" needs ≥40-character support (EB-20) | PASS (by design) |
| EB-C17 | Forward-looking reconciliation or reason (Reg G; S-K 10(e)(1)(i)(B)) | Conditional | EB-30, EB-31 | PASS |
| EB-C18 | Not on Article 11 pro forma (S-K 10(e)(1)(ii)(D)) | Conditional | pro forma is a standalone schedule with the label (EB-32) | PASS |
| EB-C19 | Forecast / pro forma assumptions disclosed | Best practice | EB-30, EB-31, EB-32; UI refuses pro forma without assumptions | PASS |
| EB-C20 | Book EBITDA ≠ 163(j) ATI | Best practice | limitation text on every report and export | PASS |
| EB-C21 | Covenant EBITDA is contractual | Best practice | no "covenant" presentation is offered as standard | PASS (by design) |
| EB-C22 | Open period warning | Best practice | EB-10 | PASS |

## Still for professional (CPA) review — not decided by the software
1. Interest income netted or not (setting; default deduct). 2. State taxes on income or margin as income taxes (never auto-mapped).
3. Pass-through entities: owner tax distributions are equity. 4. Cash-basis books are not GAAP. 5. Other amortization types.
6. Approval in a single-user app is a typed-name attestation in the audit log, not segregation of duties.
7. Forecast and pro forma carry labels only; no AICPA compilation or examination report is produced.

## Known limits
- Recurrence check compares by adjustment category and by the linked accounts only; a similar item booked to another account in another category is not found.
- Budgeted EBITDA uses the budget's mapped accounts; a budget with no lines for interest, taxes or D&A is flagged, not filled in.
- `e2e_playwright.py` and the axe accessibility audit were not run in this sandbox.
