/* VaultBook MCP server — the shared folder: reads books, writes proposals, reads results. Never writes to books/ or results/. */
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { OB } = require('./engine');
const C = OB.claude;

const BOOK = /^[A-Za-z0-9_-]{1,80}\.json$/;

class Folder {
  constructor(root, passwords) {
    this.root = root; this.passwords = (passwords || []).filter(Boolean); this.cache = new Map();
    this.books = path.join(root, 'books'); this.proposals = path.join(root, 'proposals'); this.results = path.join(root, 'results'); this.reports = path.join(root, 'reports');
  }
  /** Make the folder on first start, so it is there to pick in VaultBook. */
  prepare() {
    fs.mkdirSync(this.root, { recursive: true });
    this.write(this.root, 'addon.json', JSON.stringify({ format: C.ADDON_FORMAT, version: OB.schema.APP_VERSION, startedAt: new Date().toISOString() }));   // lets VaultBook confirm that both sides use this folder
  }

  /** [{ id, name, file, savedAt, protected, error }] without opening protected companies. */
  async list() {
    let names = [];
    try { names = fs.readdirSync(this.books).filter((f) => BOOK.test(f)); } catch (e) { return []; }
    const out = [];
    for (const f of names) {
      const id = f.slice(0, -5);
      try { const c = await this.open(id); out.push({ id, name: c.book.company.name, savedAt: c.savedAt, protected: !!c.key }); }
      catch (e) { out.push({ id, name: e.companyName || id, error: e.message }); }
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  /** The company as a Book in memory; read again whenever VaultBook has saved a newer copy. */
  async open(id) {
    const file = path.join(this.books, id + '.json');
    if (!BOOK.test(id + '.json') || !fs.existsSync(file)) throw new Error('VaultBook is not sharing a company with the id "' + id + '".');
    const st = fs.statSync(file), hit = this.cache.get(id), stamp = st.mtimeMs + ':' + st.size;
    if (hit && hit.stamp === stamp) return hit;
    let raw;
    try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { throw new Error('The shared copy of this company could not be read. Press "Update now" on the Claude page in VaultBook.'); }
    let key = null, copy = raw;
    if (raw.encrypted) {
      let opened = null;
      for (const p of this.passwords) { try { opened = await OB.backup.decrypt(raw, p, 'password'); break; } catch (e) { /* next password */ } }
      if (!opened) {
        const e = new Error('This company is password protected. ' + (this.passwords.length ? 'None of the saved passwords opens it.' : 'No password is saved.') + ' Add its password in Claude > Settings > Extensions > VaultBook.');
        e.companyName = raw.companyName; throw e;
      }
      copy = opened.inner; key = opened.dek;
    }
    if (copy.format !== OB.schema.BACKUP_FORMAT || !copy.data || !copy.data.company) throw new Error('The shared copy of this company is not a VaultBook file.');
    if (copy.checksum && OB.backup.checksum(copy.data) !== copy.checksum) throw new Error('The shared copy of this company is damaged. Press "Update now" on the Claude page in VaultBook.');
    if (copy.data.company.id !== id) throw new Error('The shared copy does not match its file name.');
    const newer = copy.data.company.dataVersion > OB.schema.DATA_VERSION;
    if (newer) throw new Error('These books were saved by a newer VaultBook. Download the VaultBook add-on for Claude again from the Claude page in VaultBook.');
    const book = OB.Book.fromData(new OB.MemoryAdapter(), copy.data);
    const audit = copy.audit || { chained: 0, legacy: 0, problems: [] };
    book.verifyAudit = () => audit;   // the real chain was checked by VaultBook when it saved this copy
    const c = { id, book, key, stamp, savedAt: copy.createdAt, appVersion: copy.appVersion, period: copy.period || null, audit };
    this.cache.set(id, c);
    return c;
  }

  /** Company by id or name; the only one when there is just one. */
  async find(who) {
    const list = await this.list();
    if (!list.length) throw new Error('VaultBook is not sharing any company yet. In VaultBook open Company > Claude, choose the folder "' + this.root + '" and turn on sharing for the open company.');
    const k = String(who || '').trim().toLowerCase();
    const hit = k ? list.filter((c) => c.id.toLowerCase() === k || c.name.toLowerCase() === k) : list;
    const part = hit.length || !k ? hit : list.filter((c) => c.name.toLowerCase().includes(k));
    if (part.length !== 1) throw new Error((part.length ? 'Say which company: ' : 'No shared company is called "' + who + '". Shared: ') + (part.length ? part : list).map((c) => c.name).join('; ') + '.');
    return this.open(part[0].id);
  }

  write(dir, name, data) {
    fs.mkdirSync(dir, { recursive: true });
    const tmp = path.join(dir, '.' + name + '.' + process.pid + '.tmp');
    fs.writeFileSync(tmp, data, { mode: 0o600 }); fs.renameSync(tmp, path.join(dir, name));
    return path.join(dir, name);
  }
  async propose(c, summary, changes) {
    const now = new Date();
    const id = 'p-' + now.toISOString().slice(0, 10).replace(/-/g, '') + '-' + crypto.randomBytes(6).toString('hex');
    const p = { format: C.PROPOSAL_FORMAT, v: 1, id, companyId: c.id, createdAt: now.toISOString(), summary, basedOn: c.savedAt, changes };
    this.write(this.proposals, id + '.json', await C.seal(c.key, p));
    return p;
  }
  /** This company's proposals, newest first, each with its result. */
  async history(c) {
    let names = [];
    try { names = fs.readdirSync(this.proposals).filter((f) => C.ID.test(f.slice(0, -5)) && f.endsWith('.json')); } catch (e) { return []; }
    const out = [];
    for (const f of names) {
      try {
        const text = fs.readFileSync(path.join(this.proposals, f), 'utf8'), head = JSON.parse(text);
        if (head.companyId !== c.id) continue;
        const p = C.checkProposal(await C.unseal(c.key, text), c.id);
        out.push({ proposal: p, result: await this.result(c, p.id) });
      } catch (e) { /* not one of ours, or half written: skip */ }
    }
    return out.sort((a, b) => b.proposal.createdAt.localeCompare(a.proposal.createdAt));
  }
  async result(c, id) {
    const file = path.join(this.results, id + '.json');
    if (!fs.existsSync(file)) return null;
    const r = await C.unseal(c.key, fs.readFileSync(file, 'utf8'));
    return r && r.format === C.RESULT_FORMAT && r.id === id ? r : null;
  }
  async withdraw(c, id) {
    const h = (await this.history(c)).find((x) => x.proposal.id === id);
    if (!h) throw new Error('There is no proposal "' + id + '" for this company.');
    if (h.result) throw new Error('The user has already started deciding on this proposal, so it stays in VaultBook.');
    fs.unlinkSync(path.join(this.proposals, id + '.json'));
  }
  saveReport(name, bytes) {
    const base = OB.util.safeFileName(name).slice(0, 120) || 'Report';
    let n = base + '.xlsx', i = 2;
    while (fs.existsSync(path.join(this.reports, n))) n = base + ' (' + i++ + ').xlsx';
    return this.write(this.reports, n, Buffer.from(bytes));
  }
}
module.exports = { Folder };
