import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import {
  generateToken,
  hashPassword,
  hashToken,
  verifyPassword,
} from "../src/auth/crypto.js";
import { createRateLimiter } from "../src/auth/rateLimit.js";

describe("auth crypto", () => {
  it("hashes passwords with argon2id and verifies them", async () => {
    const hash = await hashPassword("correct-horse-battery-staple");
    expect(hash.startsWith("$argon2id$")).toBe(true);
    expect(await verifyPassword(hash, "correct-horse-battery-staple")).toBe(
      true,
    );
    expect(await verifyPassword(hash, "wrong-password")).toBe(false);
  });

  it("generates unique tokens and deterministic SHA-256 hashes", () => {
    const t1 = generateToken();
    const t2 = generateToken();
    expect(t1).not.toBe(t2);
    expect(t1.length).toBeGreaterThanOrEqual(32);

    const h1 = hashToken(t1);
    const h2 = hashToken(t1);
    expect(h1).toBe(h2);
    expect(h1).toMatch(/^[a-f0-9]{64}$/);
  });
});

describe("rate limiter", () => {
  it("blocks requests exceeding maxRequests within the window", async () => {
    const app = new Hono();
    app.use(
      "/limited",
      createRateLimiter({ maxRequests: 2, windowMs: 60_000 }),
    );
    app.post("/limited", (c) => c.json({ ok: true }));

    const r1 = await app.request("/limited", { method: "POST" });
    const r2 = await app.request("/limited", { method: "POST" });
    const r3 = await app.request("/limited", { method: "POST" });

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r3.status).toBe(429);
    expect(r3.headers.get("retry-after")).toBeTruthy();
  });

  it("allows at least 60 requests per minute by default when configured", async () => {
    const app = new Hono();
    const max = Number(process.env.EVAL_RATE_LIMIT_MAX ?? 120);
    app.use("/eval", createRateLimiter({ maxRequests: max, windowMs: 60_000 }));
    app.post("/eval", (c) => c.json({ ok: true }));

    for (let i = 0; i < 60; i++) {
      const res = await app.request("/eval", { method: "POST" });
      expect(res.status).toBe(200);
    }
  });
});
