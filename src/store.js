import { computeBill, rupees } from './money.js';
import { dayKey } from './seed.js';

export class ToolError extends Error {}
const fail = m => { throw new ToolError(m); };
const norm = s => String(s ?? '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

export const products = db => db.all('SELECT * FROM products ORDER BY rowid').map(p => ({ ...p, alias: JSON.parse(p.alias) }));

export function matchProducts(db, query) {
  const q = norm(query);
  if (!q) return [];
  const list = products(db);
  const exact = list.filter(p => p.sku.toLowerCase() === q.replace(/ /g, '') || norm(p.name) === q || p.alias.includes(q));
  if (exact.length) return exact;
  const padded = ` ${q} `;
  const scored = list.map(p => {
    const inside = p.alias.filter(a => padded.includes(` ${a} `)).map(a => a.length);
    const partial = [...p.alias, norm(p.name)].some(a => a.includes(q)) ? 1 : 0;
    return [p, Math.max(partial, ...inside, 0)];
  }).filter(([, s]) => s);
  const best = Math.max(...scored.map(([, s]) => s));
  return scored.filter(([, s]) => s === best).map(([p]) => p);
}

export function oneProduct(db, query) {
  const m = matchProducts(db, query);
  if (!m.length) fail(`"${query}" dukaan mein nahi mila.`);
  if (m.length > 1) fail(`"${query}" se kai item mile: ${m.map(p => p.name).join(', ')}. Kaunsa chahiye?`);
  return m[0];
}

export function oneCustomer(db, query) {
  const q = norm(query);
  const digits = q.replace(/\D/g, '');
  const list = db.all('SELECT * FROM customers');
  const m = list.filter(c => c.id.toLowerCase() === q || (digits.length >= 10 && digits.endsWith(c.phone)) || (q.length > 1 && !digits && (norm(c.name) === q || norm(c.name).split(' ').some(w => q.split(' ').includes(w)))));
  if (!m.length) fail(`Customer "${query}" nahi mila.`);
  if (m.length > 1) fail(`Kai customer mile: ${m.map(c => c.name).join(', ')}. Poora naam ya phone do.`);
  return m[0];
}

export function cartView(db) {
  const meta = db.get('SELECT * FROM cart');
  const lines = db.all('SELECT c.qty, p.* FROM cart_items c JOIN products p USING (sku) ORDER BY c.rowid');
  const customer = meta.customer_id ? db.get('SELECT * FROM customers WHERE id = ?', meta.customer_id) : null;
  return { rev: meta.rev, customer, bill: computeBill(lines, meta.discount) };
}

export function touchCart(db) {
  db.run('UPDATE cart SET rev = rev + 1');
  db.run("UPDATE approvals SET status = 'expired' WHERE status = 'pending' AND kind IN ('checkout', 'discount')");
}

export function setQty(db, sku, qty) {
  const p = db.get('SELECT * FROM products WHERE sku = ?', sku) || fail('Product nahi mila.');
  if (!Number.isInteger(qty) || qty < 0) fail('Quantity poora number honi chahiye.');
  if (qty > p.stock) fail(`${p.name}: stock mein sirf ${p.stock} hai, ${qty} nahi de sakte.`);
  if (qty) db.run('INSERT INTO cart_items VALUES (?, ?) ON CONFLICT (sku) DO UPDATE SET qty = excluded.qty', sku, qty);
  else db.run('DELETE FROM cart_items WHERE sku = ?', sku);
  if (!db.get('SELECT 1 AS x FROM cart_items')) db.run('UPDATE cart SET discount = 0');
  touchCart(db);
}

export function clearCart(db) {
  db.run('DELETE FROM cart_items');
  db.run('UPDATE cart SET discount = 0, customer_id = NULL');
  touchCart(db);
}

export function brief(view) {
  return {
    items: view.bill.items.map(i => ({ name: i.name, qty: i.qty, amount: rupees(i.amount) })),
    customer: view.customer?.name || null,
    discount: view.bill.discount ? `${view.bill.discountPercent}% (${rupees(view.bill.discount)})` : 'none',
    gst_included: rupees(view.bill.cgst + view.bill.sgst),
    total_payable: rupees(view.bill.payable)
  };
}

export function lowStock(db) {
  return products(db).filter(p => p.stock + p.on_order < p.min).map(p => ({ ...p, suggest: p.min * 2 - p.stock - p.on_order }));
}

export function daily(db, days, now) {
  const from = new Date(now); from.setHours(0, 0, 0, 0); from.setDate(from.getDate() - days + 1);
  const map = new Map();
  for (let i = 0; i < days; i++) {
    const d = new Date(from); d.setDate(d.getDate() + i);
    map.set(dayKey(d), { day: dayKey(d), bills: 0, total: 0, cost: 0, net: 0 });
  }
  for (const s of db.all('SELECT ts, total, cost, bill FROM sales WHERE ts >= ?', from.getTime())) {
    const row = map.get(dayKey(s.ts));
    if (!row) continue;
    const b = JSON.parse(s.bill);
    row.bills++; row.total += s.total; row.cost += s.cost; row.net += b.taxable;
  }
  return [...map.values()];
}

export function productStats(db, days, now) {
  const from = now - days * 86400000;
  return db.all(`SELECT p.*, COALESCE(SUM(i.qty), 0) AS sold, COALESCE(SUM(i.net), 0) AS revenue FROM products p
    LEFT JOIN (SELECT si.* FROM sale_items si JOIN sales s ON s.id = si.sale_id WHERE s.ts >= ?) i ON i.sku = p.sku
    GROUP BY p.sku ORDER BY revenue DESC`, from);
}

export const daysTo = (day, now) => {
  const a = new Date(`${day}T12:00:00`), b = new Date(now); b.setHours(12, 0, 0, 0);
  return Math.round((a - b) / 86400000);
};

export function audit(db, actor, action, detail, ok = true) {
  db.run('INSERT INTO audit (ts, actor, action, detail, ok) VALUES (?, ?, ?, ?, ?)', Date.now(), actor, action, typeof detail === 'string' ? detail : JSON.stringify(detail), ok ? 1 : 0);
}
