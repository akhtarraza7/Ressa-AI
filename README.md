# Ressa — AI employee for small businesses

Ressa answers questions about a real business from its own data:

> **You:** How is my business doing this week?
> **Ressa:** Sales are ₹32,000, about 21% below the same days last week. Ramesh Contractors, who used to order every few days, has not ordered in a week. Twelve enquiries are still waiting for a reply — shall I draft them?

The point is not text generation. It is that the numbers are real, the names are real, and Ressa offers to act on them.

## How it is built

```
Business data (Prisma/SQLite: products, customers, orders, enquiries, FAQs, brand tone)
        │
        ├── src/lib/metrics.ts     deterministic metrics — revenue, growth, product ranking,
        │                          dormancy, enquiry SLA, revenue-change attribution
        │
        ├── src/lib/agent/tools.ts tools the model may call; each returns narration facts
        │                          AND the chart/table/KPI payload for the screen
        │
        └── src/lib/agent/index.ts the model picks tools and narrates; it never computes
                                   a figure itself, and falls back to a deterministic
                                   keyword router when no OPENAI_API_KEY is set
```

The split matters: a wrong revenue figure would end a small business's trust in the product, so the language model is only allowed to choose queries and phrase results. Answers return `{ answer, view }` from one tool result, so the spoken reply and the on-screen chart can never disagree — that is also what makes the voice layer a thin addition rather than a rewrite.

## Running it

```bash
npm install
cp .env.example .env         # DATABASE_URL, and OPENAI_API_KEY if you have one
npm run setup                # migrate + generate + seed the demo business
npm run dev
```

Without `OPENAI_API_KEY` the app still works end to end: routing is keyword-based and answers are templated from the same metrics.

| Script | |
| --- | --- |
| `npm run dev` | dev server on :3000 |
| `npm run setup` | migrate, generate client, seed demo data |
| `npm run db:seed` | reseed the demo business |
| `npm test` | metrics and period tests (own SQLite file) |
| `npm run lint` / `npm run typecheck` | |

## Demo data

`prisma/seed.ts` seeds Verma Electricals & Hardware — six months of orders, plus a scripted last fortnight where the top contractor stops ordering, a regular reseller cuts back, and twelve enquiries go unanswered. So "why did sales drop?" has a real answer to find.

## What exists / what does not

Working: business data model, metrics layer, tool-calling agent with multi-turn follow-ups ("why did it go down?"), chat UI with charts, tables and KPI cards, proactive alerts on load, WhatsApp follow-up drafting, browser speech input/output.

Not built yet: quotations, invoices and PDF export; real WhatsApp/email sending; CSV import and onboarding; multi-business auth; scheduled digests; a realtime voice model in place of the browser speech API.
