import { execFileSync } from 'node:child_process';
import { writeFileSync, rmSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, LIMITS } from '../src/config.js';
import { AGENTS } from '../src/agents.js';
import { PRODUCTS, SUPPLIERS, CUSTOMERS, ORDERS } from '../src/seed.js';

const chrome = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const esc = s => String(s).replace(/[&<>]/g, c => `&#${c.charCodeAt(0)};`);
const inr = p => '₹' + (p / 100).toLocaleString('en-IN');
const name = sku => PRODUCTS.find(p => p[0] === sku)[1];
const table = (heads, rows, cls = '') => `<table class="${cls}"><thead><tr>${heads.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
const code = s => `<pre>${esc(s.trim())}</pre>`;
const image = f => pathToFileURL(`${ROOT}docs/${f}`).href;
const STATUS = { delivered: 'Delivered', on_the_way: 'On the way', packing: 'Being packed' };
const days = n => `${n} day${n === 1 ? '' : 's'}`;
const say = (text, meaning) => `${text}<small class="mean">${meaning}</small>`;
const AGENT_EN = {
  billing: ['Billing', 'Bill, discount, payment'],
  inventory: ['Stock', 'Price, stock, expiry, supplier order'],
  khata: ['Khata', 'Credit, collection, reminder'],
  support: ['Support', 'Order, refund, complaint'],
  analyst: ['Sales', 'Sales, profit, top items', true],
  marketing: ['Offer', 'WhatsApp offer, slow items']
};
const TOOL_EN = {
  sell: 'Adds new items to the bill, along with the customer, discount and payment if the user mentioned them.',
  set_cart_quantity: 'Changes the quantity of an item. 0 removes it.',
  view_cart: 'Shows the current bill.',
  attach_customer: 'Links the bill to a customer.',
  apply_discount: `Discount on the whole bill. Up to ${LIMITS.autoDiscount}% at once, up to ${LIMITS.maxDiscount}% with manager approval, refused above that.`,
  checkout: 'Prepares the payment. The sale is recorded only after the cashier approves. Credit sales need a customer.',
  clear_cart: 'Empties the bill, only when the user clearly asks.',
  price_and_stock: 'Gives the price and stock of a product.',
  low_stock_report: 'Lists low-stock items and how much to order.',
  expiry_report: 'Lists items that expire soon.',
  reorder_low_stock: 'Prepares orders for all low-stock items, one per supplier. Manager approves.',
  create_purchase_order: 'Prepares an order for one item when the user gives the quantity. Manager approves.',
  khata_report: 'Shows how much each customer owes and for how many days.',
  customer_khata: "Shows one customer's balance and recent entries.",
  record_khata_payment: 'Records money a customer paid back. Cashier approves.',
  draft_khata_reminder: 'Writes a polite payment reminder. The system adds the amount. Manager approves before sending.',
  find_order: 'Finds a delivery order by order id or customer.',
  issue_refund: `Refunds an item from a delivery order. Code checks the policy. Up to ${inr(LIMITS.autoRefund)} at once, above that with manager approval.`,
  create_ticket: 'Passes a difficult complaint to a person.',
  sales_report: 'Sales, bills and profit for today, and the average of recent days.',
  product_performance: 'Best and worst selling items over the last 14 days.',
  offer_ideas: 'Suggests items for an offer (expiring or slow) and the highest discount that avoids a loss.',
  draft_offer: 'Writes a WhatsApp offer for one item. The system adds the price and refuses offers below cost. Manager approves.'
};

const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Kirana AI Crew: Complete Guide</title><style>
@page { size: A4; margin: 16mm 15mm 17mm; @bottom-right { content: counter(page) " / " counter(pages); font: 9pt system-ui; color: #5a6573; } @bottom-left { content: "Kirana AI Crew"; font: 9pt system-ui; color: #5a6573; } }
* { box-sizing: border-box; }
body { font: 10.4pt/1.5 -apple-system, 'Segoe UI', Roboto, sans-serif; color: #18202b; margin: 0; }
h1 { font-size: 29pt; line-height: 1.15; margin: 0 0 6pt; }
h2 { font-size: 18pt; margin: 0 0 8pt; color: #0f5c4d; break-after: avoid; }
section { break-before: page; }
section.flowon { break-before: auto; margin-top: 20pt; }
.mean { display: block; color: #5a6573; }
.keep { white-space: nowrap; }
img { break-inside: avoid; }
h3 { font-size: 12.5pt; margin: 14pt 0 4pt; break-after: avoid; }
p { margin: 0 0 7pt; }
.lead { font-size: 13pt; color: #3c4754; }
img { width: 100%; border: 1px solid #d9dfe6; border-radius: 6px; margin: 8pt 0; }
table { width: 100%; border-collapse: collapse; margin: 6pt 0 10pt; font-size: 9.3pt; }
th { text-align: left; background: #e2f0ec; font-weight: 600; }
th, td { padding: 4.5pt 6pt; border-bottom: 1px solid #d9dfe6; vertical-align: top; }
tr { break-inside: avoid; }
pre { background: #18202b; color: #f1f4f7; padding: 8pt 10pt; border-radius: 6px; font: 9pt/1.45 ui-monospace, Menlo, monospace; white-space: pre-wrap; break-inside: avoid; margin: 5pt 0 9pt; }
code { font: 9pt ui-monospace, Menlo, monospace; background: #eef1f4; padding: 1pt 3pt; border-radius: 3px; }
.note { background: #fff4d6; border: 1px solid #e0b23c; border-radius: 6px; padding: 8pt 10pt; margin: 8pt 0; break-inside: avoid; }
.flow { margin: 10pt 0; break-inside: avoid; text-align: center; }
.box { border: 1.2px solid #0f5c4d; border-radius: 6px; padding: 6pt 8pt; background: #fff; }
.box small { display: block; color: #5a6573; }
.wide { width: 62%; margin: 0 auto; }
.six { display: grid; grid-template-columns: repeat(6, 1fr); gap: 5pt; }
.six .box { background: #e2f0ec; padding: 6pt 3pt; font-size: 9pt; }
.two { display: grid; grid-template-columns: 1fr 1fr; gap: 10pt; }
.wait { background: #fff4d6; border-color: #e0b23c; }
.arrow { color: #5a6573; line-height: 1.5; }
ol, ul { margin: 0 0 8pt; padding-left: 16pt; } li { margin-bottom: 3pt; }
</style></head><body>

<h1>Kirana AI Crew</h1>
<p class="lead">A point-of-sale system for a kirana (neighbourhood grocery) store, run by a team of 7 AI agents. It is free and runs on your own laptop. This guide covers setup, a demo script, the sample data, and how to build your own agent.</p>
<img src="${image('screen-counter.jpg')}" alt="Counter screen">
<p>The app itself speaks Hinglish, because that is how a cashier talks. This guide gives the English meaning of each phrase and button.</p>
<h3>What changed from the earlier version</h3>
${table(['', 'Before', 'Now'], [
  ['AI cost', 'Claude API, paid credits needed', '₹0. A Qwen model runs on the laptop, no key'],
  ['Agents', '2, chosen by switching tabs', '7. A Supervisor picks the right one'],
  ['Pipeline', 'None', 'Day close: 4 agents in turn, then a report'],
  ['Data', 'Lost when the server stopped', 'Saved in a SQLite database'],
  ['New', '–', 'Credit book, expiry, WhatsApp offers, profit, manager PIN, audit log']
])}

<section><h2>How the pipeline works</h2>
<p>A chatbot only answers. <b>An agent gets work done:</b> it understands the request, picks a tool, reads the result, and runs another tool if needed.</p>
<div class="flow">
<div class="box wide">Cashier: "2 doodh aur 1 bread, Ayesha ke naam, UPI"<small>2 milk and 1 bread for Ayesha, paid by UPI</small></div><div class="arrow">↓</div>
<div class="box wide"><b>Supervisor</b><small>Reads the request and picks 1 to 3 agents</small></div><div class="arrow">↓</div>
<div class="six">${Object.keys(AGENTS).map(id => `<div class="box"><b>${AGENT_EN[id][0]}</b><small>${AGENT_EN[id][1]}</small></div>`).join('')}</div><div class="arrow">↓</div>
<div class="box wide"><b>Tools and limits</b><small>Prices, stock, GST and policy come from code, not from AI guesses</small></div><div class="arrow">↓</div>
<div class="two"><div class="box"><b>Small action: done at once</b><small>Bill items, discount up to 5%, refund up to ₹200</small></div><div class="box wait"><b>Big action: a person approves</b><small>Payment, credit, supplier order, message</small></div></div>
</div>
<h3>The day-close pipeline ("Din band karo")</h3>
<p>One button runs <b>Sales → Stock → Khata → Offer → Supervisor</b>. Each agent reads what the earlier ones reported. Code writes the numbers in the final report, and the Supervisor picks what the owner should do first tomorrow. Supplier orders, reminders and an offer wait for approval. Set <code>DAY_CLOSE_AT=21:30</code> in <code>.env</code> to run it every day while the app is open.</p>
<h3>Who can do what</h3>
${table(['Action', 'Agent alone', 'Needs approval', 'Refused'], [
  ['Discount', `Up to ${LIMITS.autoDiscount}%`, `Up to ${LIMITS.maxDiscount}%, manager PIN`, `Above ${LIMITS.maxDiscount}%`],
  ['Payment, credit', 'Prepares the bill', 'Always, cashier', 'Over the credit limit or stock'],
  ['Refund', `Up to ${inr(LIMITS.autoRefund)}`, 'Above that, manager PIN', 'Outside policy, or a repeat'],
  ['Supplier order', 'Prepares the list', 'Always, manager PIN', '–'],
  ['WhatsApp offer, reminder', 'Writes the message', 'Always, manager PIN', 'Offers below cost']
])}
<p><b>Fact guard:</b> if an agent's reply has a ₹ amount that no tool returned, the system catches it and asks the agent to correct the reply.</p>
</section>

<section><h2>Set it up on a laptop</h2>
<h3>Step 1: Node.js 24</h3>${code('node -v')}<p>You need version 24 or later. Get it from nodejs.org.</p>
<h3>Step 2: Ollama, the free app that runs the AI</h3>
<p>On a Mac, use the command below or download it from ollama.com. Windows and Linux versions are there too.</p>${code('brew install ollama')}
<h3>Step 3: Start Ollama and get the model</h3>${code('brew services start ollama')}${code('ollama pull qwen3.5:4b')}
<p>The model is a one-time 3.4 GB download. After that no internet is needed. 8 GB of RAM can work; 16 GB is better.</p>
<h3>Step 4: Run the app</h3>${code('git clone https://github.com/FaizyQadri/kirana-ai-crew.git\ncd kirana-ai-crew\nnpm start')}
<p>Open <b>http://localhost:4100</b>. Skip <code>npm install</code>: the project has no packages. "Local AI (qwen3.5:4b)" should be selected at the top. The demo manager PIN is <b>9999</b>.</p>
<h3>Step 5: Test it</h3>${code('npm test')}${code('npm run eval')}
<p><code>npm test</code> should show 0 failures. <code>npm run eval</code> gives the real AI 22 tasks and checks the result in the database. %EVAL%</p>
<h3>If something goes wrong</h3>
${table(['Problem', 'What to do'], [
  ['"Local AI (band hai)" (it is off)', 'Ollama is not running or the model is missing. Do step 3, then refresh'],
  ['The first reply is slow', 'The model is loading. Send one message before the demo'],
  ['The laptop is slow', 'Set <code>OLLAMA_MODEL=qwen3.5:2b</code> in <code>.env</code> and run <code>ollama pull qwen3.5:2b</code>. It understands a little less'],
  ['You want a smarter model', '<code>qwen3.5:9b</code> (6.6 GB, 16 GB RAM), but slower'],
  ['Port 4100 is busy', 'Set <code>PORT=4200</code> in <code>.env</code>'],
  ['You want fresh data', 'Click "Naya demo" (new demo) at the top, PIN 9999']
])}
</section>

<section class="flowon"><h2>Demo script (about 7 minutes)</h2>
<p>First click "Naya demo" (new demo) and send "namaste" once so the model loads. The AI's wording changes each time; the amounts and rules do not.</p>
${table(['Type this', 'What you will see', 'Tell the audience'], [
  [say('2 doodh aur 1 bread, Ayesha ke naam, UPI', '2 milk and 1 bread for Ayesha, UPI'), 'A ₹113 payment card. Approve it', 'One line makes the whole bill. Money moves only when a person agrees'],
  [say('1 basmati rice aur 10% discount', '1 basmati rice with 10% off'), 'A manager card. PIN 9999, total ₹563', 'The AI cannot give more than 5% by itself'],
  [say('Rohan ke khate mein likh do', "Put it on Rohan's credit"), 'Refused: only ₹180 of credit is left', 'The rule is in code, not in the AI'],
  [say('Kya khatam ho raha hai? Mangwa do', 'What is running out? Order it'), '2 supplier orders: ₹722 and ₹6,567', 'It split the order by supplier'],
  [say('Kiska kitna udhaar baaki hai?', 'Who owes how much?'), '₹3,460 in total. Rohan owes most, ₹1,820', 'The credit book, in one question'],
  [say('KD-1001 ka doodh kharab tha, refund do', 'The milk in KD-1001 was bad, refund it'), '₹68 at once', 'A small refund, checked against policy'],
  [say('KD-1003 ka oil leak tha, refund do', 'The oil in KD-1003 leaked, refund it'), '₹465, manager card', 'A big refund, so it waits'],
  [say('KD-1004 ka toothpaste wapas karna hai', 'Return the toothpaste from KD-1004'), 'Refused: 7-day window, 12 days have passed', 'It says no when policy says no'],
  ['"Hisaab" (accounts) tab: click "Pipeline chalao" (run pipeline)', 'Agents light up in turn, then a report', 'This is the multi-agent pipeline'],
  ['"Audit log" tab', 'A record of every step', 'Who did what is all written down']
])}
<p><b>The most convincing part:</b> click any tool name in the chat. Its input and result open up, so people can see the AI really is doing the work.</p>
<img src="${image('screen-report.jpg')}" alt="Day-close report">
<div class="note"><b>Be honest with the audience:</b> payments and WhatsApp are simulated and the data is made up. "Offline rules" mode is not AI, only a backup.</div>
</section>

<section><h2>Sample data</h2>
<p>All names, numbers and prices are invented. To change them, edit <code>src/seed.js</code>, restart the app and click "Naya demo".</p>
<h3>Products</h3>
${table(['SKU', 'Item', 'MRP', 'Cost', 'GST', 'Stock', 'Min', 'Supplier', 'Expiry'], PRODUCTS.map(p => [p[0], p[1], inr(p[3]), inr(p[4]), `${p[5]}%`, p[6], p[7], p[8], days(p[9])]))}
<p>MRP includes GST. GST = amount × rate ÷ (100 + rate), half CGST and half SGST. Confirm real rates with an accountant.</p>
<h3>Suppliers</h3>
${table(['Id', 'Name', 'Phone', 'Delivery time'], SUPPLIERS.map(s => [s[0], s[1], s[2], days(s[3])]))}
<h3>Customers and credit (khata)</h3>
${table(['Name', 'Phone', 'Owes', 'Days owed', 'Limit', 'Points'], CUSTOMERS.map(c => [c[1], c[2], inr(c[3]), c[3] ? c[5] : '–', inr(c[4]), c[6]]))}
<h3>Delivery orders</h3>
${table(['Order', 'Customer', 'Status', 'Items'], ORDERS.map(o => [`<span class="keep">${o[0]}</span>`, CUSTOMERS.find(c => c[0] === o[1])[1], STATUS[o[2]] + (o[3] ? ` ${o[3] >= 48 ? days(o[3] / 24) : `${o[3]} hours`} ago` : ''), o[4].map(([s, q]) => `${name(s)} × ${q}`).join(', ')]))}
<p>Refund policy: 24 hours for milk, bread, eggs and paneer, 7 days for everything else. The app also creates 14 days of past sales so the chart and report are not empty.</p>
</section>

<section><h2>Agents and their tools</h2>
${Object.values(AGENTS).map(a => `<h3>${AGENT_EN[a.id][0]} Agent${AGENT_EN[a.id][2] ? ` (shown as "${a.name}")` : ''}</h3>${table(['Tool', 'What it does'], a.tools.map(t => [`<code>${t}</code>`, TOOL_EN[t]]))}`).join('')}
</section>

<section><h2>Build your own agent</h2>
<p>Example: a <b>Points Agent</b> that says how many loyalty points each customer has. You change only two files. Keep the text inside the quotes in Hinglish: the AI reads it, and this small model works more reliably when it matches the rest of the app.</p>
<h3>Step 1: Write the tool</h3>
<p>In <code>src/tools.js</code>, right below <code>export const TOOLS = {</code>:</p>
${code(`  points_report: {
    description: 'Customers ke loyalty points, sabse zyada pehle.',
    input: obj(),
    run: ({ db }) => db.all('SELECT name, points FROM customers WHERE points > 0 ORDER BY points DESC')
  },`)}
<h3>Step 2: Add the agent</h3>
<p>In <code>src/agents.js</code>, right below <code>export const AGENTS = {</code>:</p>
${code(`  points: {
    id: 'points', name: 'Points Agent', short: 'Loyalty points',
    route: 'kis customer ke kitne loyalty points hain',
    tools: ['points_report'],
    prompt: 'Tum Points Agent ho. Points poochhe to points_report chalao.'
  },`)}
<p><code>route</code> means "how many loyalty points each customer has". <code>prompt</code> means "You are the Points Agent. If asked about points, run points_report."</p>
<h3>Step 3: Run it</h3>
<p>Stop the app, run <code>npm start</code>, and ask "sabse zyada loyalty points kiske hain?" (who has the most loyalty points?). The Supervisor reads <code>route</code> and sends the question to this agent, which also appears on screen by itself.</p>
<h3>5 rules for a good agent</h3>
<ol><li>One agent, one job. 3 to 8 tools are enough.</li><li>Do the maths in a tool, never in the AI.</li><li>Use <code>askHuman</code> for money, messages and deletes.</li><li>Put limits in code. A prompt alone is not enough.</li><li>Add 2 tests to <code>scripts/eval.js</code>: one where it should act, one where it should refuse.</li></ol>
</section>

<section><h2>Other agentic AI projects you can build</h2>
<p>The same structure works for other businesses. The Supervisor, agent loop, approval flow and <code>brains/</code> stay the same. The data, tools, agents, daily report and screen change.</p>
${table(['Project', 'Agents', 'Starter tools', 'Sample data', 'A person approves'], [
  ['<b>Restaurant</b>', 'Order, Kitchen, Booking', '<code>add_order</code> <code>kitchen_status</code> <code>book_table</code>', 'Table 4: 2 paneer rolls ₹240, 1 chai ₹30', 'Bills, refunds, big discounts'],
  ['<b>Clinic</b>', 'Booking, Reminder, Billing', '<code>free_slots</code> <code>book_slot</code> <code>draft_reminder</code>', 'Neha, tomorrow 5:30 pm, fee ₹400', 'Reminders, fees. The AI gives no medical advice'],
  ['<b>Coaching class</b>', 'Admission, Fees, Attendance', '<code>add_lead</code> <code>fees_due</code> <code>absent_today</code>', 'Aarav, Class 10, ₹2,500 due', 'Fee waivers, messages to parents'],
  ['<b>Clothing shop</b>', 'Billing, Size and stock, Exchange', '<code>find_size</code> <code>sell</code> <code>exchange_item</code>', 'Kurta M, blue, ₹799, stock 6', 'Exchanges, offers'],
  ['<b>Mobile repair</b>', 'Job card, Parts, Status', '<code>open_job</code> <code>part_stock</code> <code>job_status</code>', 'Job 21: broken screen, estimate ₹1,800', 'Estimates, parts orders'],
  ['<b>Freelancer office</b>', 'Lead, Quotation, Invoice', '<code>add_lead</code> <code>draft_quote</code> <code>overdue_bills</code>', 'Website, ₹25,000, 50% advance', 'Sending quotes and invoices']
])}
<h3>Steps to build one (example: coaching class)</h3>
<ol>
<li><b>List the work.</b> Three things the owner asks every day: whose fees are due? Who is absent today? Record a new admission.</li>
<li><b>Create the data.</b> Add <code>students</code>, <code>fees</code> and <code>attendance</code> tables in <code>src/db.js</code>, and 10 made-up students in <code>src/seed.js</code>.</li>
<li><b>Write the tools.</b> <code>fees_due</code> only reads, so mark it <code>read: true</code>. <code>draft_fee_reminder</code> is a message, so it uses <code>askHuman</code>.</li>
<li><b>Write the agents.</b> Give the Fees Agent only fee tools and the Attendance Agent only attendance tools.</li>
<li><b>Give the Supervisor examples.</b> In <code>src/agents.js</code>: "Are Aarav's fees due?" → fees.</li>
<li><b>Change the pipeline.</b> Set <code>DAY_CLOSE</code> to Attendance → Fees, and put your own numbers in <code>report</code> and <code>firstTask</code> in <code>src/crew.js</code>.</li>
<li><b>Test it.</b> Put 10 real questions in <code>scripts/eval.js</code>. When one fails, improve its tool or example.</li>
</ol>
<div class="note">These 6 projects are ideas, not finished apps. Only the kirana store runs in this repo.</div>
</section>

<section><h2>Free cloud AI (optional)</h2>
<p>If the laptop is weak, you can use a free key from a service such as Groq or Google Gemini. The app can connect to any OpenAI-compatible service. Copy <code>.env.example</code> to <code>.env</code> and fill in three values from the service's website:</p>
${code('CLOUD_BASE_URL=\nCLOUD_API_KEY=\nCLOUD_MODEL=')}
<ul><li>Free limits and free models change, so check the service's pricing page.</li><li>Google uses free-tier data to improve its products. Do not send real customer data.</li><li><code>.env</code> is in <code>.gitignore</code>, so it does not go to GitHub. Never share your key.</li></ul>
<p>The cloud option is written but has not been tested with a real key. Use Local AI for demos.</p>
<h2>Before using it in a real shop</h2>
<ul><li>A login for each staff member, a new manager PIN (<code>MANAGER_PIN</code>), HTTPS and daily backups.</li><li>A UPI gateway (such as Razorpay) and the WhatsApp Business API. Both have their own charges.</li><li>An accountant's check of GST rates, HSN codes and the invoice format.</li><li>Messages only to customers who agreed to receive them.</li></ul>
</section></body></html>`;

const EVAL = process.env.EVAL_NOTE || '';
const dir = mkdtempSync(join(tmpdir(), 'guide-'));
const file = join(dir, 'guide.html');
writeFileSync(file, html.replace('%EVAL%', esc(EVAL)));
execFileSync(chrome, ['--headless', '--disable-gpu', `--user-data-dir=${join(dir, 'profile')}`, '--no-pdf-header-footer', `--print-to-pdf=${ROOT}docs/Kirana-AI-Crew-Guide.pdf`, pathToFileURL(file).href], { stdio: 'ignore', timeout: 60000 });
rmSync(dir, { recursive: true, force: true });
console.log('docs/Kirana-AI-Crew-Guide.pdf is ready.');
