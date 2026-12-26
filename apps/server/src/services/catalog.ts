import { and, desc, eq, gte, ilike, inArray } from "drizzle-orm";
import { checkDishSafety } from "@twiggy/shared";
import type { AuthUser } from "../auth/middleware.js";
import type { Database } from "../db/index.js";
import { carts, dishes, restaurants } from "../db/schema.js";
import { calculateEtaMinutes, isRestaurantAcceptingOrders } from "./eta.js";
import { ServiceError } from "./errors.js";

async function getCartExtraAllergens(
  db: Database,
  userId: string,
): Promise<string[]> {
  const [cart] = await db
    .select({ extraAllergens: carts.extraAllergens })
    .from(carts)
    .where(eq(carts.userId, userId))
    .limit(1);
  return cart?.extraAllergens ?? [];
}

export type DishDto = {
  dish_id: string;
  name: string;
  price: number;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  rating: number;
  eta_minutes: number;
};

export type RestaurantDto = {
  restaurant_id: string;
  name: string;
  cuisine: string;
  rating: number;
  price_band: number;
  is_open: boolean;
};

export type SearchRestaurantsParams = {
  query?: string;
  cuisine?: string;
  veg_only?: boolean;
  max_price?: number;
  min_rating?: number;
  max_eta_minutes?: number;
  min_spice_level?: number;
  exclude_allergens?: string[];
  limit?: number;
};

export async function searchRestaurants(
  db: Database,
  authUser: AuthUser,
  params: SearchRestaurantsParams,
): Promise<{ results: Array<RestaurantDto & { dishes: DishDto[] }> }> {
  const limit = Math.min(Math.max(params.limit ?? 5, 1), 20);
  const queryText = params.query?.trim();
  const queryLower = queryText?.toLowerCase();
  const queryTokens = queryLower ? queryLower.split(/\s+/).filter(Boolean) : [];
  const matchesTokens = (text: string) => {
    const lower = text.toLowerCase();
    return queryTokens.every((tok) => lower.includes(tok));
  };

  const conditions = [eq(restaurants.city, authUser.profile.city)];
  if (params.cuisine) {
    conditions.push(ilike(restaurants.cuisine, `%${params.cuisine.trim()}%`));
  }
  if (params.min_rating !== undefined) {
    conditions.push(gte(restaurants.rating, params.min_rating));
  }

  const candidateRestaurants = await db
    .select({
      id: restaurants.id,
      name: restaurants.name,
      cuisine: restaurants.cuisine,
      lat: restaurants.lat,
      lng: restaurants.lng,
      rating: restaurants.rating,
      openHours: restaurants.openHours,
      isOpen: restaurants.isOpen,
      priceBand: restaurants.priceBand,
    })
    .from(restaurants)
    .where(and(...conditions))
    .orderBy(desc(restaurants.rating));

  const visibleRestaurants = candidateRestaurants.filter((r) => {
    const openNow = isRestaurantAcceptingOrders(r);
    if (openNow) return true;
    if (queryTokens.length > 0 && matchesTokens(r.name)) {
      return true;
    }
    return false;
  });

  if (visibleRestaurants.length === 0) {
    return { results: [] };
  }

  const restaurantIds = visibleRestaurants.map((r) => r.id);
  const allDishes = await db
    .select()
    .from(dishes)
    .where(inArray(dishes.restaurantId, restaurantIds))
    .orderBy(desc(dishes.rating));

  const cartExtraAllergens = await getCartExtraAllergens(db, authUser.userId);
  const extraAllergens = Array.from(
    new Set([...cartExtraAllergens, ...(params.exclude_allergens ?? [])]),
  );

  const dishesByRestaurant = new Map<string, (typeof allDishes)[number][]>();
  for (const d of allDishes) {
    const list = dishesByRestaurant.get(d.restaurantId) ?? [];
    list.push(d);
    dishesByRestaurant.set(d.restaurantId, list);
  }

  const results: Array<RestaurantDto & { dishes: DishDto[] }> = [];

  for (const r of visibleRestaurants) {
    const openNow = isRestaurantAcceptingOrders(r);
    const nameMatchesQuery =
      queryTokens.length > 0
        ? matchesTokens(r.name) || matchesTokens(r.cuisine)
        : false;

    const rDishes = dishesByRestaurant.get(r.id) ?? [];
    const matchedDishes: DishDto[] = [];

    for (const d of rDishes) {
      const safety = checkDishSafety({
        diet: authUser.profile.diet,
        profileAllergens: authUser.profile.allergens,
        extraAllergens,
        dish: d,
      });
      if (!safety.allowed) continue;

      if (params.veg_only && d.vegType !== "veg") continue;
      if (params.max_price !== undefined && d.price > params.max_price) continue;
      if (
        params.min_spice_level !== undefined &&
        d.spiceLevel < params.min_spice_level
      ) {
        continue;
      }
      if (queryTokens.length > 0 && !nameMatchesQuery) {
        if (!matchesTokens(d.name)) continue;
      }

      const etaMinutes = calculateEtaMinutes({
        prepMinutes: d.prepMinutes,
        userLat: authUser.profile.lat,
        userLng: authUser.profile.lng,
        restaurantLat: r.lat,
        restaurantLng: r.lng,
      });

      if (
        params.max_eta_minutes !== undefined &&
        etaMinutes > params.max_eta_minutes
      ) {
        continue;
      }

      matchedDishes.push({
        dish_id: d.id,
        name: d.name,
        price: d.price,
        veg_type: d.vegType,
        jain_friendly: d.jainFriendly,
        spice_level: d.spiceLevel,
        allergens: d.allergens,
        rating: d.rating,
        eta_minutes: etaMinutes,
      });

      if (matchedDishes.length >= 5) break;
    }

    if (matchedDishes.length === 0) continue;

    results.push({
      restaurant_id: r.id,
      name: r.name,
      cuisine: r.cuisine,
      rating: r.rating,
      price_band: r.priceBand,
      is_open: openNow,
      dishes: matchedDishes,
    });

    if (results.length >= limit) break;
  }

  return { results };
}

export async function getRestaurantMenu(
  db: Database,
  authUser: AuthUser,
  restaurantId: string,
): Promise<{
  restaurant: RestaurantDto;
  dishes: DishDto[];
  hidden_unsafe_count: number;
}> {
  const rows = await db
    .select({
      id: restaurants.id,
      name: restaurants.name,
      cuisine: restaurants.cuisine,
      lat: restaurants.lat,
      lng: restaurants.lng,
      rating: restaurants.rating,
      openHours: restaurants.openHours,
      isOpen: restaurants.isOpen,
      priceBand: restaurants.priceBand,
    })
    .from(restaurants)
    .where(eq(restaurants.id, restaurantId))
    .limit(1);

  const r = rows[0];
  if (!r) {
    throw new ServiceError(
      "RESTAURANT_NOT_FOUND",
      404,
      `Restaurant ${restaurantId} was not found.`,
      "Search for restaurants in your city first.",
    );
  }

  const cartExtraAllergens = await getCartExtraAllergens(db, authUser.userId);
  const rDishes = await db
    .select()
    .from(dishes)
    .where(eq(dishes.restaurantId, restaurantId))
    .orderBy(desc(dishes.rating));

  let hiddenUnsafeCount = 0;
  const safeDishes: DishDto[] = [];

  for (const d of rDishes) {
    const safety = checkDishSafety({
      diet: authUser.profile.diet,
      profileAllergens: authUser.profile.allergens,
      extraAllergens: cartExtraAllergens,
      dish: d,
    });
    if (!safety.allowed) {
      hiddenUnsafeCount += 1;
      continue;
    }

    safeDishes.push({
      dish_id: d.id,
      name: d.name,
      price: d.price,
      veg_type: d.vegType,
      jain_friendly: d.jainFriendly,
      spice_level: d.spiceLevel,
      allergens: d.allergens,
      rating: d.rating,
      eta_minutes: calculateEtaMinutes({
        prepMinutes: d.prepMinutes,
        userLat: authUser.profile.lat,
        userLng: authUser.profile.lng,
        restaurantLat: r.lat,
        restaurantLng: r.lng,
      }),
    });
  }

  return {
    restaurant: {
      restaurant_id: r.id,
      name: r.name,
      cuisine: r.cuisine,
      rating: r.rating,
      price_band: r.priceBand,
      is_open: isRestaurantAcceptingOrders(r),
    },
    dishes: safeDishes,
    hidden_unsafe_count: hiddenUnsafeCount,
  };
}
