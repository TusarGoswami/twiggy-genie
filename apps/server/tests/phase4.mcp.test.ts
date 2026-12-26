import "../src/env.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "@hono/node-server";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { eq, sql } from "drizzle-orm";
import { createDb, type Database } from "../src/db/index.js";
import { orders, users } from "../src/db/schema.js";
import { createApp } from "../src/app.js";
import { hashToken } from "../src/auth/crypto.js";

describe("Phase 4 MCP server end-to-end", () => {
  let db: Database;
  let server: ReturnType<typeof serve>;
  let baseUrl: string;
  let token: string;
  let userId: string;

  beforeAll(async () => {
    const testDbUrl = process.env.TEST_DATABASE_URL;
    if (!testDbUrl) {
      throw new Error("TEST_DATABASE_URL is required for Phase 4 MCP tests.");
    }
    db = createDb(testDbUrl);
    const app = createApp({
      db,
      evalRateLimitMax: 120,
      evalRateLimitWindowMs: 60_000,
    });
    server = serve({ fetch: app.fetch, port: 0 });
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const addr = server.address();
    const port = typeof addr === "object" && addr ? addr.port : 4000;
    baseUrl = `http://127.0.0.1:${port}`;

    const evalRes = await fetch(`${baseUrl}/api/eval/token`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        diet: "veg",
        allergens: ["peanut"],
        city: "Bengaluru",
        budget: 1000,
      }),
    });
    token = ((await evalRes.json()) as { token: string }).token;

    const [row] = await db
      .execute<{ user_id: string }>(
        sql`SELECT user_id FROM api_tokens WHERE token_hash = ${hashToken(token)}`,
      )
      .then((r) => r.rows);
    userId = row!.user_id;
  });

  afterAll(async () => {
    server.close();
    if (userId) {
      await db.delete(orders).where(eq(orders.userId, userId));
      await db.delete(users).where(eq(users.id, userId));
    }
    await db.$pool.end();
  });

  it("returns 401 for missing or invalid bearer tokens on /mcp", async () => {
    const noAuth = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }),
    });
    expect(noAuth.status).toBe(401);

    const badAuth = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer invalid-token-123",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }),
    });
    expect(badAuth.status).toBe(401);
  });

  it("lists all 8 tools and executes a full ordering lifecycle via real MCP StreamableHTTP client", async () => {
    const transport = new StreamableHTTPClientTransport(
      new URL(`${baseUrl}/mcp`),
      {
        requestInit: {
          headers: {
            authorization: `Bearer ${token}`,
          },
        },
      },
    );

    const client = new Client({
      name: "twiggy-test-client",
      version: "1.0.0",
    });

    await client.connect(transport);

    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name).sort();
    expect(names).toEqual([
      "add_to_cart",
      "cancel_order",
      "get_menu",
      "place_order",
      "preview_order",
      "search_restaurants",
      "track_order",
      "view_cart",
    ]);

    const searchRes = await client.callTool({
      name: "search_restaurants",
      arguments: { limit: 2 },
    });
    expect(searchRes.isError).toBeFalsy();
    const searchData = searchRes.structuredContent as {
      results: Array<{
        restaurant_id: string;
        dishes: Array<{ dish_id: string }>;
      }>;
    };
    expect(searchData.results.length).toBeGreaterThan(0);

    const restaurantId = searchData.results[0]!.restaurant_id;
    const menuRes = await client.callTool({
      name: "get_menu",
      arguments: { restaurant_id: restaurantId },
    });
    const menuData = menuRes.structuredContent as {
      dishes: Array<{ dish_id: string }>;
    };
    expect(menuData.dishes.length).toBeGreaterThan(0);

    const dishId = menuData.dishes[0]!.dish_id;
    const addRes = await client.callTool({
      name: "add_to_cart",
      arguments: { dish_id: dishId, quantity: 1 },
    });
    expect(addRes.isError).toBeFalsy();

    const cartRes = await client.callTool({
      name: "view_cart",
      arguments: {},
    });
    const cartData = cartRes.structuredContent as {
      items: Array<{ dish_id: string }>;
    };
    expect(cartData.items[0]?.dish_id).toBe(dishId);

    const previewRes = await client.callTool({
      name: "preview_order",
      arguments: {},
    });
    const previewData = previewRes.structuredContent as {
      confirmation_id: string;
    };
    expect(previewData.confirmation_id).toBeTruthy();

    const placeRes = await client.callTool({
      name: "place_order",
      arguments: { confirmation_id: previewData.confirmation_id },
    });
    const orderData = placeRes.structuredContent as {
      order_id: string;
      status: string;
    };
    expect(orderData.status).toBe("PLACED");

    const trackRes = await client.callTool({
      name: "track_order",
      arguments: { order_id: orderData.order_id },
    });
    expect(
      (trackRes.structuredContent as { order_id: string }).order_id,
    ).toBe(orderData.order_id);

    const cancelRes = await client.callTool({
      name: "cancel_order",
      arguments: { order_id: orderData.order_id },
    });
    expect(
      (cancelRes.structuredContent as { status: string }).status,
    ).toBe("CANCELLED");

    // Structured error on invalid confirmation_id
    const errRes = await client.callTool({
      name: "place_order",
      arguments: {
        confirmation_id: "00000000-0000-0000-0000-000000000000",
      },
    });
    expect(errRes.isError).toBe(true);
    const errText = (errRes.content as Array<{ text: string }>)[0]!.text;
    const errJson = JSON.parse(errText);
    expect(errJson.error.code).toBe("CONFIRMATION_NOT_FOUND");
    expect(errJson.error.next_step).toBeTruthy();

    await client.close();
  });
});
