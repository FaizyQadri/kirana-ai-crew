import { AGENTS, SUPERVISOR, DAY_CLOSE, systemPrompt } from './agents.js';
import { TOOLS, callTool } from './tools.js';
import { cartView, brief, audit, matchProducts } from './store.js';
import { routeByRules, trimSteps, runByRules, isSelling, parseItems } from './brains/rules.js';

const MAX_TURNS = 8;
const PLAN = {
  type: 'object',
  properties: {
    steps: { type: 'array', maxItems: 3, items: { type: 'object', properties: { agent: { type: 'string', enum: Object.keys(AGENTS) }, task: { type: 'string' } }, required: ['agent', 'task'] } },
    reply: { type: 'string' }
  },
  required: ['steps', 'reply']
};

const amounts = text => [...text.matchAll(/(?:₹|\brs\.?|\brupaye|\brupees)\s*([\d,]+(?:\.\d+)?)|([\d,]+(?:\.\d+)?)\s*(?:rupaye|rupees|rs\b)/gi)].map(m => Number((m[1] || m[2]).replace(/,/g, ''))).filter(Boolean);
export const unverifiedAmounts = (reply, evidence) => {
  const known = new Set((evidence.match(/\d[\d,]*(?:\.\d+)?/g) || []).map(n => Number(n.replace(/,/g, ''))));
  return [...new Set(amounts(reply))].filter(n => !known.has(n));
};

const CLAIMS = /approval|manjoori|intezaar|intzaar/i;
export const emptyClaim = reply => /\b(kar|add|jod|hata|laga|lag|likh|bhej|bana|nikal|daal)\s+(diya|diye|di|gaya|gayi|gaye|kiya|liya)\b|\badd kiya\b|bill taiyaa?r/i.test(reply);
export const falseClaim = (reply, evidence, waiting) => CLAIMS.test(reply) && !waiting && !evidence.includes('waiting_for_human_approval');

export function parsePlan(text) {
  try {
    const p = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
    const seen = new Set();
    const steps = (Array.isArray(p.steps) ? p.steps : []).filter(s => AGENTS[s?.agent] && typeof s.task === 'string' && !seen.has(s.agent) && seen.add(s.agent)).slice(0, 3);
    return { steps, reply: typeof p.reply === 'string' ? p.reply.trim() : '' };
  } catch { return null; }
}

function context(db) {
  const waiting = db.all("SELECT title FROM approvals WHERE status = 'pending'").map(a => a.title);
  return `Bill: ${JSON.stringify(brief(cartView(db)))}\nRuke hue approvals: ${waiting.join('; ') || 'koi nahi'}\nAaj: ${new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}`;
}

const KHATA_WRITE = /\b(khat[ae]|udhaar|udhar)\s*(mein|me|main|par|pe)\b/i;
const KHATA_PAID = /jama|chuka|\bdiye\b|de diy|wapas|lauta/i;
export const billToKhata = (db, text) => KHATA_WRITE.test(text) && !KHATA_PAID.test(text) && cartView(db).bill.items.length > 0;
export const amountSaid = (amount, said) => (said.match(/\d[\d,]*(?:\.\d+)?/g) || []).some(n => Number(n.replace(/,/g, '')) === Number(amount)) || (KHATA_PAID.test(said) && /\b(poora|pura|poore|pure|saara|sara|full)\b/i.test(said));

function pastFor(db, agentId) {
  const rows = db.all('SELECT role, agent, text FROM (SELECT * FROM chat ORDER BY id DESC LIMIT 14) ORDER BY id');
  const talks = [];
  for (const m of rows) {
    if (m.role === 'user') talks.push({ user: m.text, replies: [] });
    else talks.at(-1)?.replies.push(m);
  }
  const own = talks.filter(t => t.replies.some(r => r.agent === agentId)).slice(-3);
  const last = talks.at(-1);
  return {
    past: own.flatMap(t => [{ role: 'user', content: t.user }, { role: 'assistant', content: t.replies.find(r => r.agent === agentId).text }]),
    earlier: last && !own.includes(last) ? `User: ${last.user}\n${last.replies.map(r => `${AGENTS[r.agent]?.name || 'Supervisor'}: ${r.text}`).join('\n')}` : ''
  };
}

const history = db => db.all('SELECT role, agent, text FROM (SELECT * FROM chat ORDER BY id DESC LIMIT 8) ORDER BY id')
  .map(m => ({ role: m.role === 'user' ? 'user' : 'assistant', content: m.text }));

export function createCrew({ db, getBrain }) {
  let queue = Promise.resolve();
  const oneAtATime = fn => { const p = queue.then(fn); queue = p.catch(() => {}); return p; };
  const save = (role, agent, text) => db.run('INSERT INTO chat (ts, role, agent, text) VALUES (?, ?, ?, ?)', Date.now(), role, agent, text);

  async function plan(brain, text) {
    const fix = steps => {
      if ((isSelling(db, text) || billToKhata(db, text)) && !steps.some(s => s.agent === 'billing')) for (const s of steps) if (s.agent === 'khata') s.agent = 'billing';
      return steps;
    };
    if (brain.id === 'rules') return { steps: fix(routeByRules(db, text)), reply: '' };
    const out = await brain.chat({ system: `${SUPERVISOR}\n\nAbhi ki haalat:\n${context(db)}`, messages: [...history(db), { role: 'user', content: text }], schema: PLAN });
    const p = parsePlan(out.text);
    if (p?.steps.length) {
      return { ...p, steps: trimSteps(db, text, fix(p.steps)) };
    }
    return { steps: fix(routeByRules(db, text)), reply: p?.reply || '' };
  }

  async function runAgent(brain, agent, task, { past = [], earlier = '', notes = '', emit }) {
    const evidence = [];
    let changed = agent.tools.every(t => TOOLS[t].read);
    const before = new Set(cartView(db).bill.items.map(i => i.sku));
    const repeatSale = (name, args) => name === 'sell' && before.size > 0 && !isSelling(db, task) && Array.isArray(args?.items)
      && args.items.every(i => matchProducts(db, i?.product).some(p => before.has(p.sku)));
    const call = (name, args) => {
      const said = [task, ...past.filter(m => m.role === 'user').map(m => m.content)].join('\n');
      const r = name === 'record_khata_payment' && !amountSaid(args?.amount_rupees, said) ? { ok: false, result: { error: 'User ne yeh amount nahi bola. Poochho kitne rupaye jama hue.' } } : repeatSale(name, args) ? { ok: false, result: { error: 'Yeh item bill mein pehle se hai aur is baar naya item nahi bola gaya. Payment ke liye checkout, ginti badalne ke liye set_cart_quantity chalao.' } } : callTool(db, agent, name, args);
      evidence.push(JSON.stringify(r.result));
      if (r.ok && !TOOLS[name].read) changed = true;
      emit({ type: 'tool', agent: agent.id, name, args, ok: r.ok, result: r.result });
      return r;
    };
    if (brain.id === 'rules') return runByRules({ db, agent, task, call });

    const system = systemPrompt(agent, context(db) + (earlier ? `\n\nIsse pehle ki baat, jo ho chuki hai. Sirf samajhne ke liye, ispar kaam ya jawab mat do:\n${earlier}` : '') + (notes ? `\n\nTeam ke pehle ke agents ne bataya:\n${notes}` : ''));
    const tools = agent.tools.map(name => ({ name, ...TOOLS[name] }));
    const counted = agent.id === 'billing' ? parseItems(db, task).filter(i => i.sure).map(i => `${i.name} = ${i.packs} pack`) : [];
    const onKhata = agent.id === 'billing' && billToKhata(db, task) && !isSelling(db, task);
    const hint = counted.length ? `(System ne ginti nikaali: ${counted.join(', ')})` : onKhata ? '(System: bill khula hai. checkout chalao, customer ke saath, payment_method khata.)' : '';
    const messages = [...past, { role: 'user', content: hint ? `${task}\n\n${hint}` : task }];
    const done = new Map();
    let nudges = 0, idled = false, asked = false;
    for (let turn = 0; turn < MAX_TURNS; turn++) {
      const out = await brain.chat({ system, messages, tools: turn < MAX_TURNS - 1 ? tools : undefined });
      if (out.calls.length) {
        messages.push({ role: 'assistant', content: out.text, calls: out.calls.map(c => ({ ...c, args: c.args ?? {} })) });
        for (const c of out.calls) {
          const key = `${c.name}:${JSON.stringify(c.args)}`;
          const r = done.has(key) ? { ok: false, result: { error: 'Yeh tool isi input ke saath chal chuka hai. Pehla result dekho.', first_result: done.get(key) } } : call(c.name, c.args);
          if (r.ok) done.set(key, r.result);
          messages.push({ role: 'tool', id: c.id, name: c.name, content: JSON.stringify(r.result) });
        }
        continue;
      }
      const bad = unverifiedAmounts(out.text, `${system}\n${task}\n${evidence.join('\n')}`);
      const lie = falseClaim(out.text, evidence.join(), db.get("SELECT 1 AS x FROM approvals WHERE status = 'pending'"));
      const noTool = !idled && !evidence.length;
      if (noTool || (!asked && evidence.length && !changed && out.text.includes('?'))) {
        if (noTool) idled = true; else asked = true;
        messages.push({ role: 'assistant', content: out.text || '...' }, { role: 'user', content: `Meri baat thi: "${task}". Agar isme kaam saaf bola hai to poochho mat, plan mat batao, abhi tool chalao. Agar maine sirf sawaal poocha tha to bina sawaal ke seedha jawab do.` });
        continue;
      }
      const idle = !changed && emptyClaim(out.text);
      if (out.text && !bad.length && !lie && !idle) return out.text.replace(/\s*(aur )?(karun kya|kya karun)\?\s*$/i, '') || out.text;
      if (nudges++ < 2) {
        const [seen, fix] = !out.text ? ['Khaali jawab aaya, dobara poochh raha hoon.', 'Tool results ke hisaab se chhota jawab likho.']
          : lie || idle ? ['Fact guard: agent ne kaam hone ki baat ki par tool chalaya nahi, dobara karwa raha hoon.', `Kuch save nahi hua, kyunki tumne kaam wala tool nahi chalaya. Meri baat thi: "${task}". Ab sahi tool chalao.`]
          : [`Fact guard: ₹${bad.join(', ₹')} kisi tool se nahi aaya, agent se theek karwa raha hoon.`, `Tumhare jawab mein ₹${bad.join(', ₹')} kisi tool result mein nahi hai. Sirf tool wale amount ke saath jawab dobara likho.`];
        emit({ type: 'guard', agent: agent.id, text: seen });
        messages.push({ role: 'assistant', content: out.text || '...' }, { role: 'user', content: fix });
        continue;
      }
      if (!out.text || lie) break;
      return `${out.text}\n(Dhyan do: ${idle ? 'is baar koi badlav save nahi hua.' : `₹${bad.join(', ₹')} ki pushti system se nahi hui.`})`;
    }
    return 'Main yeh kaam poora nahi kar paaya. Steps dekh kar dobara boliye.';
  }

  const chat = (brainId, text, emit) => oneAtATime(async () => {
    const brain = getBrain(brainId);
    emit({ type: 'start', agent: 'supervisor' });
    const memory = Object.fromEntries(Object.keys(AGENTS).map(id => [id, pastFor(db, id)]));
    const p = await plan(brain, text);
    save('user', null, text);
    emit({ type: 'plan', steps: p.steps });
    audit(db, 'supervisor', 'plan', p.steps);
    if (!p.steps.length) {
      const reply = brain.id === 'rules' ? 'Bill, stock, khata, order, bikri ya offer ke baare mein boliye. Jaise: "2 milk aur 1 bread, UPI".'
        : unverifiedAmounts(p.reply, context(db) + text).length ? 'Iske liye thoda saaf bataiye, kya karna hai?' : p.reply;
      save('agent', 'supervisor', reply);
      emit({ type: 'reply', agent: 'supervisor', text: reply });
      return;
    }
    const notes = [];
    for (const s of p.steps) {
      const agent = AGENTS[s.agent];
      emit({ type: 'start', agent: agent.id });
      const task = p.steps.length === 1 || brain.id === 'rules' ? text : `${text}\n\n(Is message mein se sirf apna hissa karo: ${agent.route}. Baaki hissa doosra agent karega.)`;
      const reply = await runAgent(brain, agent, task, { ...memory[agent.id], notes: notes.join('\n'), emit });
      notes.push(`${agent.name}: ${reply}`);
      save('agent', agent.id, reply);
      emit({ type: 'reply', agent: agent.id, text: reply });
    }
  });

  function report(id, since) {
    const read = (name, args = {}) => TOOLS[name].run({ db, agent: id, now: Date.now() }, args);
    const made = db.all('SELECT title FROM approvals WHERE id > ? AND agent = ? ORDER BY id', since, id).map(a => a.title);
    const ready = made.length ? ` Approval ke liye taiyaar: ${made.join('; ')}.` : ' Koi naya kaam approval ke liye nahi bana.';
    if (id === 'analyst') {
      const { today } = read('sales_report');
      const { top } = read('product_performance');
      return `Aaj ${today.bills} bill, bikri ${today.sales}, munafa ${today.gross_profit}. Pichhle 14 din mein sabse zyada bikri: ${top.slice(0, 3).map(p => p.name).join(', ')}.`;
    }
    if (id === 'inventory') {
      const low = read('low_stock_report'), old = read('expiry_report', { days: 3 });
      return `${low.length ? `Kam stock: ${low.map(p => `${p.name} (${p.stock})`).join(', ')}.` : 'Stock theek hai.'}${old.length ? ` 3 din mein expire: ${old.map(p => p.name).join(', ')}.` : ''}${ready}`;
    }
    if (id === 'khata') {
      const r = read('khata_report'), late = r.customers.filter(c => c.days > 30);
      return `Kul udhaar ${r.total_baaki}.${late.length ? ` 30 din se purana: ${late.map(c => `${c.name} ${c.baaki}`).join(', ')}.` : ''}${ready}`;
    }
    return ready.trim();
  }

  async function firstTask(brain, facts) {
    const has = kind => db.get("SELECT 1 AS x FROM approvals WHERE status = 'pending' AND kind = ?", kind);
    const options = [
      ['supplier_order', 'supplier ko maal ka order approve karo', has('purchase_order')],
      ['udhaar', 'purane udhaar ki wasooli karo', TOOLS.khata_report.run({ db, now: Date.now() }).customers.some(c => c.days > 30)],
      ['offer', 'jaldi expire hone wale maal ka offer bhejo', has('message') && TOOLS.offer_ideas.run({ db, now: Date.now() }).length]
    ].filter(o => o[2]);
    if (!options.length) return '';
    if (brain.id === 'rules' || options.length === 1) return options[0][1];
    const schema = { type: 'object', properties: { sabse_pehle: { type: 'string', enum: options.map(o => o[0]) } }, required: ['sabse_pehle'] };
    const out = await brain.chat({ system: `Tum kirana dukaan ke Supervisor ho. Team ki report padh kar chuno ki maalik kal sabse pehle kya kare.\n${options.map(o => `${o[0]}: ${o[1]}`).join('\n')}\nJSON mein sabse_pehle do.`, messages: [{ role: 'user', content: facts }], schema });
    return (options.find(o => out.text.includes(`"${o[0]}"`)) || options[0])[1];
  }

  const dayClose = (brainId, emit = () => {}) => oneAtATime(async () => {
    const brain = getBrain(brainId);
    const steps = [];
    const facts = () => steps.map(s => `${AGENTS[s.agent].name}: ${s.text}`).join('\n');
    for (const [id, task] of DAY_CLOSE) {
      const since = db.get('SELECT COALESCE(MAX(id), 0) AS n FROM approvals').n;
      emit({ type: 'start', agent: id });
      await runAgent(brain, AGENTS[id], task, { notes: facts(), emit });
      const text = report(id, since);
      steps.push({ agent: id, text });
      emit({ type: 'reply', agent: id, text });
    }
    emit({ type: 'start', agent: 'supervisor' });
    const waiting = db.get("SELECT COUNT(*) AS n FROM approvals WHERE status = 'pending'").n;
    const { today } = TOOLS.sales_report.run({ db, now: Date.now() }, {});
    const first = await firstTask(brain, facts());
    const summary = `Aaj ${today.sales} ki bikri aur ${today.gross_profit} munafa hua. ${waiting} kaam aapke approval ka intezaar kar rahe hain.${first ? ` Kal sabse pehle: ${first}.` : ''}`;
    audit(db, 'supervisor', 'day_close', { first, waiting });
    db.run('INSERT INTO reports (ts, brain, summary, steps) VALUES (?, ?, ?, ?)', Date.now(), brain.label(), summary, JSON.stringify(steps));
    emit({ type: 'reply', agent: 'supervisor', text: summary });
    return { summary, steps };
  });

  return { chat, dayClose, exclusive: oneAtATime };
}
