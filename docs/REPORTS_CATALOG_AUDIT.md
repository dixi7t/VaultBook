# Reports catalog audit (115 reports) — app 1.69.0

Source of truth: `app/js/report-catalog.js` (`OB.reportCatalog`). Node test RC-01/RC-02 checks that every entry below opens something real.

Status meaning:
- **Existed**: a VaultBook report that was already there before 1.69.0.
- **New**: a report added in 1.69.0 (engine `app/js/cpa-reports.js`, screens `app/js/ui-cpareports.js`).
- **View**: an existing report opened with preset options, or a Custom report builder preset. Same engine, no copy of the calculation.
- **Same as #n**: the catalog listed the same report twice; it is shown once, and search finds it by both names.
- **Planned**: not built; the reason is shown in the Reports Center.

Totals: Existed 30, View 40, New 25, Planned 14, Same as 6.

| # | Report | Area | Status | Opens |
|---|---|---|---|---|
| 1 | Profit & Loss Statement | Financial Statements | Existed | `pnl` |
| 2 | Comparative Profit & Loss | Financial Statements | View | `pnl` {"cmp":"py,chg,pchg"} |
| 3 | Balance Sheet | Financial Statements | Existed | `bs` |
| 4 | Comparative Balance Sheet | Financial Statements | View | `bs` {"cmp":"py,chg,pchg"} |
| 5 | Statement of Cash Flows – Direct Method | Financial Statements | New | `cfdirect` |
| 6 | Statement of Cash Flows – Indirect Method | Financial Statements | Existed | `cf` |
| 7 | Statement of Changes in Equity | Financial Statements | New | `equity` |
| 8 | Statement of Retained Earnings | Financial Statements | New | `retained` |
| 9 | Statement of Comprehensive Income | Financial Statements | Planned | VaultBook has no other-comprehensive-income account type, so comprehensive income would equal net income. Planned with an OCI equity class. |
| 10 | Financial Statement Notes | Financial Statements | Planned | Needs a financial-statement notes editor (narrative disclosures). Report comments on the P&L and balance sheet are available meanwhile. |
| 11 | Trial Balance | Accounts & Ledger | Existed | `tb` |
| 12 | Comparative Trial Balance | Accounts & Ledger | New | `tbcmp` |
| 13 | Adjusted Trial Balance | Accounts & Ledger | New | `adjtb` |
| 14 | Post-Closing Trial Balance | Accounts & Ledger | New | `pctb` |
| 15 | General Ledger | Accounts & Ledger | Existed | `gl` |
| 16 | General Journal | Accounts & Ledger | Existed | `journal` |
| 17 | Journal Entry Register | Accounts & Ledger | View | Custom report builder preset `jeRegister` |
| 18 | Account Activity | Accounts & Ledger | View | `gl` {"range":"fyToDate"} |
| 19 | Chart of Accounts | Lists | Existed | `acctlist` |
| 20 | Suspense Account Report | Accounts & Ledger | New | `suspense` |
| 21 | Unposted Journal Entries | Accounts & Ledger | Same as #22 | — |
| 22 | Recurring Journal Entry Report | Accounts & Ledger | View | `#/recurring` |
| 23 | AR Aging Summary | Sales & Customers | Existed | `araging` |
| 24 | AR Aging Detail | Sales & Customers | View | `araging` {"detail":"1"} |
| 25 | Customer Balance Summary | Sales & Customers | Existed | `custbal` |
| 26 | Customer Balance Detail (transaction statement) | Sales & Customers | Existed | `custdetail` |
| 27 | Open Invoice Report | Sales & Customers | Existed | `openinv` |
| 28 | Overdue Invoice Report | Sales & Customers | Existed | `collections` |
| 29 | Customer Payment History | Sales & Customers | View | Custom report builder preset `custPayments` |
| 30 | Sales by Customer | Sales & Customers | Existed | `salescust` |
| 31 | Sales by Product/Service | Sales & Customers | Existed | `salesitem` |
| 32 | Bad Debt and Write-Off Report | Sales & Customers | View | Custom report builder preset `badDebt` |
| 33 | AP Aging Summary | Purchases & Vendors | Existed | `apaging` |
| 34 | AP Aging Detail | Purchases & Vendors | View | `apaging` {"detail":"1"} |
| 35 | Vendor Balance Summary | Purchases & Vendors | Existed | `vendbal` |
| 36 | Vendor Balance Detail (transaction statement) | Purchases & Vendors | Existed | `venddetail` |
| 37 | Open Bills Report | Purchases & Vendors | Same as #41 | — |
| 38 | Overdue Bills Report | Purchases & Vendors | Same as #34 | — |
| 39 | Vendor Payment History | Purchases & Vendors | View | Custom report builder preset `vendPayments` |
| 40 | Expenses by Vendor | Expenses | Existed | `expvendor` |
| 41 | Unpaid Bills | Purchases & Vendors | Existed | `unpaidbills` |
| 42 | Duplicate Vendor Payment Detection | Purchases & Vendors | View | `dupes` {"scope":"vendor"} |
| 43 | Cash Position Report | Banking & Cash | New | `cashpos` |
| 44 | Bank Reconciliation Report | Banking & Cash | View | `#/reconcile` |
| 45 | Outstanding Checks | Banking & Cash | View | `outstanding` {"show":"checks"} |
| 46 | Deposits in Transit | Banking & Cash | View | `outstanding` {"show":"deposits"} |
| 47 | Bank Transaction Register | Banking & Cash | View | Custom report builder preset `bankRegister` |
| 48 | Cash Disbursement Report | Banking & Cash | View | Custom report builder preset `cashDisb` |
| 49 | Cash Receipt Report | Banking & Cash | View | Custom report builder preset `cashReceipts` |
| 50 | Daily Cash Summary | Banking & Cash | New | `dailycash` |
| 51 | Cash Flow Forecast | Banking & Cash | Existed | `forecast` |
| 52 | Restricted Cash Report | Banking & Cash | Planned | Needs a "restricted" flag on bank accounts. |
| 53 | Expense Summary | Expenses | View | Custom report builder preset `expSummary` |
| 54 | Expense Detail | Expenses | Existed | `expdetail` |
| 55 | Expense by Category | Expenses | View | Custom report builder preset `expByCategory` |
| 56 | Expense by Vendor | Expenses | Existed | `expvendor` |
| 57 | Expense by Department | Expenses | View | `pnl` {"by":"class"} |
| 58 | Expense by Location | Expenses | Same as #57 | — |
| 59 | Gross Profit Analysis | Profitability | View | `pnl` {"cmp":"inc"} |
| 60 | Operating Margin Analysis | Profitability | View | `pnl` {"cmp":"inc,py"} |
| 61 | EBITDA Report | Profitability | Existed | `ebitda` |
| 62 | Adjusted EBITDA | Profitability | Existed | `ebitdaadj` |
| 63 | Customer Profitability | Profitability | View | `pnl` {"by":"customer"} |
| 64 | Product/Service Profitability | Profitability | Planned | Needs cost per item on sales lines: cost of goods sold is posted by account, not by item (except inventory items). Sales by Product/Service shows quantity, amount and average price meanwhile. |
| 65 | Cost Center Profitability | Profitability | View | `pnl` {"by":"class"} |
| 66 | Fixed Asset Register | Fixed Assets | Existed | `fixedassets` |
| 67 | Depreciation Schedule | Fixed Assets | New | `depsched` |
| 68 | Accumulated Depreciation | Fixed Assets | Same as #66 | — |
| 69 | Asset Disposal Report | Fixed Assets | View | `rollforward` {"only":"disposals"} |
| 70 | Asset Rollforward | Fixed Assets | New | `rollforward` |
| 71 | Capital Expenditure Report | Fixed Assets | View | Custom report builder preset `capex` |
| 72 | Inventory Valuation | Inventory | Existed | `invval` |
| 73 | Inventory Movement | Inventory | View | Custom report builder preset `invMovement` |
| 74 | Inventory Adjustment | Inventory | View | Custom report builder preset `invAdjust` |
| 75 | Cost of Goods Sold | Inventory | View | Custom report builder preset `cogs` |
| 76 | Sales Tax Liability | Sales Tax | Existed | `salestax` |
| 77 | Sales Tax by Jurisdiction | Sales Tax | Existed | `taxagency` |
| 78 | 1099 Vendor Summary | Payroll & 1099 | Existed | `t1099` |
| 79 | 1099-NEC Reconciliation | Payroll & 1099 | New | `recon1099` |
| 80 | Payroll Tax Liability | Payroll & 1099 | View | Custom report builder preset `payrollLiab` |
| 81 | Payroll Expense Summary | Payroll & 1099 | View | Custom report builder preset `payrollExp` |
| 82 | Book-to-Tax Reconciliation | Income Tax | New | `booktax` |
| 83 | Schedule L Mapping | Income Tax | New | `schl` |
| 84 | Schedule M-1 Workpaper | Income Tax | New | `m1` |
| 85 | Schedule M-2 Workpaper | Income Tax | New | `m2` |
| 86 | Tax Adjustment Register | Income Tax | Planned | Needs a stored register of manual book-to-tax adjustments (a schema change that needs a versioned migration and backup/restore checks). |
| 87 | Budget vs. Actual | Budgets & Planning | Existed | `bva` |
| 88 | Budget Variance Analysis | Budgets & Planning | View | `bva` {"by":"month"} |
| 89 | Monthly Financial Trends | Budgets & Planning | View | `pnl` {"by":"month"} |
| 90 | Year-over-Year Comparison | Budgets & Planning | View | `pnl` {"cmp":"py,chg,pchg"} |
| 91 | Month-over-Month Comparison | Budgets & Planning | View | `pnl` {"range":"lastMonth","cmp":"pp,chg,pchg"} |
| 92 | Rolling 12-Month Financials | Budgets & Planning | View | `pnl` {"range":"last12","by":"month"} |
| 93 | Departmental P&L | Budgets & Planning | View | `pnl` {"by":"class"} |
| 94 | Forecast vs. Actual | Budgets & Planning | Same as #87 | — |
| 95 | Scenario Comparison | Budgets & Planning | View | `#/ebitda?tab=scenarios` |
| 96 | Three-Statement Forecast | Budgets & Planning | Planned | Needs a forecasting module that projects the balance sheet and cash flow, not only profit and loss. |
| 97 | Working Capital Analysis | Budgets & Planning | New | `workcap` |
| 98 | Financial Ratios | Budgets & Planning | New | `ratios` |
| 99 | Break-Even Analysis | Budgets & Planning | Planned | Needs fixed / variable cost tagging on expense accounts. |
| 100 | Management KPI Dashboard | Budgets & Planning | View | `#/snapshot` |
| 101 | Consolidated P&L | Financial Statements | Planned | Needs multi-company consolidation. Each VaultBook company is a separate, encrypted book; there is no consolidation module yet. |
| 102 | Consolidated Balance Sheet | Financial Statements | Planned | Needs multi-company consolidation. Each VaultBook company is a separate, encrypted book; there is no consolidation module yet. |
| 103 | Consolidated Cash Flow | Financial Statements | Planned | Needs multi-company consolidation. Each VaultBook company is a separate, encrypted book; there is no consolidation module yet. |
| 104 | Intercompany Balance Report | Financial Statements | Planned | Needs multi-company consolidation. Each VaultBook company is a separate, encrypted book; there is no consolidation module yet. |
| 105 | Intercompany Elimination Report | Financial Statements | Planned | Needs multi-company consolidation. Each VaultBook company is a separate, encrypted book; there is no consolidation module yet. |
| 106 | Foreign Currency Translation | Financial Statements | Planned | Needs foreign-currency support. VaultBook books are in US dollars only. |
| 107 | Entity Comparison | Financial Statements | Planned | Needs multi-company consolidation. Each VaultBook company is a separate, encrypted book; there is no consolidation module yet. |
| 108 | Account Mapping Exceptions | Income Tax | New | `mapexc` |
| 109 | Unusual Transaction Report | Accounts & Ledger | New | `unusual` |
| 110 | Duplicate Transaction Report | Accounts & Ledger | New | `dupes` |
| 111 | Negative Balance Report | Accounts & Ledger | New | `negbal` |
| 112 | Missing Documentation Report | Accounts & Ledger | New | `missingdocs` |
| 113 | Unreconciled Account Report | Banking & Cash | New | `unrec` |
| 114 | Period-End Close Checklist | Accounts & Ledger | View | `#/close` |
| 115 | Audit Trail Report | Accounts & Ledger | New | `audittrail` |

Other VaultBook reports that are not in the 115 list (EBITDA, sales tax, inventory, management reports and more) are listed in the Reports Center too, under their business area.
