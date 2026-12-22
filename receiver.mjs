// receiver.mjs - one webhook for IndiaMART and JustDial leads.
// Node.js 22.13 or newer, no npm packages. Start it with: node receiver.mjs
import http from 'node:http';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const { LEAD_TOKEN = '', FORWARD_URL, INDIAMART_KEY, PORT = 3000, DB_FILE = 'leads.db' } = process.env;
if (LEAD_TOKEN.length < 24) throw new Error('Set LEAD_TOKEN to 24 or more random characters');

const db = new DatabaseSync(DB_FILE);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 3000;
  CREATE TABLE IF NOT EXISTS raw (at TEXT DEFAULT CURRENT_TIMESTAMP, source TEXT, request TEXT);
  CREATE TABLE IF NOT EXISTS leads (at TEXT DEFAULT CURRENT_TIMESTAMP, source TEXT, id TEXT,
    lead TEXT, sent INTEGER DEFAULT 0, PRIMARY KEY (source, id));
`);
const keepRaw = db.prepare('INSERT INTO raw (source, request) VALUES (?, ?)');
const addLead = db.prepare('INSERT OR IGNORE INTO leads (source, id, lead) VALUES (?, ?, ?)');
const unsent = db.prepare('SELECT * FROM leads WHERE sent = 0 ORDER BY rowid');
const markSent = db.prepare('UPDATE leads SET sent = 1 WHERE source = ? AND id = ?');

const hash = (x) => createHash('sha256').update(String(x)).digest('hex');
const clean = (v) => String(v ?? '').replace(/<br\s*\/?>/gi, '\n').trim();

// Neither portal sends a time zone. Treat the time as Indian time.
const istTime = (s) => (/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(s) ? s.replace(' ', 'T') + '+05:30' : null);

// Indian mobiles become +91XXXXXXXXXX. Foreign numbers keep their own country code.
// Landlines and incomplete numbers get no "+": call those, don't WhatsApp them.
function phone(raw, country = 'IN') {
  const s = clean(raw);
  const d = s.replace(/\D/g, '').replace(/^0+/, '');
  if (/^91[6-9]\d{9}$/.test(d)) return '+' + d;
  if (country === 'IN' && !s.startsWith('+') && /^[6-9]\d{9}$/.test(d)) return '+91' + d;
  if (s.startsWith('+') && !d.startsWith('91') && d.length >= 8) return '+' + d;
  return d;
}

function fromIndiaMart(r) {
  const mobile = r.SENDER_MOBILE || r.SENDER_MOBILE_ALT || r.SENDER_PHONE;
  if (!mobile && !r.SENDER_EMAIL) throw new Error('no phone or email in it');
  return {
    id: clean(r.UNIQUE_QUERY_ID) || hash([mobile, r.SENDER_EMAIL, r.QUERY_TIME]),
    type: clean(r.QUERY_TYPE), // W enquiry, B buy lead, P phone call, BIZ catalogue view, WA WhatsApp
    time: istTime(r.QUERY_TIME),
    name: clean(r.SENDER_NAME).replace(/^IndiaMART Buyer$/, ''), // filler for "no name given"
    phone: phone(mobile, r.SENDER_COUNTRY_ISO || 'IN'),
    email: clean(r.SENDER_EMAIL).toLowerCase(),
    company: clean(r.SENDER_COMPANY),
    city: clean(r.SENDER_CITY),
    product: clean(r.QUERY_PRODUCT_NAME || r.QUERY_MCAT_NAME),
    message: clean(r.QUERY_MESSAGE),
    doNotCall: false,
  };
}

function fromJustDial(params) {
  const p = Object.fromEntries(Object.entries(params).map(([k, v]) => [k.toLowerCase(), clean(v)]));
  const mobile = p.mobile || p.phone;
  if (!mobile && !p.email) throw new Error('no phone or email in it');
  return {
    id: p.leadid || hash([mobile, p.email, p.date, p.time]),
    type: p.leadtype ?? '',
    time: istTime(`${p.date} ${p.time}`),
    name: [p.prefix, p.name].filter(Boolean).join(' '),
    phone: phone(mobile),
    email: (p.email ?? '').toLowerCase(),
    company: p.company ?? '',
    city: [p.area, p.city].filter(Boolean).join(', '),
    product: p.category ?? '',
    message: '',
    doNotCall: p.dncmobile === '1' || p.dncphone === '1', // going by the names; confirm with JustDial
  };
}

function store(source, read) {
  try {
    const lead = read();
    addLead.run(source, lead.id, JSON.stringify({ source, ...lead })); // a repeated ID is ignored
  } catch (e) {
    console.error(`${source}: request kept in the raw table, but not read as a lead (${e.message})`);
  }
}

http.createServer(async (req, res) => {
  const reply = (code, text) => res.writeHead(code, { 'Content-Type': 'text/plain' }).end(text);
  try {
    const url = new URL(req.url, 'http://localhost');
    const [, source, token] = url.pathname.split('/');
    if (!['indiamart', 'justdial'].includes(source) || hash(token) !== hash(LEAD_TOKEN)) return reply(404, 'Not found');

    req.setEncoding('utf8');
    let body = '';
    for await (const chunk of req) if ((body += chunk).length > 1e6) return reply(413, 'Too large');

    // 1. Keep the request exactly as it came.
    keepRaw.run(source, JSON.stringify({ method: req.method, query: url.search, body }));

    // 2. Read the lead. If that fails, the request is still in the raw table.
    if (source === 'indiamart') store(source, () => fromIndiaMart(JSON.parse(body).RESPONSE));
    else {
      store(source, () => fromJustDial({
        ...Object.fromEntries(url.searchParams),
        ...(body.startsWith('{') ? JSON.parse(body) : Object.fromEntries(new URLSearchParams(body))),
      }));
    }

    // 3. Answer now. Your CRM can be slow; the portal shouldn't have to wait for it.
    reply(200, source === 'justdial' ? 'RECEIVED' : 'OK');
    deliver();
  } catch (e) {
    console.error(e);
    if (!res.headersSent) reply(500, 'Error'); // nothing was saved, so let the portal try again
  }
}).listen(PORT, () => console.log(`Waiting for leads on port ${PORT}`));

// Hand each new lead to your CRM. One that fails stays unsent and is tried again.
let busy = false;
async function deliver() {
  if (busy) return;
  busy = true;
  try {
    for (const row of unsent.all()) await sendToCrm(row);
  } finally {
    busy = false;
  }
}
async function sendToCrm({ source, id, lead }) {
  try {
    if (FORWARD_URL) {
      const r = await fetch(FORWARD_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: lead,
        signal: AbortSignal.timeout(10_000),
      });
      if (!r.ok) throw new Error(`your CRM answered ${r.status}`);
    } else {
      console.log('NEW LEAD', lead);
    }
    markSent.run(source, id);
  } catch (e) {
    console.error(`${source} lead ${id} will be tried again: ${e.message}`);
  }
}
setInterval(deliver, 15_000);

// Wipe personal details after 30 days. The lead IDs stay, so duplicates are still caught.
const tidy = () => db.exec(`
  DELETE FROM raw WHERE at < datetime('now', '-30 days');
  UPDATE leads SET lead = '' WHERE sent = 1 AND at < datetime('now', '-30 days');
`);
tidy();
setInterval(tidy, 86_400_000);

// Optional backup: ask IndiaMART for leads the push missed. Without dates, the Pull API
// returns everything since your last call. Never call it more than once in 5 minutes.
async function pullMissed() {
  try {
    const r = await fetch(`https://mapi.indiamart.com/wservce/crm/crmListing/v2/?glusr_crm_key=${encodeURIComponent(INDIAMART_KEY)}`);
    const data = await r.json();
    if (Number(data.CODE) === 204) return; // no leads since the last call
    if (Number(data.CODE) !== 200) throw new Error(`${data.CODE} ${data.MESSAGE}`);
    keepRaw.run('indiamart', JSON.stringify(data));
    for (const lead of data.RESPONSE) store('indiamart', () => fromIndiaMart(lead));
    deliver();
  } catch (e) {
    console.error('IndiaMART Pull API:', e.message);
  }
}
if (INDIAMART_KEY) setInterval(pullMissed, 15 * 60_000);
