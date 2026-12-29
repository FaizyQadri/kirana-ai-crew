import { products } from '../store.js';

const NUM = { ek: 1, one: 1, do: 2, two: 2, teen: 3, three: 3, char: 4, chaar: 4, four: 4, paanch: 5, panch: 5, five: 5, chhe: 6, six: 6, saat: 7, aath: 8, nau: 9, das: 10, ten: 10 };
const FILL = new Set(['packet', 'packets', 'pack', 'pkt', 'pcs', 'piece', 'bottle', 'x', 'of', 'kg', 'kilo', 'litre', 'liter', 'l', 'g', 'ml']);

export function parseItems(db, text) {
  const words = text.toLowerCase().replace(/kd[\s-]?\d{4}/g, ' , ').replace(/(\d)([a-z])/g, '$1 $2').replace(/[^a-z0-9. ]/g, ' , ').split(/\s+/).filter(Boolean);
  const list = products(db), found = [];
  for (let i = 0; i < words.length; i++) {
    let hit = null, len = 0;
    for (const p of list) for (const a of p.alias) {
      const parts = a.split(' ');
      if (parts.length > len && parts.every((w, k) => words[i + k] === w)) { hit = p; len = parts.length; }
    }
    if (!hit) continue;
    let j = i - 1, unit = '';
    while (j >= 0 && FILL.has(words[j])) { if (/^(kg|kilo|litre|liter|l|g|ml)$/.test(words[j])) unit = words[j]; j--; }
    const said = /^\d+$/.test(words[j] ?? '') ? Number(words[j]) : NUM[words[j]];
    let packs = said || 1, sure = Boolean(said);
    if (/^(g|ml)$/.test(unit)) { packs = 1; sure = false; }
    else if (/^(litre|liter|l)$/.test(unit) && !hit.name.endsWith('1 L')) sure = false;
    else if (/^(kg|kilo)$/.test(unit) && hit.name.endsWith('5 kg')) { sure &&= packs % 5 === 0; if (sure) packs /= 5; }
    else if (/^(kg|kilo)$/.test(unit) && !hit.name.endsWith('1 kg')) sure = false;
    found.push({ product: hit.sku, packs, name: hit.name, sure });
    i += len - 1;
  }
  return found;
}

const customerIn = (db, t) => t.match(/\b\d{10}\b/)?.[0] || db.all('SELECT name FROM customers').map(c => c.name).find(n => new RegExp(`\\b${n.split(' ')[0]}\\b`, 'i').test(t));

const ROUTES = [
  ['support', /kd[\s-]?\d{4}|refund|shikayat|complaint|delivery|ticket/],
  ['marketing', /offer|whatsapp|promotion|scheme/],
  ['khata', /reminder|\b(udhaar|udhar|khata|khate|baaki|baki|jama)\b/],
  ['analyst', /bikri|sale|munafa|profit|kamai|sabse (zyada|kam)|top item/],
  ['inventory', /kitne k[aei]|price|\brate\b|daam|stock|khatam|expir|mangwa|mangao|reorder|supplier/]
];

export function trimSteps(db, text, steps) {
  if (steps.length < 2) return steps;
  const t = text.toLowerCase();
  const fits = steps.filter(s => s.agent === 'billing' ? isSelling(db, text) || /bill|discount|%|checkout/.test(t) : (ROUTES.find(([id]) => id === s.agent)?.[1].test(t) ?? true));
  return fits.length ? fits : steps;
}

export function routeByRules(db, text) {
  const t = text.toLowerCase();
  const selling = parseItems(db, t).length > 0;
  const hits = ROUTES.filter(([, re]) => re.test(t)).map(([id]) => id === 'khata' && selling ? 'billing' : id);
  if (!hits.length && (selling || /bill|cart|discount|%|\bupi\b|cash|card|checkout|udhaar|khat/.test(t))) hits.push('billing');
  return hits.slice(0, 3).map(agent => ({ agent, task: text }));
}

const wait = 'Approval ka intezaar hai.';
const HANDLERS = {
  billing({ db, t, call }) {
    const items = parseItems(db, t), who = customerIn(db, t), out = [];
    let last;
    const step = (name, args) => { const r = call(name, args); if (!r.ok) out.push(r.result.error); else last = r.result; return r.ok; };
    if (/(khaali|khali|clear|cancel).*|bill hata/.test(t) && !items.length) { call('clear_cart', {}); return 'Bill khaali kar diya.'; }
    if (/hata|remove|nikal/.test(t) && items.length) { for (const i of items) if (step('set_cart_quantity', { product: i.product, packs: 0 })) out.push(`${i.name} hata diya.`); }
    else if (items.length) {
      if (!step('sell', { items: items.map(({ product, packs }) => ({ product, packs })) })) return out.join('\n');
      last = last.bill;
      out.push(`Joda: ${items.map(i => `${i.name} × ${i.packs}`).join(', ')}.`);
    }
    if (who && step('attach_customer', { customer: who })) out.push(`Customer: ${last.customer}.`);
    const pct = t.match(/(\d+(?:\.\d+)?)\s*(?:%|percent)/);
    if (pct && step('apply_discount', { percent: Number(pct[1]) }) && last.approval_id) return [...out, `${pct[1]}% discount par manager ka approval chahiye. ${wait}`].join('\n');
    const pay = /\bupi\b/.test(t) ? 'upi' : /\bcash\b|nakad/.test(t) ? 'cash' : /\bcard\b/.test(t) ? 'card' : /udhaar|udhar|khat/.test(t) ? 'khata' : null;
    if (pay && step('checkout', { payment_method: pay })) return [...out, `${last.total_payable} ka ${pay.toUpperCase()} bill taiyaar hai. ${wait}`].join('\n');
    if (!out.length) step('view_cart', {});
    if (last?.total_payable) out.push(last.items.length ? `Total ${last.total_payable}.` : 'Bill khaali hai.');
    return out.join('\n');
  },
  inventory({ db, t, call }) {
    const out = [], items = parseItems(db, t);
    if (items.length && !/mangwa|mangao/.test(t)) return items.map(i => call('price_and_stock', { query: i.product }).result[0]).map(p => `${p.name}: ${p.price}, ${p.stock} stock mein.`).join('\n');
    if (items.length) return items.map(i => { const r = call('create_purchase_order', { product: i.product, packs: i.packs }); return r.ok ? `${r.result.title}. ${wait}` : r.result.error; }).join('\n');
    if (/stock|khatam|low|order/.test(t)) { const r = call('low_stock_report', {}).result; out.push(r.length ? `Kam hain: ${r.map(p => `${p.name} (${p.stock})`).join(', ')}.` : 'Stock theek hai.'); }
    if (/expir/.test(t)) { const r = call('expiry_report', { days: 14 }).result; out.push(`Jaldi expire: ${r.map(p => `${p.name} ${p.days_left} din`).join(', ')}.`); }
    if (/mangwa|mangao|reorder/.test(t)) { const r = call('reorder_low_stock', {}).result; out.push(Array.isArray(r) ? `${r.length} supplier order taiyaar. ${wait}` : r.message); }
    return out.join('\n');
  },
  khata({ db, t, call }) {
    const who = customerIn(db, t), amount = t.replace(/\b\d{10}\b/g, '').match(/\d+(\.\d+)?/);
    const remind = name => { const r = call('draft_khata_reminder', { customer: name, message: `Namaste ${name.split(' ')[0]} ji, jab suvidha ho apna khata dekh lijiyega. Dhanyavaad.` }); return r.ok ? `${name} ka reminder taiyaar. ${wait}` : r.result.error; };
    if (who && /reminder|yaad dila/.test(t)) return remind(who);
    if (who && /jama|diye|chuka/.test(t) && amount) { const r = call('record_khata_payment', { customer: who, amount_rupees: Number(amount[0]), method: /upi/.test(t) ? 'upi' : 'cash' }); return r.ok ? `${r.result.title}. ${wait}` : r.result.error; }
    if (who) { const r = call('customer_khata', { customer: who }); return r.ok ? `${r.result.name}: ${r.result.baaki} baaki, ${r.result.days} din se.` : r.result.error; }
    const r = call('khata_report', {}).result;
    const out = [`Kul udhaar ${r.total_baaki}: ${r.customers.map(c => `${c.name} ${c.baaki} (${c.days} din)`).join(', ')}.`];
    if (/reminder|yaad dila/.test(t)) for (const c of r.customers.filter(c => c.days > 30)) out.push(remind(c.name));
    return out.join('\n');
  },
  support({ db, t, call }) {
    const id = t.match(/kd[\s-]?(\d{4})/)?.[1], items = parseItems(db, t);
    if (/manager|ticket|shikayat|complaint/.test(t)) return `Ticket ${call('create_ticket', { summary: t, priority: 'high' }).result.ticket} bana diya. Dukaan se koi baat karega.`;
    if (!id) return 'Order number bataiye, jaise KD-1001.';
    if (/refund|wapas/.test(t)) {
      if (!items.length) return 'Kis item ka refund chahiye?';
      return items.map(i => { const r = call('issue_refund', { order_id: `KD-${id}`, product: i.product, reason: t }); return !r.ok ? r.result.error : r.result.message || `${r.result.title}. ${wait}`; }).join('\n');
    }
    const r = call('find_order', { order_id: `KD-${id}` });
    return r.ok ? r.result.map(o => `${o.id}: ${o.status}. ${o.items.map(i => `${i.name} × ${i.qty}`).join(', ')}.`).join('\n') : r.result.error;
  },
  analyst({ t, call }) {
    const out = [];
    if (!/sabse/.test(t)) { const r = call('sales_report', { days: 7 }).result; out.push(`Aaj ab tak ${r.today.bills} bill, bikri ${r.today.sales}, munafa ${r.today.gross_profit}. Roz ka average ${r.previous_7_day_average_per_day}.`); }
    if (/top|sabse|item/.test(t)) { const r = call('product_performance', {}).result; out.push(`Top: ${r.top.slice(0, 3).map(p => p.name).join(', ')}. Dheeme: ${r.slow.slice(0, 2).map(p => p.name).join(', ')}.`); }
    return out.join('\n');
  },
  marketing({ call }) {
    const ideas = call('offer_ideas', {}).result;
    if (!ideas.length) return 'Abhi kisi item par offer ki zaroorat nahi.';
    const i = ideas[0];
    const r = call('draft_offer', { product: i.name, percent: Math.min(15, i.max_offer_percent), message: 'Aaj ka khaas offer, sirf stock rehne tak!' });
    return r.ok ? `${r.result.title}. ${wait}` : r.result.error;
  }
};

export const isSelling = (db, text) => parseItems(db, text).length > 0;

export const runByRules = ({ db, agent, task, call }) => HANDLERS[agent.id]?.({ db, t: task.toLowerCase(), call }) || 'Yeh rules mode mein samajh nahi aaya. Local AI chalao.';
