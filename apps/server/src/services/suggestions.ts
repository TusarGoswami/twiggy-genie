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

  return safe.sort((a, b) => b.order_count - a.order_count).slice(0, 5);
}

export type ContextSuggestions = {
  timeOfDay: "morning" | "afternoon" | "evening" | "late_night";
  weatherLabel: string | null;
  temperatureC: number | null;
  prompts: Array<{ label: string; prompt: string }>;
};

function mapWmoWeather(code: number): string {
  if (code >= 51 && code <= 67) return "Rainy";
  if (code >= 80 && code <= 82) return "Showers";
  if (code >= 95) return "Stormy";
  if (code === 0 || code === 1) return "Clear";
  if (code === 2 || code === 3) return "Cloudy";
  if (code >= 45 && code <= 48) return "Misty";
  return "Mild";
}

export async function getContextSuggestions(
  authUser: AuthUser,
): Promise<ContextSuggestions> {
  const now = new Date();
  const istMinutes = (now.getUTCHours() * 60 + now.getUTCMinutes() + 330) % 1440;
  const hour = Math.floor(istMinutes / 60);
  const timeOfDay: ContextSuggestions["timeOfDay"] =
    hour >= 5 && hour < 12
      ? "morning"
      : hour >= 12 && hour < 17
        ? "afternoon"
        : hour >= 17 && hour < 22
          ? "evening"
          : "late_night";

  let weatherLabel: string | null = null;
  let temperatureC: number | null = null;
  try {
    const res = await fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${authUser.profile.lat}&longitude=${authUser.profile.lng}&current=temperature_2m,weather_code`,
      { signal: AbortSignal.timeout(1500) },
    );
    if (res.ok) {
      const data = (await res.json()) as {
        current?: { temperature_2m?: number; weather_code?: number };
      };
      if (typeof data.current?.temperature_2m === "number") {
        temperatureC = Math.round(data.current.temperature_2m);
      }
      if (typeof data.current?.weather_code === "number") {
        weatherLabel = mapWmoWeather(data.current.weather_code);
      }
    }
  } catch {
    // Graceful fallback to time-of-day suggestions when offline
  }

  const isRainy = weatherLabel === "Rainy" || weatherLabel === "Showers" || weatherLabel === "Stormy";
  const isHot = (temperatureC ?? 0) >= 32;

  const prompts: Array<{ label: string; prompt: string }> = [];
  if (isRainy) {
    prompts.push({
      label: `${weatherLabel} craving · Hot snacks`,
      prompt: "Order something warm and crispy for rainy weather under 300",
    });
  } else if (isHot && timeOfDay === "afternoon") {
    prompts.push({
      label: `${temperatureC}°C Afternoon · Light & cool`,
      prompt: "Order something light and refreshing under 250",
    });
  } else if (timeOfDay === "morning") {
    prompts.push({
      label: "Morning · Breakfast",
      prompt: "Order a South Indian breakfast under 250",
    });
  } else if (timeOfDay === "afternoon") {
    prompts.push({
      label: "Afternoon · Quick lunch",
      prompt: "Order a filling lunch meal under 350",
    });
  } else if (timeOfDay === "evening") {
    prompts.push({
      label: "Evening · Snacks",
      prompt: "Order a spicy evening snack under 250",
    });
  } else {
    prompts.push({
      label: "Late night · Comfort food",
      prompt: "Order comforting biryani or noodles under 400",
    });
  }

  prompts.push({
    label: "Hinglish · Spicy under ₹300",
    prompt: "Kuch spicy mangwa do 300 ke andar jo jaldi aa jaye",
  });

  return { timeOfDay, weatherLabel, temperatureC, prompts };
}
