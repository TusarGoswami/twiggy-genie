import { and, eq, gt } from "drizzle-orm";
import type { Context, MiddlewareHandler } from "hono";
import { getCookie } from "hono/cookie";
import type { Database } from "../db/index.js";
import { apiTokens, profiles, users, webSessions } from "../db/schema.js";
import { hashToken } from "./crypto.js";

export const SESSION_COOKIE_NAME = "twiggy_session";

export type AuthUser = {
  userId: string;
  email: string | null;
  profile: {
    diet: "veg" | "jain" | "eggetarian" | "nonveg";
    allergens: string[];
    city: string;
    address: string;
    lat: number;
    lng: number;
    defaultBudget: number | null;
  };
};

export type AppEnv = {
  Variables: {
    db: Database;
    authUser: AuthUser;
  };
};

async function loadAuthUser(
  db: Database,
  userId: string,
): Promise<AuthUser | null> {
  const rows = await db
    .select({
      userId: users.id,
      email: users.email,
      diet: profiles.diet,
      allergens: profiles.allergens,
      city: profiles.city,
      address: profiles.address,
      lat: profiles.lat,
      lng: profiles.lng,
      defaultBudget: profiles.defaultBudget,
    })
    .from(users)
    .innerJoin(profiles, eq(profiles.userId, users.id))
    .where(eq(users.id, userId))
    .limit(1);

  const row = rows[0];
  if (!row) return null;

  return {
    userId: row.userId,
    email: row.email,
    profile: {
      diet: row.diet,
      allergens: row.allergens,
      city: row.city,
      address: row.address,
      lat: row.lat,
      lng: row.lng,
      defaultBudget: row.defaultBudget,
    },
  };
}

export async function authenticateSessionCookie(
  c: Context<AppEnv>,
): Promise<AuthUser | null> {
  const rawToken = getCookie(c, SESSION_COOKIE_NAME);
  if (!rawToken) return null;

  const db = c.get("db");
  const tokenHash = hashToken(rawToken);
  const now = new Date();

  const sessions = await db
    .select({ userId: webSessions.userId })
    .from(webSessions)
    .where(
      and(
        eq(webSessions.tokenHash, tokenHash),
        gt(webSessions.expiresAt, now),
      ),
    )
    .limit(1);

  const session = sessions[0];
  if (!session) return null;

  return loadAuthUser(db, session.userId);
}

export async function authenticateBearerToken(
  c: Context<AppEnv>,
): Promise<AuthUser | null> {
  const authHeader = c.req.header("authorization");
  if (!authHeader?.startsWith("Bearer ")) return null;

  const rawToken = authHeader.slice("Bearer ".length).trim();
  if (!rawToken) return null;

  const db = c.get("db");
  const tokenHash = hashToken(rawToken);
  const now = new Date();

  const tokens = await db
    .select({ userId: apiTokens.userId })
    .from(apiTokens)
    .where(
      and(eq(apiTokens.tokenHash, tokenHash), gt(apiTokens.expiresAt, now)),
    )
    .limit(1);

  const token = tokens[0];
  if (!token) return null;

  return loadAuthUser(db, token.userId);
}

export const requireWebAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  const authUser = await authenticateSessionCookie(c);
  if (!authUser) {
    return c.json(
      { error: { code: "UNAUTHORIZED", message: "Authentication required." } },
      401,
    );
  }
  c.set("authUser", authUser);
  await next();
};

export const requireBearerAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  const authUser = await authenticateBearerToken(c);
  if (!authUser) {
    return c.json(
      {
        error: {
          code: "UNAUTHORIZED",
          message: "Valid bearer token required.",
        },
      },
      401,
    );
  }
  c.set("authUser", authUser);
  await next();
};

export const requireAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  const authUser =
    (await authenticateBearerToken(c)) ?? (await authenticateSessionCookie(c));
  if (!authUser) {
    return c.json(
      {
        error: {
          code: "UNAUTHORIZED",
          message: "Authentication required.",
        },
      },
      401,
    );
  }
  c.set("authUser", authUser);
  await next();
};
