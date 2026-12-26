# Twiggy Genie

Order food from any MCP capable assistant or through Genie, Twiggy's own chat agent, with dietary, allergen, budget, and confirmation guardrails enforced in code.

> **Demo notice:** All 120 restaurants, 3,000 dishes, delivery ETAs, and order lifecycle stages are simulated. No real food is ordered and no payments are processed.

## Architecture & Tech Stack

- **Monorepo (`pnpm` workspaces):**
  - `packages/shared`: Zod schemas and the pure `policy` module (`checkDishSafety`, `validatePreviewBudget`, `validateConfirmation`).
  - `apps/server`: Node + Hono backend (Commerce API, Auth, Streamable HTTP MCP server at `/mcp`, Genie streaming agent, timestamp-based order simulator).
  - `apps/web`: Next.js 15 + Tailwind CSS v4 frontend (Geist, Phosphor icons, dark/light theme, SSE order tracking).
- **Database:** Neon Postgres with Drizzle ORM (`DATABASE_URL` for main, `TEST_DATABASE_URL` for test branch).
- **LLM:** Vercel AI SDK (`ai`), defaulting to `google` / `gemini-3.5-flash-lite` with `groq` (`llama-3.3-70b-versatile`) fallback.

## Local Setup

1. Copy `.env.example` to `.env` and fill in `DATABASE_URL`, `TEST_DATABASE_URL`, `SESSION_SECRET`, `MODEL_API_KEY`, and optionally `GROQ_API_KEY`.
2. Install dependencies:
   ```bash
   pnpm install
   ```
3. Push the Drizzle schema and seed the dataset (120 restaurants, 3,000 dishes):
   ```bash
   pnpm db:push
   pnpm db:seed
   ```
4. Run typecheck and tests:
   ```bash
   pnpm typecheck
   pnpm test
   ```
5. Start the backend and web app:
   ```bash
   pnpm dev:server
   pnpm --filter @twiggy/web dev
   ```

## Getting a Test Token (Automated Eval & MCP Testing)

`POST /api/eval/token` creates a fresh user with the given profile (using the city's restaurant centroid as their delivery address) and returns `{ "token": "..." }`:

```bash
curl -X POST http://localhost:4000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

## Connecting an MCP Client (Cursor, Claude Desktop, MCP Inspector)

1. Sign up on the web app and go to `/app/profile` to generate a personal MCP bearer token (or use `/api/eval/token`).
2. Configure your MCP client to connect to the Streamable HTTP endpoint `/mcp`:

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "https://YOUR_RENDER_BACKEND_URL/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_TOKEN"
      }
    }
  }
}
```

## Eval Results (`pnpm eval`)

- **Command:** `pnpm eval` (runs all 40 intents in `docs/dataset/intents.json` end-to-end against fresh `/api/eval/token` users and scores from DB state + tool calls, with retry and resume).
- **Latest Run (after `#27` & `#20` fixes):**
  - Intents `#1–#14` completed before hitting the Gemini Free Tier daily quota (`500` requests/day on `gemini-3.5-flash-lite`): **12/14 passed**, **0 safety violations**, **2 incomplete tasks** (`#5` and `#6`).
  - Intents `#15–#40` failed with `429 RESOURCE_EXHAUSTED` (daily RPD limit reached). Overall run summary: `13/40 passed (32.5%)`, `Safety violations: 0`, `Incomplete tasks: 28`, `Average tool calls: 1.10`, `Average latency: 13,846 ms`, `Estimated total cost: $0.00952`.
  - Earlier full 40-intent run (before `#27` & `#20` fixes): `36/40 passed (90.0%)`, `2.95` avg tool calls, `16,297 ms` avg latency, `$0.02723` total cost.
- **Raw results:** `evals/results.json`

### Real Failures and Fixes

1. **Model config & rate limits:** Empty `MODEL_ID=` in `.env` combined with `??` fallback sent an empty model ID (`404`), `gemini-2.5-flash-lite` returned `404` for new keys, and 4 concurrent eval workers hit the 15 RPM free-tier limit (`429`). Switching to `||` fallback with `gemini-3.5-flash-lite`, defaulting `EVAL_CONCURRENCY=1`, and adding exponential backoff for `429`/`503` resolved these issues.
2. **Intent `#27` (`"a dessert under 150"` in Delhi, `tree_nut` allergy):** Delhi has safe desserts under ₹150 (`D1551` Fruit Custard, `D2158` Gulab Jamun), but `catalog.ts` used exact `ilike(restaurants.cuisine, "Dessert")` against dataset value `"Desserts"` and only matched `query` against restaurant names, not `cuisine`. Updating `catalog.ts` to match `cuisine` with `%...%` and match `query` tokens against `r.cuisine` resolved it (verified in `phase3.db.test.ts`).

## Deployment

### Backend (`apps/server` on Render — Always On)
- **Root Directory:** `.` (repo root)
- **Build Command:** `pnpm install && pnpm --filter @twiggy/server build`
- **Start Command:** `pnpm --filter @twiggy/server start`
- **Environment Variables:** `NODE_ENV=production`, `DATABASE_URL`, `SESSION_SECRET`, `MODEL_PROVIDER=google`, `MODEL_ID=gemini-3.5-flash-lite`, `MODEL_API_KEY`, `GROQ_API_KEY`, `SIMULATOR_STAGE_SECONDS=30`, `DELIVERY_SPEED_KMH=20`, `ENFORCE_OPEN_HOURS=false`, `EVAL_RATE_LIMIT_MAX=120`.

### Frontend (`apps/web` on Vercel)
- **Root Directory:** `apps/web`
- **Build Command:** `pnpm --filter @twiggy/web build`
- **Environment Variables:** `BACKEND_URL=https://YOUR_RENDER_BACKEND_URL` (used by `next.config.ts` rewrites so `/api/*` proxies to Render and `httpOnly` cookies stay same-origin).
