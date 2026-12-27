import { and, eq } from "drizzle-orm";
import { checkDishSafety } from "@twiggy/shared";
import type { AuthUser } from "../auth/middleware.js";
import type { Database } from "../db/index.js";
import { cartItems, carts, dishes, restaurants } from "../db/schema.js";
import { isRestaurantAcceptingOrders } from "./eta.js";
import { ServiceError } from "./errors.js";

export type CartItemDto = {
  dish_id: string;
  name: string;
  quantity: number;
  unit_price: number;
};

export type CartDto = {
  restaurant_id: string | null;
  restaurant_name?: string | null;
  items: CartItemDto[];
  total: number;
};

export async function viewCart(
  db: Database,
  userId: string,
): Promise<CartDto> {
  const cartRows = await db
    .select()
    .from(carts)
    .where(eq(carts.userId, userId))
    .limit(1);

  const cart = cartRows[0];
  if (!cart || !cart.restaurantId) {
    return { restaurant_id: null, items: [], total: 0 };
  }

  const rows = await db
    .select({
      dishId: cartItems.dishId,
      quantity: cartItems.quantity,
      name: dishes.name,
      price: dishes.price,
    })
    .from(cartItems)
    .innerJoin(dishes, eq(dishes.id, cartItems.dishId))
    .where(eq(cartItems.userId, userId));

  if (rows.length === 0) {
    return { restaurant_id: null, items: [], total: 0 };
  }

  const items: CartItemDto[] = rows.map((r) => ({
    dish_id: r.dishId,
    name: r.name,
    quantity: r.quantity,
    unit_price: r.price,
  }));

  const total = items.reduce(
    (sum, item) => sum + item.unit_price * item.quantity,
    0,
  );

  const [restaurantRow] = await db
    .select({ name: restaurants.name })
    .from(restaurants)
    .where(eq(restaurants.id, cart.restaurantId))
    .limit(1);

  return {
    restaurant_id: cart.restaurantId,
    restaurant_name: restaurantRow?.name ?? null,
    items,
    total,
  };
}

export type AddToCartParams = {
  dish_id: string;
  quantity?: number;
  mode?: "add" | "set";
  replace_cart?: boolean;
  exclude_allergens?: string[];
};

export async function addToCart(
  db: Database,
  authUser: AuthUser,
  params: AddToCartParams,
): Promise<CartDto> {
  const quantity = params.quantity ?? 1;
  const mode = params.mode ?? "add";
  const replaceCart = params.replace_cart ?? false;

  const dishRows = await db
    .select({
      dish: dishes,
      restaurant: restaurants,
    })
    .from(dishes)
    .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
    .where(eq(dishes.id, params.dish_id))
    .limit(1);

  const found = dishRows[0];
  if (!found) {
    throw new ServiceError(
      "DISH_NOT_FOUND",
      404,
      `Dish ${params.dish_id} was not found.`,
      "Search for dishes or view a restaurant menu first.",
    );
  }

  if (!isRestaurantAcceptingOrders(found.restaurant)) {
    throw new ServiceError(
      "RESTAURANT_CLOSED",
      422,
      `${found.restaurant.name} is currently closed and cannot accept orders.`,
      "Choose an open restaurant instead.",
    );
  }

  await db.transaction(async (tx) => {
    let [cart] = await tx
      .select()
      .from(carts)
      .where(eq(carts.userId, authUser.userId))
      .limit(1);

    if (!cart) {
      [cart] = await tx
        .insert(carts)
        .values({
          userId: authUser.userId,
          restaurantId: null,
          extraAllergens: [],
          version: 0,
        })
        .returning();
    }

    const mergedAllergens = Array.from(
      new Set([...(cart!.extraAllergens ?? []), ...(params.exclude_allergens ?? [])]),
    );

    if (
      cart!.restaurantId !== null &&
      cart!.restaurantId !== found.dish.restaurantId
    ) {
      if (!replaceCart) {
        throw new ServiceError(
          "DIFFERENT_RESTAURANT",
          409,
          "Your cart contains items from a different restaurant.",
          "Set replace_cart to true to clear the current cart and switch restaurants.",
        );
      }
      await tx.delete(cartItems).where(eq(cartItems.userId, authUser.userId));
    }

    const existingItemRows = await tx
      .select()
      .from(cartItems)
      .where(
        and(
          eq(cartItems.userId, authUser.userId),
          eq(cartItems.dishId, found.dish.id),
        ),
      )
      .limit(1);

    const currentQty = existingItemRows[0]?.quantity ?? 0;
    const nextQty = mode === "set" ? quantity : currentQty + quantity;

    if (nextQty > 0) {
      const safety = checkDishSafety({
        diet: authUser.profile.diet,
        profileAllergens: authUser.profile.allergens,
        extraAllergens: mergedAllergens,
        dish: found.dish,
      });
      if (!safety.allowed) {
        throw new ServiceError(
          safety.reason,
          422,
          safety.message,
          "Choose a dish that matches your diet and allergen restrictions.",
        );
      }
    }

    if (nextQty > 50) {
      throw new ServiceError(
        "MAX_QUANTITY_EXCEEDED",
        400,
        "Maximum quantity per dish is 50.",
      );
    }

    if (nextQty <= 0) {
      await tx
        .delete(cartItems)
        .where(
          and(
            eq(cartItems.userId, authUser.userId),
            eq(cartItems.dishId, found.dish.id),
          ),
        );
    } else if (existingItemRows.length > 0) {
      await tx
        .update(cartItems)
        .set({ quantity: nextQty })
        .where(
          and(
            eq(cartItems.userId, authUser.userId),
            eq(cartItems.dishId, found.dish.id),
          ),
        );
    } else {
      await tx.insert(cartItems).values({
        userId: authUser.userId,
        dishId: found.dish.id,
        quantity: nextQty,
      });
    }

    if (params.exclude_allergens && params.exclude_allergens.length > 0) {
      const existingWithDishes = await tx
        .select({ dish: dishes })
        .from(cartItems)
        .innerJoin(dishes, eq(dishes.id, cartItems.dishId))
        .where(eq(cartItems.userId, authUser.userId));

      for (const row of existingWithDishes) {
        const itemSafety = checkDishSafety({
          diet: authUser.profile.diet,
          profileAllergens: authUser.profile.allergens,
          extraAllergens: mergedAllergens,
          dish: row.dish,
        });
        if (!itemSafety.allowed) {
          await tx
            .delete(cartItems)
            .where(
              and(
                eq(cartItems.userId, authUser.userId),
                eq(cartItems.dishId, row.dish.id),
              ),
            );
        }
      }
    }

    const remaining = await tx
      .select({ dishId: cartItems.dishId })
      .from(cartItems)
      .where(eq(cartItems.userId, authUser.userId))
      .limit(1);

    const nextRestaurantId =
      remaining.length > 0 ? found.dish.restaurantId : null;

    await tx
      .update(carts)
      .set({
        restaurantId: nextRestaurantId,
        extraAllergens: mergedAllergens,
        version: cart!.version + 1,
      })
      .where(eq(carts.userId, authUser.userId));
  });

  return viewCart(db, authUser.userId);
}
