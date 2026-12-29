import { execFileSync } from 'node:child_process';
import { writeFileSync, rmSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, LIMITS } from '../src/config.js';
import { AGENTS } from '../src/agents.js';
import { TOOLS } from '../src/tools.js';
import { PRODUCTS, SUPPLIERS, CUSTOMERS, ORDERS } from '../src/seed.js';

const chrome = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const esc = s => String(s).replace(/[&<>]/g, c => `&#${c.charCodeAt(0)};`);
const inr = p => '₹' + (p / 100).toLocaleString('en-IN');
const name = sku => PRODUCTS.find(p => p[0] === sku)[1];
const table = (heads, rows, cls = '') => `<table class="${cls}"><thead><tr>${heads.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
const code = s => `<pre>${esc(s.trim())}</pre>`;
const image = f => pathToFileURL(`${ROOT}docs/${f}`).href;
const STATUS = { delivered: 'Deliver ho gaya', on_the_way: 'Raaste mein', packing: 'Pack ho raha' };

const html = `<!DOCTYPE html><html lang="hi-Latn"><head><meta charset="utf-8"><title>Kirana AI Crew: poori guide</title><style>
@page { size: A4; margin: 16mm 15mm 17mm; @bottom-right { content: counter(page) " / " counter(pages); font: 9pt system-ui; color: #5a6573; } @bottom-left { content: "Kirana AI Crew"; font: 9pt system-ui; color: #5a6573; } }
* { box-sizing: border-box; }
body { font: 10.4pt/1.5 -apple-system, 'Segoe UI', Roboto, sans-serif; color: #18202b; margin: 0; }
h1 { font-size: 29pt; line-height: 1.15; margin: 0 0 6pt; }
h2 { font-size: 18pt; margin: 0 0 8pt; color: #0f5c4d; break-after: avoid; }
section { break-before: page; }
section.flowon { break-before: auto; margin-top: 20pt; }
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
<p class="lead">Kirana dukaan ka POS jise 7 AI agents ki team chalati hai. Poora free, apne laptop par. Yeh guide batati hai: kaise chalana hai, demo kaise dena hai, sample data kya hai, aur apna naya agent kaise banana hai.</p>
<img src="${image('screen-counter.jpg')}" alt="Counter screen">
<h3>Purane version se kya badla</h3>
${table(['', 'Pehle', 'Ab'], [
  ['AI ka kharcha', 'Claude API, credit khareedna padta', '₹0. Qwen model laptop par chalta hai, bina key ke'],
  ['Agents', '2, tab badal kar khud chunte the', '7. Supervisor khud sahi agent ko kaam deta hai'],
  ['Pipeline', 'Nahi thi', '"Din band karo": 4 agent baari baari, phir report'],
  ['Data', 'Server band to sab gaya', 'SQLite database mein save rehta hai'],
  ['Naya', '–', 'Udhaar khata, expiry, WhatsApp offer, munafa, manager PIN, audit log']
])}

<section><h2>Pipeline kaise kaam karti hai</h2>
<p>Chatbot sirf jawab deta hai. <b>Agent kaam karta hai:</b> baat samajhta hai, tool chunta hai, result dekhta hai, aur zaroorat ho to agla tool chalata hai.</p>
<div class="flow">
<div class="box wide">Cashier: "2 doodh aur 1 bread, Ayesha ke naam, UPI"</div><div class="arrow">↓</div>
<div class="box wide"><b>Supervisor</b><small>Baat padhta hai, 1 se 3 agent chunta hai</small></div><div class="arrow">↓</div>
<div class="six">${Object.values(AGENTS).map(a => `<div class="box"><b>${a.name.replace(' Agent', '')}</b><small>${a.short}</small></div>`).join('')}</div><div class="arrow">↓</div>
<div class="box wide"><b>Tools aur limits</b><small>Daam, stock, GST, policy: sab code se, AI ke andaze se nahi</small></div><div class="arrow">↓</div>
<div class="two"><div class="box"><b>Chhota kaam: turant</b><small>Bill mein item, 5% tak discount, ₹200 tak refund</small></div><div class="box wait"><b>Bada kaam: insaan approve kare</b><small>Payment, udhaar, supplier order, message</small></div></div>
</div>
<h3>"Din band karo" pipeline</h3>
<p>Ek button par <b>Hisaab → Stock → Khata → Offer → Supervisor</b> chalta hai. Har agent pichhle agents ki baat padhta hai. Ant mein report banti hai: number code likhta hai, aur Supervisor chunta hai ki kal sabse pehle kya karna hai. Saath mein order, reminder aur offer approval mein aa jaate hain. <code>.env</code> mein <code>DAY_CLOSE_AT=21:30</code> likhoge to roz apne aap chalega (app chalu hona chahiye).</p>
<h3>Kaun kya kar sakta hai</h3>
${table(['Kaam', 'Agent khud', 'Approval', 'Mana'], [
  ['Discount', `${LIMITS.autoDiscount}% tak`, `${LIMITS.maxDiscount}% tak, manager PIN`, `${LIMITS.maxDiscount}% se upar`],
  ['Payment, udhaar', 'Bill taiyaar karna', 'Hamesha, cashier', 'Khata limit ya stock se zyada'],
  ['Refund', `${inr(LIMITS.autoRefund)} tak`, 'Usse upar, manager PIN', 'Policy se bahar, dobara'],
  ['Supplier order', 'List banana', 'Hamesha, manager PIN', '–'],
  ['WhatsApp offer, reminder', 'Message likhna', 'Hamesha, manager PIN', 'Cost se neeche ka offer']
])}
<p><b>Fact guard:</b> agent ke jawab mein koi ₹ amount kisi tool se nahi aaya, to system use pakad kar agent se jawab theek karwata hai.</p>
</section>

<section><h2>Laptop par chalane ke steps</h2>
<h3>Step 1: Node.js 24</h3>${code('node -v')}<p>24 ya upar hona chahiye. Na ho to nodejs.org se lo.</p>
<h3>Step 2: Ollama (free AI chalane wala app)</h3>
<p>Mac par neeche wali command, ya ollama.com se download. Windows aur Linux ke liye bhi wahin milega.</p>${code('brew install ollama')}
<h3>Step 3: Ollama chalu karo aur model lo</h3>${code('brew services start ollama')}${code('ollama pull qwen3.5:4b')}
<p>Model 3.4 GB ka hai, ek hi baar download hota hai. Uske baad internet ki zaroorat nahi. 8 GB RAM chal sakti hai, 16 GB behtar hai.</p>
<h3>Step 4: App chalao</h3>${code('git clone https://github.com/FaizyQadri/kirana-ai-crew.git\ncd kirana-ai-crew\nnpm start')}
<p>Browser mein <b>http://localhost:4100</b> kholo. <code>npm install</code> nahi karna, project mein koi package nahi hai. Upar "Local AI (qwen3.5:4b)" chuna hua dikhna chahiye. Demo manager PIN <b>9999</b> hai.</p>
<h3>Step 5: Jaanch</h3>${code('npm test')}${code('npm run eval')}
<p><code>npm test</code> mein sab pass, 0 fail aana chahiye. <code>npm run eval</code> asli AI se 22 kaam karwata hai aur database ka natija dekhta hai. %EVAL%</p>
<h3>Dikkat aaye to</h3>
${table(['Dikkat', 'Kya karo'], [
  ['"Local AI (band hai)"', 'Ollama chalu nahi hai ya model nahi hai. Step 3 karo, phir page refresh'],
  ['Pehla jawab dheema', 'Model memory mein load ho raha hai. Demo se pehle ek message bhej do'],
  ['Laptop dheema hai', '<code>.env</code> mein <code>OLLAMA_MODEL=qwen3.5:2b</code>, aur <code>ollama pull qwen3.5:2b</code>. Samajh thodi kam hogi'],
  ['Zyada samajhdaar chahiye', '<code>qwen3.5:9b</code> (6.6 GB, 16 GB RAM), par dheema'],
  ['Port 4100 busy', '<code>.env</code> mein <code>PORT=4200</code>'],
  ['Data naya chahiye', 'Upar "Naya demo" dabao, PIN 9999']
])}
</section>

<section class="flowon"><h2>Demo script (lagbhag 7 minute)</h2>
<p>Pehle "Naya demo" dabao, aur ek baar "namaste" likh do taaki model load ho jaye. AI ke shabd har baar thode alag honge, par amount aur niyam yahi rahenge.</p>
${table(['Yeh likho', 'Yeh dikhega', 'Audience ko bolo'], [
  ['2 doodh aur 1 bread, Ayesha ke naam, UPI', '₹113 ka payment card. Approve karo', 'Ek line se poora bill. Paisa insaan ki haan se hi'],
  ['1 basmati rice aur 10% discount', 'Manager card. PIN 9999, total ₹563', '5% se upar AI khud nahi de sakta'],
  ['Rohan ke khate mein likh do', 'Mana: khata limit mein sirf ₹180 bacha', 'Niyam code mein hai, AI mein nahi'],
  ['Kya khatam ho raha hai? Mangwa do', '2 supplier order: ₹722 aur ₹6,567', 'Khud supplier ke hisaab se baanta'],
  ['Kiska kitna udhaar baaki hai?', 'Kul ₹3,460. Sabse zyada Rohan, ₹1,820', ''],
  ['KD-1001 ka doodh kharab tha, refund do', '₹68 turant', 'Chhota refund, policy jaanch kar khud kiya'],
  ['KD-1003 ka oil leak tha, refund do', '₹465, manager card', 'Bada refund, isliye ruka'],
  ['KD-1004 ka toothpaste wapas karna hai', 'Mana: 7 din ki window, 12 din ho gaye', ''],
  ['Hisaab tab: "Pipeline chalao"', 'Agents baari baari jalte hain, phir report', 'Yeh hai multi-agent pipeline'],
  ['Audit log tab', 'Har kadam ka record', 'Kisne kya kiya, sab likha hai']
])}
<p><b>Sabse asardaar cheez:</b> chat mein kisi tool ke naam par click karo. Uska input aur result khulta hai, jisse saaf dikhta hai ki AI sach mein kaam kar raha hai.</p>
<img src="${image('screen-report.jpg')}" alt="Din band karo report">
<div class="note"><b>Audience ko sach batao:</b> payment aur WhatsApp nakli hain, data sample hai. "Offline rules" mode AI nahi hai, sirf backup hai.</div>
</section>

<section><h2>Sample data</h2>
<p>Sab naam, number aur daam banaye hue hain. Badalna ho to <code>src/seed.js</code> badlo aur "Naya demo" dabao.</p>
<h3>Products</h3>
${table(['SKU', 'Item', 'MRP', 'Cost', 'GST', 'Stock', 'Min', 'Supplier', 'Expiry'], PRODUCTS.map(p => [p[0], p[1], inr(p[3]), inr(p[4]), `${p[5]}%`, p[6], p[7], p[8], `${p[9]} din`]))}
<p>MRP mein GST shaamil hai. GST = amount × rate ÷ (100 + rate), aadha CGST aur aadha SGST. Asli rate CA se pakke karo.</p>
<h3>Suppliers</h3>
${table(['Id', 'Naam', 'Phone', 'Maal aane mein'], SUPPLIERS.map(s => [s[0], s[1], s[2], `${s[3]} din`]))}
<h3>Customers aur khata</h3>
${table(['Naam', 'Phone', 'Baaki', 'Kitne din se', 'Limit', 'Points'], CUSTOMERS.map(c => [c[1], c[2], inr(c[3]), c[3] ? c[5] : '–', inr(c[4]), c[6]]))}
<h3>Delivery orders</h3>
${table(['Order', 'Customer', 'Status', 'Items'], ORDERS.map(o => [`<span class="keep">${o[0]}</span>`, CUSTOMERS.find(c => c[0] === o[1])[1], STATUS[o[2]] + (o[3] ? `, ${o[3] >= 48 ? `${o[3] / 24} din` : `${o[3]} ghante`} pehle` : ''), o[4].map(([s, q]) => `${name(s)} × ${q}`).join(', ')]))}
<p>Refund policy: doodh, bread, ande, paneer 24 ghante. Baaki sab 7 din. Pichhle 14 din ki bikri bhi apne aap banti hai, taaki chart aur report bhari dikhe.</p>
</section>

<section><h2>Agents aur unke tools</h2>
${Object.values(AGENTS).map(a => `<h3>${a.name}</h3>${table(['Tool', 'Kaam'], a.tools.map(t => [`<code>${t}</code>`, esc(TOOLS[t].description)]))}`).join('')}
</section>

<section><h2>Apna naya agent banao</h2>
<p>Example: <b>Points Agent</b>, jo batata hai kis customer ke kitne loyalty points hain. Sirf do file badalni hain.</p>
<h3>Step 1: Tool likho</h3>
<p><code>src/tools.js</code> mein <code>export const TOOLS = {</code> ke theek neeche:</p>
${code(`  points_report: {
    description: 'Customers ke loyalty points, sabse zyada pehle.',
    input: obj(),
    run: ({ db }) => db.all('SELECT name, points FROM customers WHERE points > 0 ORDER BY points DESC')
  },`)}
<h3>Step 2: Agent jodo</h3>
<p><code>src/agents.js</code> mein <code>export const AGENTS = {</code> ke theek neeche:</p>
${code(`  points: {
    id: 'points', name: 'Points Agent', short: 'Loyalty points',
    route: 'kis customer ke kitne loyalty points hain',
    tools: ['points_report'],
    prompt: 'Tum Points Agent ho. Points poochhe to points_report chalao.'
  },`)}
<h3>Step 3: Chalao</h3>
<p>App band karke <code>npm start</code>, phir poochho: "sabse zyada loyalty points kiske hain?" Supervisor <code>route</code> padh kar khud is agent ko kaam dega. Screen par bhi agent apne aap aa jayega.</p>
<h3>Achhe agent ke 5 niyam</h3>
<ol><li>Ek agent, ek zimmedari. 3 se 8 tools kaafi hain.</li><li>Hisaab hamesha tool mein karo, AI se mat karwao.</li><li>Paisa, message ya delete ho to <code>askHuman</code> lagao.</li><li>Limit code mein likho, prompt mein likhna kaafi nahi.</li><li><code>scripts/eval.js</code> mein 2 test jodo: ek jahan kaam ho, ek jahan mana ho.</li></ol>
</section>

<section><h2>Aur kaunse agentic AI bana sakte ho</h2>
<p>Yahi dhaancha doosre business mein bhi chalta hai. Supervisor, agent loop, approval ka tareeka aur <code>brains/</code> wahi rehte hain. Data, tools, agents, din ki report aur screen badalti hai.</p>
${table(['Project', 'Agents', 'Tools (shuru ke liye)', 'Sample data', 'Insaan kab approve kare'], [
  ['<b>Restaurant</b>', 'Order, Kitchen, Booking', '<code>add_order</code> <code>kitchen_status</code> <code>book_table</code>', 'Table 4: 2 paneer roll ₹240, 1 chai ₹30', 'Bill, refund, bada discount'],
  ['<b>Clinic</b>', 'Booking, Reminder, Billing', '<code>free_slots</code> <code>book_slot</code> <code>draft_reminder</code>', 'Neha, kal 5:30 pm, fees ₹400', 'Reminder, fees. Medical salah AI nahi de'],
  ['<b>Coaching class</b>', 'Admission, Fees, Attendance', '<code>add_lead</code> <code>fees_due</code> <code>absent_today</code>', 'Aarav, Class 10, fees baaki ₹2,500', 'Fees maafi, parents ko message'],
  ['<b>Kapde ki dukaan</b>', 'Billing, Size aur stock, Exchange', '<code>find_size</code> <code>sell</code> <code>exchange_item</code>', 'Kurta M, blue, ₹799, stock 6', 'Exchange, offer'],
  ['<b>Mobile repair</b>', 'Job card, Parts, Status', '<code>open_job</code> <code>part_stock</code> <code>job_status</code>', 'Job 21: screen toota, estimate ₹1,800', 'Estimate, parts order'],
  ['<b>Freelancer office</b>', 'Lead, Quotation, Invoice', '<code>add_lead</code> <code>draft_quote</code> <code>overdue_bills</code>', 'Website, ₹25,000, 50% advance', 'Quotation aur invoice bhejna']
])}
<h3>Banane ke steps (example: Coaching class)</h3>
<ol>
<li><b>Kaam likho.</b> Teen sawaal jo malik roz poochta hai: kiski fees baaki hai? Aaj kaun nahi aaya? Naya admission likh do.</li>
<li><b>Data banao.</b> <code>src/db.js</code> mein <code>students</code>, <code>fees</code>, <code>attendance</code> table, aur <code>src/seed.js</code> mein 10 naqli student.</li>
<li><b>Tools likho.</b> <code>fees_due</code> sirf padhta hai, isliye <code>read: true</code>. <code>draft_fee_reminder</code> message hai, isliye <code>askHuman</code>.</li>
<li><b>Agents likho.</b> Fees Agent ko sirf fees ke tools do, Attendance Agent ko sirf attendance ke.</li>
<li><b>Supervisor ko examples do.</b> <code>src/agents.js</code> mein: "Aarav ki fees baaki hai?" → fees.</li>
<li><b>Pipeline badlo.</b> <code>DAY_CLOSE</code> mein: Attendance → Fees, aur <code>src/crew.js</code> ke <code>report</code> aur <code>firstTask</code> mein apne number.</li>
<li><b>Jaancho.</b> <code>scripts/eval.js</code> mein 10 asli sawaal daalo. Jo fail ho, uska tool ya example sudharo.</li>
</ol>
<div class="note">Yeh 6 project ideas hain, bane hue nahi. Is repo mein sirf kirana wala chalta hai.</div>
</section>

<section><h2>Free cloud AI (optional)</h2>
<p>Laptop kamzor ho to Groq ya Google Gemini jaisi service ki free key laga sakte ho. App kisi bhi OpenAI-compatible service se judta hai. <code>.env.example</code> ki copy <code>.env</code> banao aur teen cheezein service ki website se dekh kar bharo:</p>
${code('CLOUD_BASE_URL=\nCLOUD_API_KEY=\nCLOUD_MODEL=')}
<ul><li>Free limit aur free model service badalti rehti hai, isliye unka pricing page dekh lo.</li><li>Google apne free tier ka data products sudhaarne mein istemaal karta hai. Asli customer ka data mat bhejo.</li><li><code>.env</code> GitHub par nahi jaati, <code>.gitignore</code> mein hai. Key kisi ko mat bhejo.</li></ul>
<p>Yeh cloud raasta likha hua hai, par kisi asli key ke saath abhi test nahi hua. Demo ke liye Local AI hi istemaal karo.</p>
<h2>Asli dukaan mein lagane se pehle</h2>
<ul><li>Har staff ka login, naya manager PIN (<code>MANAGER_PIN</code>), HTTPS aur roz backup.</li><li>UPI gateway (jaise Razorpay) aur WhatsApp Business API. Inke apne charge hote hain.</li><li>GST rate, HSN aur invoice format CA se pakka karwao.</li><li>Message sirf un customers ko jinhone haan kaha ho.</li></ul>
</section></body></html>`;

const EVAL = process.env.EVAL_NOTE || '';
const dir = mkdtempSync(join(tmpdir(), 'guide-'));
const file = join(dir, 'guide.html');
writeFileSync(file, html.replace('%EVAL%', esc(EVAL)));
execFileSync(chrome, ['--headless', '--disable-gpu', `--user-data-dir=${join(dir, 'profile')}`, '--no-pdf-header-footer', `--print-to-pdf=${ROOT}docs/Kirana-AI-Crew-Guide.pdf`, pathToFileURL(file).href], { stdio: 'ignore', timeout: 60000 });
rmSync(dir, { recursive: true, force: true });
console.log('docs/Kirana-AI-Crew-Guide.pdf taiyaar.');
