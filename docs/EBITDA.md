# EBITDA Reporting Module — research summary, rules and status

The full research, checklist, methodology, report formats and plan were reviewed by the user as a Claude Doc on 2026-12-04
("VaultBook EBITDA Module: Research, Methodology & Plan"). This file keeps the parts the code depends on, so the repository
stays the source of truth. Storage choice: DEC-055.

## Definitions (what the engine computes)
- EBITDA = net income + interest expense − interest income (setting, default deduct) + income tax expense + depreciation + amortization.
- Adjusted EBITDA = EBITDA + approved adjustments only (phase 2).
- EBITDA margin = EBITDA ÷ total revenue (accounts of type Income; Other Income excluded); "n/m" when revenue ≤ 0.
- Net income is always the Profit and Loss engine's figure (`R.pnl`) for the chosen basis. Cash basis is labelled "not US GAAP".

## Authoritative sources (opened 2026-12-04)
| Source | Use in VaultBook |
|---|---|
| SEC Regulation G, 17 CFR 244.100 — https://www.law.cornell.edu/cfr/text/17/244.100 | Comparable GAAP measure + reconciliation; not misleading. Registrants only. |
| SEC Regulation S-K Item 10(e), 17 CFR 229.10 — https://www.law.cornell.edu/cfr/text/17/229.10 | Prominence, usefulness statement, 2-year recurrence rule, titles, no non-GAAP in Article 11 pro forma. Registrants' SEC filings only. |
| SEC C&DIs, Non-GAAP Financial Measures (updated 2022-12-13) — https://www.sec.gov/corpfin/non-gaap-financial-measures | 103.01 EBITDA uses GAAP net income, other adjustments → "Adjusted EBITDA"; 103.02 reconcile to net income; 100.01, 100.04, 102.10, 102.11. |
| ASC 835-30-45-3 (via Deloitte DART) — https://dart.deloitte.com/USDART/home/codification/liabilities/asc470-10/roadmap-debt/chapter-5-accounting-for-debt-issuance/5-3-costs-fees-associated-with | Debt issuance cost amortization is interest expense. |
| ASC 842 key provisions (via Deloitte DART) — https://dart.deloitte.com/USDART/home/codification/broad-transactions/asc842-10/roadmap-leasing/chapter-1-overview/1-3-key-provisions | Finance lease: interest + ROU amortization; operating lease: single cost (stays in EBITDA). |
| ASU 2024-03 DISE (via Deloitte DART) — https://dart.deloitte.com/USDART/home/publications/deloitte/heads-up/2024/fasb-issues-final-standard-on-dise | PBEs disclose depreciation and intangible amortization; annual periods beginning after 2026-12-15. |
| SSARS 23 (Journal of Accountancy) — https://www.journalofaccountancy.com/news/2016/oct/ssars-23-201615395/ | AR-C 70/80 cover prospective and pro forma information; the CPA reports, not the software. |
| PCAOB AS 2710 — https://pcaobus.org/oversight/standards/auditing-standards/details/AS2710 | Issuer auditors read other information (where EBITDA usually appears). |
| IRS 163(j) FAQs, IR-2025-126 — https://www.irs.gov/node/153731 ; Rev. Proc. 2025-32 §4.30 (IRB 2025-45) — https://www.irs.gov/irb/2025-45_IRB | ATI again adds back D&A for tax years beginning after 2024-12-31; 448(c) test $32,000,000 for 2026. Book EBITDA ≠ ATI. |
| OCC Bulletin 2025-44 — https://occ.gov/news-issuances/bulletins/2025/bulletin-2025-44.html | 2013 leveraged lending guidance withdrawn (OCC/FDIC); covenant EBITDA is contractual. |

## Compliance checklist IDs (enforced in code where marked)
Mandatory: EB-C01 net income from the books (engine check) · EB-C02 reconciliation ties (engine check) · EB-C03 EBITDA = only I, T, D, A (fixed roles) · EB-C04 adjusted measures titled "Adjusted EBITDA" · EB-C05 never change transactions (test EB-10) · EB-C06 only approved add-backs · EB-C07 description, category, audit trail (mapping: audit entry `ebitda-mapping`) · EB-C08 no double counting · EB-C09 non-GAAP labels and basis · EB-C10 cash basis not GAAP (engine label + warning).
Conditional (SEC registrant profile): EB-C11 prominence · EB-C12 usefulness statement written by management · EB-C13 two-year recurrence · EB-C14 not net of tax · EB-C17 forward-looking reconciliation · EB-C18 not on Article 11 pro forma.
Best practice: EB-C15 recurring cash opex · EB-C16 tailored principles · EB-C19 forecast/pro forma assumptions · EB-C20 not 163(j) ATI · EB-C21 covenant definitions are contractual · EB-C22 open period warning (engine warning).

## Items left to professional (CPA) review — the software does not decide them
1. Gross vs net interest (setting `interestIncome`: deduct | ignore). 2. State taxes on income or margin as income taxes (never auto-mapped).
3. Pass-through entities: owner tax distributions are equity, never added back. 4. Cash-basis books are not GAAP.
5. Other amortization types (contract costs, software, finance-lease ROU). 6. Approval in a single-user app is an attestation in the audit log, not segregation of duties.
7. Forecast and pro forma: labelled, no AICPA report issued.

## Data (DEC-055)
`company.ebitda = { version, mapping: { accountId: role }, interestIncome, confirmedAt, note, secProfile, usefulness, otherPurposes, adjustments[] }` —
optional field (also `scenarios[]`, see phase 4); DATA_VERSION stays 8; IndexedDB stays v6. Roles: interestExpense, interestIncome, incomeTax, depreciation, amortization.

Adjustment: `{ id 'eba_…', title, category, basis 'manual'|'linked', date, amount (cents; + raises Adjusted EBITDA), links[{txnId, i, accountId, amount}],
explanation, recurrence, cashSettled, status draft|submitted|approved|rejected, preparedBy/At, submittedAt, approvedBy/At, approvalNote, selfApproved,
rejectedBy/At, rejectReason, version, createdAt, updatedAt, deleted }`. Linked amounts = the lines' debit amounts (adding back an expense raises Adjusted
EBITDA; removing a gain lowers it); each link keeps a fingerprint (account, amount) so later edits or voids drop the adjustment out of the report with a
warning. Supporting documents are attachments whose `ownerId` is the adjustment id (`addAttachment` accepts it; projects.js).

Workflow (each step = hash-chained audit entry with the previous state): create/edit → draft; submit; approve (named approver; blocked by errors;
under the SEC profile also by an EB-C13 recurrence warning) or reject (reason required). Editing a submitted/approved adjustment returns it to draft
and removes the approval. Only drafts/rejected can be deleted (tombstone kept). Nothing is approved automatically; a `status` in the input is ignored.

Double counting (EB-C08): a line in a mapped account cannot be linked; a line can be in only one active adjustment; if the mapping later maps a
linked account, the approved adjustment is left out and listed with the reason.

## Build status
| Phase | Scope | Status |
|---|---|---|
| 1 | Engine core: mapping roles/suggestions/save with audit; standard EBITDA, reconciliation, margin, month/quarter/year columns, cash-basis label, checks EB-C01..C03, warnings | PASS (Node EB-01..EB-12) — no UI yet |
| 2 | Adjustments: workflow, approval, attachments, recurrence check (EB-C13), recurring-opex warning (EB-C15), double counting (EB-C08), Adjusted EBITDA, SEC profile + usefulness statement (EB-C12) | PASS (Node EB-13..EB-24) — no UI yet |
| 3 | YoY (`E.yoy`), TTM with prior TTM and trend (`E.ttm`), bridge (`E.bridge`, py or pp), budget vs actual (`E.budgetVsActual`), by class (`E.byClass`) — each with a tie-out check | PASS (Node EB-25..EB-29) — no UI yet |
| 4 | Forecast (TTM base + % drivers, reconciliation to forecast net income or disclosed reason) and pro forma (historical EBITDA + itemized, assumption-backed items) in `company.ebitda.scenarios[]`; `E.scenario` | PASS (Node EB-30..EB-33) — no UI yet |
| 5 | `app/js/ui-ebitda.js`: `#/ebitda` (dashboard, mapping, adjustments with submit/approve/reject and attachments, forecast & pro forma, presentation) and 10 report pages in the Reports center group "EBITDA (non-GAAP)" with drill-down to the General Ledger / P&L / transactions | PASS (`tests/dev/ebitda_ui.js` 47/47) |
| 6 | CSV / Excel / PDF via the existing report frame (`UI.exportMatrix`); notes, labels and validation rows included | PASS (UI test reads the three files) |
| 7 | docs/EBITDA_VALIDATION.md, USER_GUIDE §17, CHANGELOG 1.67.0, APP_VERSION 1.67.0 | PASS |
