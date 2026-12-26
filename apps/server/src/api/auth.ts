import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { eq } from "drizzle-orm";
import { LoginInputSchema, SignupInputSchema } from "@twiggy/shared";
import {
  generateToken,
  hashPassword,
  hashToken,
  verifyPassword,
} from "../auth/crypto.js";
import {
  requireWebAuth,
  SESSION_COOKIE_NAME,
  type AppEnv,
} from "../auth/middleware.js";
import { profiles, users, webSessions } from "../db/schema.js";
import { getCityCenter } from "../services/cityCenter.js";

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function setSessionCookie(
  c: Parameters<typeof setCookie>[0],
  rawToken: string,
  expiresAt: Date,
) {
  setCookie(c, SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: "Lax",
    path: "/",
    secure: process.env.NODE_ENV === "production",
    expires: expiresAt,
  });
}

export function createAuthRoutes() {
  const app = new Hono<AppEnv>();

  app.post("/signup", async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = SignupInputSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid signup input.",
            details: parsed.error.flatten(),
          },
        },
        400,
      );
    }

    const db = c.get("db");
    const input = parsed.data;

    const existing = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, input.email))
      .limit(1);

    if (existing.length > 0) {
      return c.json(
        {
          error: {
            code: "EMAIL_IN_USE",
            message: "An account with this email already exists.",
          },
        },
        409,
      );
    }

    const passwordHash = await hashPassword(input.password);
    const coords =
      input.lat !== undefined && input.lng !== undefined
        ? { lat: input.lat, lng: input.lng }
        : await getCityCenter(db, input.city);

    const rawSessionToken = generateToken();
    const tokenHash = hashToken(rawSessionToken);
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

    const created = await db.transaction(async (tx) => {
      const [user] = await tx
        .insert(users)
        .values({
          email: input.email,
          passwordHash,
        })
        .returning({ id: users.id, email: users.email });

      if (!user) throw new Error("Failed to create user");

      const [profile] = await tx
        .insert(profiles)
        .values({
          userId: user.id,
          diet: input.diet,
          allergens: input.allergens,
          city: input.city,
          address: input.address,
          lat: coords.lat,
          lng: coords.lng,
          defaultBudget: input.defaultBudget ?? null,
        })
        .returning();

      await tx.insert(webSessions).values({
        tokenHash,
        userId: user.id,
        expiresAt,
      });

      return { user, profile };
    });

    setSessionCookie(c, rawSessionToken, expiresAt);

    return c.json(
      {
        userId: created.user.id,
        email: created.user.email,
        profile: {
          diet: created.profile!.diet,
          allergens: created.profile!.allergens,
          city: created.profile!.city,
          address: created.profile!.address,
          lat: created.profile!.lat,
          lng: created.profile!.lng,
          defaultBudget: created.profile!.defaultBudget,
        },
      },
      201,
    );
  });

  app.post("/login", async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = LoginInputSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid login input.",
          },
        },
        400,
      );
    }

    const db = c.get("db");
    const { email, password } = parsed.data;

    const rows = await db
      .select({
        id: users.id,
        email: users.email,
        passwordHash: users.passwordHash,
      })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    const user = rows[0];
    if (!user || !user.passwordHash) {
      return c.json(
        {
          error: {
            code: "INVALID_CREDENTIALS",
            message: "Invalid email or password.",
          },
        },
        401,
      );
    }

    const valid = await verifyPassword(user.passwordHash, password);
    if (!valid) {
      return c.json(
        {
          error: {
            code: "INVALID_CREDENTIALS",
            message: "Invalid email or password.",
          },
        },
        401,
      );
    }

    const rawSessionToken = generateToken();
    const tokenHash = hashToken(rawSessionToken);
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

    await db.insert(webSessions).values({
      tokenHash,
      userId: user.id,
      expiresAt,
    });

    const profileRows = await db
      .select()
      .from(profiles)
      .where(eq(profiles.userId, user.id))
      .limit(1);
    const profile = profileRows[0];

    setSessionCookie(c, rawSessionToken, expiresAt);

    return c.json({
      userId: user.id,
      email: user.email,
      profile: profile
        ? {
            diet: profile.diet,
            allergens: profile.allergens,
            city: profile.city,
            address: profile.address,
            lat: profile.lat,
            lng: profile.lng,
            defaultBudget: profile.defaultBudget,
          }
        : null,
    });
  });

  app.post("/logout", async (c) => {
    const rawToken = getCookie(c, SESSION_COOKIE_NAME);
    if (rawToken) {
      const db = c.get("db");
      await db
        .delete(webSessions)
        .where(eq(webSessions.tokenHash, hashToken(rawToken)));
    }
    deleteCookie(c, SESSION_COOKIE_NAME, { path: "/" });
    return c.json({ ok: true });
  });

  app.get("/me", requireWebAuth, async (c) => {
    const authUser = c.get("authUser");
    return c.json(authUser);
  });

  return app;
}
