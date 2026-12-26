import "../env.js";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { createDb, type Database } from "./index.js";
import { dishes, restaurants } from "./schema.js";

type RawRestaurant = {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
};

type RawDish = {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
};

function getDatasetDir(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  return resolve(here, "../../../../docs/dataset");
}

export async function seedDatabase(db: Database): Promise<{
  restaurantsCount: number;
  dishesCount: number;
}> {
  const datasetDir = getDatasetDir();
  const rawRestaurants: RawRestaurant[] = JSON.parse(
    readFileSync(resolve(datasetDir, "restaurants.json"), "utf8"),
  );
  const rawDishes: RawDish[] = JSON.parse(
    readFileSync(resolve(datasetDir, "dishes.json"), "utf8"),
  );

  await db.transaction(async (tx) => {
    if (rawRestaurants.length > 0) {
      await tx
        .insert(restaurants)
        .values(
          rawRestaurants.map((r) => ({
            id: r.id,
            name: r.name,
            city: r.city,
            cuisine: r.cuisine,
            description: r.description,
            lat: r.lat,
            lng: r.lng,
            rating: r.rating,
            openHours: r.open_hours,
            isOpen: r.is_open,
            priceBand: r.price_band,
          })),
        )
        .onConflictDoUpdate({
          target: restaurants.id,
          set: {
            name: sql`excluded.name`,
            city: sql`excluded.city`,
            cuisine: sql`excluded.cuisine`,
            description: sql`excluded.description`,
            lat: sql`excluded.lat`,
            lng: sql`excluded.lng`,
            rating: sql`excluded.rating`,
            openHours: sql`excluded.open_hours`,
            isOpen: sql`excluded.is_open`,
            priceBand: sql`excluded.price_band`,
          },
        });
    }

    const batchSize = 500;
    for (let i = 0; i < rawDishes.length; i += batchSize) {
      const batch = rawDishes.slice(i, i + batchSize);
      await tx
        .insert(dishes)
        .values(
          batch.map((d) => ({
            id: d.id,
            restaurantId: d.restaurant_id,
            name: d.name,
            vegType: d.veg_type,
            jainFriendly: d.jain_friendly,
            spiceLevel: d.spice_level,
            allergens: d.allergens,
            price: d.price,
            prepMinutes: d.prep_minutes,
            rating: d.rating,
          })),
        )
        .onConflictDoUpdate({
          target: dishes.id,
          set: {
            restaurantId: sql`excluded.restaurant_id`,
            name: sql`excluded.name`,
            vegType: sql`excluded.veg_type`,
            jainFriendly: sql`excluded.jain_friendly`,
            spiceLevel: sql`excluded.spice_level`,
            allergens: sql`excluded.allergens`,
            price: sql`excluded.price`,
            prepMinutes: sql`excluded.prep_minutes`,
            rating: sql`excluded.rating`,
          },
        });
    }
  });

  return {
    restaurantsCount: rawRestaurants.length,
    dishesCount: rawDishes.length,
  };
}

const isMain =
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const url =
    process.env.DB_TARGET === "test"
      ? process.env.TEST_DATABASE_URL
      : process.env.DATABASE_URL;
  if (!url) {
    console.error("Target database URL is required to run seed.");
    process.exit(1);
  }
  const db = createDb(url);
  seedDatabase(db)
    .then(async (counts) => {
      console.log(
        `Seeded ${counts.restaurantsCount} restaurants and ${counts.dishesCount} dishes.`,
      );
      await db.$pool.end();
    })
    .catch(async (err) => {
      console.error("Seed failed:", err);
      await db.$pool.end();
      process.exit(1);
    });
}
