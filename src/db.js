import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { SUPPLIERS, PRODUCTS, CUSTOMERS, ORDERS, seedRows } from './seed.js';
import { computeBill } from './money.js';

const SCHEMA = `
CREATE TABLE suppliers (id TEXT PRIMARY KEY, name TEXT, phone TEXT, lead_days INTEGER);
CREATE TABLE products (sku TEXT PRIMARY KEY, name TEXT, alias TEXT, mrp INTEGER, cost INTEGER, gst INTEGER,
  stock INTEGER CHECK (stock >= 0), min INTEGER, on_order INTEGER DEFAULT 0, supplier_id TEXT REFERENCES suppliers(id), expiry TEXT);
CREATE TABLE customers (id TEXT PRIMARY KEY, name TEXT, phone TEXT, khata INTEGER CHECK (khata >= 0), khata_limit INTEGER, khata_since INTEGER, points INTEGER);
CREATE TABLE cart_items (sku TEXT PRIMARY KEY REFERENCES products(sku), qty INTEGER CHECK (qty > 0));
CREATE TABLE cart (id INTEGER PRIMARY KEY CHECK (id = 1), customer_id TEXT, discount REAL DEFAULT 0, rev INTEGER DEFAULT 0);
CREATE TABLE sales (id INTEGER PRIMARY KEY, ts INTEGER, customer_id TEXT, method TEXT, total INTEGER, cost INTEGER, bill TEXT);
CREATE TABLE sale_items (sale_id INTEGER REFERENCES sales(id), sku TEXT, qty INTEGER, net INTEGER, cost INTEGER);
CREATE TABLE khata_entries (id INTEGER PRIMARY KEY, ts INTEGER, customer_id TEXT, type TEXT, amount INTEGER, method TEXT);
CREATE TABLE orders (id TEXT PRIMARY KEY, customer_id TEXT, status TEXT, delivered_at INTEGER, items TEXT);
CREATE TABLE refunds (id INTEGER PRIMARY KEY, ts INTEGER, order_id TEXT, sku TEXT, amount INTEGER, reason TEXT, UNIQUE (order_id, sku));
CREATE TABLE tickets (id INTEGER PRIMARY KEY, ts INTEGER, summary TEXT, priority TEXT);
CREATE TABLE purchase_orders (id INTEGER PRIMARY KEY, ts INTEGER, supplier_id TEXT, items TEXT, total INTEGER, status TEXT);
CREATE TABLE outbox (id INTEGER PRIMARY KEY, ts INTEGER, kind TEXT, recipient TEXT, body TEXT);
CREATE TABLE approvals (id INTEGER PRIMARY KEY, ts INTEGER, kind TEXT, level TEXT, agent TEXT, title TEXT, detail TEXT, payload TEXT, status TEXT DEFAULT 'pending', dedupe TEXT);
CREATE TABLE chat (id INTEGER PRIMARY KEY, ts INTEGER, role TEXT, agent TEXT, text TEXT);
CREATE TABLE reports (id INTEGER PRIMARY KEY, ts INTEGER, brain TEXT, summary TEXT, steps TEXT);
CREATE TABLE audit (id INTEGER PRIMARY KEY, ts INTEGER, actor TEXT, action TEXT, detail TEXT, ok INTEGER);
INSERT INTO cart (id) VALUES (1);
PRAGMA user_version = 1;
`;

export function openDb(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const raw = new DatabaseSync(path);
  raw.exec('PRAGMA foreign_keys = ON');
  const all = (sql, ...a) => raw.prepare(sql).all(...a).map(r => ({ ...r }));
  const get = (sql, ...a) => all(sql, ...a)[0];
  const run = (sql, ...a) => raw.prepare(sql).run(...a);
  let depth = 0;
  const tx = fn => {
    if (depth) return fn();
    raw.exec('BEGIN IMMEDIATE');
    depth++;
    try {
      const r = fn();
      raw.exec('COMMIT');
      return r;
    } catch (e) {
      raw.exec('ROLLBACK');
      throw e;
    } finally { depth--; }
  };
  const db = { all, get, run, tx, close: () => raw.close() };
  db.reset = (now = Date.now()) => {
    raw.exec('PRAGMA foreign_keys = OFF');
    tx(() => {
      for (const t of all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")) raw.exec(`DROP TABLE "${t.name}"`);
      raw.exec(SCHEMA);
      fill(db, now);
    });
    raw.exec('PRAGMA foreign_keys = ON');
  };
  if (get('PRAGMA user_version').user_version !== 1) db.reset();
  return db;
}

function fill(db, now) {
  const { sales, expiry } = seedRows(now);
  for (const s of SUPPLIERS) db.run('INSERT INTO suppliers VALUES (?, ?, ?, ?)', ...s);
  for (const [sku, name, alias, mrp, cost, gst, stock, min, supplier, days] of PRODUCTS) {
    db.run('INSERT INTO products VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)', sku, name, JSON.stringify(alias), mrp, cost, gst, stock, min, supplier, expiry(days));
  }
  for (const [id, name, phone, khata, limit, days, points] of CUSTOMERS) {
    db.run('INSERT INTO customers VALUES (?, ?, ?, ?, ?, ?, ?)', id, name, phone, khata, limit, khata ? now - days * 86400000 : null, points);
  }
  for (const [id, customer, status, hours, items] of ORDERS) {
    db.run('INSERT INTO orders VALUES (?, ?, ?, ?, ?)', id, customer, status, hours === null ? null : now - hours * 3600000, JSON.stringify(items.map(([sku, qty]) => ({ sku, qty }))));
  }
  for (const s of sales) {
    const bill = computeBill(s.lines.map(([p, qty]) => ({ sku: p[0], name: p[1], mrp: p[3], cost: p[4], gst: p[5], qty })));
    saveSale(db, { ts: s.ts, customerId: null, method: s.method, bill });
  }
}

export function saveSale(db, { ts, customerId, method, bill }) {
  const cost = bill.items.reduce((s, i) => s + i.cost * i.qty, 0);
  const id = Number(db.run('INSERT INTO sales (ts, customer_id, method, total, cost, bill) VALUES (?, ?, ?, ?, ?, ?)', ts, customerId, method, bill.payable, cost, JSON.stringify(bill)).lastInsertRowid);
  for (const i of bill.items) db.run('INSERT INTO sale_items VALUES (?, ?, ?, ?, ?)', id, i.sku, i.qty, i.net, i.cost * i.qty);
  return id;
}
