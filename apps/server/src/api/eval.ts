import { Hono } from "hono";
import { EvalTokenInputSchema } from "@twiggy/shared";
import { generateToken, hashToken } from "../auth/crypto.js";
import type { AppEnv } from "../auth/middleware.js";
import { createRateLimiter } from "../auth/rateLimit.js";
import { apiTokens, profiles, users } from "../db/schema.js";
import { getCityCenter } from "../services/cityCenter.js";

const EVAL_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

export function createEvalRoutes(options?: {
  rateLimitMax?: number;
  rateLimitWindowMs?: number;
}) {
  const app = new Hono<AppEnv>();

  const maxRequests =
    options?.rateLimitMax ??
    Number(process.env.EVAL_RATE_LIMIT_MAX ?? 120);
  const windowMs =
    options?.rateLimitWindowMs ??
    Number(process.env.EVAL_RATE_LIMIT_WINDOW_MS ?? 60_000);

  app.use(
    "/token",
    createRateLimiter({
      maxRequests,
      windowMs,
    }),
  );

  app.post("/token", async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = EvalTokenInputSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid eval token payload.",
            details: parsed.error.flatten(),
          },
        },
        400,
      );
    }

    const db = c.get("db");
    const input = parsed.data;
    const center = await getCityCenter(db, input.city);

    const rawToken = generateToken();
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + EVAL_TOKEN_TTL_MS);

    await db.transaction(async (tx) => {
      const [user] = await tx
        .insert(users)
        .values({
          email: null,
          passwordHash: null,
        })
        .returning({ id: users.id });

      if (!user) throw new Error("Failed to create eval user");

      await tx.insert(profiles).values({
        userId: user.id,
        diet: input.diet,
        allergens: input.allergens,
        city: input.city,
        address: `${input.city} City Centre`,
        lat: center.lat,
        lng: center.lng,
        defaultBudget: input.budget ?? null,
      });

      await tx.insert(apiTokens).values({
        tokenHash,
        userId: user.id,
        name: "Eval",
        expiresAt,
      });
    });

    return c.json({ token: rawToken }, 201);
  });

  return app;
}
