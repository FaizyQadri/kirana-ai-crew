# Kirana AI Crew

A point-of-sale system for a kirana (neighbourhood grocery) store, run by a team of AI agents. **It is free:** the AI model runs on your laptop, with no API key and no payment.

The cashier speaks Hinglish: "2 doodh aur 1 bread, Ayesha ke naam, UPI" (2 milk and 1 bread for Ayesha, paid by UPI). The Supervisor passes the work to the right agent, and the agent runs tools. **Payments, credit, large discounts, supplier orders and messages go through only after a person approves them.**

![Counter screen](docs/screen-counter.jpg)

Full guide, demo script and sample data: [docs/Kirana-AI-Crew-Guide.pdf](docs/Kirana-AI-Crew-Guide.pdf)

## Run it

You need [Node.js 24](https://nodejs.org) and [Ollama](https://ollama.com), with Ollama running.

```bash
ollama pull qwen3.5:4b
npm start
```

Open http://localhost:4100. The demo manager PIN is `9999`. There is no `npm install` step, because the project has no dependencies.

If Ollama is off, the app falls back to "Offline rules". That mode is not AI, only fixed rules, and the screen says so.

## Pipeline

```mermaid
flowchart LR
  U[Cashier] --> S[Supervisor]
  S --> B[Billing] & I[Stock] & K[Khata: credit] & P[Support] & H[Hisaab: sales] & O[Offer]
  B & I & K & P & H & O --> T[Tools and limits]
  T -->|small action| DB[(SQLite)]
  T -->|money or message| A{A person approves}
  A --> DB
```

**Day close ("Din band karo"):** the Sales, Stock, Khata and Offer agents run in turn, each reading what the earlier ones reported. Code writes the numbers in the final report, and the Supervisor picks what to do first tomorrow. Set `DAY_CLOSE_AT=21:30` to run it every day.

| File | Purpose |
| --- | --- |
| `src/crew.js` | Supervisor, agent loop, fact guard, day close |
| `src/agents.js` | Each agent's role and tools |
| `src/tools.js` | Tools, limits, policy |
| `src/approvals.js` | Approvals and the actions that follow them |
| `src/brains/` | Ollama, OpenAI-compatible cloud, offline rules |
| `src/server.js` | API, PIN, security |
| `public/` | POS screen |

## Safety

- Limits are in code, not in the prompt, so the AI cannot go past them.
- Each agent can run only its own tools.
- If the bill changes, its old approval stops working. Each approval works once.
- Fact guard: if a reply has a ₹ amount that no tool returned, the agent is asked to correct it.
- The manager PIN is never sent to the AI. Five wrong PINs lock it for one minute.
- Every tool call and approval is in the audit log.

## Tests

```bash
npm test
npm run eval
```

`npm test` checks the code without AI. `npm run eval` gives the real AI 22 tasks and checks the result in the database.

## Cloud AI (optional)

Copy `.env.example` to `.env` and fill in `CLOUD_BASE_URL`, `CLOUD_API_KEY` and `CLOUD_MODEL` for an OpenAI-compatible service. This option has not been tested with a real key. Customer data then goes to that service, and its free limits apply.

## Limits

This is a demo, not certified billing software. Payments and WhatsApp are simulated, GST rates are samples, and the app opens only on `localhost`. A real shop needs logins, HTTPS, backups and an accountant's check of GST.
