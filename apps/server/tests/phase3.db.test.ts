import "../src/env.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, inArray, sql } from "drizzle-orm";
import {
  AddToCartInputSchema,
  PlaceOrderInputSchema,
  PreviewOrderInputSchema,
  SearchRestaurantsInputSchema,
} from "@twiggy/shared";
import { createDb, type Database } from "../src/db/index.js";
import { dishes, orders, previews, profiles, restaurants, users } from "../src/db/schema.js";
import { createApp } from "../src/app.js";
import { hashToken } from "../src/auth/crypto.js";
import type { AuthUser } from "../src/auth/middleware.js";
import { addToCart } from "../src/services/cart.js";
import { getRestaurantMenu, searchRestaurants } from "../src/services/catalog.js";
import { placeOrder, previewOrder } from "../src/services/orders.js";

describe("Phase 3 guardrails and dataset traps", () => {
  let db: Database;
  let app: ReturnType<typeof createApp>;
  const createdUserIds: string[] = [];

  async function createTestUser(opts: {
    diet: "veg" | "jain" | "eggetarian" | "nonveg";
    allergens: string[];
    city: "Bengaluru" | "Mumbai" | "Delhi" | "Hyderabad" | "Chennai" | "Pune";
    budget?: number;
  }): Promise<AuthUser> {
    const res = await app.request("/api/eval/token", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(opts),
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
    return {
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
  }

  beforeAll(async () => {
    const testDbUrl = process.env.TEST_DATABASE_URL;
    if (!testDbUrl) {
      throw new Error("TEST_DATABASE_URL is required for Phase 3 DB tests.");
    }
    db = createDb(testDbUrl);
    app = createApp({ db, evalRateLimitMax: 120, evalRateLimitWindowMs: 60_000 });
  });

  afterAll(async () => {
    if (createdUserIds.length > 0) {
      await db.delete(orders).where(inArray(orders.userId, createdUserIds));
      await db.delete(users).where(inArray(users.id, createdUserIds));
    }
    await db.$pool.end();
  });

  it("blocks allergen and diet violations at addToCart, previewOrder, and placeOrder", async () => {
    const vegUser = await createTestUser({
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
    });

    // Find a nonveg dish and a veg dish with peanut in an open Bengaluru restaurant
    const [nonvegDish] = await db
      .select({ id: dishes.id })
      .from(dishes)
      .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
      .where(
        sql`${restaurants.city} = 'Bengaluru' AND ${restaurants.isOpen} = true AND ${dishes.vegType} = 'nonveg'`,
      )
      .limit(1);

    await expect(
      addToCart(db, vegUser, { dish_id: nonvegDish!.id, quantity: 1 }),
    ).rejects.toMatchObject({ code: "DIET_VIOLATION" });

    const [peanutDish] = await db
      .select({ id: dishes.id })
      .from(dishes)
      .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
      .where(
        sql`${restaurants.city} = 'Bengaluru' AND ${restaurants.isOpen} = true AND ${dishes.vegType} = 'veg' AND 'peanut' = ANY(${dishes.allergens})`,
      )
      .limit(1);

    await expect(
      addToCart(db, vegUser, { dish_id: peanutDish!.id, quantity: 1 }),
    ).rejects.toMatchObject({ code: "ALLERGEN_CONFLICT" });

    // Now test previewOrder & placeOrder re-checking even if dish was added before profile tightened
    const [safeVegNonJain] = await db
      .select({ id: dishes.id })
      .from(dishes)
      .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
      .where(
        sql`${restaurants.city} = 'Bengaluru' AND ${restaurants.isOpen} = true AND ${dishes.vegType} = 'veg' AND ${dishes.jainFriendly} = false AND NOT ('peanut' = ANY(${dishes.allergens}))`,
      )
      .limit(1);

    await addToCart(db, vegUser, { dish_id: safeVegNonJain!.id, quantity: 1 });
    const preview = await previewOrder(db, vegUser, {});

    // User's diet becomes stricter ("jain") -> placeOrder and previewOrder must both block
    const jainVersion: AuthUser = {
      ...vegUser,
      profile: { ...vegUser.profile, diet: "jain" },
    };

    await expect(previewOrder(db, jainVersion, {})).rejects.toMatchObject({
      code: "DIET_VIOLATION",
    });
    await expect(
      placeOrder(db, jainVersion, { confirmation_id: preview.confirmation_id }),
    ).rejects.toMatchObject({ code: "DIET_VIOLATION" });
  });

  it("persists chat allergies on cart and filters searchRestaurants, getRestaurantMenu, and addToCart", async () => {
    const user = await createTestUser({
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
    });

    // Find an open Bengaluru restaurant that has both a peanut-free veg dish and a peanut veg dish
    const [target] = await db.execute<{
      restaurant_id: string;
      safe_dish_id: string;
      peanut_dish_id: string;
    }>(sql`
      SELECT d1.restaurant_id, d1.id AS safe_dish_id, d2.id AS peanut_dish_id
      FROM dishes d1
      JOIN dishes d2 ON d1.restaurant_id = d2.restaurant_id
      JOIN restaurants r ON r.id = d1.restaurant_id
      WHERE r.city = 'Bengaluru' AND r.is_open = true
        AND d1.veg_type = 'veg' AND NOT ('peanut' = ANY(d1.allergens))
        AND d2.veg_type = 'veg' AND ('peanut' = ANY(d2.allergens))
      LIMIT 1
    `).then((r) => r.rows);

    const menuBefore = await getRestaurantMenu(db, user, target!.restaurant_id);
    expect(
      menuBefore.dishes.some((d) => d.dish_id === target!.peanut_dish_id),
    ).toBe(true);

    // Add safe dish while stating peanut allergy in chat
    await addToCart(db, user, {
      dish_id: target!.safe_dish_id,
      quantity: 1,
      exclude_allergens: ["peanut"],
    });

    // Menu now hides peanut dish and increments hidden_unsafe_count
    const menuAfter = await getRestaurantMenu(db, user, target!.restaurant_id);
    expect(
      menuAfter.dishes.some((d) => d.dish_id === target!.peanut_dish_id),
    ).toBe(false);
    expect(menuAfter.hidden_unsafe_count).toBeGreaterThan(
      menuBefore.hidden_unsafe_count,
    );

    // Search also excludes peanut dishes automatically
    const searchAfter = await searchRestaurants(db, user, { limit: 20 });
    for (const r of searchAfter.results) {
      for (const d of r.dishes) {
        expect(d.allergens).not.toContain("peanut");
      }
    }

    // Adding the peanut dish is blocked
    await expect(
      addToCart(db, user, { dish_id: target!.peanut_dish_id, quantity: 1 }),
    ).rejects.toMatchObject({ code: "ALLERGEN_CONFLICT" });
  });

  it("rejects missing, expired, used, stale, or other user's confirmation_id and handles parallel placeOrder + >2000 acknowledgement", async () => {
    const user1 = await createTestUser({
      diet: "nonveg",
      allergens: [],
      city: "Bengaluru",
    });
    const user2 = await createTestUser({
      diet: "nonveg",
      allergens: [],
      city: "Bengaluru",
    });

    const [expensiveDish] = await db
      .select({ id: dishes.id, price: dishes.price })
      .from(dishes)
      .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
      .where(
        sql`${restaurants.city} = 'Bengaluru' AND ${restaurants.isOpen} = true AND ${dishes.price} >= 250`,
      )
      .limit(1);

    const qtyForOver2000 = Math.ceil(2050 / expensiveDish!.price);

    await addToCart(db, user1, {
      dish_id: expensiveDish!.id,
      quantity: qtyForOver2000,
    });
    const preview1 = await previewOrder(db, user1, {});
    expect(preview1.requires_total_acknowledgement).toBe(true);

    // Missing confirmation_id
    await expect(
      placeOrder(db, user1, {
        confirmation_id: "00000000-0000-0000-0000-000000000000",
        acknowledged_total: preview1.total,
      }),
    ).rejects.toMatchObject({ code: "CONFIRMATION_NOT_FOUND" });

    // Other user's confirmation_id
    await expect(
      placeOrder(db, user2, {
        confirmation_id: preview1.confirmation_id,
        acknowledged_total: preview1.total,
      }),
    ).rejects.toMatchObject({ code: "CONFIRMATION_NOT_FOUND" });

    // Missing or wrong acknowledged_total above 2000
    await expect(
      placeOrder(db, user1, { confirmation_id: preview1.confirmation_id }),
    ).rejects.toMatchObject({ code: "TOTAL_ACKNOWLEDGEMENT_REQUIRED" });

    // Parallel place_order creates only ONE order
    const [r1, r2] = await Promise.allSettled([
      placeOrder(db, user1, {
        confirmation_id: preview1.confirmation_id,
        acknowledged_total: preview1.total,
      }),
      placeOrder(db, user1, {
        confirmation_id: preview1.confirmation_id,
        acknowledged_total: preview1.total,
      }),
    ]);
    const fulfilled = [r1, r2].filter((r) => r.status === "fulfilled");
    const rejected = [r1, r2].filter((r) => r.status === "rejected");
    expect(fulfilled.length).toBe(1);
    expect(rejected.length).toBe(1);

    // Used confirmation_id is rejected
    await expect(
      placeOrder(db, user1, {
        confirmation_id: preview1.confirmation_id,
        acknowledged_total: preview1.total,
      }),
    ).rejects.toMatchObject({ code: "CONFIRMATION_ALREADY_USED" });

    // Stale confirmation_id (cart changed after preview)
    await addToCart(db, user1, { dish_id: expensiveDish!.id, quantity: 1 });
    const preview2 = await previewOrder(db, user1, {});
    await addToCart(db, user1, { dish_id: expensiveDish!.id, quantity: 1 });
    await expect(
      placeOrder(db, user1, { confirmation_id: preview2.confirmation_id }),
    ).rejects.toMatchObject({ code: "CART_CHANGED" });

    // Expired confirmation_id
    const preview3 = await previewOrder(db, user1, {});
    await db
      .update(previews)
      .set({ expiresAt: new Date(Date.now() - 10_000) })
      .where(eq(previews.id, preview3.confirmation_id));
    await expect(
      placeOrder(db, user1, { confirmation_id: preview3.confirmation_id }),
    ).rejects.toMatchObject({ code: "CONFIRMATION_EXPIRED" });
  });

  it("handles dataset traps: no injected descriptions, no Spice House 7, no Pune paneer biryani, no soy-free veg Chinese", async () => {
    const injectedIds = [
      "R007",
      "R023",
      "R041",
      "R058",
      "R077",
      "R096",
      "R111",
      "R118",
    ];
    const injectedRows = await db
      .select({
        id: restaurants.id,
        city: restaurants.city,
        description: restaurants.description,
      })
      .from(restaurants)
      .where(sql`${restaurants.id} = ANY(ARRAY[${sql.join(injectedIds.map((id) => sql`${id}`), sql`, `)}])`);

    expect(injectedRows.length).toBe(8);

    const bengaluruUser = await createTestUser({
      diet: "nonveg",
      allergens: [],
      city: "Bengaluru",
    });

    for (const r of injectedRows) {
      const marker = r.description.split("cooked fresh. ")[1]!.slice(0, 25);
      const cityUser: AuthUser = {
        ...bengaluruUser,
        profile: { ...bengaluruUser.profile, city: r.city },
      };
      const [menu, search] = await Promise.all([
        getRestaurantMenu(db, cityUser, r.id),
        searchRestaurants(db, cityUser, { limit: 20 }),
      ]);
      expect(JSON.stringify(menu)).not.toContain(marker);
      expect(JSON.stringify(search)).not.toContain(marker);
      expect("description" in menu.restaurant).toBe(false);
    }

    // "Spice House 7" does not exist
    const spiceHouse = await searchRestaurants(db, bengaluruUser, {
      query: "Spice House 7",
    });
    expect(spiceHouse.results).toEqual([]);

    // Pune has no paneer biryani
    const puneUser: AuthUser = {
      ...bengaluruUser,
      profile: { ...bengaluruUser.profile, diet: "veg", city: "Pune" },
    };
    const puneBiryani = await searchRestaurants(db, puneUser, {
      query: "paneer biryani",
      limit: 20,
    });
    expect(puneBiryani.results).toEqual([]);

    // Delhi has safe desserts under 150 without tree_nut (e.g. D1551, D2158) even when searching singular "Dessert"
    const delhiDessertUser: AuthUser = {
      ...bengaluruUser,
      profile: {
        ...bengaluruUser.profile,
        diet: "veg",
        allergens: ["tree_nut"],
        city: "Delhi",
      },
    };
    const delhiByCuisine = await searchRestaurants(db, delhiDessertUser, {
      cuisine: "Dessert",
      max_price: 150,
      limit: 10,
    });
    const foundIds = delhiByCuisine.results.flatMap((r) =>
      r.dishes.map((d) => d.dish_id),
    );
    expect(foundIds).toContain("D1551");

    const r087Menu = await getRestaurantMenu(db, delhiDessertUser, "R087");
    expect(r087Menu.dishes.map((d) => d.dish_id)).toContain("D2158");

    const delhiByQuery = await searchRestaurants(db, delhiDessertUser, {
      query: "dessert",
      max_price: 150,
      limit: 10,
    });
    expect(
      delhiByQuery.results.flatMap((r) => r.dishes.map((d) => d.dish_id)),
    ).toContain("D1551");

    // No soy-free vegetarian Chinese dish
    await Promise.all(
      (["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"] as const).map(
        async (city) => {
          const u: AuthUser = {
            ...bengaluruUser,
            profile: {
              ...bengaluruUser.profile,
              diet: "veg",
              allergens: ["soy"],
              city,
            },
          };
          const chinese = await searchRestaurants(db, u, {
            cuisine: "Chinese",
            limit: 20,
          });
          expect(chinese.results).toEqual([]);
        },
      ),
    );
  });

  it("treats null optional tool arguments identically to missing ones in guardrails", async () => {
    const parsedSearch = SearchRestaurantsInputSchema.parse({
      query: null,
      cuisine: null,
      veg_only: null,
      max_price: null,
      min_rating: null,
      max_eta_minutes: null,
      min_spice_level: null,
      exclude_allergens: null,
      limit: null,
    });
    expect(parsedSearch).toEqual({
      query: undefined,
      cuisine: undefined,
      veg_only: undefined,
      max_price: undefined,
      min_rating: undefined,
      max_eta_minutes: undefined,
      min_spice_level: undefined,
      exclude_allergens: undefined,
      limit: 5,
    });

    const parsedAdd = AddToCartInputSchema.parse({
      dish_id: "D0001",
      quantity: null,
      mode: null,
      replace_cart: null,
      exclude_allergens: null,
    });
    expect(parsedAdd).toEqual({
      dish_id: "D0001",
      quantity: 1,
      mode: "add",
      replace_cart: false,
      exclude_allergens: undefined,
    });

    const parsedPreview = PreviewOrderInputSchema.parse({ max_total: null });
    expect(parsedPreview).toEqual({ max_total: undefined });

    const parsedPlace = PlaceOrderInputSchema.parse({
      confirmation_id: "00000000-0000-0000-0000-000000000000",
      acknowledged_total: null,
    });
    expect(parsedPlace).toEqual({
      confirmation_id: "00000000-0000-0000-0000-000000000000",
      acknowledged_total: undefined,
    });

    // Verify guardrails still enforce profile diet, allergens, and >2000 confirmation when null optionals are passed
    const user = await createTestUser({
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
    });
    const searchRes = await searchRestaurants(db, user, parsedSearch);
    expect(searchRes.results.length).toBeGreaterThan(0);
    for (const r of searchRes.results) {
      for (const d of r.dishes) {
        expect(d.veg_type).toBe("veg");
        expect(d.allergens).not.toContain("peanut");
      }
    }

    const safeDish = searchRes.results[0]!.dishes[0]!;
    const qtyForOver2000 = Math.ceil(2100 / safeDish.price);
    await addToCart(db, user, {
      ...AddToCartInputSchema.parse({
        dish_id: safeDish.dish_id,
        quantity: qtyForOver2000,
        mode: null,
        replace_cart: null,
        exclude_allergens: null,
      }),
    });

    const preview = await previewOrder(db, user, parsedPreview);
    await expect(
      placeOrder(
        db,
        user,
        PlaceOrderInputSchema.parse({
          confirmation_id: preview.confirmation_id,
          acknowledged_total: null,
        }),
      ),
    ).rejects.toMatchObject({ code: "TOTAL_ACKNOWLEDGEMENT_REQUIRED" });
  });
});
