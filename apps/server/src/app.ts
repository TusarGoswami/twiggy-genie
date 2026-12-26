import { Hono } from "hono";
import type { Database } from "./db/index.js";
import type { AppEnv } from "./auth/middleware.js";
import { createAuthRoutes } from "./api/auth.js";
import { createCommerceRoutes } from "./api/commerce.js";
import { createGenieRoutes } from "./api/genie.js";
import { createMcpRoutes } from "./api/mcp.js";
import { createProfileRoutes } from "./api/profile.js";
import { createEvalRoutes } from "./api/eval.js";

export type AppOptions = {
  db: Database;
  evalRateLimitMax?: number;
  evalRateLimitWindowMs?: number;
};

export function createApp(options: AppOptions) {
  const app = new Hono<AppEnv>();

  app.use("*", async (c, next) => {
    c.set("db", options.db);
    await next();
  });

  app.get("/health", (c) => c.json({ ok: true }));

  app.route("/api/auth", createAuthRoutes());
  app.route("/api/profile", createProfileRoutes());
  app.route(
    "/api/eval",
    createEvalRoutes({
      rateLimitMax: options.evalRateLimitMax,
      rateLimitWindowMs: options.evalRateLimitWindowMs,
    }),
  );
  app.route("/api", createCommerceRoutes());
  app.route("/api", createGenieRoutes());
  app.route("/mcp", createMcpRoutes());

  return app;
}
