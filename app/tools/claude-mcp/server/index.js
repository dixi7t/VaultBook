#!/usr/bin/env node
/* VaultBook MCP server (stdio). Newline-delimited JSON-RPC on stdin/stdout; messages for people go to stderr.
 * Speaks both protocol families: the initialize handshake (2024-11-05 … 2025-11-25) and the stateless 2026-07-28 revision.
 * No dependencies and no network code. */
'use strict';
const os = require('os'), path = require('path');
const { OB } = require('./engine');
const { Folder } = require('./folder');
const { TOOLS, call, INSTRUCTIONS } = require('./tools');

const HANDSHAKE = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'], STATELESS = '2026-07-28';
const META = 'io.modelcontextprotocol/';
const INFO = { name: 'vaultbook', title: 'VaultBook', version: OB.schema.APP_VERSION };
const env = (k) => { const v = process.env[k] || ''; return /^\$\{.*\}$/.test(v) ? '' : v; };   // an unset option can arrive as its placeholder
const folder = new Folder(path.resolve(env('VAULTBOOK_FOLDER') || process.argv[2] || path.join(os.homedir(), 'VaultBook Claude')), [env('VAULTBOOK_PASSWORD'), env('VAULTBOOK_PASSWORD_2'), env('VAULTBOOK_PASSWORD_3')]);
try { folder.prepare(); } catch (e) { process.stderr.write('VaultBook: cannot make the folder ' + folder.root + ': ' + e.message + '\n'); }

const send = (m) => process.stdout.write(JSON.stringify(m) + '\n');
const error = (id, code, message, data) => send({ jsonrpc: '2.0', id: id === undefined ? null : id, error: Object.assign({ code, message }, data ? { data } : {}) });

async function handle(m) {
  if (!m || m.jsonrpc !== '2.0' || typeof m.method !== 'string') { if (m && m.method === undefined && (m.result || m.error)) return; return error(m && m.id, -32600, 'Invalid request'); }
  if (m.id === undefined) return;   // notifications need no answer
  const p = m.params || {}, asked = p._meta && p._meta[META + 'protocolVersion'], modern = asked === STATELESS;
  if (asked && !modern) return error(m.id, -32022, 'Unsupported protocol version', { supported: [STATELESS], requested: asked });
  const reply = (r, cache) => send({ jsonrpc: '2.0', id: m.id, result: modern ? Object.assign({ resultType: 'complete' }, r, cache ? { ttlMs: 3600000, cacheScope: 'private' } : {}, { _meta: { [META + 'serverInfo']: INFO } }) : r });
  switch (m.method) {
    case 'initialize': return reply({ protocolVersion: HANDSHAKE.includes(p.protocolVersion) ? p.protocolVersion : HANDSHAKE[0], capabilities: { tools: {} }, serverInfo: INFO, instructions: INSTRUCTIONS });
    case 'server/discover': return modern ? reply({ supportedVersions: [STATELESS], capabilities: { tools: {} }, instructions: INSTRUCTIONS }, true) : error(m.id, -32601, 'Method not found');
    case 'ping': return reply({});
    case 'tools/list': return reply({ tools: TOOLS }, true);
    case 'tools/call': {
      if (!TOOLS.some((t) => t.name === p.name)) return error(m.id, -32602, 'Unknown tool: ' + p.name);
      try { return reply({ content: [{ type: 'text', text: await call(folder, p.name, p.arguments || {}) }], isError: false }); }
      catch (e) { return reply({ content: [{ type: 'text', text: e.message || String(e) }], isError: true }); }
    }
    default: return error(m.id, -32601, 'Method not found: ' + m.method);
  }
}

let buf = '', queue = Promise.resolve();   // one request at a time: reports share one open company
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => {
  buf += d;
  for (let i; (i = buf.indexOf('\n')) >= 0;) {
    const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
    if (!line) continue;
    queue = queue.then(() => { let m; try { m = JSON.parse(line); } catch (e) { return error(null, -32700, 'Parse error'); } return handle(m); }).catch((e) => process.stderr.write('VaultBook: ' + (e.stack || e) + '\n'));
  }
});
process.stdin.on('end', () => queue.then(() => process.exit(0)));
console.log = console.info = console.debug = (...a) => process.stderr.write(a.join(' ') + '\n');   // stdout belongs to the protocol
