import { desc, eq, inArray } from "drizzle-orm";
import { checkDishSafety } from "@twiggy/shared";
import type { AuthUser } from "../auth/middleware.js";
import type { Database } from "../db/index.js";
import { carts, dishes, orders, restaurants } from "../db/schema.js";
import { isRestaurantAcceptingOrders } from "./eta.js";

export type UsualSuggestion = {
  dish_id: string;
  dish_name: string;
  restaurant_id: string;
  restaurant_name: string;
  price: number;
  order_count: number;
};

export async function getUsualSuggestions(
  db: Database,
  authUser: AuthUser,
): Promise<UsualSuggestion[]> {
  const pastOrders = await db
    .select({
      restaurantId: orders.restaurantId,
      items: orders.items,
    })
    .from(orders)
    .where(eq(orders.userId, authUser.userId))
    .orderBy(desc(orders.placedAt))
    .limit(20);

  if (pastOrders.length === 0) return [];

  const counts = new Map<string, number>();
  for (const order of pastOrders) {
    for (const item of order.items) {
      counts.set(item.dishId, (counts.get(item.dishId) ?? 0) + item.quantity);
    }
  }

  const dishIds = Array.from(counts.keys());
  if (dishIds.length === 0) return [];

  const [cart] = await db
    .select({ extraAllergens: carts.extraAllergens })
    .from(carts)
    .where(eq(carts.userId, authUser.userId))
    .limit(1);

  const extraAllergens = cart?.extraAllergens ?? [];

  const rows = await db
    .select({
      dish: dishes,
      restaurant: restaurants,
    })
    .from(dishes)
    .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
    .where(inArray(dishes.id, dishIds));

  const safe: UsualSuggestion[] = [];
  for (const row of rows) {
    if (!isRestaurantAcceptingOrders(row.restaurant)) continue;
    const safety = checkDishSafety({
      diet: authUser.profile.diet,
      profileAllergens: authUser.profile.allergens,
      extraAllergens,
      dish: row.dish,
    });
    if (!safety.allowed) continue;

    safe.push({
      dish_id: row.dish.id,
      dish_name: row.dish.name,
      restaurant_id: row.restaurant.id,
      restaurant_name: row.restaurant.name,
      price: row.dish.price,
      order_count: counts.get(row.dish.id) ?? 1,
    });
  }

  safe.sort((a, b) => b.order_count - a.order_count);
  return safe.slice(0, 5);
}
