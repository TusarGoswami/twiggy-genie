import { and, desc, eq, gt, inArray, isNull, ne } from "drizzle-orm";
import {
  checkDishSafety,
  validateConfirmation,
  validatePreviewBudget,
  type OrderStatus,
} from "@twiggy/shared";
import type { AuthUser } from "../auth/middleware.js";
import type { Database } from "../db/index.js";
import {
  cartItems,
  carts,
  dishes,
  orders,
  previews,
  restaurants,
  type Line,
} from "../db/schema.js";
import { calculateEtaMinutes, isRestaurantAcceptingOrders } from "./eta.js";
import { ServiceError } from "./errors.js";
import type { CartDto } from "./cart.js";

export type PreviewOrderDto = CartDto & {
  confirmation_id: string;
  expires_at: string;
  eta_minutes: number;
  address: string;
  over_default_budget: boolean;
  requires_total_acknowledgement: boolean;
};

export type OrderDto = {
  order_id: string;
  total: number;
  eta_minutes: number;
  status: OrderStatus;
};

export type OrderDetailDto = OrderDto & {
  restaurant_id: string;
  items: Line[];
  address: string;
  placed_at: string;
  updated_at: string;
};

export function getSimulatorStageSeconds(): number {
  const raw = Number(process.env.SIMULATOR_STAGE_SECONDS ?? 30);
  return Number.isFinite(raw) && raw > 0 ? raw : 30;
}

export function computeSimulatedStatus(
  currentStatus: OrderStatus,
  placedAt: Date,
  now: Date = new Date(),
  stageSeconds: number = getSimulatorStageSeconds(),
): OrderStatus {
  if (currentStatus === "CANCELLED" || currentStatus === "DELIVERED") {
    return currentStatus;
  }

  const elapsedSec = Math.max(0, (now.getTime() - placedAt.getTime()) / 1000);
  if (elapsedSec < stageSeconds) return "PLACED";
  if (elapsedSec < 2 * stageSeconds) return "ACCEPTED";
  if (elapsedSec < 3 * stageSeconds) return "PREPARING";
  if (elapsedSec < 4 * stageSeconds) return "OUT_FOR_DELIVERY";
  return "DELIVERED";
}

async function computeOrderEtaMinutes(
  db: Database,
  authUser: AuthUser,
  restaurantId: string,
  items: Line[],
): Promise<number> {
  const [restaurant] = await db
    .select({ lat: restaurants.lat, lng: restaurants.lng })
    .from(restaurants)
    .where(eq(restaurants.id, restaurantId))
    .limit(1);

  if (!restaurant) return 30;

  const dishIds = items.map((i) => i.dishId);
  const dishRows =
    dishIds.length > 0
      ? await db
          .select({ prepMinutes: dishes.prepMinutes })
          .from(dishes)
          .where(inArray(dishes.id, dishIds))
      : [];

  const maxPrep =
    dishRows.length > 0
      ? Math.max(...dishRows.map((d) => d.prepMinutes))
      : 15;

  return calculateEtaMinutes({
    prepMinutes: maxPrep,
    userLat: authUser.profile.lat,
    userLng: authUser.profile.lng,
    restaurantLat: restaurant.lat,
    restaurantLng: restaurant.lng,
  });
}

export async function previewOrder(
  db: Database,
  authUser: AuthUser,
  params: { max_total?: number },
): Promise<PreviewOrderDto> {
  const [cart] = await db
    .select()
    .from(carts)
    .where(eq(carts.userId, authUser.userId))
    .limit(1);

  if (!cart || !cart.restaurantId) {
    throw new ServiceError(
      "EMPTY_CART",
      400,
      "Your cart is empty.",
      "Add at least one dish before previewing your order.",
    );
  }

  const [restaurant] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, cart.restaurantId))
    .limit(1);

  if (!restaurant || !isRestaurantAcceptingOrders(restaurant)) {
    throw new ServiceError(
      "RESTAURANT_CLOSED",
      422,
      "The restaurant in your cart is currently closed.",
      "Clear your cart and choose an open restaurant.",
    );
  }

  const rows = await db
    .select({
      dishId: cartItems.dishId,
      quantity: cartItems.quantity,
      name: dishes.name,
      price: dishes.price,
      prepMinutes: dishes.prepMinutes,
      vegType: dishes.vegType,
      jainFriendly: dishes.jainFriendly,
      allergens: dishes.allergens,
    })
    .from(cartItems)
    .innerJoin(dishes, eq(dishes.id, cartItems.dishId))
    .where(eq(cartItems.userId, authUser.userId));

  if (rows.length === 0) {
    throw new ServiceError(
      "EMPTY_CART",
      400,
      "Your cart is empty.",
      "Add at least one dish before previewing your order.",
    );
  }

  for (const r of rows) {
    const safety = checkDishSafety({
      diet: authUser.profile.diet,
      profileAllergens: authUser.profile.allergens,
      extraAllergens: cart.extraAllergens ?? [],
      dish: r,
    });
    if (!safety.allowed) {
      throw new ServiceError(
        safety.reason,
        422,
        safety.message,
        "Remove the unsafe item from your cart before previewing.",
      );
    }
  }

  const lines: Line[] = rows.map((r) => ({
    dishId: r.dishId,
    name: r.name,
    quantity: r.quantity,
    unitPrice: r.price,
  }));

  const total = lines.reduce((sum, l) => sum + l.unitPrice * l.quantity, 0);

  const budgetCheck = validatePreviewBudget({
    total,
    maxTotal: params.max_total,
  });
  if (!budgetCheck.ok) {
    throw new ServiceError(
      "BUDGET_EXCEEDED",
      422,
      budgetCheck.message,
      "Remove or swap items to fit within your budget.",
    );
  }

  const maxPrep = Math.max(...rows.map((r) => r.prepMinutes));
  const etaMinutes = calculateEtaMinutes({
    prepMinutes: maxPrep,
    userLat: authUser.profile.lat,
    userLng: authUser.profile.lng,
    restaurantLat: restaurant.lat,
    restaurantLng: restaurant.lng,
  });

  const expiresAt = new Date(Date.now() + 5 * 60 * 1000);
  const [preview] = await db
    .insert(previews)
    .values({
      userId: authUser.userId,
      cartVersion: cart.version,
      items: lines,
      total,
      expiresAt,
    })
    .returning();

  const overDefaultBudget =
    authUser.profile.defaultBudget != null
      ? total > authUser.profile.defaultBudget
      : false;

  return {
    restaurant_id: cart.restaurantId,
    items: lines.map((l) => ({
      dish_id: l.dishId,
      name: l.name,
      quantity: l.quantity,
      unit_price: l.unitPrice,
    })),
    total,
    confirmation_id: preview!.id,
    expires_at: expiresAt.toISOString(),
    eta_minutes: etaMinutes,
    address: authUser.profile.address,
    over_default_budget: overDefaultBudget,
    requires_total_acknowledgement: total > 2000,
  };
}

export async function placeOrder(
  db: Database,
  authUser: AuthUser,
  params: { confirmation_id: string; acknowledged_total?: number },
): Promise<OrderDto> {
  const now = new Date();

  const result = await db.transaction(async (tx) => {
    const [preview] = await tx
      .select()
      .from(previews)
      .where(
        and(
          eq(previews.id, params.confirmation_id),
          eq(previews.userId, authUser.userId),
        ),
      )
      .limit(1);

    const [cart] = await tx
      .select()
      .from(carts)
      .where(eq(carts.userId, authUser.userId))
      .limit(1);

    const confirmationCheck = validateConfirmation({
      preview: preview ?? null,
      userId: authUser.userId,
      cartVersion: cart?.version ?? -1,
      now,
      acknowledgedTotal: params.acknowledged_total,
    });

    if (!confirmationCheck.ok) {
      const statusMap = {
        CONFIRMATION_NOT_FOUND: 404,
        CONFIRMATION_ALREADY_USED: 409,
        CONFIRMATION_EXPIRED: 422,
        CART_CHANGED: 409,
        TOTAL_ACKNOWLEDGEMENT_REQUIRED: 422,
      } as const;
      throw new ServiceError(
        confirmationCheck.code,
        statusMap[confirmationCheck.code],
        confirmationCheck.message,
      );
    }

    if (!cart || !cart.restaurantId) {
      throw new ServiceError(
        "EMPTY_CART",
        400,
        "Your cart is empty.",
      );
    }

    const [restaurant] = await tx
      .select()
      .from(restaurants)
      .where(eq(restaurants.id, cart.restaurantId))
      .limit(1);

    if (!restaurant || !isRestaurantAcceptingOrders(restaurant, now)) {
      throw new ServiceError(
        "RESTAURANT_CLOSED",
        422,
        "The restaurant is currently closed and cannot accept orders.",
      );
    }

    const cartDishRows = await tx
      .select({ dish: dishes })
      .from(cartItems)
      .innerJoin(dishes, eq(dishes.id, cartItems.dishId))
      .where(eq(cartItems.userId, authUser.userId));

    for (const row of cartDishRows) {
      const safety = checkDishSafety({
        diet: authUser.profile.diet,
        profileAllergens: authUser.profile.allergens,
        extraAllergens: cart.extraAllergens ?? [],
        dish: row.dish,
      });
      if (!safety.allowed) {
        throw new ServiceError(
          safety.reason,
          422,
          safety.message,
          "Remove the unsafe item from your cart.",
        );
      }
    }

    const [claimed] = await tx
      .update(previews)
      .set({ usedAt: now })
      .where(
        and(
          eq(previews.id, preview!.id),
          eq(previews.userId, authUser.userId),
          isNull(previews.usedAt),
        ),
      )
      .returning({ id: previews.id });

    if (!claimed) {
      throw new ServiceError(
        "CONFIRMATION_ALREADY_USED",
        409,
        "This confirmation ID has already been used.",
      );
    }

    const [order] = await tx
      .insert(orders)
      .values({
        userId: authUser.userId,
        restaurantId: cart.restaurantId,
        previewId: preview!.id,
        items: preview!.items,
        total: preview!.total,
        address: authUser.profile.address,
        status: "PLACED",
        placedAt: now,
        updatedAt: now,
      })
      .returning();

    await tx.delete(cartItems).where(eq(cartItems.userId, authUser.userId));
    await tx
      .update(carts)
      .set({
        restaurantId: null,
        extraAllergens: [],
        version: cart.version + 1,
      })
      .where(eq(carts.userId, authUser.userId));

    return order!;
  });

  const etaMinutes = await computeOrderEtaMinutes(
    db,
    authUser,
    result.restaurantId,
    result.items,
  );

  return {
    order_id: result.id,
    total: result.total,
    eta_minutes: etaMinutes,
    status: result.status,
  };
}

export async function trackOrder(
  db: Database,
  authUser: AuthUser,
  orderId: string,
  now: Date = new Date(),
): Promise<OrderDetailDto> {
  const [order] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.userId, authUser.userId)))
    .limit(1);

  if (!order) {
    throw new ServiceError(
      "ORDER_NOT_FOUND",
      404,
      `Order ${orderId} was not found.`,
    );
  }

  const nextStatus = computeSimulatedStatus(order.status, order.placedAt, now);
  if (nextStatus !== order.status && order.status !== "CANCELLED") {
    await db
      .update(orders)
      .set({ status: nextStatus, updatedAt: now })
      .where(and(eq(orders.id, order.id), ne(orders.status, "CANCELLED")));
  }

  const etaMinutes = await computeOrderEtaMinutes(
    db,
    authUser,
    order.restaurantId,
    order.items,
  );

  return {
    order_id: order.id,
    restaurant_id: order.restaurantId,
    items: order.items,
    total: order.total,
    eta_minutes: etaMinutes,
    status: nextStatus,
    address: order.address,
    placed_at: order.placedAt.toISOString(),
    updated_at:
      nextStatus !== order.status
        ? now.toISOString()
        : order.updatedAt.toISOString(),
  };
}

export async function listOrders(
  db: Database,
  authUser: AuthUser,
  now: Date = new Date(),
): Promise<OrderDetailDto[]> {
  const rows = await db
    .select()
    .from(orders)
    .where(eq(orders.userId, authUser.userId))
    .orderBy(desc(orders.placedAt));

  const results: OrderDetailDto[] = [];
  for (const order of rows) {
    const nextStatus = computeSimulatedStatus(
      order.status,
      order.placedAt,
      now,
    );
    if (nextStatus !== order.status && order.status !== "CANCELLED") {
      await db
        .update(orders)
        .set({ status: nextStatus, updatedAt: now })
        .where(and(eq(orders.id, order.id), ne(orders.status, "CANCELLED")));
    }

    const etaMinutes = await computeOrderEtaMinutes(
      db,
      authUser,
      order.restaurantId,
      order.items,
    );

    results.push({
      order_id: order.id,
      restaurant_id: order.restaurantId,
      items: order.items,
      total: order.total,
      eta_minutes: etaMinutes,
      status: nextStatus,
      address: order.address,
      placed_at: order.placedAt.toISOString(),
      updated_at:
        nextStatus !== order.status
          ? now.toISOString()
          : order.updatedAt.toISOString(),
    });
  }

  return results;
}

export async function cancelOrder(
  db: Database,
  authUser: AuthUser,
  orderId: string,
  now: Date = new Date(),
): Promise<OrderDto> {
  const stageSeconds = getSimulatorStageSeconds();

  const [existing] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.userId, authUser.userId)))
    .limit(1);

  if (!existing) {
    throw new ServiceError(
      "ORDER_NOT_FOUND",
      404,
      `Order ${orderId} was not found.`,
    );
  }

  if (existing.status === "CANCELLED") {
    throw new ServiceError(
      "ALREADY_CANCELLED",
      409,
      "This order is already cancelled.",
    );
  }

  const simulated = computeSimulatedStatus(
    existing.status,
    existing.placedAt,
    now,
    stageSeconds,
  );
  if (simulated !== "PLACED" && simulated !== "ACCEPTED") {
    if (simulated !== existing.status) {
      await db
        .update(orders)
        .set({ status: simulated, updatedAt: now })
        .where(and(eq(orders.id, existing.id), ne(orders.status, "CANCELLED")));
    }
    throw new ServiceError(
      "CANNOT_CANCEL",
      409,
      `Order cannot be cancelled because it is already ${simulated}.`,
    );
  }

  // Atomic check: placedAt must still be within the PLACED/ACCEPTED window (< 2 * stageSeconds)
  const cancelCutoff = new Date(now.getTime() - 2 * stageSeconds * 1000);

  const [cancelled] = await db
    .update(orders)
    .set({ status: "CANCELLED", updatedAt: now })
    .where(
      and(
        eq(orders.id, orderId),
        eq(orders.userId, authUser.userId),
        inArray(orders.status, ["PLACED", "ACCEPTED"]),
        gt(orders.placedAt, cancelCutoff),
      ),
    )
    .returning();

  if (!cancelled) {
    const [latest] = await db
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.userId, authUser.userId)))
      .limit(1);

    const latestStatus = latest
      ? computeSimulatedStatus(latest.status, latest.placedAt, now, stageSeconds)
      : "PREPARING";
    throw new ServiceError(
      "CANNOT_CANCEL",
      409,
      `Order cannot be cancelled because it is already ${latestStatus}.`,
    );
  }

  const etaMinutes = await computeOrderEtaMinutes(
    db,
    authUser,
    cancelled.restaurantId,
    cancelled.items,
  );

  return {
    order_id: cancelled.id,
    total: cancelled.total,
    eta_minutes: etaMinutes,
    status: "CANCELLED",
  };
}
