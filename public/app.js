const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const inr = p => '₹' + (p / 100).toLocaleString('en-IN', { minimumFractionDigits: p % 100 ? 2 : 0, maximumFractionDigits: 2 });
const when = ts => new Date(ts).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const day = d => new Date(`${d}T12:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
const STATUS = { delivered: 'Deliver ho gaya', on_the_way: 'Raaste mein', packing: 'Pack ho raha', ordered: 'Order diya', received: 'Aa gaya' };
const CHIPS = ['2 doodh aur 1 bread, Ayesha ke naam, UPI', '1 basmati rice aur 10% discount', 'Kya khatam ho raha hai? Mangwa do', 'Kiska kitna udhaar baaki hai?', 'KD-1001 ka doodh kharab tha, refund do', 'Aaj ki bikri kaisi hai?', 'Ek WhatsApp offer banao'];
const TABS = { counter: 'Counter', stock: 'Stock', khata: 'Khata', orders: 'Orders', report: 'Hisaab', audit: 'Audit log' };

let app, state, tab = 'counter', busy = false, log = [], lit = {};

async function post(path, body = {}) {
  const res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) throw Object.assign(new Error((await res.json().catch(() => ({}))).error || 'Server se jawab nahi aaya.'), { status: res.status });
  return res;
}
async function act(path, body) {
  const r = await (await post(path, body)).json();
  state = r.state;
  render();
  return r.result;
}
const note = (text, bad) => { log.push({ kind: 'note', text, bad }); renderCrew(); };
const agentName = id => id === 'supervisor' ? 'Supervisor' : app.agents.find(a => a.id === id)?.name || id;

const table = (heads, rows, empty = 'Abhi kuch nahi.') => rows.length
  ? `<table><thead><tr>${heads.map(h => `<th${h[0] === '#' ? ' class="num"' : ''}>${h.replace('#', '')}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map((c, i) => `<td${heads[i][0] === '#' ? ' class="num"' : ''}>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`
  : `<p class="soft">${empty}</p>`;
const itemList = items => items.map(i => `${esc(state.names[i.sku])} × ${i.qty}`).join('<br>');

function receipt() {
  const { bill: b, customer } = state.cart;
  const lines = b.items.map(i => `<tr><td>${esc(i.name)}<br><span class="step"><button class="quiet" data-sku="${i.sku}" data-qty="${i.qty - 1}" aria-label="${esc(i.name)} kam karo">−</button>${i.qty}<button class="quiet" data-sku="${i.sku}" data-qty="${i.qty + 1}" aria-label="${esc(i.name)} badhao">+</button></span></td><td class="num">${inr(i.amount)}</td></tr>`).join('');
  return `<section class="receipt" aria-label="Bill"><h2>Apna Kirana</h2><p class="soft" align="center">${customer ? esc(customer.name) : 'Bina naam ka bill'}</p>
    ${lines ? `<table><tbody>${lines}</tbody></table><dl>
    ${b.discount ? `<dt>Discount ${b.discountPercent}%</dt><dd>−${inr(b.discount)}</dd>` : ''}
    <dt class="soft">Taxable</dt><dd class="soft">${inr(b.taxable)}</dd><dt class="soft">CGST + SGST</dt><dd class="soft">${inr(b.cgst + b.sgst)}</dd>
    ${b.roundOff ? `<dt class="soft">Round off</dt><dd class="soft">${inr(b.roundOff)}</dd>` : ''}
    <dt class="total">Total</dt><dd class="total">${inr(b.payable)}</dd></dl><p class="row"><button class="quiet" data-clear="1">Bill khaali karo</button></p>`
    : '<p class="soft" align="center">Item par click karo, ya crew ko bolo "2 doodh aur 1 bread".</p>'}</section>`;
}

function chart() {
  const rows = state.sales, W = 760, H = 220, L = 52, B = 26, T = 22;
  const max = Math.max(...rows.map(r => r.total), 1);
  const unit = 10 ** Math.floor(Math.log10(max / 100));
  const top = Math.ceil(max / 100 / unit) * unit * 100;
  const y = v => T + (H - T - B) * (1 - v / top), slot = (W - L) / rows.length, best = rows.findIndex(r => r.total === max);
  const grid = [0, .5, 1].map(f => `<line x1="${L}" x2="${W}" y1="${y(top * f)}" y2="${y(top * f)}"/><text x="${L - 8}" y="${y(top * f) + 4}" text-anchor="end">${inr(top * f)}</text>`).join('');
  const bars = rows.map((r, i) => {
    const w = 24, x = L + slot * i + (slot - w) / 2, h = y(0) - y(r.total), c = Math.min(4, h);
    const label = i === best || i === rows.length - 1 ? `<text class="cap" x="${x + w / 2}" y="${y(r.total) - 6}" text-anchor="middle">${inr(Math.round(r.total / 100) * 100)}</text>` : '';
    return `<g class="bar" tabindex="0" role="img" data-x="${(x + w / 2) / W}" data-y="${y(r.total) / H}" data-tip="${day(r.day)}: ${inr(r.total)}, ${r.bills} bill" aria-label="${day(r.day)}: ${inr(r.total)}, ${r.bills} bill"><rect x="${L + slot * i}" y="${T}" width="${slot}" height="${H - T - B}"/><path d="M${x},${y(0)}v${-(h - c)}q0,${-c} ${c},${-c}h${w - 2 * c}q${c},0 ${c},${c}v${h - c}z"/>${label}${(rows.length - 1 - i) % 2 ? '' : `<text x="${x + w / 2}" y="${H - 8}" text-anchor="middle">${i === rows.length - 1 ? 'Aaj' : day(r.day)}</text>`}</g>`;
  }).join('');
  return `<div class="panel"><h2>Roz ki bikri, pichhle 14 din</h2><div class="chart"><svg viewBox="0 0 ${W} ${H}">${grid}${bars}</svg><div id="tip" hidden></div></div>
    <details><summary>Table mein dekho</summary>${table(['Din', '#Bill', '#Bikri'], rows.map(r => [day(r.day), r.bills, inr(r.total)]).reverse())}</details></div>`;
}

const VIEWS = {
  counter: () => `<div class="till"><div class="goods">${state.products.map(p => {
    const inCart = state.cart.bill.items.find(i => i.sku === p.sku)?.qty || 0;
    return `<button class="good" data-sku="${p.sku}" data-qty="${inCart + 1}"${p.stock <= inCart ? ' disabled' : ''}><b>${esc(p.name)}</b><span>${inr(p.mrp)}<i class="${p.stock < p.min ? 'low' : 'soft'}">${p.stock} bache</i></span></button>`;
  }).join('')}</div>${receipt()}</div>`,
  stock: () => `<div class="panel"><h2>Stock</h2>${table(['Item', '#Stock', '#Minimum', '#Order par', '#Expiry'], state.products.map(p => [esc(p.name), `<span class="${p.stock < p.min ? 'low' : ''}">${p.stock}${p.stock < p.min ? ' kam' : ''}</span>`, p.min, p.on_order || '–', p.days_left < 0 ? '<span class="low">Expire ho gaya</span>' : p.days_left <= 14 ? `<span class="low">${p.days_left} din</span>` : `${p.days_left} din`]))}</div>
    <div class="panel"><h2>Supplier orders</h2>${table(['Order', 'Supplier', 'Maal', '#Rakam', ''], state.purchaseOrders.map(o => [`PO-${o.id}`, esc(o.supplier), itemList(o.items), inr(o.total), o.status === 'ordered' ? `<button class="quiet" data-receive="${o.id}">Maal aa gaya</button>` : STATUS[o.status]]), 'Koi order nahi. Crew ko bolo "kam stock mangwa do".')}</div>`,
  khata: () => `<div class="panel"><h2>Udhaar khata</h2>${table(['Customer', 'Phone', '#Baaki', '#Kitne din', '#Limit'], state.customers.map(c => [esc(c.name), c.phone, inr(c.khata), c.khata ? `<span class="${c.days > 30 ? 'low' : ''}">${c.days}</span>` : '–', inr(c.khata_limit)]))}</div>
    <div class="panel"><h2>Message outbox</h2><p class="soft">Demo hai, asli WhatsApp nahi jaata.</p>${state.outbox.map(m => `<div class="message"><b>${esc(m.recipient)}</b>\n${esc(m.body)}</div>`).join('')}</div>`,
  orders: () => `<div class="panel"><h2>Delivery orders</h2>${table(['Order', 'Customer', 'Items', 'Status'], state.orders.map(o => [o.id, esc(o.customer), itemList(o.items), `${STATUS[o.status]}${o.delivered_at ? `<br><span class="soft">${when(o.delivered_at)}</span>` : ''}`]))}</div>
    <div class="panel"><h2>Refunds</h2>${table(['Order', 'Item', 'Wajah', '#Rakam'], state.refunds.map(r => [r.order_id, esc(state.names[r.sku]), esc(r.reason), inr(r.amount)]))}</div>
    <div class="panel"><h2>Shikayat tickets</h2>${table(['Ticket', 'Baat', 'Priority'], state.tickets.map(t => [`T-${t.id}`, esc(t.summary), t.priority === 'high' ? '<span class="low">High</span>' : 'Normal']))}</div>`,
  report: () => {
    const today = state.sales.at(-1), before = state.sales.slice(-8, -1), r = state.report;
    return `<div class="stats"><div><span class="soft">Aaj ki bikri</span><b>${inr(today.total)}</b></div><div><span class="soft">Aaj ke bill</span><b>${today.bills}</b></div><div><span class="soft">Pichhle 7 din, roz ka average</span><b>${inr(Math.round(before.reduce((s, d) => s + d.total, 0) / 700) * 100)}</b></div></div>
    <div class="panel report"><div class="head"><h2>Din band karo</h2><button data-close="1"${busy ? ' disabled' : ''}>Pipeline chalao</button></div>
    ${r ? `<p class="soft">${when(r.ts)}, ${esc(r.brain)}</p><p class="lead">${esc(r.summary)}</p>${r.steps.map(s => `<h3>${esc(agentName(s.agent))}</h3><p>${esc(s.text)}</p>`).join('')}` : '<p class="soft">Chaar agent baari baari chalenge: bikri, stock, khata, offer. Phir Supervisor report likhega.</p>'}</div>
    ${chart()}<div class="panel"><h2>Pichhle bill</h2>${table(['Bill', 'Time', 'Customer', 'Payment', '#Rakam'], state.bills.map(b => [`#${b.id}`, when(b.ts), esc(b.customer || '–'), b.method.toUpperCase(), inr(b.total)]))}</div>`;
  },
  audit: () => `<div class="panel"><h2>Kisne kya kiya</h2>${table(['Time', 'Kaun', 'Kaam', 'Detail', ''], state.audit.map(a => [when(a.ts), esc(a.actor), esc(a.action), esc(a.detail), a.ok ? 'OK' : '<span class="low">Mana</span>']))}</div>`
};

function renderCrew() {
  $('#crew').innerHTML = [['supervisor', 'Baantna aur report'], ...app.agents.map(a => [a.id, a.short])].map(([id, short]) => `<span class="${lit[id] || ''}" title="${esc(short)}">${esc(agentName(id).replace(' Agent', ''))}</span>`).join('');
  $('#approvals').innerHTML = state.approvals.map(a => `<div class="ask"><b>${esc(a.title)}</b> <small>${a.level === 'manager' ? 'Manager PIN lagega' : 'Cashier'}</small><p>${esc(a.detail)}</p><div class="row"><button data-yes="${a.id}" data-level="${a.level}"${busy ? ' disabled' : ''}>Approve</button><button class="quiet" data-no="${a.id}"${busy ? ' disabled' : ''}>Mana karo</button></div></div>`).join('');
  const box = $('#log');
  box.innerHTML = log.length ? log.map(m => m.kind === 'me' ? `<div class="me">${esc(m.text)}</div>`
    : m.kind === 'tool' ? `<details class="tool${m.ok ? '' : ' err'}"><summary>${esc(agentName(m.agent))}: <code>${esc(m.name)}</code>${m.ok ? '' : ' (mana hua)'}</summary><pre>${esc(JSON.stringify(m.args, null, 1))}\n→ ${esc(JSON.stringify(m.result, null, 1))}</pre></details>`
    : m.kind === 'note' ? `<div class="guard${m.bad ? ' bad' : ''}">${esc(m.text)}</div>`
    : `<div class="bot"><b>${esc(agentName(m.agent))}</b><p>${esc(m.text)}</p></div>`).join('')
    : `<div class="bot"><b>Supervisor</b><p>Namaste! Bill, stock, khata, order, bikri ya offer, kuch bhi boliye. Main sahi agent ko kaam de dunga.</p></div>`;
  box.scrollTop = box.scrollHeight;
  $('#send').disabled = busy;
  $('#chips').innerHTML = CHIPS.map(c => `<button class="quiet"${busy ? ' disabled' : ''}>${esc(c)}</button>`).join('');
}
function render() {
  $('#tabs').innerHTML = Object.entries(TABS).map(([id, name]) => `<button role="tab" data-tab="${id}" aria-selected="${id === tab}">${name}</button>`).join('');
  $('#view').innerHTML = VIEWS[tab]();
  renderCrew();
}

async function runStream(path, body) {
  busy = true; lit = {}; render();
  try {
    const reader = (await post(path, { brain: $('#brain').value, ...body })).body.pipeThrough(new TextDecoderStream()).getReader();
    for (let buf = ''; ;) {
      const { done, value } = await reader.read();
      if (done) break;
      const parts = (buf + value).split('\n');
      buf = parts.pop();
      for (const e of parts.map(p => JSON.parse(p))) {
        if (e.type === 'start') { for (const k in lit) lit[k] = 'done'; lit[e.agent] = 'on'; }
        if (e.type === 'tool') log.push({ kind: 'tool', ...e });
        if (e.type === 'guard') log.push({ kind: 'note', text: e.text });
        if (e.type === 'error') log.push({ kind: 'note', text: e.text, bad: true });
        if (e.type === 'reply') { lit[e.agent] = 'done'; log.push({ kind: 'bot', ...e }); }
        if (e.type === 'state') state = e.state;
        renderCrew();
      }
    }
  } catch (e) { log.push({ kind: 'note', text: e.message, bad: true }); }
  busy = false; lit = {}; render();
}
const say = text => { text = text.trim(); if (!text || busy) return; log.push({ kind: 'me', text }); $('#text').value = ''; runStream('/api/chat', { text }); };

function withPin(why, job) {
  const box = $('#pin');
  $('#pinwhy').textContent = why; $('#pinbox').value = ''; $('#pinerr').textContent = '';
  box.querySelector('form').onsubmit = async ev => {
    if (ev.submitter?.value === 'cancel') return;
    ev.preventDefault();
    try { await job($('#pinbox').value); box.close(); }
    catch (e) { if (![403, 429].includes(e.status)) { box.close(); note(e.message, true); } $('#pinerr').textContent = e.message; $('#pinbox').select(); }
  };
  box.showModal(); $('#pinbox').focus();
}

document.addEventListener('click', async ev => {
  const b = ev.target.closest('button');
  if (!b || b.disabled) return;
  const d = b.dataset;
  try {
    if (d.tab) { tab = d.tab; render(); }
    else if (d.sku) await act('/api/cart', { sku: d.sku, qty: Number(d.qty) });
    else if (d.clear) await act('/api/cart', { clear: true });
    else if (d.receive) await act('/api/receive', { id: d.receive });
    else if (d.no) note((await act('/api/decision', { id: d.no, approve: false })).text);
    else if (d.yes) {
      const go = async pin => { const r = await act('/api/decision', { id: d.yes, approve: true, pin }); note(r.text); };
      if (d.level === 'manager') withPin(state.approvals.find(a => a.id == d.yes).title, go); else await go();
    }
    else if (d.close) { log.push({ kind: 'me', text: 'Din band karo' }); await runStream('/api/day-close'); }
    else if (b.id === 'reset') withPin('Saara demo data naya ho jayega.', async pin => { await act('/api/reset', { pin }); log = []; render(); });
    else if (b.closest('#chips')) say(b.textContent);
  } catch (e) { note(e.message, true); if (e.status === 409) { state = (await (await fetch('/api/state')).json()).state; render(); } }
});
const tip = ev => {
  const t = $('#tip');
  if (!t) return;
  const bar = ev.target.closest?.('.bar');
  t.hidden = !bar;
  if (bar) { t.textContent = bar.dataset.tip; t.style.left = `${Math.min(88, Math.max(12, bar.dataset.x * 100))}%`; t.style.top = `${bar.dataset.y * 100}%`; }
};
document.addEventListener('pointerover', tip);
document.addEventListener('focusin', tip);
$('#form').addEventListener('submit', ev => { ev.preventDefault(); say($('#text').value); });

const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
if (Speech) {
  const mic = $('#mic');
  mic.hidden = false;
  mic.title = 'Browser ki speech service awaaz ko text banati hai';
  mic.onclick = () => {
    const r = new Speech();
    r.lang = 'en-IN';
    r.onresult = e => say(e.results[0][0].transcript);
    r.onerror = () => note('Awaaz samajh nahi aayi. Type karke bhejo.', true);
    r.onend = () => { mic.textContent = 'Bolo'; };
    mic.textContent = 'Sun raha...';
    r.start();
  };
}

app = await (await fetch('/api/state')).json();
state = app.state;
log = state.chat.map(m => m.role === 'user' ? { kind: 'me', text: m.text } : { kind: 'bot', agent: m.agent, text: m.text });
$('#brain').innerHTML = app.brains.list.map(b => `<option value="${b.id}"${b.id === app.brains.active ? ' selected' : ''}${b.ready ? '' : ' disabled'}>${esc(b.label)}${b.ready ? '' : ' (band hai)'}</option>`).join('');
render();
