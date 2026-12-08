# Billing → QuickBooks Desktop invoices (IIF)

A standalone, offline VaultBook tool. It turns Excel/CSV billing sheets (fees for 1040, 1120/1120S, 1065 and other returns, in any layout) into a QuickBooks Desktop invoice `.iif` file.

Open `BillingToIIF.html` in Chrome or Edge. Nothing is uploaded. Lists, remembered matches and settings are kept in the browser's localStorage.

## Steps
1. **Load files**: billing workbooks, plus the QuickBooks Customer, Item and Class lists (File › Utilities › Export › Lists to IIF Files).
2. **Check columns**: the column roles (client, date, amount, invoice #, return type, item, class and so on) are detected from messy headers and cell contents. You can correct any of them. The return type can come from the sheet or file name.
3. **Match customers**: names are matched to customers and jobs (`PARENT:JOB`) regardless of word order, commas, initials, LLC/Inc, street abbreviations, joined words (MC KEE / MCKEE) and names cut off by Excel. Exact matches are approved automatically, likely matches take one click, and anything else needs a pick or a new customer. Confirmed choices are remembered and can be exported as JSON.
4. **Items & settings**: map each return type to an item and class. The description defaults to the item's own text, with the tax year added after "For CY". Settings cover the invoice # mode (from a column, a starting number, or blank), the tax-year rule, A/R account, terms, grouping and flags.
4b. **Create anything missing** (setting): customers, jobs and parents, items and parent items, classes, and income accounts that are not in the loaded lists are written as `!ACCNT`, `!CLASS`, `!INVITEM` and `!CUST` blocks ahead of the invoices. Nothing is created from a list that was not loaded.
5. **Review & export**: the invoices are validated against the loaded lists: customer, item and class exist, invoice # is 11 characters or fewer and not a duplicate, amounts are positive, and the same invoice wasn't already exported. Export gives you the `.iif` (Windows-1252, CRLF, TRNS/SPL/ENDTRNS with an optional `!CUST` block for new customers), the filled invoice template (`.xlsx`) and a review log (`.csv`).

## Build and test
```
python3 tools/billing-iif/build.py          # inlines src/ + SheetJS into BillingToIIF.html
python3 tools/billing-iif/build.py --check  # fails if BillingToIIF.html is stale
node tools/billing-iif/tests/core.test.js   # engine tests
```
Edit `src/`, never `BillingToIIF.html`. SheetJS is shared with the app (`app/js/vendor/sheetjs.min.js`).

## Not yet verified
Importing into a real QuickBooks Desktop company file has not been done from this environment. Back up the company file before the first import.

## Live connection (recommended)
The tool talks to VaultBook's QuickBooks Desktop connector (`app/tools/VaultBook QuickBooks.cmd`, option 1, Connect to VaultBook) over `http://127.0.0.1:47321`, using the 6-digit link code the connector shows.
- **Connect and read lists**: the link action `lists` (connector 1.64 or later; older versions fall back to `export`) returns customers and jobs, items with their income accounts and descriptions, classes, accounts and terms straight from the open company file. The A/R account is set from the chart of accounts.
- **Send to QuickBooks**: the link action `apply` with a `vaultbook-qb-batch` file. The connector checks every invoice, asks in its window before creating missing customers, jobs, items or classes (answer N to skip), skips invoices already in QuickBooks, asks once more, then records each invoice with qbXML `InvoiceAdd`. The tool shows a result for each invoice.
- The same batch can be downloaded as a `.json` file and recorded with connector option 3.

Connector changes in 1.64 are not yet verified against real QuickBooks; the PowerShell could not be run here.
