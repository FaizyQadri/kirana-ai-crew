# Kirana AI Crew

Kirana dukaan ka POS jise AI agents ki team chalati hai. **Poora free:** AI model aapke laptop par chalta hai, koi API key ya payment nahi.

Cashier Hinglish mein bolta hai: "2 doodh aur 1 bread, Ayesha ke naam, UPI". Supervisor sahi agent ko kaam deta hai, agent tools chalata hai, aur **paise, udhaar, bade discount, supplier order aur message insaan ke approve karne par hi hote hain.**

![Counter screen](docs/screen-counter.jpg)

Poori guide, demo script aur sample data: [docs/Kirana-AI-Crew-Guide.pdf](docs/Kirana-AI-Crew-Guide.pdf)

## Chalana

[Node.js 24](https://nodejs.org) aur [Ollama](https://ollama.com) chahiye.

```bash
ollama pull qwen3.5:4b
npm start
```

http://localhost:4100 kholo. Demo manager PIN: `9999`. `npm install` ki zaroorat nahi, project mein koi dependency nahi hai.

Ollama band ho to app "Offline rules" par chalta hai. Woh AI nahi hai, sirf likhe hue rules hain, aur screen par saaf likha aata hai.

## Pipeline

```mermaid
flowchart LR
  U[Cashier] --> S[Supervisor]
  S --> B[Billing] & I[Stock] & K[Khata] & P[Support] & H[Hisaab] & O[Offer]
  B & I & K & P & H & O --> T[Tools aur limits]
  T -->|chhota kaam| DB[(SQLite)]
  T -->|paisa ya message| A{Insaan approve kare}
  A --> DB
```

**Din band karo:** Hisaab, Stock, Khata aur Offer agent baari baari chalte hain, har ek pichhle agent ki baat padhta hai, phir report banti hai: number code likhta hai, Supervisor chunta hai ki kal sabse pehle kya karna hai. `DAY_CLOSE_AT=21:30` se roz apne aap.

| File | Kaam |
| --- | --- |
| `src/crew.js` | Supervisor, agent loop, fact guard, day close |
| `src/agents.js` | Har agent ka role aur uske tools |
| `src/tools.js` | Tools, limits, policy |
| `src/approvals.js` | Approval aur uske baad ka asli kaam |
| `src/brains/` | Ollama, OpenAI-compatible cloud, offline rules |
| `src/server.js` | API, PIN, security |
| `public/` | POS screen |

## Suraksha

- Limits code mein hain, prompt mein nahi. AI unhe paar nahi kar sakta.
- Har agent sirf apne tools chala sakta hai.
- Bill badla to purana approval bekaar. Ek approval ek hi baar chalta hai.
- Fact guard: jawab ka ₹ amount kisi tool result mein na ho to agent se theek karwata hai.
- Manager PIN kabhi AI ko nahi jaata. 5 galat PIN par ek minute lock.
- Har tool call aur approval audit log mein.

## Jaanch

```bash
npm test
npm run eval
```

`npm test` AI ke bina code jaanchta hai. `npm run eval` asli AI se 22 kaam karwa kar database ka natija dekhta hai.

## Cloud AI (optional)

`.env.example` ko `.env` banao aur `CLOUD_BASE_URL`, `CLOUD_API_KEY`, `CLOUD_MODEL` bharo. Koi bhi OpenAI-compatible service chalegi. Tab customer ka data us service ko jaata hai, aur free limit unki hoti hai.

## Had

Yeh demo hai, certified billing software nahi. Payment aur WhatsApp nakli hain, GST rate sample hain, aur app sirf `localhost` par khulta hai. Asli dukaan ke liye login, HTTPS, backup aur CA se GST ki jaanch zaroori hai.
