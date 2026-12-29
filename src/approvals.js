import { saveSale } from './db.js';
import { rupees } from './money.js';
import { ToolError, cartView, clearCart, touchCart, audit } from './store.js';

const fail = m => { throw new ToolError(m); };

export function askHuman(db, { kind, level, agent, title, detail, payload, dedupe = null }) {
  if (dedupe) db.run("UPDATE approvals SET status = 'expired' WHERE status = 'pending' AND dedupe = ?", dedupe);
  const id = Number(db.run('INSERT INTO approvals (ts, kind, level, agent, title, detail, payload, dedupe) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', Date.now(), kind, level, agent, title, detail, JSON.stringify(payload), dedupe).lastInsertRowid);
  return { status: 'waiting_for_human_approval', approval_id: id, title };
}

const actions = {
  checkout(db, p) {
    const view = cartView(db);
    if (view.rev !== p.rev) fail('Bill badal gaya hai, checkout dobara karo.');
    for (const i of view.bill.items) {
      const done = db.run('UPDATE products SET stock = stock - ? WHERE sku = ? AND stock >= ?', i.qty, i.sku, i.qty).changes;
      if (!done) fail(`${i.name} ka stock kam pad gaya.`);
    }
    if (p.method === 'khata') {
      const c = view.customer;
      if (c.khata + view.bill.payable > c.khata_limit) fail('Khata limit paar ho rahi hai.');
      db.run('UPDATE customers SET khata = khata + ?, khata_since = COALESCE(khata_since, ?) WHERE id = ?', view.bill.payable, Date.now(), c.id);
      db.run('INSERT INTO khata_entries (ts, customer_id, type, amount, method) VALUES (?, ?, ?, ?, ?)', Date.now(), c.id, 'udhaar', view.bill.payable, 'bill');
    }
    if (view.customer) db.run('UPDATE customers SET points = points + ? WHERE id = ?', Math.floor(view.bill.payable / 10000), view.customer.id);
    const id = saveSale(db, { ts: Date.now(), customerId: view.customer?.id || null, method: p.method, bill: view.bill });
    clearCart(db);
    return { text: `Bill #${id} ban gaya: ${rupees(view.bill.payable)}, ${p.method.toUpperCase()}.`, sale: id };
  },
  discount(db, p) {
    if (cartView(db).rev !== p.rev) fail('Bill badal gaya hai, discount dobara maango.');
    db.run('UPDATE cart SET discount = ?', p.percent);
    touchCart(db);
    return { text: `${p.percent}% discount lag gaya. Naya total ${rupees(cartView(db).bill.payable)}.` };
  },
  purchase_order(db, p) {
    for (const i of p.items) db.run('UPDATE products SET on_order = on_order + ? WHERE sku = ?', i.qty, i.sku);
    const id = Number(db.run("INSERT INTO purchase_orders (ts, supplier_id, items, total, status) VALUES (?, ?, ?, ?, 'ordered')", Date.now(), p.supplier_id, JSON.stringify(p.items), p.total).lastInsertRowid);
    return { text: `Purchase order PO-${id} ban gaya (${rupees(p.total)}).` };
  },
  receive_po(db, p) {
    const po = db.get("SELECT * FROM purchase_orders WHERE id = ? AND status = 'ordered'", p.id) || fail('Yeh order pehle hi receive ho chuka hai.');
    for (const i of JSON.parse(po.items)) db.run('UPDATE products SET stock = stock + ?, on_order = MAX(on_order - ?, 0) WHERE sku = ?', i.qty, i.qty, i.sku);
    db.run("UPDATE purchase_orders SET status = 'received' WHERE id = ?", p.id);
    return { text: `PO-${p.id} ka maal stock mein jud gaya.` };
  },
  khata_payment(db, p) {
    const done = db.run('UPDATE customers SET khata = khata - ? WHERE id = ? AND khata >= ?', p.amount, p.customer_id, p.amount).changes;
    if (!done) fail('Khata itna baaki nahi hai.');
    db.run('UPDATE customers SET khata_since = NULL WHERE id = ? AND khata = 0', p.customer_id);
    db.run('INSERT INTO khata_entries (ts, customer_id, type, amount, method) VALUES (?, ?, ?, ?, ?)', Date.now(), p.customer_id, 'jama', p.amount, p.method);
    const c = db.get('SELECT * FROM customers WHERE id = ?', p.customer_id);
    return { text: `${c.name} ke ${rupees(p.amount)} jama hue. Baaki ${rupees(c.khata)}.` };
  },
  refund(db, p) {
    if (db.get('SELECT 1 AS x FROM refunds WHERE order_id = ? AND sku = ?', p.order_id, p.sku)) fail('Is item ka refund pehle ho chuka hai.');
    db.run('INSERT INTO refunds (ts, order_id, sku, amount, reason) VALUES (?, ?, ?, ?, ?)', Date.now(), p.order_id, p.sku, p.amount, p.reason);
    return { text: `${p.order_id}: ${rupees(p.amount)} refund ho gaya.` };
  },
  message(db, p) {
    db.run('INSERT INTO outbox (ts, kind, recipient, body) VALUES (?, ?, ?, ?)', Date.now(), p.kind, p.to, p.body);
    return { text: `${p.to} ka message outbox mein gaya (demo: asli WhatsApp nahi jaata).` };
  }
};

export const perform = (db, kind, payload) => actions[kind](db, payload);

export function decide(db, id, approve, actor) {
  const a = db.get('SELECT * FROM approvals WHERE id = ?', id) || fail('Approval nahi mila.');
  if (a.status !== 'pending') fail('Yeh approval ab valid nahi hai.');
  if (!approve) {
    db.run("UPDATE approvals SET status = 'rejected' WHERE id = ?", id);
    audit(db, actor, `reject:${a.kind}`, a.title);
    return { text: `Mana kiya: ${a.title}` };
  }
  try {
    return db.tx(() => {
      db.run("UPDATE approvals SET status = 'approved' WHERE id = ?", id);
      const r = perform(db, a.kind, JSON.parse(a.payload));
      audit(db, actor, `approve:${a.kind}`, r.text);
      return r;
    });
  } catch (e) {
    audit(db, actor, `approve:${a.kind}`, e.message, false);
    if (e instanceof ToolError) db.run("UPDATE approvals SET status = 'failed' WHERE id = ?", id);
    throw e;
  }
}
