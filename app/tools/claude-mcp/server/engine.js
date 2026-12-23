/* VaultBook MCP server — loads VaultBook's own engine files, unchanged, into Node.
 * In the packed add-on they sit in ../engine; when run from the repository they are read from app/js.
 * The report files (ui-reports.js …) are screen code: each report returns its rows as plain data (`matrix`) next to its
 * HTML, so with an inert stand-in for the browser page they give the same figures here as on screen. */
'use strict';
const fs = require('fs'), path = require('path');
const packed = path.join(__dirname, '..', 'engine');
const dir = fs.existsSync(packed) ? packed : path.join(__dirname, '..', '..', '..', 'js');

if (!globalThis.crypto) globalThis.crypto = require('crypto').webcrypto;

const FILES = ['util', 'schema', 'crypto', 'ledger', 'reports', 'statements', 'backup', 'xlsx', 'pdf', 'report-model', 'invoice-layout', 'designer', 'workbook', 'importer', 'qbimport', 'paste', 'qbexport', 'business',
  'inventory', 'projects', 'doccenter', 'calendar', 'sales', 'taxreports', 'bankfeed', 'bankplus', 'registers', 'reclass', 'find', 'recon-report', 'paydays', 'qbsend', 'qbsync', 'qbfull', 'paystub', 'paydocs', 'intel',
  'merchants', 'hints', 'close', 'qbupdate', 'ebitda', 'report-catalog', 'report-shape', 'cpa-reports', 'claude'];
const SCREEN = ['prefs', 'ui-core', 'ui-reports', 'ui-cpareports', 'ui-ebitda'];

FILES.forEach((f) => require(path.join(dir, f + '.js')));
const OB = globalThis.OB;

/* an object that accepts any property, call or assignment and does nothing */
const inert = () => {
  const f = function () {};
  const p = new Proxy(f, {
    get: (t, k) => (k === Symbol.toPrimitive ? () => '' : k === Symbol.iterator ? function* () {} : k === 'length' ? 0 : k === 'then' ? undefined : k === 'hash' ? '' : p),
    set: () => true, apply: () => p, construct: () => p, has: () => true
  });
  return p;
};
let screens = false;
function loadReports() {
  if (screens) return;
  const page = inert();
  globalThis.window = globalThis; globalThis.document = page; globalThis.location = { hash: '', search: '', href: '', replace() {} };
  if (!globalThis.addEventListener) globalThis.addEventListener = () => {};
  SCREEN.forEach((f) => {
    require(path.join(dir, f + '.js'));
    if (f !== 'ui-core') return;
    // the few helpers of ui-tally.js that reports call, without its keyboard and menu code
    const UI = OB.ui, U = OB.util;
    UI.workDate = () => U.today();
    UI.period = () => null;
    UI.currentPeriod = () => ({ from: U.fiscalYearStart(U.today(), UI.book.company.fiscalYearStartMonth || 1), to: U.today() });
    UI.defaultRange = (r) => r || 'fyToDate';
    UI.defaultYear = (y) => String(y);
    UI.periodHref = (h) => h;
    UI.undatedHash = (h) => h;
    UI.ledgerFrom = () => '1900-01-01';
    UI.rk = () => '';                        // row marks for reclassifying on screen
    UI.chart = new Proxy({}, { get: () => () => '' });
  });
  screens = true;
}
module.exports = { OB, loadReports, FILES, SCREEN };
