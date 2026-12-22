// Black-box tests: start the real script, post to it, and look at what a pretend CRM receives.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const SCRIPT = process.env.SCRIPT ?? new URL('../receiver.mjs', import.meta.url).pathname;
const TOKEN = 'test-token-0123456789-abcdef';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((r) => { const s = http.createServer().listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); });

const lead = (over = {}) => ({ UNIQUE_QUERY_ID: '621654886', QUERY_TYPE: 'W', QUERY_TIME: '2026-12-22 14:05:09',
  SENDER_NAME: 'Test Buyer', SENDER_MOBILE: '+91-9999999999', SENDER_MOBILE_ALT: null, SENDER_PHONE: null,
  SENDER_EMAIL: 'Buyer@Example.com', SENDER_COMPANY: 'Example Industries', SENDER_CITY: 'Noida', SENDER_COUNTRY_ISO: 'IN',
  QUERY_PRODUCT_NAME: 'Hydraulic Pallet Truck', QUERY_MCAT_NAME: 'Pallet Trucks', QUERY_MESSAGE: 'I need this<br>Quantity: 2', ...over });
const push = (over) => ({ CODE: 200, STATUS: 'SUCCESS', RESPONSE: lead(over) });

async function start({ crm = (_, res) => res.end('ok'), env = {}, forward = true, dir } = {}) {
  const got = [];
  const crmServer = http.createServer((q, res) => { let b = ''; q.on('data', (c) => (b += c)); q.on('end', () => {
    const l = b ? JSON.parse(b) : null; crm(l, { end: (t) => { if (l) got.push(l); res.end(t); }, fail: (c) => { res.writeHead(c); res.end(); } }, q); }); });
  await new Promise((r) => crmServer.listen(0, r));
  const crmUrl = `http://127.0.0.1:${crmServer.address().port}/`;
  const own = dir ?? mkdtempSync(join(tmpdir(), 'lead-'));
  const port = await freePort();
  const child = spawn(process.execPath, ['--no-warnings', '--import', new URL('./speed-up.mjs', import.meta.url).href, SCRIPT],
    { cwd: own, env: { PATH: process.env.PATH, LEAD_TOKEN: TOKEN, PORT: port, FAKE_PULL: crmUrl + 'pull', ...(forward ? { FORWARD_URL: crmUrl } : {}), ...env } });
  let out = ''; child.stdout.on('data', (d) => (out += d)); child.stderr.on('data', (d) => (out += d));
  for (let i = 0; i < 100 && !out.includes('Waiting for leads'); i++) await wait(30);
  const base = `http://127.0.0.1:${port}`;
  const post = (path, body, type = 'application/json') => fetch(base + path, { method: 'POST', headers: { 'Content-Type': type }, body: typeof body === 'string' ? body : JSON.stringify(body) });
  const db = () => new DatabaseSync(join(own, 'leads.db'));
  const stop = async (keep) => { const gone = new Promise((r) => child.once('exit', r)); child.kill(); await gone; crmServer.closeAllConnections(); crmServer.close(); if (!keep) rmSync(own, { recursive: true, force: true }); };
  return { got, base, post, db, stop, dir: own, out: () => out };
}
const count = (s, t) => { const d = s.db(); const n = d.prepare(`SELECT count(*) n FROM ${t}`).get().n; d.close(); return n; };

test('IndiaMART: read correctly, answered 200, delivered once even when sent three times', async () => {
  const s = await start();
  for (let i = 0; i < 3; i++) { const r = await s.post(`/indiamart/${TOKEN}`, push()); assert.equal(r.status, 200); assert.equal(await r.text(), 'OK'); }
  await wait(300);
  assert.deepEqual(s.got, [{ source: 'indiamart', id: '621654886', type: 'W', time: '2026-12-22T14:05:09+05:30', name: 'Test Buyer',
    phone: '+919999999999', email: 'buyer@example.com', company: 'Example Industries', city: 'Noida', product: 'Hydraulic Pallet Truck',
    message: 'I need this\nQuantity: 2', doNotCall: false }]);
  assert.equal(count(s, 'raw'), 3);
  await s.stop();
});

test('JustDial: GET, form POST and JSON POST, answered RECEIVED', async () => {
  const s = await start();
  const q = (id, over = {}) => new URLSearchParams({ leadid: id, leadtype: 'category', prefix: 'Mr', name: 'Test Buyer', mobile: '9999999999', email: 'B@Example.com', date: '2026-12-22', time: '14:05:09', category: 'Pallet Truck Dealers', city: 'Noida', area: 'Sector 63', dncmobile: '0', ...over });
  const g = await fetch(`${s.base}/justdial/${TOKEN}?${q('G1')}`);
  assert.equal(g.status, 200); assert.equal(await g.text(), 'RECEIVED');
  assert.equal(await (await s.post(`/justdial/${TOKEN}`, String(q('P1', { dncmobile: '1' })), 'application/x-www-form-urlencoded')).text(), 'RECEIVED');
  assert.equal(await (await s.post(`/justdial/${TOKEN}`, { LeadID: 'J1', Mobile: '09999999999' })).text(), 'RECEIVED');
  await wait(300);
  assert.deepEqual(s.got.map((l) => l.id).sort(), ['G1', 'J1', 'P1']);
  const one = s.got.find((l) => l.id === 'G1');
  assert.deepEqual(one, { source: 'justdial', id: 'G1', type: 'category', time: '2026-12-22T14:05:09+05:30', name: 'Mr Test Buyer', phone: '+919999999999', email: 'b@example.com', company: '', city: 'Sector 63, Noida', product: 'Pallet Truck Dealers', message: '', doNotCall: false });
  assert.equal(s.got.find((l) => l.id === 'P1').doNotCall, true);
  assert.equal(s.got.find((l) => l.id === 'J1').phone, '+919999999999');
  await s.stop();
});

test('phone numbers', async () => {
  const s = await start();
  const cases = [['+91-9999999999', 'IN', '+919999999999'], ['9999999999', 'IN', '+919999999999'], ['09999999999', 'IN', '+919999999999'], ['919999999999', 'IN', '+919999999999'],
    ['+91 99999-99999', 'IN', '+919999999999'], ['00919999999999', 'IN', '+919999999999'], ['+971-501234567', 'AE', '+971501234567'], ['+65-91234567', 'SG', '+6591234567'],
    ['+62-81234567890', 'ID', '+6281234567890'], ['0120-4567890', 'IN', '1204567890'], ['+91-1204567890', 'IN', '911204567890'], ['99999', 'IN', '99999'], ['9123456789', 'SG', '9123456789']];
  for (const [i, [n, c]] of cases.entries()) await s.post(`/indiamart/${TOKEN}`, push({ UNIQUE_QUERY_ID: `p${i}`, SENDER_MOBILE: n, SENDER_COUNTRY_ISO: c }));
  await wait(400);
  for (const [i, [n, , want]] of cases.entries()) assert.equal(s.got.find((l) => l.id === `p${i}`)?.phone, want, n);
  await s.stop();
});

test('small print: filler name, other phone fields, email only, unknown type, odd time, no lead ID', async () => {
  const s = await start();
  await s.post(`/indiamart/${TOKEN}`, push({ UNIQUE_QUERY_ID: 'a', SENDER_NAME: 'IndiaMART Buyer', SENDER_MOBILE: '', SENDER_MOBILE_ALT: '+91-8888888888' }));
  await s.post(`/indiamart/${TOKEN}`, push({ UNIQUE_QUERY_ID: 'b', SENDER_MOBILE: null, QUERY_TYPE: 'NEW', QUERY_TIME: 'yesterday', QUERY_PRODUCT_NAME: '' }));
  for (const t of ['14:05:09', '14:05:09', '15:00:00']) await fetch(`${s.base}/justdial/${TOKEN}?mobile=9999999999&date=2026-12-22&time=${t}`);
  await wait(300);
  const [a, b] = ['a', 'b'].map((id) => s.got.find((l) => l.id === id));
  assert.equal(a.name, ''); assert.equal(a.phone, '+918888888888');
  assert.equal(b.phone, ''); assert.equal(b.email, 'buyer@example.com'); assert.equal(b.type, 'NEW'); assert.equal(b.time, null); assert.equal(b.product, 'Pallet Trucks');
  assert.equal(s.got.filter((l) => l.source === 'justdial').length, 2, 'same enquiry once, a later one again');
  await s.stop();
});

test('wrong or missing token gets 404 and nothing is saved', async () => {
  const s = await start();
  for (const p of ['/', '/indiamart', '/indiamart/', '/indiamart/wrong', `/other/${TOKEN}`, `/justdial/${TOKEN}x`]) assert.equal((await s.post(p, push())).status, 404, p);
  assert.equal(count(s, 'raw'), 0);
  await s.stop();
});

test('it refuses to start without a long token', async () => {
  const s = spawn(process.execPath, ['--no-warnings', SCRIPT], { cwd: tmpdir(), env: { PATH: process.env.PATH, LEAD_TOKEN: 'short' } });
  let err = ''; s.stderr.on('data', (d) => (err += d));
  assert.notEqual(await new Promise((r) => s.once('exit', r)), 0);
  assert.match(err, /24 or more/);
});

test('unreadable requests: kept in raw, answered 200, no lead, server still up', async () => {
  const s = await start();
  for (const b of ['{broken', { CODE: 200 }, 'null', { RESPONSE: {} }]) assert.equal((await s.post(`/indiamart/${TOKEN}`, b)).status, 200);
  assert.equal((await fetch(`${s.base}/justdial/${TOKEN}`)).status, 200);
  await wait(250);
  assert.equal(s.got.length, 0); assert.equal(count(s, 'raw'), 5);
  await s.post(`/indiamart/${TOKEN}`, push()); await wait(250);
  assert.equal(s.got.length, 1);
  await s.stop();
});

test('a slow CRM does not slow the reply', async () => {
  const s = await start({ crm: (_, res) => setTimeout(() => res.end('ok'), 1500) });
  const t = performance.now();
  assert.equal((await s.post(`/indiamart/${TOKEN}`, push())).status, 200);
  assert.ok(performance.now() - t < 500, String(performance.now() - t));
  await s.stop();
});

test('CRM down: every lead waits and arrives later, once', async () => {
  let up = false;
  const s = await start({ crm: (_, res) => (up ? res.end('ok') : res.fail(503)) });
  for (const id of ['1', '2', '3']) await s.post(`/indiamart/${TOKEN}`, push({ UNIQUE_QUERY_ID: id }));
  await wait(300); assert.equal(s.got.length, 0);
  up = true; await wait(500);
  assert.deepEqual(s.got.map((l) => l.id), ['1', '2', '3']);
  await s.stop();
});

test('one lead the CRM keeps refusing does not hold up the others', async () => {
  const s = await start({ crm: (l, res) => (l.id === 'bad' ? res.fail(400) : res.end('ok')) });
  for (const id of ['bad', 'good1', 'good2']) await s.post(`/indiamart/${TOKEN}`, push({ UNIQUE_QUERY_ID: id }));
  await wait(400);
  assert.deepEqual(s.got.map((l) => l.id), ['good1', 'good2']);
  await s.stop();
});

test('fifty leads at the same moment: each delivered once', async () => {
  const s = await start();
  await Promise.all(Array.from({ length: 50 }, (_, i) => s.post(`/indiamart/${TOKEN}`, push({ UNIQUE_QUERY_ID: String(1000 + i) }))));
  await wait(900);
  assert.equal(s.got.length, 50); assert.equal(new Set(s.got.map((l) => l.id)).size, 50);
  await s.stop();
});

test('restart with leads waiting: they are delivered, and old duplicates stay out', async () => {
  const a = await start({ crm: (_, res) => res.fail(503) });
  await a.post(`/indiamart/${TOKEN}`, push()); await wait(150); await a.stop(true);
  const b = await start({ dir: a.dir });
  await wait(400); assert.equal(b.got.length, 1);
  await b.post(`/indiamart/${TOKEN}`, push()); await wait(250); assert.equal(b.got.length, 1);
  await b.stop();
});

test('Hindi text split across network packets survives', async () => {
  const s = await start();
  const body = Buffer.from(JSON.stringify(push({ SENDER_NAME: 'राम कुमार' })));
  await new Promise((done) => {
    const r = http.request(`${s.base}/indiamart/${TOKEN}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': body.length } }, (res) => { res.resume(); res.on('end', done); });
    const at = body.indexOf(Buffer.from('राम')) + 1; r.write(body.subarray(0, at)); setTimeout(() => r.end(body.subarray(at)), 30);
  });
  await wait(250); assert.equal(s.got[0].name, 'राम कुमार');
  await s.stop();
});

test('a request over 1 MB is refused and not saved', async () => {
  const s = await start();
  const r = await s.post(`/indiamart/${TOKEN}`, 'x'.repeat(1_300_000)).catch((e) => e);
  assert.ok(r.status === 413 || r instanceof Error); assert.equal(count(s, 'raw'), 0);
  await s.post(`/indiamart/${TOKEN}`, push()); await wait(250); assert.equal(s.got.length, 1, 'still working');
  await s.stop();
});

test('Pull API backup: only missed leads are added; errors do not stop the server', async () => {
  let turn = 0; const asked = [];
  const answers = [{ CODE: 200, STATUS: 'SUCCESS', RESPONSE: [lead(), {}, lead({ UNIQUE_QUERY_ID: '700' })] }, { CODE: 204, MESSAGE: 'no leads' }, { CODE: 429, MESSAGE: 'slow down' }, 'not json'];
  const s = await start({ env: { INDIAMART_KEY: 'k+y' }, crm: (l, res, q) => { if (q.url.startsWith('/pull')) { asked.push(q.url); const a = answers[turn++ % 4]; res.end(typeof a === 'string' ? a : JSON.stringify(a)); } else res.end('ok'); } });
  await s.post(`/indiamart/${TOKEN}`, push());
  await wait(1100);
  assert.deepEqual(s.got.filter(Boolean).map((l) => l.id), ['621654886', '700']);
  assert.match(asked[0], /glusr_crm_key=k%2By$/); assert.ok(asked.length >= 4);
  assert.match(s.out(), /Pull API: 429 slow down/);
  await s.stop();
});

test('after 30 days personal details are wiped but the duplicate check still works', async () => {
  const a = await start(); await a.post(`/indiamart/${TOKEN}`, push()); await wait(250); await a.stop(true);
  const d = new DatabaseSync(join(a.dir, 'leads.db'));
  d.exec("UPDATE leads SET at = datetime('now','-31 days'); UPDATE raw SET at = datetime('now','-31 days')"); d.close();
  const b = await start({ dir: a.dir });
  const e = b.db(); assert.equal(e.prepare('SELECT lead FROM leads').get().lead, ''); assert.equal(e.prepare('SELECT count(*) n FROM raw').get().n, 0); e.close();
  await b.post(`/indiamart/${TOKEN}`, push()); await wait(250); assert.equal(b.got.length, 0);
  await b.stop();
});

test('without FORWARD_URL it prints the lead', async () => {
  const s = await start({ forward: false });
  await s.post(`/indiamart/${TOKEN}`, push()); await wait(250);
  assert.match(s.out(), /NEW LEAD \{"source":"indiamart","id":"621654886"/);
  await s.stop();
});
