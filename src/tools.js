import { LIMITS } from './config.js';
import { rupees } from './money.js';
import { askHuman, perform } from './approvals.js';
import { ToolError, oneProduct, matchProducts, oneCustomer, cartView, brief, setQty, clearCart, touchCart, lowStock, daily, productStats, daysTo, audit } from './store.js';

const fail = m => { throw new ToolError(m); };
const str = (description, extra) => ({ type: 'string', description, ...extra });
const num = description => ({ type: 'number', description });
const int = description => ({ type: 'integer', description });
const obj = (properties = {}, required = Object.keys(properties)) => ({ type: 'object', properties, required });
const listOf = (description, item) => ({ type: 'array', description, items: item });
const product = str('Product ka naam ya SKU, jaise "milk"');
const customer = str('Customer ka naam ya 10 digit phone');
const PERISHABLE = new Set(['MLK500', 'BRD400', 'EGG006', 'PNR200']);

function refundPolicy(db, orderId, query, now) {
  const o = db.get('SELECT * FROM orders WHERE id = ?', String(orderId).toUpperCase().replace(/^(KD)?[\s-]*/, 'KD-')) || fail(`Order ${orderId} nahi mila.`);
  const p = oneProduct(db, query);
  const line = JSON.parse(o.items).find(i => i.sku === p.sku);
  const no = reason => ({ order: o, product: p, eligible: false, reason });
  if (!line) return no(`${o.id} mein ${p.name} tha hi nahi.`);
  if (o.status !== 'delivered') return no('Order abhi deliver nahi hua.');
  if (db.get('SELECT 1 AS x FROM refunds WHERE order_id = ? AND sku = ?', o.id, p.sku)) return no('Is item ka refund pehle ho chuka hai.');
  const hours = (now - o.delivered_at) / 3600000;
  const limit = PERISHABLE.has(p.sku) ? 24 : 168;
  if (hours > limit) return no(`Refund ki window ${limit === 24 ? '24 ghante' : '7 din'} ki hai, ${Math.floor(hours / 24)} din ho gaye.`);
  return { order: o, product: p, eligible: true, amount: p.mrp * line.qty, qty: line.qty };
}

export const TOOLS = {
  price_and_stock: {
    read: true,
    description: 'Product ka daam aur stock batana.',
    input: obj({ query: product }),
    run: ({ db }, { query }) => {
      const m = matchProducts(db, query);
      if (!m.length) fail(`"${query}" nahi mila.`);
      return m.map(p => ({ sku: p.sku, name: p.name, price: rupees(p.mrp), stock: p.stock }));
    }
  },
  sell: {
    description: 'Bikri ka mukhya tool, sirf naye item ke liye: item bill mein jodo, aur saath mein customer, discount, payment jo bhi user ne bola ho. Sab ek hi call mein do. Jo nahi bola woh khaali chhodo. Agar pack 5 kg ka hai aur customer 5 kg maange to packs = 1.',
    input: obj({
      items: listOf('Items', obj({ product, packs: int('Kitne pack') })), customer,
      discount_percent: num('Sirf agar user ne discount bola ho'),
      payment_method: str('Sirf agar user ne payment bola ho. Udhaar ya khate mein = khata', { enum: ['cash', 'upi', 'card', 'khata'] })
    }, ['items']),
    run: (ctx, { items: given, customer, discount_percent, payment_method }) => {
      const { db } = ctx;
      const items = typeof given === 'string' ? readItems(given) : given;
      if (!Array.isArray(items) || !items.length) fail('Kaunsa item jodna hai?');
      const want = new Map();
      for (const i of items) {
        const p = oneProduct(db, i.product);
        const qty = Number(i.packs ?? 1);
        if (!Number.isInteger(qty) || qty < 1 || qty > LIMITS.maxQty) fail(`${p.name}: pack ka number galat hai.`);
        want.set(p.sku, (want.get(p.sku) || 0) + qty);
      }
      for (const [sku, qty] of want) setQty(db, sku, qty + (db.get('SELECT qty FROM cart_items WHERE sku = ?', sku)?.qty || 0));
      const problems = [];
      const step = (name, args) => {
        try { return TOOLS[name].run(ctx, args); } catch (e) {
          if (!(e instanceof ToolError)) throw e;
          problems.push(e.message);
        }
      };
      if (customer) step('attach_customer', { customer });
      const discount = discount_percent ? step('apply_discount', { percent: discount_percent }) : null;
      const payment = payment_method && !problems.length ? step('checkout', { payment_method }) : null;
      const waiting = [discount, payment].filter(r => r?.approval_id).map(r => ({ status: r.status, title: r.title }));
      return { bill: brief(cartView(db)), ...(waiting.length ? { waiting } : {}), ...(problems.length ? { problems } : {}) };
    }
  },
  set_cart_quantity: {
    description: 'Bill ke item ki quantity badlo. 0 dene se item hat jata hai.',
    input: obj({ product, packs: int('Nayi quantity, 0 = hatao') }),
    run: ({ db }, { product, packs }) => {
      const p = oneProduct(db, product);
      if (!Number(packs) && !db.get('SELECT 1 AS x FROM cart_items WHERE sku = ?', p.sku)) fail(`${p.name} bill mein nahi hai. Naya item jodna ho to sell chalao.`);
      setQty(db, p.sku, Number(packs));
      return brief(cartView(db));
    }
  },
  view_cart: { read: true, description: 'Abhi ka bill dekho.', input: obj(), run: ({ db }) => brief(cartView(db)) },
  clear_cart: { description: 'Poora bill khaali karo. Sirf jab user saaf kahe.', input: obj(), run: ({ db }) => { clearCart(db); return { ok: true }; } },
  attach_customer: {
    description: 'Bill ko customer se jodo.',
    input: obj({ customer }),
    run: ({ db }, { customer }) => {
      const c = oneCustomer(db, customer);
      db.run('UPDATE cart SET customer_id = ?', c.id);
      touchCart(db);
      return brief(cartView(db));
    }
  },
  apply_discount: {
    description: `Poore bill par percent discount. ${LIMITS.autoDiscount}% tak seedha, ${LIMITS.maxDiscount}% tak manager approval, usse upar mana.`,
    input: obj({ percent: num('Discount percent') }),
    run: ({ db, agent }, { percent }) => {
      const pct = Number(percent);
      const view = cartView(db);
      if (!view.bill.items.length) fail('Bill khaali hai.');
      if (!(pct >= 0)) fail('Discount galat hai.');
      if (pct > LIMITS.maxDiscount) fail(`${LIMITS.maxDiscount}% se zyada discount allowed nahi hai.`);
      if (pct > LIMITS.autoDiscount) return askHuman(db, { kind: 'discount', level: 'manager', agent, title: `${pct}% discount`, detail: `Bill ${rupees(view.bill.payable)}`, payload: { percent: pct, rev: view.rev }, dedupe: 'discount' });
      db.run('UPDATE cart SET discount = ?', pct);
      touchCart(db);
      return brief(cartView(db));
    }
  },
  checkout: {
    description: 'Payment lene ke liye bill taiyaar karo. Cashier approve karega tabhi bill banega. khata = udhaar, uske liye customer juda hona chahiye.',
    input: obj({ payment_method: str('Payment', { enum: ['cash', 'upi', 'card', 'khata'] }), customer: str('Customer ka naam, agar bola ho') }, ['payment_method']),
    run: ({ db, agent }, { payment_method: method, customer: who }) => {
      if (!['cash', 'upi', 'card', 'khata'].includes(method)) fail('Payment cash, upi, card ya khata hona chahiye.');
      if (who) {
        const c = oneCustomer(db, who);
        if (cartView(db).customer?.id !== c.id) {
          db.run('UPDATE cart SET customer_id = ?', c.id);
          touchCart(db);
        }
      }
      const view = cartView(db);
      if (!view.bill.items.length) fail('Bill khaali hai.');
      if (db.get("SELECT 1 AS x FROM approvals WHERE status = 'pending' AND kind = 'discount'")) fail('Pehle discount wala approval nipta lo.');
      if (method === 'khata') {
        if (!view.customer) fail('Khata ke liye pehle customer jodo.');
        const room = view.customer.khata_limit - view.customer.khata;
        if (view.bill.payable > room) fail(`${view.customer.name} ki khata limit mein sirf ${rupees(room)} bacha hai, bill ${rupees(view.bill.payable)} ka hai.`);
      }
      const names = view.bill.items.map(i => `${i.name} × ${i.qty}`).join(', ');
      return { ...askHuman(db, { kind: 'checkout', level: 'cashier', agent, title: `${rupees(view.bill.payable)} ${method.toUpperCase()} payment`, detail: `${view.customer ? view.customer.name + ': ' : ''}${names}`, payload: { method, rev: view.rev }, dedupe: 'checkout' }), total_payable: rupees(view.bill.payable) };
    }
  },
  low_stock_report: {
    read: true,
    description: 'Kam stock wale item aur kitna mangwana hai.',
    input: obj(),
    run: ({ db }) => lowStock(db).map(p => ({ name: p.name, stock: p.stock, minimum: p.min, suggested_order: p.suggest }))
  },
  expiry_report: {
    read: true,
    description: 'Jaldi expire hone wale item.',
    input: obj({ days: int('Agle kitne din, aam taur par 14') }, []),
    run: ({ db, now }, { days = 14 }) => {
      const sold = new Map(productStats(db, 7, now).map(p => [p.sku, p.sold / 7]));
      return db.all('SELECT * FROM products ORDER BY expiry').map(p => ({ p, left: daysTo(p.expiry, now) })).filter(({ left }) => left <= Number(days))
        .map(({ p, left }) => ({ name: p.name, days_left: left, stock: p.stock, likely_unsold: Math.max(0, Math.round(p.stock - sold.get(p.sku) * left)) }));
    }
  },
  reorder_low_stock: {
    description: 'Saare kam stock wale item ka purchase order, supplier ke hisaab se alag alag. Manager approve karega.',
    input: obj(),
    run: ({ db, agent }) => {
      const pending = new Set(db.all("SELECT payload FROM approvals WHERE status = 'pending' AND kind = 'purchase_order'").flatMap(a => JSON.parse(a.payload).items.map(i => i.sku)));
      const need = lowStock(db).filter(p => !pending.has(p.sku));
      if (!need.length) return { message: pending.size ? 'Purchase order pehle se approval mein ruke hain.' : 'Kuch mangwane ki zaroorat nahi.' };
      const by = Object.groupBy(need, p => p.supplier_id);
      return Object.entries(by).map(([sid, list]) => makePo(db, agent, sid, list.map(p => ({ p, qty: p.suggest }))));
    }
  },
  create_purchase_order: {
    description: 'Kisi ek item ka purchase order, jab user khud quantity bataye. Manager approve karega.',
    input: obj({ product, packs: int('Kitne mangwane hain') }),
    run: ({ db, agent }, { product, packs }) => {
      const p = oneProduct(db, product);
      const qty = Number(packs);
      if (!Number.isInteger(qty) || qty < 1 || qty > LIMITS.maxQty) fail('Quantity galat hai.');
      return makePo(db, agent, p.supplier_id, [{ p, qty }]);
    }
  },
  khata_report: {
    read: true,
    description: 'Sab customers ka udhaar: kitna baaki, kitne din se.',
    input: obj(),
    run: ({ db, now }) => {
      const rows = db.all('SELECT * FROM customers WHERE khata > 0 ORDER BY khata DESC');
      return { total_baaki: rupees(rows.reduce((s, c) => s + c.khata, 0)), customers: rows.map(c => { const { limit_left, ...row } = khataRow(c, now); return row; }) };
    }
  },
  customer_khata: {
    read: true,
    description: 'Ek customer ka udhaar aur entries.',
    input: obj({ customer }),
    run: ({ db, now }, { customer }) => {
      const c = oneCustomer(db, customer);
      return { ...khataRow(c, now), entries: db.all('SELECT * FROM khata_entries WHERE customer_id = ? ORDER BY id DESC LIMIT 5', c.id).map(e => ({ type: e.type, amount: rupees(e.amount) })) };
    }
  },
  record_khata_payment: {
    description: 'Customer ne udhaar chukaya. Cashier approve karega.',
    input: obj({ customer, amount_rupees: num('Kitne rupaye'), method: str('Payment', { enum: ['cash', 'upi'] }) }, ['customer', 'amount_rupees']),
    run: ({ db, agent }, { customer, amount_rupees, method = 'cash' }) => {
      const c = oneCustomer(db, customer);
      const amount = Math.round(Number(amount_rupees) * 100);
      if (!(amount > 0)) fail('Amount galat hai.');
      if (amount > c.khata) fail(`${c.name} ka sirf ${rupees(c.khata)} baaki hai.`);
      if (!['cash', 'upi'].includes(method)) fail('Payment cash ya upi hona chahiye.');
      return askHuman(db, { kind: 'khata_payment', level: 'cashier', agent, title: `${c.name} se ${rupees(amount)} jama`, detail: `${method.toUpperCase()}, abhi baaki ${rupees(c.khata)}`, payload: { customer_id: c.id, amount, method }, dedupe: `khata:${c.id}` });
    }
  },
  draft_khata_reminder: {
    description: 'Ek customer ke liye vinamra udhaar reminder. Amount system khud jodta hai. Bhejne se pehle manager approve karega.',
    input: obj({ customer, message: str('Chhota, izzat wala message bina amount ke. Jaise: Namaste Neha ji, aapka thoda hisaab baaki hai. Jab suvidha ho dukaan par aa jaiye. Dhanyavaad.') }),
    run: ({ db, agent }, { customer, message }) => {
      const c = oneCustomer(db, customer);
      if (!c.khata) fail(`${c.name} ka kuch baaki nahi hai.`);
      const text = cleanMessage(message);
      const body = `${text}\nBaaki: ${rupees(c.khata)}. Apna Kirana`;
      return askHuman(db, { kind: 'message', level: 'manager', agent, title: `${c.name} ko khata reminder`, detail: body, payload: { kind: 'khata_reminder', to: c.name, body }, dedupe: `remind:${c.id}` });
    }
  },
  find_order: {
    read: true,
    description: 'Delivery order dekho, order id ya customer se.',
    input: obj({ order_id: str('Jaise KD-1001'), customer }, []),
    run: ({ db, now }, { order_id, customer }) => {
      const rows = order_id ? db.all('SELECT * FROM orders WHERE id = ?', String(order_id).toUpperCase().replace(/^(KD)?[\s-]*/, 'KD-')) : customer ? db.all('SELECT * FROM orders WHERE customer_id = ?', oneCustomer(db, customer).id) : fail('Order id ya customer batao.');
      if (!rows.length) fail('Order nahi mila.');
      return rows.map(o => ({
        id: o.id, status: o.status, customer: db.get('SELECT name FROM customers WHERE id = ?', o.customer_id).name,
        delivered: o.delivered_at ? `${Math.floor((now - o.delivered_at) / 3600000)} ghante pehle` : null,
        items: JSON.parse(o.items).map(i => ({ name: db.get('SELECT name FROM products WHERE sku = ?', i.sku).name, qty: i.qty }))
      }));
    }
  },
  issue_refund: {
    description: `Delivery order ke item ka refund. Policy code jaanchta hai. ${rupees(LIMITS.autoRefund)} tak turant, usse upar manager approval.`,
    input: obj({ order_id: str('Jaise KD-1001'), product, reason: str('Kya dikkat thi') }),
    run: ({ db, agent, now }, { order_id, product, reason }) => {
      const r = refundPolicy(db, order_id, product, now);
      if (!r.eligible) fail(`Refund nahi ho sakta. ${r.reason}`);
      const payload = { order_id: r.order.id, sku: r.product.sku, amount: r.amount, reason: String(reason || '').slice(0, 200) };
      if (r.amount > LIMITS.autoRefund) return askHuman(db, { kind: 'refund', level: 'manager', agent, title: `${rupees(r.amount)} refund, ${r.order.id}`, detail: `${r.product.name} × ${r.qty}: ${payload.reason}`, payload, dedupe: `refund:${r.order.id}:${r.product.sku}` });
      return { status: 'done', message: perform(db, 'refund', payload).text };
    }
  },
  create_ticket: {
    description: 'Mushkil shikayat insaan ko do.',
    input: obj({ summary: str('Shikayat ek line mein'), priority: str('Priority', { enum: ['normal', 'high'] }) }, ['summary']),
    run: ({ db }, { summary, priority }) => {
      const id = Number(db.run('INSERT INTO tickets (ts, summary, priority) VALUES (?, ?, ?)', Date.now(), String(summary || '').slice(0, 300), priority === 'high' ? 'high' : 'normal').lastInsertRowid);
      return { ticket: `T-${id}` };
    }
  },
  sales_report: {
    read: true,
    description: 'Bikri, bill aur munafa: aaj, aur pichhle dinon ka average.',
    input: obj({ days: int('Kitne din, 1 se 14') }, []),
    run: ({ db, now }, { days = 7 }) => {
      const n = Math.min(14, Math.max(1, Number(days) || 7));
      const rows = daily(db, n, now);
      const today = rows.at(-1);
      const before = daily(db, 8, now).slice(0, 7);
      const sum = k => rows.reduce((s, r) => s + r[k], 0);
      return {
        today: { bills: today.bills, sales: rupees(today.total), gross_profit: rupees(today.net - exCost(db, now, 1)) },
        [`last_${n}_days`]: { bills: sum('bills'), sales: rupees(sum('total')) },
        previous_7_day_average_per_day: rupees(Math.round(before.reduce((s, r) => s + r.total, 0) / 700) * 100)
      };
    }
  },
  product_performance: {
    read: true,
    description: 'Sabse zyada aur sabse kam bikne wale item, pichhle 14 din.',
    input: obj(),
    run: ({ db, now }) => {
      const rows = productStats(db, 14, now).map(p => ({ name: p.name, sold: p.sold, sales: rupees(p.revenue), stock: p.stock }));
      return { top: rows.slice(0, 5), slow: rows.slice(-4).reverse() };
    }
  },
  offer_ideas: {
    read: true,
    description: 'Kis item par offer dena chahiye: jo expire hone wala ya dheema bik raha hai, aur ghaata kiye bina max kitna percent.',
    input: obj(),
    run: ({ db, now }) => {
      const stats = productStats(db, 14, now).map(p => ({ p, left: daysTo(p.expiry, now), room: maxOffer(p) }));
      return stats.map(s => ({ ...s, unsold: Math.round(s.p.stock - s.p.sold / 14 * s.left) })).filter(s => s.room >= 1 && s.left <= 21 && s.unsold > 0)
        .sort((a, b) => b.unsold * b.p.mrp - a.unsold * a.p.mrp).slice(0, 3)
        .map(s => ({ name: s.p.name, days_left: s.left, stock: s.p.stock, likely_unsold: s.unsold, max_offer_percent: s.room }));
    }
  },
  draft_offer: {
    description: 'Ek item ka WhatsApp offer likho. Daam system khud jodta hai. Cost se neeche offer mana hai. Manager approve karega.',
    input: obj({ product, percent: num('Offer percent'), message: str('Ek chhoti offer line bina daam ke. Jaise: Aaj ka khaas offer, stock seemit hai!') }),
    run: ({ db, agent }, { product, percent, message }) => {
      const p = oneProduct(db, product);
      const pct = Number(percent);
      if (!(pct > 0)) fail('Offer percent galat hai.');
      if (pct > maxOffer(p)) fail(`${p.name} par max ${maxOffer(p)}% offer de sakte hain, usse upar ghaata hoga.`);
      const price = Math.round(p.mrp * (100 - pct) / 100);
      const body = `${cleanMessage(message)}\n${p.name}: ${rupees(p.mrp)} ki jagah ${rupees(price)} (${pct}% off). Apna Kirana`;
      return askHuman(db, { kind: 'message', level: 'manager', agent, title: `Offer: ${p.name} ${pct}% off`, detail: body, payload: { kind: 'offer', to: 'Sab customers', body }, dedupe: `offer:${p.sku}` });
    }
  }
};

const readItems = text => {
  const found = [];
  for (const [part] of text.matchAll(/\{[^{}]*\}/g)) { try { found.push(JSON.parse(part)); } catch { return null; } }
  return found.length && found.length === text.split('"product"').length - 1 ? found : null;
};

const cleanMessage = m => {
  const t = String(m || '').replace(/\s+/g, ' ').trim().slice(0, 300);
  if (t.length < 5) fail('Message likho.');
  if (/₹|\brs\.?\s*\d|https?:|www\./i.test(t)) fail('Message mein amount ya link mat likho, amount system khud jodega.');
  return t;
};
const maxOffer = p => Math.max(0, Math.min(LIMITS.maxOffer, Math.floor((1 - p.cost / p.mrp) * 100)));
const khataRow = (c, now) => ({ name: c.name, baaki: rupees(c.khata), days: c.khata_since ? Math.floor((now - c.khata_since) / 86400000) : 0, limit_left: rupees(c.khata_limit - c.khata) });
const exCost = (db, now, days) => {
  const from = new Date(now); from.setHours(0, 0, 0, 0); from.setDate(from.getDate() - days + 1);
  return db.all('SELECT si.cost, p.gst FROM sale_items si JOIN sales s ON s.id = si.sale_id JOIN products p ON p.sku = si.sku WHERE s.ts >= ?', from.getTime()).reduce((s, r) => s + Math.round(r.cost * 100 / (100 + r.gst)), 0);
};

function makePo(db, agent, supplierId, list) {
  const s = db.get('SELECT * FROM suppliers WHERE id = ?', supplierId);
  const total = list.reduce((sum, { p, qty }) => sum + p.cost * qty, 0);
  const names = list.map(({ p, qty }) => `${p.name} × ${qty}`).join(', ');
  return { ...askHuman(db, { kind: 'purchase_order', level: 'manager', agent, title: `${s.name} ko order, ${rupees(total)}`, detail: names, payload: { supplier_id: s.id, total, items: list.map(({ p, qty }) => ({ sku: p.sku, qty })) } }), items: names, total: rupees(total) };
}

export function callTool(db, agent, name, args, now = Date.now()) {
  try {
    if (!agent.tools.includes(name) || !TOOLS[name]) fail(`${agent.name} ke paas "${name}" tool nahi hai.`);
    if (!args || typeof args !== 'object' || Array.isArray(args)) fail('Tool ka input galat hai.');
    const missing = TOOLS[name].input.required.filter(k => args[k] === undefined || args[k] === null || args[k] === '');
    if (missing.length) fail(`Yeh batana zaroori hai: ${missing.join(', ')}`);
    const result = db.tx(() => TOOLS[name].run({ db, agent: agent.id, now }, args));
    audit(db, agent.id, name, args);
    return { ok: true, result };
  } catch (e) {
    if (!(e instanceof ToolError)) console.error(e);
    const error = e instanceof ToolError ? e.message : 'Tool mein dikkat aayi.';
    audit(db, agent.id, name, { ...args, error }, false);
    return { ok: false, result: { error } };
  }
}
