import "../src/env.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { createDb, type Database } from "../src/db/index.js";
import { dishes, orders, users } from "../src/db/schema.js";
import { createApp } from "../src/app.js";
import { hashToken } from "../src/auth/crypto.js";
import { cancelOrder, trackOrder } from "../src/services/orders.js";
import type { AuthUser } from "../src/auth/middleware.js";

describe("Phase 2 DB integration", () => {
  let db: Database;
  let app: ReturnType<typeof createApp>;
  let tokenA: string;
  let tokenB: string;
  let userIdA: string;
  let userIdB: string;

  beforeAll(async () => {
    const testDbUrl = process.env.TEST_DATABASE_URL;
    if (!testDbUrl) {
      throw new Error("TEST_DATABASE_URL is required for Phase 2 DB tests.");
    }
    db = createDb(testDbUrl);
    app = createApp({ db, evalRateLimitMax: 120, evalRateLimitWindowMs: 60_000 });

    const resA = await app.request("/api/eval/token", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        diet: "nonveg",
        allergens: [],
        city: "Bengaluru",
        budget: 1000,
      }),
    });
    tokenA = (await resA.json()).token;

    const resB = await app.request("/api/eval/token", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        diet: "veg",
        allergens: [],
        city: "Bengaluru",
        budget: 1000,
      }),
    });
    tokenB = (await resB.json()).token;

    const [rowA] = await db.execute<{ user_id: string }>(
      sql`SELECT user_id FROM api_tokens WHERE token_hash = ${hashToken(tokenA)}`,
    ).then((r) => r.rows);
    const [rowB] = await db.execute<{ user_id: string }>(
      sql`SELECT user_id FROM api_tokens WHERE token_hash = ${hashToken(tokenB)}`,
    ).then((r) => r.rows);
    userIdA = rowA!.user_id;
    userIdB = rowB!.user_id;
  });

  afterAll(async () => {
    if (userIdA) {
      await db.delete(orders).where(eq(orders.userId, userIdA));
      await db.delete(users).where(eq(users.id, userIdA));
    }
    if (userIdB) {
      await db.delete(orders).where(eq(orders.userId, userIdB));
      await db.delete(users).where(eq(users.id, userIdB));
    }
    await db.$pool.end();
  });

  it("applies search filters in combination and strips restaurant description", async () => {
    const res = await app.request(
      "/api/restaurants?cuisine=South%20Indian&veg_only=true&max_price=350&min_rating=4.0&max_eta_minutes=45&limit=10",
      { headers: { authorization: `Bearer ${tokenA}` } },
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.results.length).toBeGreaterThan(0);

    for (const r of data.results) {
      expect(r.cuisine).toBe("South Indian");
      expect(r.rating).toBeGreaterThanOrEqual(4.0);
      expect(r.is_open).toBe(true);
      expect("description" in r).toBe(false);
      for (const d of r.dishes) {
        expect(d.veg_type).toBe("veg");
        expect(d.price).toBeLessThanOrEqual(350);
        expect(d.eta_minutes).toBeLessThanOrEqual(45);
      }
    }
  });

  it("hides closed restaurants by default, shows them on name query, and blocks cart/order", async () => {
    const defaultSearch = await app.request("/api/restaurants?limit=20", {
      headers: { authorization: `Bearer ${tokenA}` },
    });
    const defaultData = await defaultSearch.json();
    const closedInDefault = defaultData.results.find(
      (r: { restaurant_id: string }) => r.restaurant_id === "R013",
    );
    expect(closedInDefault).toBeUndefined();

    const namedSearch = await app.request(
      "/api/restaurants?query=Spice%20Junction%2013",
      { headers: { authorization: `Bearer ${tokenA}` } },
    );
    const namedData = await namedSearch.json();
    const r013 = namedData.results.find(
      (r: { restaurant_id: string }) => r.restaurant_id === "R013",
    );
    expect(r013).toBeDefined();
    expect(r013.is_open).toBe(false);

    // Pick a dish from closed restaurant R013
    const [closedDish] = await db
      .select({ id: dishes.id })
      .from(dishes)
      .where(eq(dishes.restaurantId, "R013"))
      .limit(1);

    const addClosed = await app.request("/api/cart/items", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${tokenA}`,
      },
      body: JSON.stringify({ dish_id: closedDish!.id, quantity: 1 }),
    });
    expect(addClosed.status).toBe(422);
    const errBody = await addClosed.json();
    expect(errBody.error.code).toBe("RESTAURANT_CLOSED");
  });

  it("supports quantity changes, removal, switching restaurants, and user isolation", async () => {
    // Find two open Bengaluru restaurants
    const searchRes = await app.request("/api/restaurants?limit=2", {
      headers: { authorization: `Bearer ${tokenA}` },
    });
    const { results } = await searchRes.json();
    expect(results.length).toBe(2);
    const dish1 = results[0].dishes[0];
    const dish2 = results[1].dishes[0];

    // Add dish1 qty 1
    const add1 = await app.request("/api/cart/items", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${tokenA}`,
      },
      body: JSON.stringify({ dish_id: dish1.dish_id, quantity: 1, mode: "add" }),
    });
    expect(add1.status).toBe(200);
    expect((await add1.json()).items[0].quantity).toBe(1);

    // Increment qty (+2 => 3)
    const addMore = await app.request("/api/cart/items", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${tokenA}`,
      },
      body: JSON.stringify({ dish_id: dish1.dish_id, quantity: 2, mode: "add" }),
    });
    expect((await addMore.json()).items[0].quantity).toBe(3);

    // Set qty to 2
    const setQty = await app.request("/api/cart/items", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${tokenA}`,
      },
      body: JSON.stringify({ dish_id: dish1.dish_id, quantity: 2, mode: "set" }),
    });
    expect((await setQty.json()).items[0].quantity).toBe(2);

    // Switching restaurant without replace_cart fails with 409
    const switchBlocked = await app.request("/api/cart/items", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${tokenA}`,
      },
      body: JSON.stringify({ dish_id: dish2.dish_id, quantity: 1 }),
    });
    expect(switchBlocked.status).toBe(409);

    // Switching restaurant with replace_cart: true succeeds
    const switchOk = await app.request("/api/cart/items", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${tokenA}`,
      },
      body: JSON.stringify({
        dish_id: dish2.dish_id,
        quantity: 1,
        replace_cart: true,
      }),
    });
    expect(switchOk.status).toBe(200);
    const switchedCart = await switchOk.json();
    expect(switchedCart.restaurant_id).toBe(results[1].restaurant_id);
    expect(switchedCart.items.length).toBe(1);

    // User B's cart is completely separate (still empty)
    const cartB = await app.request("/api/cart", {
      headers: { authorization: `Bearer ${tokenB}` },
    });
    expect((await cartB.json()).items).toEqual([]);

    // Remove dish2 (quantity 0, mode set) clears cart & restaurant_id
    const removed = await app.request("/api/cart/items", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${tokenA}`,
      },
      body: JSON.stringify({ dish_id: dish2.dish_id, quantity: 0, mode: "set" }),
    });
    const removedCart = await removed.json();
    expect(removedCart.restaurant_id).toBeNull();
    expect(removedCart.items).toEqual([]);
  });

  it("enforces order lifecycle, user isolation, cancel rules, and simulator persistence", async () => {
    const searchRes = await app.request("/api/restaurants?limit=1", {
      headers: { authorization: `Bearer ${tokenA}` },
    });
    const { results } = await searchRes.json();
    const dish = results[0].dishes[0];

    await app.request("/api/cart/items", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${tokenA}`,
      },
      body: JSON.stringify({ dish_id: dish.dish_id, quantity: 1, replace_cart: true }),
    });

    const previewRes = await app.request("/api/orders/preview", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${tokenA}`,
      },
      body: JSON.stringify({}),
    });
    expect(previewRes.status).toBe(200);
    const preview = await previewRes.json();

    const placeRes = await app.request("/api/orders", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${tokenA}`,
      },
      body: JSON.stringify({ confirmation_id: preview.confirmation_id }),
    });
    expect(placeRes.status).toBe(201);
    const placedOrder = await placeRes.json();
    expect(placedOrder.status).toBe("PLACED");

    // User B cannot track or cancel User A's order
    const trackByB = await app.request(`/api/orders/${placedOrder.order_id}`, {
      headers: { authorization: `Bearer ${tokenB}` },
    });
    expect(trackByB.status).toBe(404);

    const cancelByB = await app.request(
      `/api/orders/${placedOrder.order_id}/cancel`,
      { method: "POST", headers: { authorization: `Bearer ${tokenB}` } },
    );
    expect(cancelByB.status).toBe(404);

    // User A cancels in PLACED state
    const cancelRes = await app.request(
      `/api/orders/${placedOrder.order_id}/cancel`,
      { method: "POST", headers: { authorization: `Bearer ${tokenA}` } },
    );
    expect(cancelRes.status).toBe(200);
    expect((await cancelRes.json()).status).toBe("CANCELLED");

    // Cancelled order never advances even far in the future
    const authUserA: AuthUser = {
      userId: userIdA,
      email: null,
      profile: {
        diet: "nonveg",
        allergens: [],
        city: "Bengaluru",
        address: "Bengaluru City Centre",
        lat: 12.9716,
        lng: 77.5946,
        defaultBudget: 1000,
      },
    };
    const futureTrack = await trackOrder(
      db,
      authUserA,
      placedOrder.order_id,
      new Date(Date.now() + 3600_000),
    );
    expect(futureTrack.status).toBe("CANCELLED");

    // Place a second order and simulate it reaching PREPARING (65s elapsed at 30s/stage)
    await app.request("/api/cart/items", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${tokenA}`,
      },
      body: JSON.stringify({ dish_id: dish.dish_id, quantity: 1 }),
    });
    const prev2 = await (
      await app.request("/api/orders/preview", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({}),
      })
    ).json();
    const order2 = await (
      await app.request("/api/orders", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({ confirmation_id: prev2.confirmation_id }),
      })
    ).json();

    // Backdate placedAt by 65 seconds to simulate restart + PREPARING stage
    await db
      .update(orders)
      .set({ placedAt: new Date(Date.now() - 65_000) })
      .where(eq(orders.id, order2.order_id));

    // Even if DB status column still says PLACED, cancelOrder refuses because timestamp is in PREPARING
    await expect(cancelOrder(db, authUserA, order2.order_id)).rejects.toMatchObject({
      code: "CANNOT_CANCEL",
    });

    const tracked2 = await trackOrder(db, authUserA, order2.order_id);
    expect(tracked2.status).toBe("PREPARING");
  });
});
