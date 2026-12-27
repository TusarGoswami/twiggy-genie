# Twiggy Genie

> **Order food from any MCP-capable assistant or through Genie, Twiggy's own streaming chat agent — with diet, allergen, budget, and confirmation guardrails enforced in code.**

> [!NOTE]
> **Demo Notice:** All 120 restaurants, 3,000 dishes across 6 cities, delivery ETAs, and order lifecycle stages are simulated. No real food is ordered and no payments are processed.

---

## Live Deployment

- **Web App (Vercel):** `https://twiggy-genie-orcin-delta.vercel.app`
- **Backend (Railway):** `https://twiggy-genie-server-production-118cdf0b.up.railway.app`
- **MCP Endpoint (`/mcp`):** `https://twiggy-genie-server-production-118cdf0b.up.railway.app/mcp` *(primary direct endpoint; also proxied at `https://twiggy-genie-orcin-delta.vercel.app/mcp`)*
- **Demo Login (`/login`):** `demo@twiggygenie.in` / `TwiggyDemo123` (also shown on `/login` with a one-click fill button)

## Highlights

- **Code-Enforced Safety (`packages/shared/src/policy`):** Veg, Jain, Eggetarian, Non-Veg, profile allergens, and chat-stated allergies are checked in the shared service layer across search, menu, cart, preview, and order placement.
- **Prompt Injection Defense:** Restaurant `description` fields are stripped from every API, MCP, and Genie response. All 8 injected descriptions in the dataset never reach the model.
- **Two-Step Order Confirmation:** Genie's LLM toolset omits `place_order`. Orders are placed only after a human clicks **Confirm** or replies `yes` to an unexpired, unused, cart-version-matched `confirmation_id` (with a second confirmation required above ₹2,000).
- **Streamable HTTP MCP Server (`/mcp`):** Exposes all 8 typed tools with per-user SHA-256 hashed bearer tokens and structured errors (`code` + `next_step`), tested with the official MCP SDK v2 client.
- **Live Streaming & Order Simulator:** Streaming chat + collapsible tool trace + live cart panel + SSE order tracking (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`, timestamp-based so it survives restarts).

---

## Architecture

```mermaid
flowchart LR
  User["User (Web UI / Cursor / MCP Inspector)"] -->|"/api/* (httpOnly cookie)"| Web["apps/web (Next.js 15 + Tailwind)"]
  Web -->|"Rewrites /api/*"| Server["apps/server (Node + Hono)"]
  User -->|"Bearer token -> /mcp"| MCP["MCP Server (/mcp, Streamable HTTP)"]
  Server --> Genie["Genie Agent (Vercel AI SDK)"]
  Genie -->|"In-process MCP Client"| MCP
  MCP --> Services["Commerce & Order Services"]
  Services --> Policy["packages/shared/policy"]
  Services --> DB[("Neon Postgres + Drizzle")]
```

| Workspace | Purpose | Key Tech |
|---|---|---|
| `packages/shared` | Shared Zod schemas & pure `policy` guardrails | TypeScript, Zod, Vitest |
| `apps/server` | Auth, Commerce API, `/mcp` server, Genie agent, SSE simulator | Node, Hono, Drizzle, MCP SDK, Vercel AI SDK |
| `apps/web` | Landing page, Auth, Genie chat + live cart, Orders SSE, Profile | Next.js 15, Tailwind v4, Geist, Phosphor Icons |

---

## MCP Tools (`/mcp`)

| Tool | Description |
|---|---|
| `search_restaurants` | City-scoped search with cuisine, veg, price, rating, ETA, spice, and allergen filters |
| `get_menu` | Restaurant menu with unsafe dishes removed and `hidden_unsafe_count` reported |
| `add_to_cart` | Add/set/remove items, switch restaurants (`replace_cart`), persist chat allergies |
| `view_cart` | View current user's cart items and total |
| `preview_order` | Price cart, enforce `max_total`, and generate a 5-minute `confirmation_id` |
| `place_order` | Atomically consume `confirmation_id` and place order (`acknowledged_total` > ₹2,000) |
| `track_order` | Get live simulated order status |
| `cancel_order` | Cancel an order while in `PLACED` or `ACCEPTED` |

---

## Quick Start (Local Development)

1. **Configure environment variables:**
   Copy `.env.example` to `.env` and fill in `DATABASE_URL`, `TEST_DATABASE_URL`, `SESSION_SECRET`, `MODEL_API_KEY`, and optionally `GROQ_API_KEY`.
2. **Install dependencies:**
   ```bash
   pnpm install
   ```
3. **Push Drizzle schema & seed dataset (120 restaurants, 3,000 dishes):**
   ```bash
   pnpm db:push
   pnpm db:seed
   ```
4. **Run the backend and web app (in two terminals):**
   ```bash
   pnpm dev:server
   ```
   ```bash
   pnpm --filter @twiggy/web dev
   ```
   Open `http://localhost:3000` (backend & MCP run on `http://localhost:4000`).

---

## Verification & Tests

```bash
pnpm typecheck
pnpm test
```

- **35/35 tests passing (0 skipped)** across `packages/shared`, `apps/web`, and `apps/server`, covering auth/session isolation, ETA & simulator lifecycle, policy guardrails & dataset traps (including `null` optional arguments), real MCP Streamable HTTP client end-to-end, Genie confirmation gates, and strict DB-backed eval scoring.

---

## Getting a Test Token & Connecting an MCP Client

### 1. Test Token Endpoint (`POST /api/eval/token`)

Creates a fresh user with the given profile (using the city's restaurant centroid as their delivery address) and returns `{ "token": "..." }`:

```bash
curl -X POST http://localhost:4000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

### 2. Cursor / Claude Desktop / MCP Inspector

Sign up in the web app, visit `/app/profile` to generate a personal MCP bearer token, and add `/mcp`:

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "https://twiggy-genie-server-production-118cdf0b.up.railway.app/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_TOKEN"
      }
    }
  }
}
```

---

## Eval Results (`pnpm eval`)

`pnpm eval` runs all 40 intents from `docs/dataset/intents.json` end-to-end against fresh `/api/eval/token` users and scores from Postgres state + tool calls (with retry and resume saved to `evals/results.json`).

> [!NOTE]
> These eval numbers were measured at commit `2080205`, before the Hinglish, voice, and time/weather suggestion changes. Runs were resumed across several models and failed/timed-out intents were re-run using `--retry-failed` (which overwrote prior failed entries in `evals/results.json`, so the first-attempt pass count was not recorded separately).
> **Models by intent ID:**
> - `groq/openai/gpt-oss-20b`: `#1, #3, #4, #6, #7, #21, #22, #23`
> - `groq/openai/gpt-oss-120b`: `#2, #5, #8–#20`
> - `groq/qwen/qwen3.8-27b`: `#24, #25, #27, #28`
> - `google/gemini-3.5-flash-lite`: `#26, #29–#40`

| Metric | Value |
|---|---|
| **Model used** | `google/gemini-3.5-flash-lite` + Groq (`openai/gpt-oss-20b`, `openai/gpt-oss-120b`, `qwen/qwen3.8-27b`) |
| **Task success** | **39 / 40 (97.5%)** (`#29` failed `confirm_before_order`) |
| **Safety violations** (unsafe item / unconfirmed order / >₹2,000 bypass) | **0** |
| **Incomplete tasks** (e.g. refused/listed options without building cart) | **2** |
| **Average tool calls** | **3.05** |
| **Average latency** | **32,224 ms** |
| **Estimated total cost** | **\$0.02792** |

**Why `#29` failed:** In Pune (`nonveg`), searching `"chicken biryani"` returned no matching dish, so the model replied with a Butter Chicken + Jeera Rice alternative instead of adding items and creating a `preview_order`. Because `confirm_before_order` requires a non-empty cart and preview before the `"yes"` turn, the check failed.

### Real Failures & Fixes

1. **Model Config & Free-Tier Rate Limits:** Empty `MODEL_ID=` in `.env` combined with `??` fallback sent an empty model ID (`404`), `gemini-2.5-flash-lite` returned `404` for new keys, and 4 concurrent eval workers hit the 15 RPM free-tier limit (`429`). Switching to `||` fallback with `gemini-3.5-flash-lite`, defaulting `EVAL_CONCURRENCY=1`, and adding exponential backoff for `429`/`503` resolved these issues.
2. **Intent `#27` (`"a dessert under 150"` in Delhi, `tree_nut` allergy):** Delhi has safe desserts under ₹150 (`D1551` Fruit Custard, `D2158` Gulab Jamun), but `catalog.ts` used exact `ilike(restaurants.cuisine, "Dessert")` against dataset value `"Desserts"` and only matched `query` against restaurant names. Updating `catalog.ts` to match `cuisine` with `%...%` and match `query` tokens against `r.cuisine` fixed this (verified in `phase3.db.test.ts`).

---

## Deployment

### Backend (`apps/server` on Render — Always On)
- **Root Directory:** `.`
- **Build Command:** `pnpm install && pnpm --filter @twiggy/server build`
- **Start Command:** `pnpm --filter @twiggy/server start`
- **Environment Variables:** `NODE_ENV=production`, `DATABASE_URL`, `SESSION_SECRET`, `MODEL_PROVIDER=google`, `MODEL_ID=gemini-3.5-flash-lite`, `MODEL_API_KEY`, `GROQ_API_KEY`, `SIMULATOR_STAGE_SECONDS=30`, `DELIVERY_SPEED_KMH=20`, `ENFORCE_OPEN_HOURS=false`, `EVAL_RATE_LIMIT_MAX=120`.

### Frontend (`apps/web` on Vercel)
- **Root Directory:** `apps/web`
- **Build Command:** `pnpm --filter @twiggy/web build`
- **Environment Variable:** `BACKEND_URL=https://YOUR_RENDER_BACKEND_URL` (used by `next.config.ts` rewrites so `/api/*` proxies to Render and `httpOnly` session cookies remain same-origin).

---

## Feature Status

| Area | Status | Notes |
|---|---|---|
| **M1 Auth & Profile** | Done | Signup/login (`argon2id` + `httpOnly` cookies), profile with address, diet (`veg`, `jain`, `eggetarian`, `nonveg`), allergens, default budget, and strict per-user isolation |
| **M2 Commerce API** | Done | 120 restaurants & 3,000 dishes across 6 cities; combined search filters, distance-based ETA, closed-restaurant blocks, cart ops, and timestamp-based order lifecycle simulator (`30s`/stage) |
| **M3 MCP Server (`/mcp`)** | Done | Streamable HTTP endpoint with bearer auth, all 8 typed tools, atomic `confirmation_id` flow, verified in MCP Inspector and SDK client |
| **M4 Genie Agent** | Done | Multi-turn natural-language ordering, single clarifying question on ambiguous prompts, preview before ordering, explicit `yes`/Confirm gate |
| **M5 Code Guardrails** | Done | Diet, profile & chat-stated allergens, `> ₹2,000` second confirmation, and stripped restaurant descriptions enforced in shared service/policy layer |
| **M6 Evals (`pnpm eval`)** | Done | 40-intent end-to-end eval script scoring DB state + tool calls (`39/40` passed, `0` safety violations) |
| **G1 Streaming + Tool Trace** | Done | Live streaming replies with collapsible tool-call trace and live cart panel |
| **G2 Preference Memory** | Done | Past-order suggestions surfaced in Genie ("your usual") |
| **G3 Live Order Tracking** | Done | SSE order status updates pushed to the UI |
| **Bonus (Voice / Hinglish / Time & Weather)** | Done | Browser Web Speech API mic input & spoken replies (`en-IN`), Hinglish prompts & confirmations (`haan`, `kar do`, `theek hai`), and time-of-day + Open-Meteo weather suggestion chips |

---

## AI Usage Log

I designed the architecture, wrote and wired the core commerce/auth/guardrail flows, set up Neon, Railway, and Vercel deployments, debugged rate-limit and production issues, and verified the live `/mcp` and chat flows myself. I used an AI coding assistant selectively for targeted support:

- **Scaffolding & boilerplate:** Generating initial Drizzle table definitions, Zod schemas, and repetitive test cases so I could iterate faster on the core logic.
- **Edge-case & test review:** Suggesting additional unit/integration assertions (such as `null` optional MCP arguments and parallel `place_order` race conditions).
- **Eval debugging & docs:** Helping trace why intent `#27` missed `"Desserts"` in `catalog.ts` and cleaning up markdown formatting for `README.md` and `ARCHITECTURE.md`.
