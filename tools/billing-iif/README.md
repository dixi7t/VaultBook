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
The page has its own connector, `connector/QuickBooksConnector.ps1`, packaged by `build.py` as `QuickBooks-Connector.zip` (a small launcher `QuickBooks Connector.cmd` plus the .ps1, run with `-ExecutionPolicy Bypass -File`), which the page embeds (**Download connector**: Extract All, then double-click the .cmd). `QuickBooks-Connector.cmd` is the older single-file form of the same connector. It is a separate program from VaultBook's connector. It listens on `http://127.0.0.1:47322` and requires the 6-digit link code it shows.
- **Connect and read lists** (`/run` with action `lists`) reads customers and jobs, items with their income account and description, classes, accounts and terms from the open company file through the QuickBooks SDK (qbXML 13.0). The A/R account is then set from the chart of accounts.
- **Send to QuickBooks** (`/run` with action `apply`) records the invoices. In its window the connector first lists everything missing (income accounts, customers and jobs with their parents, classes, service items and the account each posts to), then asks once: Y creates all of it, N creates none (those invoices are skipped), C goes through them one by one. The class comes from step 4: by return type, one class for all invoices, off, or "choose in the connector window", where the connector lists the classes in QuickBooks with numbers and asks for one class for all invoices or one per return type. Before recording it shows the ready invoices grouped by class. It skips invoices already in QuickBooks, asks once more, then records with `InvoiceAdd`, including the class, A/R account, terms and bill-to. The page shows a result for each invoice.
- **One-click open**: on first run the connector offers to register `billing-qb-connector:` for the current Windows user (HKCU, no admin rights). After that, the page's **Open connector** button starts it.

NEEDS VERIFICATION: the connector has not been run against real QuickBooks or on Windows; PowerShell could not be run in the build environment. The page was tested against a simulated connector.
