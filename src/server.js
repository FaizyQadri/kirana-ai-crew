import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { timingSafeEqual, createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { config, ROOT, LIMITS } from './config.js';
import { openDb } from './db.js';
import { AGENTS } from './agents.js';
import { TOOLS } from './tools.js';
import { createCrew } from './crew.js';
import { decide, askHuman } from './approvals.js';
import { ToolError, products, cartView, setQty, clearCart, daily, daysTo, audit } from './store.js';
import { listBrains, getBrain } from './brains/index.js';
import { dayKey } from './seed.js';

const FILES = { '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/style.css': ['style.css', 'text/css'] };
const HEADERS = {
  'content-security-policy': "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cache-control': 'no-store'
};
class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const hash = s => createHash('sha256').update(String(s)).digest();

export function snapshot(db) {
  const now = Date.now();
  const names = Object.fromEntries(products(db).map(p => [p.sku, p.name]));
  const parse = (rows, ...keys) => rows.map(r => ({ ...r, ...Object.fromEntries(keys.map(k => [k, JSON.parse(r[k])])) }));
  return {
    products: products(db).map(p => ({ ...p, days_left: daysTo(p.expiry, now) })), names,
    cart: cartView(db),
    customers: db.all('SELECT * FROM customers ORDER BY khata DESC').map(c => ({ ...c, days: c.khata_since ? Math.floor((now - c.khata_since) / 86400000) : 0 })),
    approvals: db.all("SELECT id, kind, level, agent, title, detail FROM approvals WHERE status = 'pending' ORDER BY id DESC"),
    sales: daily(db, 14, now),
    bills: db.all('SELECT s.id, s.ts, s.method, s.total, c.name AS customer FROM sales s LEFT JOIN customers c ON c.id = s.customer_id ORDER BY s.id DESC LIMIT 8'),
    orders: parse(db.all('SELECT o.*, c.name AS customer FROM orders o JOIN customers c ON c.id = o.customer_id'), 'items'),
    refunds: db.all('SELECT * FROM refunds'), tickets: db.all('SELECT * FROM tickets ORDER BY id DESC LIMIT 10'),
    purchaseOrders: parse(db.all('SELECT po.*, s.name AS supplier FROM purchase_orders po JOIN suppliers s ON s.id = po.supplier_id ORDER BY po.id DESC'), 'items'),
    outbox: db.all('SELECT * FROM outbox ORDER BY id DESC LIMIT 20'),
    chat: db.all('SELECT * FROM (SELECT * FROM chat ORDER BY id DESC LIMIT 40) ORDER BY id'),
    report: parse(db.all('SELECT * FROM reports ORDER BY id DESC LIMIT 1'), 'steps')[0] || null,
    audit: db.all('SELECT * FROM audit ORDER BY id DESC LIMIT 60')
  };
}

export function createApp({ db, brains = { list: listBrains, get: getBrain }, pin = config.managerPin }) {
  const crew = createCrew({ db, getBrain: brains.get });
  let wrong = 0, lockedUntil = 0;

  function checkPin(value) {
    if (Date.now() < lockedUntil) throw new HttpError(429, 'PIN lock hai, ek minute baad try karo.');
    if (timingSafeEqual(hash(value), hash(pin))) { wrong = 0; return; }
    if (++wrong >= 5) { wrong = 0; lockedUntil = Date.now() + 60000; }
    throw new HttpError(403, 'Manager PIN galat hai.');
  }
  async function pickBrain(id) {
    const { list, active } = await brains.list();
    const chosen = list.find(b => b.id === (id || active));
    if (!chosen?.ready) throw new HttpError(503, 'Yeh AI abhi chalu nahi hai. Ollama chalao ya doosra dimaag chuno.');
    return chosen.id;
  }
  async function stream(res, job) {
    res.writeHead(200, { ...HEADERS, 'content-type': 'application/x-ndjson' });
    const emit = e => { if (!res.destroyed) res.write(JSON.stringify(e) + '\n'); };
    try { await job(emit); } catch (e) {
      console.error(e);
      emit({ type: 'error', text: `AI se jawab nahi aaya: ${e.message}` });
    }
    emit({ type: 'state', state: snapshot(db) });
    res.end();
  }

  const routes = {
    'POST /api/chat': async (body, res) => {
      const text = String(body.text || '').trim();
      if (!text || text.length > 1000) throw new HttpError(400, 'Message 1 se 1000 akshar ka hona chahiye.');
      const brain = await pickBrain(body.brain);
      return stream(res, emit => crew.chat(brain, text, emit));
    },
    'POST /api/day-close': async (body, res) => {
      const brain = await pickBrain(body.brain);
      return stream(res, emit => crew.dayClose(brain, emit));
    },
    'POST /api/decision': body => {
      const a = db.get("SELECT * FROM approvals WHERE id = ? AND status = 'pending'", Number(body.id));
      if (!a) throw new HttpError(409, 'Yeh approval ab valid nahi hai.');
      const manager = a.level === 'manager';
      if (manager && body.approve === true) checkPin(body.pin);
      return decide(db, a.id, body.approve === true, manager ? 'manager' : 'cashier');
    },
    'POST /api/cart': body => {
      if (body.clear) clearCart(db); else setQty(db, String(body.sku), Number(body.qty));
      audit(db, 'cashier', 'cart', body);
    },
    'POST /api/receive': body => {
      const po = db.get("SELECT * FROM purchase_orders WHERE id = ? AND status = 'ordered'", Number(body.id));
      if (!po) throw new HttpError(409, 'Yeh order receive ho chuka hai.');
      askHuman(db, { kind: 'receive_po', level: 'manager', agent: 'inventory', title: `PO-${po.id} ka maal aa gaya`, detail: 'Stock mein jod dein?', payload: { id: po.id }, dedupe: `receive:${po.id}` });
    },
    'POST /api/reset': body => { checkPin(body.pin); db.reset(); }
  };

  const server = http.createServer(async (req, res) => {
    const send = (status, data) => { res.writeHead(status, { ...HEADERS, 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
    try {
      const host = (req.headers.host || '').replace(/:\d+$/, '');
      if (!['localhost', '127.0.0.1'].includes(host)) throw new HttpError(403, 'Sirf localhost se khulta hai.');
      const path = req.url.split('?')[0];
      if (req.method === 'GET' && FILES[path]) {
        const [name, type] = FILES[path];
        const file = await readFile(`${ROOT}public/${name}`);
        res.writeHead(200, { ...HEADERS, 'content-type': `${type}; charset=utf-8` });
        return res.end(file);
      }
      if (req.method === 'GET' && path === '/api/state') {
        const agents = Object.values(AGENTS).map(a => ({ id: a.id, name: a.name, short: a.short, tools: a.tools.map(t => ({ name: t, description: TOOLS[t].description })) }));
        return send(200, { app: 'kirana-ai-crew', brains: await brains.list(), agents, limits: LIMITS, state: snapshot(db) });
      }
      const route = routes[`${req.method} ${path}`];
      if (!route) throw new HttpError(404, 'Nahi mila.');
      if (!/^application\/json\b/.test(req.headers['content-type'] || '')) throw new HttpError(415, 'JSON bhejo.');
      let raw = '';
      for await (const chunk of req) { raw += chunk; if (raw.length > 20000) throw new HttpError(413, 'Bahut bada request.'); }
      let body;
      try { body = JSON.parse(raw || '{}'); } catch { throw new HttpError(400, 'JSON galat hai.'); }
      if (path === '/api/chat' || path === '/api/day-close') return await route(body, res);
      const result = await crew.exclusive(() => route(body));
      send(200, { result: result || null, state: snapshot(db) });
    } catch (e) {
      const status = e.status || (e instanceof ToolError ? 409 : 500);
      if (status === 500) console.error(e);
      if (res.headersSent) return res.end();
      send(status, { error: status === 500 ? 'Server mein dikkat aayi.' : e.message });
    }
  });
  return { server, crew, pickBrain };
}

export function shouldClose(now, at, lastRun) {
  if (!/^\d{2}:\d{2}$/.test(at)) return false;
  const time = now.toTimeString().slice(0, 5);
  return time === at && lastRun !== dayKey(now);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const db = openDb(config.dbPath);
  const app = createApp({ db });
  app.server.listen(config.port, '127.0.0.1', async () => {
    const { list, active } = await listBrains();
    console.log(`Kirana AI Crew: http://localhost:${config.port}`);
    console.log(`Dimaag: ${list.find(b => b.id === active).label}`);
  });
  let last = '';
  if (config.dayCloseAt) setInterval(async () => {
    const now = new Date();
    if (!shouldClose(now, config.dayCloseAt, last)) return;
    last = dayKey(now);
    try { await app.crew.dayClose(await app.pickBrain()); console.log('Day close report taiyaar.'); } catch (e) { console.error(e); }
  }, 20000);
}
