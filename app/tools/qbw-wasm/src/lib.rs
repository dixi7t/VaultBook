//! VaultBook's reader of QuickBooks Desktop company files (.qbw).
//!
//! Built to WebAssembly (see build.sh) and shipped as app/js/vendor/qbw-reader.js. It has no imports: it cannot reach the
//! network, the disk or the clock. The page copies the file's bytes into its memory with `qbw_alloc`, calls `qbw_convert`,
//! and reads `qbw_out_len` bytes of UTF-8 JSON at the pointer it returns. Every call to `qbw_convert` is meant for a fresh
//! instance (the page makes one per file).
//!
//! The reading itself is the open-source `qbw` crate by 2xf.org (MIT). This file only turns its records into the JSON that
//! app/js/qbw.js maps to VaultBook's import model:
//!
//! ```text
//! { format: "vaultbook-qbw", version: 1, info: {...}, fiscal_year_start_month,
//!   accounts, names, items, classes, terms, transactions: { cols: [...], rows: [[...]] },
//!   ledger: { cols, rows }   one row per posting, debit +, with the line's memo, class, quantity and rate
//!   links:  { cols, rows }   what paid, credited or took a discount on what
//!   check:  { compared: [{ what, looked_at, agreed }], findings: [{ what, subject, computed, expected, explained }] } }
//! ```
//! or `{ "error": "..." }`. Amounts are exact decimal strings.

use std::collections::{HashMap, HashSet};
use std::fmt::Write as _;

use qbw::accounts::Statement;
use qbw::check::{Figure, Subject};
use qbw::ledger::PostingSource;
use qbw::links::Relation;
use qbw::names::{Contact, Name};
use qbw::transactions::{Cleared, Line, PostingState, TransactionKind};
use qbw::{Address, Company, Money, Price, TransactionId};

/* ---------------- a small JSON writer ---------------- */

/// A JSON value written straight into text.
struct J(String);

impl J {
    fn new() -> Self {
        J(String::with_capacity(1 << 20))
    }
    fn raw(&mut self, s: &str) {
        self.0.push_str(s);
    }
    fn str(&mut self, s: &str) {
        self.0.push('"');
        for c in s.chars() {
            match c {
                '"' => self.0.push_str("\\\""),
                '\\' => self.0.push_str("\\\\"),
                '\n' => self.0.push_str("\\n"),
                '\r' => self.0.push_str("\\r"),
                '\t' => self.0.push_str("\\t"),
                c if (c as u32) < 0x20 => {
                    let _ = write!(self.0, "\\u{:04x}", c as u32);
                }
                c => self.0.push(c),
            }
        }
        self.0.push('"');
    }
    fn ostr(&mut self, s: Option<&str>) {
        match s {
            Some(s) if !s.trim().is_empty() => self.str(s),
            _ => self.raw("null"),
        }
    }
    fn num(&mut self, n: i64) {
        let _ = write!(self.0, "{n}");
    }
    fn onum(&mut self, n: Option<i64>) {
        match n {
            Some(n) => self.num(n),
            None => self.raw("null"),
        }
    }
    fn bool(&mut self, b: bool) {
        self.raw(if b { "true" } else { "false" });
    }
    fn money(&mut self, m: Option<Money>) {
        match m {
            Some(m) => self.str(&m.to_string()),
            None => self.raw("null"),
        }
    }
    fn lines(&mut self, l: &[String]) {
        self.raw("[");
        let mut first = true;
        for s in l.iter().filter(|s| !s.trim().is_empty()) {
            if !first {
                self.raw(",");
            }
            first = false;
            self.str(s);
        }
        self.raw("]");
    }
    fn key(&mut self, k: &str) {
        self.str(k);
        self.raw(":");
    }
    fn cols(&mut self, cols: &[&str]) {
        self.raw("{\"cols\":[");
        for (i, c) in cols.iter().enumerate() {
            if i > 0 {
                self.raw(",");
            }
            self.str(c);
        }
        self.raw("],\"rows\":[");
    }
}

/// An address as up to six printed lines: the street lines, "City, ST Zip", the country. The printed lines when that is all.
fn address_lines(a: &Address) -> Vec<String> {
    let mut out: Vec<String> = a.street.iter().filter(|s| !s.trim().is_empty()).cloned().collect();
    let state_zip = [a.state.as_deref(), a.postal_code.as_deref()].into_iter().flatten().filter(|s| !s.trim().is_empty()).collect::<Vec<_>>().join(" ");
    let city = [a.city.as_deref().unwrap_or(""), state_zip.as_str()].into_iter().filter(|s| !s.trim().is_empty()).collect::<Vec<_>>().join(", ");
    if !city.is_empty() {
        out.push(city);
    }
    if let Some(c) = a.country.as_deref().filter(|c| !c.trim().is_empty()) {
        out.push(c.to_owned());
    }
    if out.is_empty() {
        out = a.printed.iter().filter(|s| !s.trim().is_empty()).cloned().collect();
    }
    out.truncate(6);
    out
}

fn price(p: Option<Price>) -> Option<String> {
    match p {
        Some(Price::Each(m)) => Some(m.to_string()),
        Some(Price::Percent(d)) => Some(format!("{}%", d.normalize())),
        _ => None,
    }
}

fn cleared(c: Cleared) -> &'static str {
    match c {
        Cleared::Reconciled => "R",
        Cleared::Ticked => "C",
        Cleared::MatchedByBankFeed => "M",
        _ => "",
    }
}

fn relation(r: Relation) -> &'static str {
    match r {
        Relation::AppliedTo => "applied_to",
        Relation::PaidBy => "paid_by",
        Relation::CreditedBy => "credited_by",
        Relation::DiscountOn => "discount_on",
        Relation::DiscountFrom => "discount_from",
        Relation::DepositedIn => "deposited_in",
        Relation::DepositOf => "deposit_of",
        Relation::RefundedBy => "refunded_by",
        Relation::RefundOf => "refund_of",
        Relation::OrderedOn => "ordered_on",
        Relation::ReceivedOn => "received_on",
        Relation::InvoicedOn => "invoiced_on",
        _ => "linked_to",
    }
}

fn day(d: Option<qbw::chrono::NaiveDate>) -> Option<String> {
    d.map(|d| d.format("%Y-%m-%d").to_string())
}

/* ---------------- the company → JSON ---------------- */

fn convert(bytes: Vec<u8>) -> Result<String, String> {
    let co = Company::from_bytes(bytes).map_err(|e| e.to_string())?;
    let e = |x: qbw::Error| x.to_string();
    let mut j = J::new();
    j.raw("{\"format\":\"vaultbook-qbw\",\"version\":1,");

    /* info */
    let info = co.info().map_err(e)?;
    j.key("info");
    j.raw("{");
    j.key("name");
    j.str(&info.name);
    j.raw(",");
    j.key("legal_name");
    j.ostr(info.legal_name.as_deref());
    j.raw(",");
    j.key("address_lines");
    let legal = address_lines(&info.legal_address);
    j.lines(if info.address_lines.iter().any(|s| !s.trim().is_empty()) { &info.address_lines } else { &legal });
    j.raw(",");
    j.key("phone");
    j.ostr(info.phone.as_deref());
    j.raw(",");
    j.key("email");
    j.ostr(info.email.as_deref());
    j.raw(",");
    j.key("website");
    j.ostr(info.website.as_deref());
    j.raw(",");
    j.key("started");
    j.ostr(day(info.started).as_deref());
    j.raw(",");
    j.key("version_year");
    j.onum(info.version.year.map(i64::from));
    j.raw(",");
    j.key("version_update");
    j.onum(info.version.update.map(i64::from));
    j.raw(",");
    j.key("edition");
    j.ostr(info.version.edition.as_deref());
    j.raw("},");
    let fysm = co.preferences().map(|p| p.fiscal_year_start.number_from_month()).unwrap_or(1);
    j.key("fiscal_year_start_month");
    j.num(i64::from(fysm));
    j.raw(",");

    /* accounts */
    let accounts = co.accounts().map_err(e)?;
    j.key("accounts");
    j.cols(&["id", "full_name", "parent_id", "type", "statement", "number", "description", "active", "stored_balance"]);
    for (i, a) in accounts.iter().enumerate() {
        if i > 0 {
            j.raw(",");
        }
        j.raw("[");
        j.num(i64::from(a.id.number()));
        j.raw(",");
        j.str(accounts.full_name(a.id).unwrap_or(&a.name));
        j.raw(",");
        j.onum(a.parent.map(|p| i64::from(p.number())));
        j.raw(",");
        j.str(&a.account_type.to_string());
        j.raw(",");
        j.str(match a.account_type.statement() {
            Some(Statement::BalanceSheet) => "BS",
            Some(Statement::ProfitAndLoss) => "PL",
            None => "NP",
        });
        j.raw(",");
        j.ostr(a.number.as_deref());
        j.raw(",");
        j.ostr(a.description.as_deref());
        j.raw(",");
        j.bool(a.is_active);
        j.raw(",");
        j.money(a.stored.map(|s| s.amount));
        j.raw("]");
    }
    j.raw("]},");

    /* terms */
    let terms = co.terms().map_err(e)?;
    let term_name = |id: Option<qbw::TermsId>| id.and_then(|t| terms.get(t)).map(|t| t.name.clone());
    j.key("terms");
    j.cols(&["name", "due_days", "discount_days", "discount_percent", "due_day", "active"]);
    for (i, t) in terms.iter().enumerate() {
        if i > 0 {
            j.raw(",");
        }
        j.raw("[");
        j.str(&t.name);
        j.raw(",");
        j.num(i64::from(t.due_days));
        j.raw(",");
        j.num(i64::from(t.discount_days));
        j.raw(",");
        j.ostr(t.discount_percent.map(|d| d.normalize().to_string()).as_deref());
        j.raw(",");
        j.num(i64::from(t.due_day));
        j.raw(",");
        j.bool(t.is_active);
        j.raw("]");
    }
    j.raw("]},");

    /* names */
    let names = co.names().map_err(e)?;
    j.key("names");
    j.cols(&["id", "name", "kind", "active", "company", "first_name", "last_name", "contact", "email", "phone", "alt_phone", "fax", "address", "ship_address", "terms", "credit_limit", "is_1099", "since", "stored_balance"]);
    let mut first = true;
    for n in names.iter() {
        if !first {
            j.raw(",");
        }
        first = false;
        let c: Option<&Contact> = n.contact();
        let (kind, ship, terms_id, limit, is1099, since, stored) = match n {
            Name::Customer(x) => ("Customer", x.ship_to_addresses.iter().find(|s| Some(s.id) == x.ship_to).or(x.ship_to_addresses.first()).map(|s| address_lines(&s.address)), x.terms, x.credit_limit, false, x.opened, x.stored.map(|s| s.amount)),
            Name::Vendor(x) => ("Vendor", None, x.terms, x.credit_limit, x.is_1099, x.opened, x.stored.map(|s| s.amount)),
            Name::Employee(x) => ("Employee", None, None, None, false, x.hired, None),
            Name::Other(x) => ("Other", None, None, None, false, x.opened, None),
            _ => ("Other", None, None, None, false, None, None),
        };
        j.raw("[");
        j.num(i64::from(n.id().number()));
        j.raw(",");
        j.str(names.full_name(n.id()).unwrap_or(n.name()));
        j.raw(",");
        j.str(kind);
        j.raw(",");
        j.bool(n.is_active());
        j.raw(",");
        j.ostr(c.and_then(|c| c.company.as_deref()));
        j.raw(",");
        j.ostr(c.and_then(|c| c.first_name.as_deref()));
        j.raw(",");
        j.ostr(c.and_then(|c| c.last_name.as_deref()));
        j.raw(",");
        j.ostr(c.and_then(|c| c.contact.as_deref()));
        j.raw(",");
        j.ostr(c.and_then(|c| c.email.as_deref()));
        j.raw(",");
        j.ostr(c.and_then(|c| c.phone.as_deref()));
        j.raw(",");
        j.ostr(c.and_then(|c| c.alt_phone.as_deref().or(c.mobile.as_deref())));
        j.raw(",");
        j.ostr(c.and_then(|c| c.fax.as_deref()));
        j.raw(",");
        j.lines(&c.map(|c| address_lines(&c.address)).unwrap_or_default());
        j.raw(",");
        j.lines(&ship.unwrap_or_default());
        j.raw(",");
        j.ostr(term_name(terms_id).as_deref());
        j.raw(",");
        j.money(limit);
        j.raw(",");
        j.bool(is1099);
        j.raw(",");
        j.ostr(day(since).as_deref());
        j.raw(",");
        j.money(stored);
        j.raw("]");
    }
    j.raw("]},");

    /* items */
    let items = co.items().map_err(e)?;
    j.key("items");
    j.cols(&["id", "name", "kind", "active", "description", "price", "income_account", "purchase_description", "cost", "expense_account", "asset_account"]);
    for (i, it) in items.iter().enumerate() {
        if i > 0 {
            j.raw(",");
        }
        let acc = |id: Option<qbw::AccountId>| id.and_then(|a| accounts.full_name(a)).map(str::to_owned);
        j.raw("[");
        j.num(i64::from(it.id.number()));
        j.raw(",");
        j.str(items.full_name(it.id).unwrap_or(&it.name));
        j.raw(",");
        j.str(&it.kind.to_string());
        j.raw(",");
        j.bool(it.is_active);
        j.raw(",");
        j.ostr(it.sales.description.as_deref());
        j.raw(",");
        j.ostr(price(it.sales.price).as_deref());
        j.raw(",");
        j.ostr(acc(it.sales.account).as_deref());
        j.raw(",");
        j.ostr(it.purchase.as_ref().and_then(|p| p.description.as_deref()));
        j.raw(",");
        j.money(it.purchase.as_ref().and_then(|p| p.cost));
        j.raw(",");
        j.ostr(acc(it.purchase.as_ref().and_then(|p| p.account)).as_deref());
        j.raw(",");
        j.ostr(acc(it.stock.as_ref().and_then(|s| s.asset_account)).as_deref());
        j.raw("]");
    }
    j.raw("]},");

    /* classes */
    let classes = co.classes().map_err(e)?;
    j.key("classes");
    j.cols(&["id", "full_name", "active"]);
    for (i, c) in classes.iter().enumerate() {
        if i > 0 {
            j.raw(",");
        }
        j.raw("[");
        j.num(i64::from(c.id.number()));
        j.raw(",");
        j.str(classes.full_name(c.id).unwrap_or(&c.name));
        j.raw(",");
        j.bool(c.is_active);
        j.raw("]");
    }
    j.raw("]},");

    /* the ledger, and every transaction that posts */
    let ledger = co.ledger().map_err(e)?;
    let postings: Vec<qbw::ledger::Posting> = ledger.postings().collect();
    let texts = co.posting_texts(&postings).map_err(e)?;
    let mut order: Vec<TransactionId> = Vec::new();
    let mut seen: HashSet<TransactionId> = HashSet::new();
    let mut kinds: HashMap<TransactionId, TransactionKind> = HashMap::new();
    for p in &postings {
        if seen.insert(p.transaction) {
            order.push(p.transaction);
            kinds.insert(p.transaction, p.kind);
        }
    }
    let mut lines: HashMap<TransactionId, HashMap<qbw::LineId, Line>> = HashMap::new();
    let mut own_class: HashMap<TransactionId, Option<qbw::ClassId>> = HashMap::new();
    j.key("transactions");
    j.cols(&["id", "kind", "date", "number", "name", "memo", "total", "due_date", "terms", "voided", "posted"]);
    let mut first = true;
    for id in &order {
        let Ok(Some(t)) = co.transaction(*id) else { continue };
        if !first {
            j.raw(",");
        }
        first = false;
        j.raw("[");
        j.num(i64::from(t.id.number()));
        j.raw(",");
        j.str(&t.kind.to_string());
        j.raw(",");
        j.str(&t.date.format("%Y-%m-%d").to_string());
        j.raw(",");
        j.ostr(t.number.as_deref());
        j.raw(",");
        j.ostr(t.name.and_then(|n| names.full_name(n)));
        j.raw(",");
        j.ostr(t.memo.as_deref());
        j.raw(",");
        j.money(t.total);
        j.raw(",");
        j.ostr(day(t.due_date).as_deref());
        j.raw(",");
        j.ostr(t.terms_name.as_deref());
        j.raw(",");
        j.bool(t.is_voided());
        j.raw(",");
        j.bool(matches!(t.posting, PostingState::Posted));
        j.raw("]");
        own_class.insert(t.id, t.own_line.as_ref().and_then(|o| o.class));
        lines.insert(t.id, t.lines.into_iter().map(|l| (l.id, l)).collect());
    }
    j.raw("]},");

    j.key("ledger");
    j.cols(&["date", "txn_id", "kind", "account_id", "own", "name", "item", "amount", "cleared", "memo", "class", "qty", "rate"]);
    for (i, p) in postings.iter().enumerate() {
        if i > 0 {
            j.raw(",");
        }
        let line = lines.get(&p.transaction).and_then(|m| m.get(&p.line));
        let own = matches!(p.source, PostingSource::OwnLine);
        let class = if own { own_class.get(&p.transaction).copied().flatten() } else { line.and_then(|l| l.class) };
        let memo = texts.rows.get(i).and_then(|t| t.memo.clone()).or_else(|| if own { None } else { line.and_then(|l| l.description.clone()) });
        let line_item = matches!(p.source, PostingSource::Line);
        j.raw("[");
        j.str(&p.date.format("%Y-%m-%d").to_string());
        j.raw(",");
        j.num(i64::from(p.transaction.number()));
        j.raw(",");
        j.str(&p.kind.to_string());
        j.raw(",");
        j.num(i64::from(p.account.number()));
        j.raw(",");
        j.bool(own);
        j.raw(",");
        j.ostr(p.name.and_then(|n| names.full_name(n)));
        j.raw(",");
        j.ostr(p.item.and_then(|x| items.full_name(x)));
        j.raw(",");
        j.str(&p.amount.to_string());
        j.raw(",");
        j.str(cleared(p.cleared));
        j.raw(",");
        j.ostr(memo.as_deref());
        j.raw(",");
        j.ostr(class.and_then(|c| classes.full_name(c)));
        j.raw(",");
        j.ostr(if line_item { line.and_then(|l| l.quantity).map(|q| q.normalize().to_string()) } else { None }.as_deref());
        j.raw(",");
        j.ostr(if line_item { price(line.and_then(|l| l.rate)) } else { None }.as_deref());
        j.raw("]");
    }
    j.raw("]},");

    /* links: what each transaction paid, credited or took a discount on */
    j.key("links");
    j.cols(&["txn_id", "other_id", "relation", "amount"]);
    let mut first = true;
    for id in &order {
        // only what pays or credits other forms: payments, bill payments, credit memos, vendor credits, refunds
        let pays = kinds.get(id).is_some_and(|k| matches!(k, TransactionKind::Payment | TransactionKind::BillPaymentCheck | TransactionKind::BillPaymentCreditCard
            | TransactionKind::ElectronicBillPayment | TransactionKind::CreditMemo | TransactionKind::VendorCredit | TransactionKind::CustomerRefund | TransactionKind::RefundCheck));
        if !pays {
            continue;
        }
        let Ok(Some(links)) = co.links(*id) else { continue };
        for l in links.iter() {
            if !matches!(l.relation, Relation::AppliedTo | Relation::CreditedBy | Relation::DiscountOn) {
                continue;
            }
            if !first {
                j.raw(",");
            }
            first = false;
            j.raw("[");
            j.num(i64::from(id.number()));
            j.raw(",");
            j.num(i64::from(l.other.id.number()));
            j.raw(",");
            j.str(relation(l.relation));
            j.raw(",");
            j.money(l.amount);
            j.raw("]");
        }
    }
    j.raw("]},");

    /* QuickBooks' own figures against the postings */
    j.key("check");
    match co.check() {
        Ok(ck) => {
            j.raw("{\"compared\":[");
            for (i, c) in ck.compared.iter().enumerate() {
                if i > 0 {
                    j.raw(",");
                }
                j.raw("{");
                j.key("what");
                j.str(&c.what.to_string());
                j.raw(",");
                j.key("looked_at");
                j.num(c.looked_at as i64);
                j.raw(",");
                j.key("agreed");
                j.num(c.agreed as i64);
                j.raw("}");
            }
            j.raw("],\"findings\":[");
            for (i, f) in ck.findings.iter().take(500).enumerate() {
                if i > 0 {
                    j.raw(",");
                }
                let subject = match &f.subject {
                    Subject::Books => "the books".to_owned(),
                    Subject::Account(a) => accounts.full_name(*a).unwrap_or("an account").to_owned(),
                    Subject::Name(n) => names.full_name(*n).unwrap_or("a name").to_owned(),
                    Subject::Transaction(t) => format!("transaction {}", t.number()),
                    Subject::Item(x) | Subject::ItemAt(x, _) => items.full_name(*x).unwrap_or("an item").to_owned(),
                    Subject::Fact(k) => k.clone(),
                    _ => "something".to_owned(),
                };
                let fig = |x: Option<Figure>| match x {
                    Some(Figure::Money(m)) => Some(m.to_string()),
                    Some(Figure::Quantity(q)) => Some(q.normalize().to_string()),
                    _ => None,
                };
                j.raw("{");
                j.key("what");
                j.str(&f.what.to_string());
                j.raw(",");
                j.key("subject");
                j.str(&subject);
                j.raw(",");
                j.key("computed");
                j.ostr(fig(f.computed).as_deref());
                j.raw(",");
                j.key("expected");
                j.ostr(fig(f.expected).as_deref());
                j.raw(",");
                j.key("explained");
                j.bool(f.is_explained());
                j.raw("}");
            }
            j.raw("]}");
        }
        Err(_) => j.raw("{\"compared\":[],\"findings\":[]}"),
    }
    j.raw("}");
    Ok(j.0)
}

/// The JSON for a company file's bytes: the company, or `{ "error": ... }`.
pub fn convert_json(bytes: Vec<u8>) -> String {
    match convert(bytes) {
        Ok(s) => s,
        Err(msg) => {
            let mut j = J::new();
            j.raw("{\"error\":");
            j.str(&msg);
            j.raw("}");
            j.0
        }
    }
}

/* ---------------- the WebAssembly interface (same as the reader it replaces) ---------------- */

static mut OUT: Vec<u8> = Vec::new();

/// Room for `len` bytes, which the page fills with the file.
#[unsafe(no_mangle)]
pub extern "C" fn qbw_alloc(len: usize) -> *mut u8 {
    let mut v: Vec<u8> = Vec::with_capacity(len.max(1));
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}

/// Gives back room that `qbw_alloc` made and `qbw_convert` was not given.
///
/// # Safety
/// `ptr` and `len` must be those of one `qbw_alloc`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn qbw_free(ptr: *mut u8, len: usize) {
    // SAFETY: the page passes back what qbw_alloc gave it.
    unsafe { drop(Vec::from_raw_parts(ptr, 0, len.max(1))) };
}

/// Reads the file the page put at `ptr` (from `qbw_alloc(len)`) and returns where its JSON is.
///
/// # Safety
/// `ptr` and `len` must be those of one `qbw_alloc`, filled with `len` bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn qbw_convert(ptr: *mut u8, len: usize) -> *const u8 {
    // SAFETY: the page filled the room qbw_alloc(len) made with len bytes.
    let bytes = unsafe { Vec::from_raw_parts(ptr, len, len.max(1)) };
    let out = convert_json(bytes).into_bytes();
    // SAFETY: one thread; the page reads OUT only after this returns and before the next call.
    unsafe {
        OUT = out;
        (*std::ptr::addr_of!(OUT)).as_ptr()
    }
}

/// The length of the JSON that `qbw_convert` returned.
#[unsafe(no_mangle)]
pub extern "C" fn qbw_out_len() -> usize {
    // SAFETY: one thread, see qbw_convert.
    unsafe { (*std::ptr::addr_of!(OUT)).len() }
}
