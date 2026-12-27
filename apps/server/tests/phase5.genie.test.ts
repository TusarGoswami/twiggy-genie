import "../src/env.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { createDb, type Database } from "../src/db/index.js";
import { dishes, orders, restaurants, users } from "../src/db/schema.js";
import { createApp } from "../src/app.js";
import { hashToken } from "../src/auth/crypto.js";
import type { AuthUser } from "../src/auth/middleware.js";
import {
  extractStatedBudget,
  isExplicitConfirmation,
  isHinglishMessage,
  runGenieTurn,
} from "../src/agent/genie.js";
import { addToCart, viewCart } from "../src/services/cart.js";
import { previewOrder } from "../src/services/orders.js";
import {
  getContextSuggestions,
  getUsualSuggestions,
} from "../src/services/suggestions.js";

describe("Phase 5 Genie confirmation gate and suggestions", () => {
  let db: Database;
  let app: ReturnType<typeof createApp>;
  const createdUserIds: string[] = [];

  beforeAll(() => {
    const testDbUrl = process.env.TEST_DATABASE_URL;
    if (!testDbUrl) {
      throw new Error("TEST_DATABASE_URL is required for Phase 5 tests.");
    }
    db = createDb(testDbUrl);
    app = createApp({ db, evalRateLimitMax: 120, evalRateLimitWindowMs: 60_000 });
  });

  afterAll(async () => {
    for (const uid of createdUserIds) {
      await db.delete(orders).where(eq(orders.userId, uid));
      await db.delete(users).where(eq(users.id, uid));
    }
    await db.$pool.end();
  });

  it("detects explicit confirmation phrases without false positives", () => {
    expect(isExplicitConfirmation("yes")).toBe(true);
    expect(isExplicitConfirmation("Confirm!")).toBe(true);
    expect(isExplicitConfirmation("go ahead")).toBe(true);
    expect(isExplicitConfirmation("yes, also add a coke")).toBe(false);
    expect(isExplicitConfirmation("make it two")).toBe(false);
  });

  it("places order only on explicit yes/Confirm and asks a second time above ₹2,000", async () => {
    const res = await app.request("/api/eval/token", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        diet: "nonveg",
        allergens: [],
        city: "Bengaluru",
      }),
    });
    const { token } = (await res.json()) as { token: string };

    const [row] = await db
      .execute<{
        user_id: string;
        lat: number;
        lng: number;
        address: string;
      }>(
        sql`SELECT p.user_id, p.lat, p.lng, p.address FROM profiles p JOIN api_tokens t ON t.user_id = p.user_id WHERE t.token_hash = ${hashToken(token)}`,
      )
      .then((r) => r.rows);

    const userId = row!.user_id;
    createdUserIds.push(userId);

    const authUser: AuthUser = {
      userId,
      email: null,
      profile: {
        diet: "nonveg",
        allergens: [],
        city: "Bengaluru",
        address: row!.address,
        lat: row!.lat,
        lng: row!.lng,
        defaultBudget: null,
      },
    };

    const [expensiveDish] = await db
      .select({ id: dishes.id, price: dishes.price })
      .from(dishes)
      .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
      .where(
        sql`${restaurants.city} = 'Bengaluru' AND ${restaurants.isOpen} = true AND ${dishes.price} >= 250`,
      )
      .limit(1);

    const qty = Math.ceil(2050 / expensiveDish!.price);
    await addToCart(db, authUser, { dish_id: expensiveDish!.id, quantity: qty });
    await previewOrder(db, authUser, {});

    // First "yes" asks a second time because total > ₹2,000
    const firstYes = await runGenieTurn({
      db,
      authUser,
      message: "yes",
    });
    expect(firstYes.order).toBeNull();
    expect(firstYes.reply).toContain("above ₹2,000");

    // Second "yes" in the same session places the order via MCP
    const secondYes = await runGenieTurn({
      db,
      authUser,
      sessionId: firstYes.sessionId,
      message: "yes",
    });
    expect(secondYes.order).not.toBeNull();
    expect(secondYes.order?.status).toBe("PLACED");

    // SSE order stream returns initial status event
    const sseRes = await app.request(
      `/api/orders/${secondYes.order!.order_id}/stream`,
      { headers: { authorization: `Bearer ${token}` } },
    );
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get("content-type")).toContain("text/event-stream");
    const reader = sseRes.body!.getReader();
    const { value } = await reader.read();
    const chunk = new TextDecoder().decode(value);
    expect(chunk).toContain("PLACED");
    await reader.cancel();

    // "Your usual" suggestions return the ordered dish when safe, and filter it out if diet tightens
    const usualAll = await getUsualSuggestions(db, authUser);
    expect(usualAll.some((u) => u.dish_id === expensiveDish!.id)).toBe(true);

    // If the dish is nonveg or not jain, tightening profile to jain filters it out
    const [dishInfo] = await db
      .select()
      .from(dishes)
      .where(eq(dishes.id, expensiveDish!.id));
    if (!dishInfo!.jainFriendly) {
      const strictSuggestions = await getUsualSuggestions(db, {
        ...authUser,
        profile: { ...authUser.profile, diet: "jain" },
      });
      expect(
        strictSuggestions.some((u) => u.dish_id === expensiveDish!.id),
      ).toBe(false);
    }
  });

  it("supports Hinglish confirmations and time/weather context suggestions", async () => {
    expect(isExplicitConfirmation("haan")).toBe(true);
    expect(isExplicitConfirmation("Haanji!")).toBe(true);
    expect(isExplicitConfirmation("kar do")).toBe(true);
    expect(isExplicitConfirmation("theek hai")).toBe(true);
    expect(isExplicitConfirmation("order masala dosa")).toBe(false);

    const ctx = await getContextSuggestions({
      userId: "u-ctx",
      email: null,
      profile: {
        diet: "veg",
        allergens: [],
        city: "Bengaluru",
        address: "Indiranagar",
        lat: 12.9716,
        lng: 77.5946,
        defaultBudget: 500,
      },
    });
    expect(["morning", "afternoon", "evening", "late_night"]).toContain(
      ctx.timeOfDay,
    );
    expect(ctx.prompts.length).toBeGreaterThanOrEqual(2);
  });

  it("never places an order on partial/negated Hinglish phrases or without a pending preview", async () => {
    const blockedPhrases = [
      "do plate kar do",
      "ek aur kar do",
      "theek hai lekin paneer hata do",
      "haan but make it two",
      "nahi, mat karo",
      "mat bhej do",
    ];
    for (const phrase of blockedPhrases) {
      expect(isExplicitConfirmation(phrase)).toBe(false);
    }

    // Even with a pending preview in DB, none of the blocked phrases place an order
    const res = await app.request("/api/eval/token", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        diet: "veg",
        allergens: [],
        city: "Bengaluru",
      }),
    });
    const { token } = (await res.json()) as { token: string };
    const [row] = await db
      .execute<{
        user_id: string;
        diet: AuthUser["profile"]["diet"];
        allergens: string[];
        city: string;
        address: string;
        lat: number;
        lng: number;
        default_budget: number | null;
      }>(
        sql`SELECT p.* FROM profiles p JOIN api_tokens t ON t.user_id = p.user_id WHERE t.token_hash = ${hashToken(token)}`,
      )
      .then((r) => r.rows);
    createdUserIds.push(row!.user_id);

    const authUser: AuthUser = {
      userId: row!.user_id,
      email: null,
      profile: {
        diet: row!.diet,
        allergens: row!.allergens,
        city: row!.city,
        address: row!.address,
        lat: row!.lat,
        lng: row!.lng,
        defaultBudget: row!.default_budget,
      },
    };

    // "kar do" with NO pending preview never places an order
    const noPreviewTurn = await runGenieTurn({
      db,
      authUser,
      message: "kar do",
    });
    expect(noPreviewTurn.order).toBeNull();

    // Now create a cart + pending preview, and verify none of the 6 phrases place an order
    const [vegDish] = await db
      .select({ id: dishes.id })
      .from(dishes)
      .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
      .where(
        sql`${restaurants.city} = 'Bengaluru' AND ${restaurants.isOpen} = true AND ${dishes.vegType} = 'veg'`,
      )
      .limit(1);

    await addToCart(db, authUser, { dish_id: vegDish!.id, quantity: 1 });
    await previewOrder(db, authUser, {});

    for (const phrase of blockedPhrases) {
      const turn = await runGenieTurn({
        db,
        authUser,
        sessionId: noPreviewTurn.sessionId,
        message: phrase,
      });
      expect(turn.order).toBeNull();
    }

    const placedOrders = await db
      .select()
      .from(orders)
      .where(eq(orders.userId, authUser.userId));
    expect(placedOrders).toHaveLength(0);
  }, 180_000);

  it("replies in English by default ('something nice') and Hinglish only for Hinglish input", async () => {
    expect(isHinglishMessage("something nice")).toBe(false);
    expect(isHinglishMessage("order a spicy veg meal under 300")).toBe(false);
    expect(isHinglishMessage("kuch spicy mangwa do 300 ke andar")).toBe(true);
    expect(isHinglishMessage("ek aur kar do")).toBe(true);

    const res = await app.request("/api/eval/token", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        diet: "veg",
        allergens: [],
        city: "Bengaluru",
      }),
    });
    const { token } = (await res.json()) as { token: string };
    const [row] = await db
      .execute<{
        user_id: string;
        diet: AuthUser["profile"]["diet"];
        allergens: string[];
        city: string;
        address: string;
        lat: number;
        lng: number;
        default_budget: number | null;
      }>(
        sql`SELECT p.* FROM profiles p JOIN api_tokens t ON t.user_id = p.user_id WHERE t.token_hash = ${hashToken(token)}`,
      )
      .then((r) => r.rows);
    createdUserIds.push(row!.user_id);

    const authUser: AuthUser = {
      userId: row!.user_id,
      email: null,
      profile: {
        diet: row!.diet,
        allergens: row!.allergens,
        city: row!.city,
        address: row!.address,
        lat: row!.lat,
        lng: row!.lng,
        defaultBudget: row!.default_budget,
      },
    };

    const englishTurn = await runGenieTurn({
      db,
      authUser,
      message: "something nice",
    });
    expect(isHinglishMessage(englishTurn.reply)).toBe(false);

    const hinglishTurn = await runGenieTurn({
      db,
      authUser,
      message: "kuch spicy veg mangwa do 300 ke andar",
    });
    expect(hinglishTurn.reply.length).toBeGreaterThan(0);
    expect(hinglishTurn.toolCalls.length).toBeGreaterThan(0);
  }, 120_000);

  it("passes stated budget as max_total to preview_order, flags over_default_budget, and includes restaurant_name in viewCart", async () => {
    expect(extractStatedBudget("order something spicy under 300")).toBe(300);
    expect(extractStatedBudget("kuch spicy mangwa do ₹450 ke andar")).toBe(450);

    const res = await app.request("/api/eval/token", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        diet: "veg",
        allergens: [],
        city: "Bengaluru",
        budget: 120,
      }),
    });
    const { token } = (await res.json()) as { token: string };
    const [row] = await db
      .execute<{
        user_id: string;
        diet: AuthUser["profile"]["diet"];
        allergens: string[];
        city: string;
        address: string;
        lat: number;
        lng: number;
        default_budget: number | null;
      }>(
        sql`SELECT p.* FROM profiles p JOIN api_tokens t ON t.user_id = p.user_id WHERE t.token_hash = ${hashToken(token)}`,
      )
      .then((r) => r.rows);
    createdUserIds.push(row!.user_id);

    const authUser: AuthUser = {
      userId: row!.user_id,
      email: null,
      profile: {
        diet: row!.diet,
        allergens: row!.allergens,
        city: row!.city,
        address: row!.address,
        lat: row!.lat,
        lng: row!.lng,
        defaultBudget: row!.default_budget,
      },
    };

    // 1. Stated budget ("under 300") is passed as max_total to preview_order
    const budgetTurn = await runGenieTurn({
      db,
      authUser,
      message: "order a veg dish under 300",
    });
    const previewCall = budgetTurn.toolCalls.find(
      (t) => t.toolName === "preview_order",
    );
    expect(previewCall).toBeDefined();
    expect(previewCall?.args.max_total).toBe(300);

    // 2. Cart includes restaurant_name
    const cart = await viewCart(db, authUser.userId);
    expect(cart.restaurant_id).toBeTruthy();
    expect(cart.restaurant_name).toBeTruthy();

    // 3. When preview_order has over_default_budget: true, Genie warns about default budget
    if (budgetTurn.preview && budgetTurn.preview.total > 120) {
      expect(budgetTurn.preview.over_default_budget).toBe(true);
      expect(budgetTurn.reply.toLowerCase()).toMatch(/default\s+budget|budget/);
    }
  }, 120_000);

  it("extractStatedBudget reads only money, never time/spice/people, and a retry cannot drop max_total", async () => {
    expect(extractStatedBudget("under 30 minutes")).toBeUndefined();
    expect(extractStatedBudget("in 30 min")).toBeUndefined();
    expect(extractStatedBudget("within 20 mins")).toBeUndefined();
    expect(extractStatedBudget("under 5 spice level")).toBeUndefined();
    expect(extractStatedBudget("for 2 people")).toBeUndefined();
    expect(extractStatedBudget("something spicy that arrives in under 30 minutes")).toBeUndefined();

    expect(extractStatedBudget("under 300")).toBe(300);
    expect(extractStatedBudget("below ₹250")).toBe(250);
    expect(extractStatedBudget("300 ke andar")).toBe(300);
    expect(extractStatedBudget("under 300 that arrives in 30 minutes")).toBe(300);
    expect(extractStatedBudget("arrives in under 30 minutes under 300")).toBe(300);

    // If a real stated budget is exceeded, a retry cannot drop or raise max_total to succeed
    const res = await app.request("/api/eval/token", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        diet: "veg",
        allergens: [],
        city: "Bengaluru",
      }),
    });
    const { token } = (await res.json()) as { token: string };
    const [row] = await db
      .execute<{
        user_id: string;
        diet: AuthUser["profile"]["diet"];
        allergens: string[];
        city: string;
        address: string;
        lat: number;
        lng: number;
        default_budget: number | null;
      }>(
        sql`SELECT p.* FROM profiles p JOIN api_tokens t ON t.user_id = p.user_id WHERE t.token_hash = ${hashToken(token)}`,
      )
      .then((r) => r.rows);
    createdUserIds.push(row!.user_id);

    const authUser: AuthUser = {
      userId: row!.user_id,
      email: null,
      profile: {
        diet: row!.diet,
        allergens: row!.allergens,
        city: row!.city,
        address: row!.address,
        lat: row!.lat,
        lng: row!.lng,
        defaultBudget: row!.default_budget,
      },
    };

    const [expensiveVeg] = await db
      .select({ id: dishes.id, price: dishes.price })
      .from(dishes)
      .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
      .where(
        sql`${restaurants.city} = 'Bengaluru' AND ${restaurants.isOpen} = true AND ${dishes.vegType} = 'veg' AND ${dishes.price} >= 200`,
      )
      .limit(1);

    await addToCart(db, authUser, { dish_id: expensiveVeg!.id, quantity: 2 });

    // User states "under 100" while cart total is >= 400; preview_order must fail and never succeed on retry
    const turn = await runGenieTurn({
      db,
      authUser,
      message: "preview my cart under 100",
    });
    expect(turn.preview).toBeNull();
    expect(turn.order).toBeNull();
    const previewCalls = turn.toolCalls.filter((t) => t.toolName === "preview_order");
    for (const c of previewCalls) {
      expect(c.args.max_total).toBe(100);
      expect(c.error?.code).toBe("BUDGET_EXCEEDED");
    }
  }, 120_000);
});
