import "../src/env.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { createDb, type Database } from "../src/db/index.js";
import { seedDatabase } from "../src/db/seed.js";
import { dishes, profiles, restaurants, users } from "../src/db/schema.js";
import { createApp } from "../src/app.js";
import { hashToken } from "../src/auth/crypto.js";

describe("Phase 1 DB integration", () => {
  let db: Database;
  let app: ReturnType<typeof createApp>;

  beforeAll(async () => {
    const testDbUrl = process.env.TEST_DATABASE_URL;
    if (!testDbUrl) {
      throw new Error("TEST_DATABASE_URL is required for Phase 1 DB tests.");
    }
    db = createDb(testDbUrl);
    app = createApp({ db, evalRateLimitMax: 3, evalRateLimitWindowMs: 60_000 });
    await seedDatabase(db);
  });

  afterAll(async () => {
    await db.$pool.end();
  });

  it("seeds 120 restaurants and 3000 dishes with original IDs", async () => {
    const [rCount] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(restaurants);
    const [dCount] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(dishes);

    expect(rCount?.count).toBe(120);
    expect(dCount?.count).toBe(3000);

    const [r1] = await db
      .select({ id: restaurants.id })
      .from(restaurants)
      .where(eq(restaurants.id, "R001"));
    const [d1] = await db
      .select({ id: dishes.id })
      .from(dishes)
      .where(eq(dishes.id, "D0001"));
    expect(r1?.id).toBe("R001");
    expect(d1?.id).toBe("D0001");
  });

  it("supports signup, login, profile isolation, logout, and API tokens", async () => {
    const emailA = `user-a-${Date.now()}@example.com`;
    const emailB = `user-b-${Date.now()}@example.com`;

    const signupA = await app.request("/api/auth/signup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: emailA,
        password: "password1234",
        diet: "veg",
        allergens: ["peanut"],
        city: "Bengaluru",
        address: "Indiranagar, Bengaluru",
        defaultBudget: 400,
      }),
    });
    expect(signupA.status).toBe(201);
    const cookieA = signupA.headers.get("set-cookie")!.split(";")[0]!;

    const dupSignup = await app.request("/api/auth/signup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: emailA,
        password: "password1234",
        diet: "veg",
        allergens: [],
        city: "Bengaluru",
        address: "Indiranagar, Bengaluru",
      }),
    });
    expect(dupSignup.status).toBe(409);

    const signupB = await app.request("/api/auth/signup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: emailB,
        password: "password1234",
        diet: "nonveg",
        allergens: [],
        city: "Mumbai",
        address: "Colaba, Mumbai",
      }),
    });
    expect(signupB.status).toBe(201);
    const cookieB = signupB.headers.get("set-cookie")!.split(";")[0]!;

    const meA = await app.request("/api/auth/me", {
      headers: { cookie: cookieA },
    });
    expect(meA.status).toBe(200);
    const meAData = await meA.json();
    expect(meAData.email).toBe(emailA);
    expect(meAData.profile.diet).toBe("veg");

    const patchB = await app.request("/api/profile", {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        cookie: cookieB,
      },
      body: JSON.stringify({ diet: "jain", defaultBudget: 600 }),
    });
    expect(patchB.status).toBe(200);

    // User A's profile remains untouched
    const profileA = await app.request("/api/profile", {
      headers: { cookie: cookieA },
    });
    const profileAData = await profileA.json();
    expect(profileAData.profile.diet).toBe("veg");
    expect(profileAData.profile.defaultBudget).toBe(400);

    // Create API token for User A
    const tokenRes = await app.request("/api/profile/tokens", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: cookieA,
      },
      body: JSON.stringify({ name: "Cursor" }),
    });
    expect(tokenRes.status).toBe(201);
    const tokenData = await tokenRes.json();
    expect(tokenData.token).toBeTruthy();

    // Logout A invalidates cookieA
    const logoutA = await app.request("/api/auth/logout", {
      method: "POST",
      headers: { cookie: cookieA },
    });
    expect(logoutA.status).toBe(200);

    const meAfterLogout = await app.request("/api/auth/me", {
      headers: { cookie: cookieA },
    });
    expect(meAfterLogout.status).toBe(401);

    // Login A works again
    const loginA = await app.request("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: emailA, password: "password1234" }),
    });
    expect(loginA.status).toBe(200);

    // Cleanup test users
    await db.delete(users).where(eq(users.email, emailA));
    await db.delete(users).where(eq(users.email, emailB));
  });

  it("creates eval user with city restaurant centroid and enforces rate limit", async () => {
    const res1 = await app.request("/api/eval/token", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        diet: "jain",
        allergens: ["peanut"],
        city: "Pune",
        budget: 500,
      }),
    });
    expect(res1.status).toBe(201);
    const { token } = await res1.json();
    expect(typeof token).toBe("string");

    // Verify stored token hash & profile city center
    const [avgCoords] = await db
      .select({
        avgLat: sql<number>`avg(${restaurants.lat})`,
        avgLng: sql<number>`avg(${restaurants.lng})`,
      })
      .from(restaurants)
      .where(eq(restaurants.city, "Pune"));

    const tokenHash = hashToken(token);
    const [createdProfile] = await db
      .select({
        userId: profiles.userId,
        diet: profiles.diet,
        allergens: profiles.allergens,
        city: profiles.city,
        address: profiles.address,
        lat: profiles.lat,
        lng: profiles.lng,
        defaultBudget: profiles.defaultBudget,
      })
      .from(profiles)
      .where(
        sql`${profiles.userId} = (SELECT user_id FROM api_tokens WHERE token_hash = ${tokenHash})`,
      );

    expect(createdProfile?.diet).toBe("jain");
    expect(createdProfile?.allergens).toEqual(["peanut"]);
    expect(createdProfile?.city).toBe("Pune");
    expect(createdProfile?.address).toBe("Pune City Centre");
    expect(createdProfile?.defaultBudget).toBe(500);
    expect(createdProfile?.lat).toBeCloseTo(Number(avgCoords?.avgLat), 5);
    expect(createdProfile?.lng).toBeCloseTo(Number(avgCoords?.avgLng), 5);

    // Exhaust rate limit (max 3)
    const res2 = await app.request("/api/eval/token", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ diet: "veg", allergens: [], city: "Delhi" }),
    });
    const res3 = await app.request("/api/eval/token", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ diet: "veg", allergens: [], city: "Delhi" }),
    });
    const res4 = await app.request("/api/eval/token", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ diet: "veg", allergens: [], city: "Delhi" }),
    });
    expect(res2.status).toBe(201);
    expect(res3.status).toBe(201);
    expect(res4.status).toBe(429);

    if (createdProfile?.userId) {
      await db.delete(users).where(eq(users.id, createdProfile.userId));
    }
  });
});
