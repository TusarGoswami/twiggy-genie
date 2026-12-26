import { Hono } from "hono";
import { desc, eq } from "drizzle-orm";
import { CreateApiTokenSchema, ProfileUpdateSchema } from "@twiggy/shared";
import { generateToken, hashToken } from "../auth/crypto.js";
import { requireWebAuth, type AppEnv } from "../auth/middleware.js";
import { apiTokens, profiles } from "../db/schema.js";
import { getCityCenter } from "../services/cityCenter.js";

export function createProfileRoutes() {
  const app = new Hono<AppEnv>();

  app.use("*", requireWebAuth);

  app.get("/", async (c) => {
    const authUser = c.get("authUser");
    return c.json(authUser);
  });

  app.patch("/", async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = ProfileUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid profile update.",
            details: parsed.error.flatten(),
          },
        },
        400,
      );
    }

    const authUser = c.get("authUser");
    const db = c.get("db");
    const input = parsed.data;

    const updates: Partial<typeof profiles.$inferInsert> = {};
    if (input.diet !== undefined) updates.diet = input.diet;
    if (input.allergens !== undefined) updates.allergens = input.allergens;
    if (input.address !== undefined) updates.address = input.address;
    if (input.defaultBudget !== undefined) {
      updates.defaultBudget = input.defaultBudget;
    }

    if (input.city !== undefined) {
      updates.city = input.city;
      if (input.lat === undefined || input.lng === undefined) {
        const center = await getCityCenter(db, input.city);
        updates.lat = center.lat;
        updates.lng = center.lng;
      }
    }
    if (input.lat !== undefined) updates.lat = input.lat;
    if (input.lng !== undefined) updates.lng = input.lng;

    if (Object.keys(updates).length === 0) {
      return c.json({ profile: authUser.profile });
    }

    const [updated] = await db
      .update(profiles)
      .set(updates)
      .where(eq(profiles.userId, authUser.userId))
      .returning();

    return c.json({
      profile: {
        diet: updated!.diet,
        allergens: updated!.allergens,
        city: updated!.city,
        address: updated!.address,
        lat: updated!.lat,
        lng: updated!.lng,
        defaultBudget: updated!.defaultBudget,
      },
    });
  });

  app.get("/tokens", async (c) => {
    const authUser = c.get("authUser");
    const db = c.get("db");

    const tokens = await db
      .select({
        name: apiTokens.name,
        expiresAt: apiTokens.expiresAt,
        createdAt: apiTokens.createdAt,
      })
      .from(apiTokens)
      .where(eq(apiTokens.userId, authUser.userId))
      .orderBy(desc(apiTokens.createdAt));

    return c.json({ tokens });
  });

  app.post("/tokens", async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = CreateApiTokenSchema.safeParse(body ?? {});
    if (!parsed.success) {
      return c.json(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid token request.",
          },
        },
        400,
      );
    }

    const authUser = c.get("authUser");
    const db = c.get("db");

    const rawToken = generateToken();
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(
      Date.now() + parsed.data.expiresInDays * 24 * 60 * 60 * 1000,
    );

    await db.insert(apiTokens).values({
      tokenHash,
      userId: authUser.userId,
      name: parsed.data.name,
      expiresAt,
    });

    return c.json(
      {
        token: rawToken,
        name: parsed.data.name,
        expiresAt: expiresAt.toISOString(),
      },
      201,
    );
  });

  return app;
}
