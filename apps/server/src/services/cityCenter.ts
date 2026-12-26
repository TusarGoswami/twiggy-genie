import { eq, sql } from "drizzle-orm";
import type { Database } from "../db/index.js";
import { restaurants } from "../db/schema.js";

const FALLBACK_CITY_CENTERS: Record<string, { lat: number; lng: number }> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Mumbai: { lat: 19.076, lng: 72.8777 },
  Delhi: { lat: 28.6139, lng: 77.209 },
  Hyderabad: { lat: 17.385, lng: 78.4867 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
  Pune: { lat: 18.5204, lng: 73.8567 },
};

export async function getCityCenter(
  db: Database,
  city: string,
): Promise<{ lat: number; lng: number }> {
  const rows = await db
    .select({
      avgLat: sql<number | null>`avg(${restaurants.lat})`,
      avgLng: sql<number | null>`avg(${restaurants.lng})`,
    })
    .from(restaurants)
    .where(eq(restaurants.city, city));

  const row = rows[0];
  if (row?.avgLat != null && row?.avgLng != null) {
    return {
      lat: Number(row.avgLat),
      lng: Number(row.avgLng),
    };
  }

  return FALLBACK_CITY_CENTERS[city] ?? { lat: 12.9716, lng: 77.5946 };
}
