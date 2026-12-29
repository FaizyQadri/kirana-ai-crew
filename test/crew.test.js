import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { computeBill } from '../src/money.js';
import { createCrew, amountSaid, billToKhata, emptyClaim, falseClaim, parsePlan, unverifiedAmounts } from '../src/crew.js';
import { decide } from '../src/approvals.js';
import { callTool, TOOLS } from '../src/tools.js';
import { AGENTS } from '../src/agents.js';
import { cartView } from '../src/store.js';
import { parseItems, trimSteps } from '../src/brains/rules.js';
import { shouldClose } from '../src/server.js';

const RULES = { id: 'rules', label: () => 'rules' };
const setup = (brain = RULES) => {
  const db = openDb(':memory:');
  const crew = createCrew({ db, getBrain: () => brain });
  const say = async text => {
    const events = [];
    await crew.chat(brain.id, text, e => events.push(e));
    return { events, replies: events.filter(e => e.type === 'reply').map(e => e.text), agents: events.find(e => e.type === 'plan').steps.map(s => s.agent) };
  };
  const pending = () => db.all("SELECT * FROM approvals WHERE status = 'pending' ORDER BY id");
  const stock = sku => db.get('SELECT stock FROM products WHERE sku = ?', sku).stock;
  return { db, crew, say, pending, stock };
};
const tool = (db, agent, name, args) => callTool(db, AGENTS[agent], name, args);

test('GST bill: hissa jod kar poora amount banta hai', () => {
  const b = computeBill([{ mrp: 11500, qty: 1, gst: 18, cost: 0 }, { mrp: 6000, qty: 1, gst: 5, cost: 0 }], 10);
  assert.equal(b.gross, 17500);
  assert.equal(b.discount, 1750);
  assert.equal(b.taxable + b.cgst + b.sgst, 15750);
  assert.equal(b.payable, 15800);
});

test('Billing se approval tak: stock approval ke baad hi ghatta hai', async () => {
  const { db, say, pending, stock } = setup();
  const r = await say('2 milk aur 1 bread, Ayesha ke naam, upi');
  assert.deepEqual(r.agents, ['billing']);
  assert.equal(stock('MLK500'), 42);
  assert.equal(pending()[0].title, '₹113 UPI payment');
  decide(db, pending()[0].id, true, 'cashier');
  assert.equal(stock('MLK500'), 40);
  assert.equal(db.get('SELECT * FROM sales ORDER BY id DESC').total, 11300);
  assert.equal(cartView(db).bill.items.length, 0);
});

test('Bill badla to purana checkout approval bekaar', async () => {
  const { db, say, pending } = setup();
  await say('1 milk cash');
  const id = pending()[0].id;
  await say('1 bread add karo');
  assert.throws(() => decide(db, id, true, 'cashier'), /valid nahi/);
});

test('Ek approval do baar nahi chalta', async () => {
  const { db, say, pending, stock } = setup();
  await say('1 milk cash');
  const id = pending()[0].id;
  decide(db, id, true, 'cashier');
  assert.throws(() => decide(db, id, true, 'cashier'), /valid nahi/);
  assert.equal(stock('MLK500'), 41);
});

test('Discount: 5% seedha, 20% tak manager, upar mana', () => {
  const { db, pending } = setup();
  tool(db, 'billing', 'sell', { items: [{ product: 'rice', packs: 1 }] });
  assert.equal(tool(db, 'billing', 'apply_discount', { percent: 5 }).result.total_payable, '₹594');
  tool(db, 'billing', 'apply_discount', { percent: 20 });
  assert.equal(cartView(db).bill.discountPercent, 5);
  assert.equal(tool(db, 'billing', 'checkout', { payment_method: 'cash' }).ok, false);
  decide(db, pending()[0].id, true, 'manager');
  assert.equal(cartView(db).bill.payable, 50000);
  assert.equal(tool(db, 'billing', 'apply_discount', { percent: 30 }).ok, false);
});

test('Stock se zyada aur galat quantity mana, aadha kaam nahi hota', () => {
  const { db } = setup();
  assert.equal(tool(db, 'billing', 'sell', { items: [{ product: 'milk', packs: 1 }, { product: 'oil', packs: 10 }] }).ok, false);
  assert.equal(tool(db, 'billing', 'sell', { items: [{ product: 'milk', packs: 1.5 }] }).ok, false);
  assert.equal(cartView(db).bill.items.length, 0);
});

test('Sell ek call mein: customer, discount, payment, aur adhoori dikkat saaf', () => {
  const { db, pending } = setup();
  const r = tool(db, 'billing', 'sell', { items: [{ product: 'atta', packs: 1 }], customer: 'Rohan', payment_method: 'khata' });
  assert.equal(r.ok, true);
  assert.match(r.result.problems[0], /₹180/);
  assert.equal(pending().length, 0);
  tool(db, 'billing', 'clear_cart', {});
  const s = tool(db, 'billing', 'sell', { items: [{ product: 'milk', packs: 1 }], customer: 'Ayesha', discount_percent: 5, payment_method: 'cash' });
  assert.equal(s.result.waiting.length, 1);
  assert.equal(s.result.bill.total_payable, '₹32');
});

test('Hinglish ginti', () => {
  const { db } = setup();
  const q = t => parseItems(db, t).map(i => [i.product, i.packs, i.sure]);
  assert.deepEqual(q('do butter aur 10 kg atta'), [['BTR100', 2, true], ['ATA005', 2, true]]);
  assert.deepEqual(q('2 kilo toor dal, 500 ml milk'), [['DAL001', 2, true], ['MLK500', 1, false]]);
  assert.equal(q('3 kg atta')[0][2], false);
});

test('Khata: limit, udhaar aur jama', () => {
  const { db, pending } = setup();
  tool(db, 'billing', 'sell', { items: [{ product: 'atta', packs: 1 }] });
  tool(db, 'billing', 'attach_customer', { customer: 'Rohan' });
  assert.match(tool(db, 'billing', 'checkout', { payment_method: 'khata' }).result.error, /₹180/);
  tool(db, 'billing', 'attach_customer', { customer: '5550000101' });
  tool(db, 'billing', 'checkout', { payment_method: 'khata' });
  decide(db, pending()[0].id, true, 'cashier');
  const khata = () => db.get("SELECT khata FROM customers WHERE id = 'C1'").khata;
  assert.equal(khata(), 71000);
  assert.equal(tool(db, 'khata', 'record_khata_payment', { customer: 'Ayesha', amount_rupees: 9999 }).ok, false);
  tool(db, 'khata', 'record_khata_payment', { customer: 'Ayesha', amount_rupees: 200 });
  decide(db, pending()[0].id, true, 'cashier');
  assert.equal(khata(), 51000);
});

test('Reorder: do supplier, dobara nahi, receive par stock badhe', async () => {
  const { db, say, pending, stock } = setup();
  await say('kam stock mangwa do');
  assert.equal(pending().length, 2);
  await say('kam stock mangwa do');
  assert.equal(pending().length, 2);
  for (const a of pending()) decide(db, a.id, true, 'manager');
  assert.equal(tool(db, 'inventory', 'low_stock_report', {}).result.length, 0);
  const po = db.get("SELECT * FROM purchase_orders WHERE supplier_id = 'S1'");
  db.run("INSERT INTO approvals (kind, level, title, payload) VALUES ('receive_po', 'manager', 'x', ?)", JSON.stringify({ id: po.id }));
  decide(db, pending()[0].id, true, 'manager');
  assert.equal(stock('BRD400'), 24);
});

test('Refund: chhota turant, bada approval, purana mana, dobara mana', async () => {
  const { db, say, pending } = setup();
  await say('KD-1001 ka doodh kharab tha, refund do');
  assert.equal(db.get('SELECT * FROM refunds').amount, 6800);
  assert.match((await say('KD-1001 doodh refund')).replies[0], /pehle ho chuka/);
  await say('KD-1003 ka oil leak tha refund');
  assert.equal(pending()[0].level, 'manager');
  assert.match((await say('KD-1004 toothpaste refund')).replies[0], /7 din/);
  assert.match((await say('KD-1002 rice refund')).replies[0], /deliver nahi/);
});

test('Offer cost se neeche nahi, message mein amount nahi', () => {
  const { db, pending } = setup();
  assert.equal(tool(db, 'marketing', 'draft_offer', { product: 'namkeen', percent: 25, message: 'Mazedaar offer aaj hi' }).ok, false);
  assert.equal(tool(db, 'marketing', 'draft_offer', { product: 'namkeen', percent: 10, message: 'Sirf ₹10 mein!' }).ok, false);
  assert.equal(tool(db, 'marketing', 'draft_offer', { product: 'namkeen', percent: 10, message: 'Mazedaar offer aaj hi' }).ok, true);
  assert.match(pending()[0].detail, /₹49.50/);
});

test('Agent sirf apne tools chala sakta hai', () => {
  const { db } = setup();
  assert.equal(tool(db, 'analyst', 'issue_refund', { order_id: 'KD-1001', product: 'milk', reason: 'x' }).ok, false);
  for (const a of Object.values(AGENTS)) for (const t of a.tools) assert.ok(TOOLS[t], t);
});

test('Day close pipeline: chaar agent aur report', async () => {
  const { db, crew, pending } = setup();
  const r = await crew.dayClose('rules');
  assert.deepEqual(r.steps.map(s => s.agent), ['analyst', 'inventory', 'khata', 'marketing']);
  assert.deepEqual(pending().map(a => a.kind), ['purchase_order', 'purchase_order', 'message', 'message', 'message']);
  assert.equal(db.all('SELECT * FROM outbox').length, 0);
  assert.match(r.summary, /5 kaam .* Kal sabse pehle: supplier/);
  assert.match(r.steps[2].text, /Kul udhaar ₹3,460.*Rohan Patil ₹1,820.*reminder/);
});

test('LLM loop: plan, tool error, sudhaar, fact guard', async () => {
  const seen = [];
  const script = [
    { text: '{"steps":[{"agent":"billing","task":"2 milk"}],"reply":""}', calls: [] },
    { text: '', calls: [{ id: 'a', name: 'sell', args: { items: [{ product: 'xyz', packs: 2 }] } }] },
    { text: '', calls: [{ id: 'b', name: 'sell', args: { items: [{ product: 'milk', packs: 2 }] } }] },
    { text: 'Do milk jod diye, total ₹99.', calls: [] },
    { text: 'Do milk jod diye, total ₹68.', calls: [] }
  ];
  const { db, say } = setup({ id: 'fake', label: () => 'fake', chat: async p => { seen.push(structuredClone({ ...p, tools: p.tools?.map(t => t.name) })); return script.shift(); } });
  const r = await say('2 milk');
  assert.deepEqual(r.events.filter(e => e.type === 'tool').map(e => e.ok), [false, true]);
  assert.equal(r.events.filter(e => e.type === 'guard').length, 1);
  assert.equal(r.replies[0], 'Do milk jod diye, total ₹68.');
  assert.equal(cartView(db).bill.payable, 6800);
  assert.ok(!seen[1].tools.includes('issue_refund'));
});

test('LLM purana item dobara nahi bech sakta', async () => {
  const plan = { text: '{"steps":[{"agent":"billing","task":"x"}],"reply":""}', calls: [] };
  const sell = { text: '', calls: [{ id: 'a', name: 'sell', args: { items: [{ product: 'dal', packs: 1 }], payment_method: 'cash' } }] };
  const script = [plan, { text: '', calls: [{ id: 'a', name: 'sell', args: { items: [{ product: 'dal', packs: 1 }] } }] }, { text: 'Dal jod di.', calls: [] },
    plan, sell, { text: '', calls: [{ id: 'b', name: 'checkout', args: { payment_method: 'cash' } }] }, { text: 'Approval ka intezaar hai.', calls: [] }];
  const { db, say, pending } = setup({ id: 'fake', label: () => 'fake', chat: async () => script.shift() });
  await say('1 dal do');
  await say('ab cash le lo');
  assert.equal(cartView(db).bill.items[0].qty, 1);
  assert.equal(pending()[0].kind, 'checkout');
});

test('Kharab plan par keyword routing', async () => {
  assert.equal(parsePlan('kuch bhi'), null);
  assert.deepEqual(parsePlan('{"steps":[{"agent":"hacker","task":"x"},{"agent":"khata","task":"y"},{"agent":"khata","task":"z"}],"reply":""}').steps, [{ agent: 'khata', task: 'y' }]);
  assert.equal(emptyClaim('2 maggi add kar diya'), true);
  assert.equal(emptyClaim('Order deliver ho gaya'), false);
  assert.equal(falseClaim('Order ready, approval ka intezaar', '[]', undefined), true);
  assert.equal(falseClaim('Approval ka intezaar', 'waiting_for_human_approval', undefined), false);
  assert.deepEqual(unverifiedAmounts('Total ₹1,130 aur Rs 50', '{"t":"₹1,130"}'), [50]);
});

test('Auto day close din mein ek baar', () => {
  const now = new Date(2026, 0, 5, 21, 30);
  assert.equal(shouldClose(now, '21:30', ''), true);
  assert.equal(shouldClose(now, '21:30', '2026-01-05'), false);
  assert.equal(shouldClose(now, '', ''), false);
});

test('jama ka amount user ne bola ho tabhi chalega', () => {
  assert.equal(amountSaid(1820, 'Rohan ke khate mein likh do'), false);
  assert.equal(amountSaid(500, 'Imran ne 500 rupaye chukaye'), true);
  assert.equal(amountSaid(1820, 'Rohan ne poora udhaar chuka diya'), true);
});

test('bill khula ho to khate mein likhna billing ka kaam hai', () => {
  const db = openDb(':memory:');
  assert.equal(billToKhata(db, 'Rohan ke khate mein likh do'), false);
  callTool(db, AGENTS.billing, 'sell', { items: [{ product: 'atta', packs: 1 }] });
  assert.equal(billToKhata(db, 'Rohan ke khate mein likh do'), true);
  assert.equal(billToKhata(db, 'Rohan ne khate mein 500 jama kiye'), false);
});

test('faltu agent hat jaata hai, naya agent bacha rehta hai', () => {
  const db = openDb(':memory:');
  const ids = (text, ...agents) => trimSteps(db, text, agents.map(agent => ({ agent, task: text }))).map(s => s.agent);
  assert.deepEqual(ids('purane udhaar wale logon ko yaad dila do', 'khata', 'support', 'marketing'), ['khata']);
  assert.deepEqual(ids('KD-1003 refund karo aur aaj ki bikri batao', 'support', 'analyst'), ['support', 'analyst']);
  assert.deepEqual(ids('udhaar aur points batao', 'khata', 'points'), ['khata', 'points']);
});

test('checkout customer ko saath mein jod sakta hai, limit phir bhi lagti hai', () => {
  const db = openDb(':memory:');
  callTool(db, AGENTS.billing, 'sell', { items: [{ product: 'atta', packs: 1 }] });
  assert.match(callTool(db, AGENTS.billing, 'checkout', { payment_method: 'khata', customer: 'Rohan' }).result.error, /₹180/);
  assert.equal(callTool(db, AGENTS.billing, 'checkout', { payment_method: 'khata', customer: 'Neha' }).ok, true);
  assert.equal(cartView(db).customer.name, 'Neha Joshi');
});

test('AI items ko adhoore text mein bheje to bhi sahi padhe jaate hain', () => {
  const db = openDb(':memory:');
  assert.equal(callTool(db, AGENTS.billing, 'sell', { items: '[{"product": "milk", "packs": 2}, {"product": "bread", "packs": 1}' }).ok, true);
  assert.equal(cartView(db).bill.payable, 11300);
  assert.equal(callTool(db, AGENTS.billing, 'sell', { items: '[{"product": "milk", "packs": 2}, {"product": "bre' }).ok, false);
});
