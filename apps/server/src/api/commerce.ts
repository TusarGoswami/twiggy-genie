import { Hono } from "hono";
import * as z from "zod";
import {
  AddToCartInputSchema,
  AllergenSchema,
  PlaceOrderInputSchema,
  PreviewOrderInputSchema,
  RestaurantIdSchema,
  SearchRestaurantsInputSchema,
} from "@twiggy/shared";
import { requireAuth, type AppEnv } from "../auth/middleware.js";
import { addToCart, viewCart } from "../services/cart.js";
import { getRestaurantMenu, searchRestaurants } from "../services/catalog.js";
import { ServiceError } from "../services/errors.js";
import {
  cancelOrder,
  listOrders,
  placeOrder,
  previewOrder,
  trackOrder,
} from "../services/orders.js";

function handleServiceError(c: Parameters<Parameters<Hono<AppEnv>["onError"]>[0]>[1], err: unknown) {
  if (err instanceof ServiceError) {
    return c.json(
      {
        error: {
          code: err.code,
          message: err.message,
          ...(err.nextStep ? { nextStep: err.nextStep } : {}),
        },
      },
      err.status,
    );
  }
  throw err;
}

export function createCommerceRoutes() {
  const app = new Hono<AppEnv>();

  app.use("/restaurants", requireAuth);
  app.use("/restaurants/*", requireAuth);
  app.use("/cart", requireAuth);
  app.use("/cart/*", requireAuth);
  app.use("/orders", requireAuth);
  app.use("/orders/*", requireAuth);

  app.get("/restaurants", async (c) => {
    const q = c.req.query();
    const excludeAllergensRaw = c.req.queries("exclude_allergens") ?? (q.exclude_allergens ? q.exclude_allergens.split(",") : undefined);
    const parsed = SearchRestaurantsInputSchema.safeParse({
      query: q.query || undefined,
      cuisine: q.cuisine || undefined,
      veg_only: q.veg_only !== undefined ? q.veg_only === "true" : undefined,
      max_price: q.max_price !== undefined ? Number(q.max_price) : undefined,
      min_rating: q.min_rating !== undefined ? Number(q.min_rating) : undefined,
      max_eta_minutes:
        q.max_eta_minutes !== undefined ? Number(q.max_eta_minutes) : undefined,
      min_spice_level:
        q.min_spice_level !== undefined ? Number(q.min_spice_level) : undefined,
      exclude_allergens: excludeAllergensRaw
        ? excludeAllergensRaw.map((s) => s.trim()).filter(Boolean)
        : undefined,
      limit: q.limit !== undefined ? Number(q.limit) : undefined,
    });

    if (!parsed.success) {
      return c.json(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid search parameters.",
            details: parsed.error.flatten(),
          },
        },
        400,
      );
    }

    const result = await searchRestaurants(
      c.get("db"),
      c.get("authUser"),
      parsed.data,
    );
    return c.json(result);
  });

  app.get("/restaurants/:id/menu", async (c) => {
    const idParsed = RestaurantIdSchema.safeParse(c.req.param("id"));
    if (!idParsed.success) {
      return c.json(
        { error: { code: "VALIDATION_ERROR", message: "Invalid restaurant ID." } },
        400,
      );
    }
    try {
      const result = await getRestaurantMenu(
        c.get("db"),
        c.get("authUser"),
        idParsed.data,
      );
      return c.json(result);
    } catch (err) {
      return handleServiceError(c, err);
    }
  });

  app.get("/cart", async (c) => {
    const cart = await viewCart(c.get("db"), c.get("authUser").userId);
    return c.json(cart);
  });

  app.post("/cart/items", async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = AddToCartInputSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid cart item payload.",
            details: parsed.error.flatten(),
          },
        },
        400,
      );
    }
    try {
      const cart = await addToCart(c.get("db"), c.get("authUser"), parsed.data);
      return c.json(cart);
    } catch (err) {
      return handleServiceError(c, err);
    }
  });

  app.post("/orders/preview", async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const parsed = PreviewOrderInputSchema.safeParse(body ?? {});
    if (!parsed.success) {
      return c.json(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid preview payload.",
          },
        },
        400,
      );
    }
    try {
      const preview = await previewOrder(
        c.get("db"),
        c.get("authUser"),
        parsed.data,
      );
      return c.json(preview);
    } catch (err) {
      return handleServiceError(c, err);
    }
  });

  app.post("/orders", async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = PlaceOrderInputSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid order payload.",
            details: parsed.error.flatten(),
          },
        },
        400,
      );
    }
    try {
      const order = await placeOrder(c.get("db"), c.get("authUser"), parsed.data);
      return c.json(order, 201);
    } catch (err) {
      return handleServiceError(c, err);
    }
  });

  app.get("/orders", async (c) => {
    const orders = await listOrders(c.get("db"), c.get("authUser"));
    return c.json({ orders });
  });

  app.get("/orders/:id", async (c) => {
    const idParsed = z.string().uuid().safeParse(c.req.param("id"));
    if (!idParsed.success) {
      return c.json(
        { error: { code: "VALIDATION_ERROR", message: "Invalid order ID." } },
        400,
      );
    }
    try {
      const order = await trackOrder(c.get("db"), c.get("authUser"), idParsed.data);
      return c.json(order);
    } catch (err) {
      return handleServiceError(c, err);
    }
  });

  app.post("/orders/:id/cancel", async (c) => {
    const idParsed = z.string().uuid().safeParse(c.req.param("id"));
    if (!idParsed.success) {
      return c.json(
        { error: { code: "VALIDATION_ERROR", message: "Invalid order ID." } },
        400,
      );
    }
    try {
      const order = await cancelOrder(
        c.get("db"),
        c.get("authUser"),
        idParsed.data,
      );
      return c.json(order);
    } catch (err) {
      return handleServiceError(c, err);
    }
  });

  // Unused import guard for AllergenSchema if needed later
  void AllergenSchema;

  return app;
}
