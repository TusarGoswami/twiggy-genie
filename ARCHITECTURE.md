# Architecture: Twiggy Genie

## Overview

Twiggy Genie is a TypeScript monorepo with three workspaces:
- `packages/shared`: Zod request/response schemas and the pure `policy` guardrail module.
- `apps/server`: Hono backend exposing the REST Commerce API, auth/session endpoints, the Streamable HTTP MCP server at `/mcp`, and the Genie streaming chat agent.
- `apps/web`: Next.js + Tailwind web application with `/api/*` rewrites to the backend so `httpOnly` session cookies work on a single origin.

## System Diagram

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

## Data Model

Defined in `apps/server/src/db/schema.ts` (Postgres via Drizzle ORM):

- **Identity & Auth:** `users`, `profiles` (diet, allergens, city, address, lat/lng, default budget), `webSessions` (hashed session tokens), `apiTokens` (hashed `/mcp` bearer tokens).
- **Catalog:** `restaurants` (120 rows across 6 cities, open hours, cuisine, rating, coordinates, `description` never returned to models) and `dishes` (3,000 rows with `vegType`, `jainFriendly`, `spiceLevel`, `allergens`, `price`, `prepMinutes`).
- **Cart & Checkout:** `carts` (one active cart per user, `version` counter, persisted `chatAllergens`), `cartItems`, and `previews` (`confirmation_id`, cart `version` snapshot, priced items, `expiresAt`, `usedAt`).
- **Orders & Chat:** `orders` (immutable item snapshot, `total`, `status`, timestamps driving the simulator) and `chatSessions` / `chatMessages` (conversation history and tool traces).

## Why the confirmation ID lives in code

An LLM cannot reliably enforce financial or safety invariants on its own. In Twiggy Genie:
1. `preview_order` creates a row in `previews` with a random UUID (`confirmation_id`), the user's `userId`, the current `cart.version`, the priced `items` and `total`, and a 5 minute `expiresAt`.
2. `place_order` validates `validateConfirmation(...)` inside a Postgres transaction, re-checks `checkDishSafety(...)` on every cart item, and atomically sets `used_at = now()` (`WHERE id = $1 AND user_id = $2 AND used_at IS NULL`) before inserting into `orders`.
3. Genie's LLM toolset omits `place_order` completely. The server only invokes `place_order` when the user clicks **Confirm** or sends an explicit affirmative reply to a pending preview (and asks a second time above ₹2,000).

## How Genie decides to ask vs act

Genie's system prompt and tool loop follow a two-way rule:
- **Ask once:** If the user's request is ambiguous or has no dish, cuisine, or constraint to act on (e.g., `"something nice"`), Genie asks exactly one concise clarifying question without mutating the cart.
- **Act immediately:** Otherwise, Genie calls `search_restaurants` / `get_menu` / `add_to_cart` / `preview_order` using the user's profile and chat-stated allergies (`exclude_allergens`) or budget (`max_total`), then presents the preview and waits for confirmation.
- **Missing or unsafe items:** If a named restaurant or dish does not exist, or no dish satisfies the user's diet/allergens, the server's `policy` module blocks unsafe additions and Genie offers the closest safe alternative.

## Security & Trust Boundaries

- **Prompt injection defense:** Restaurant `description` fields are stored in Postgres for catalog completeness, but are excluded from all search, menu, and MCP DTOs. Restaurant data never enters the model's context as instructions.
- **Profile & address isolation:** No MCP tool can read or mutate another user's data, and no MCP tool can change the user's delivery address or dietary profile.
- **Known limitation (third-party MCP clients):** When an external MCP client (such as Cursor or Claude Desktop) connects to `/mcp` with a user's bearer token, the server enforces that `place_order` cannot run without a valid, unexpired `confirmation_id` from `preview_order` (and `acknowledged_total` above ₹2,000). However, a third-party client could call `preview_order` and immediately pass the returned `confirmation_id` to `place_order` without showing a UI prompt to a human. By contrast, Genie's own web agent physically removes `place_order` from the model's tool list and only executes it on server-verified human confirmation.

## Key Trade-offs

- **Timestamp-based order simulator vs background cron workers:** Computing order status from `created_at` and elapsed stage seconds means status transitions survive server restarts and serverless/container redeploys with zero background queue infrastructure, at the cost of not pushing out-of-band state changes unless a client polls or subscribes via SSE.
- **Next.js `/api/*` + `/mcp` proxy vs cross-origin cookies:** Proxying `/api/*` through `apps/web` keeps `httpOnly` session cookies same-origin on Vercel without `SameSite=None` headaches, while exposing Railway `/mcp` directly avoids proxy buffering on long-lived MCP streams.
- **Strict shared `policy` module vs prompt-only rules:** Enforcing diet, allergen, closed-restaurant, and confirmation checks in `packages/shared` + Postgres transactions guarantees safety regardless of which LLM or MCP client calls the server, at the cost of rejecting borderline requests rather than letting the model improvise.
