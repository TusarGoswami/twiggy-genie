import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as z from "zod";
import {
  AddToCartInputSchema,
  AllergenSchema,
  PlaceOrderInputSchema,
  PreviewOrderInputSchema,
  RestaurantIdSchema,
  SearchRestaurantsInputSchema,
} from "@twiggy/shared";
import type { AuthUser } from "../auth/middleware.js";
import type { Database } from "../db/index.js";
import { addToCart, viewCart } from "../services/cart.js";
import { getRestaurantMenu, searchRestaurants } from "../services/catalog.js";
import { ServiceError } from "../services/errors.js";
import {
  cancelOrder,
  placeOrder,
  previewOrder,
  trackOrder,
} from "../services/orders.js";

const RestaurantId = RestaurantIdSchema;
const DishId = z.string().regex(/^D\d{4}$/);

const DishOutput = z.object({
  dish_id: DishId,
  name: z.string(),
  price: z.number(),
  veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(),
  spice_level: z.number(),
  allergens: z.array(AllergenSchema),
  rating: z.number(),
  eta_minutes: z.number(),
});

// No description field: restaurant text never reaches the model.
const RestaurantOutput = z.object({
  restaurant_id: RestaurantId,
  name: z.string(),
  cuisine: z.string(),
  rating: z.number(),
  price_band: z.number(),
  is_open: z.boolean(),
});

const CartOutput = z.object({
  restaurant_id: RestaurantId.nullable(),
  items: z.array(
    z.object({
      dish_id: DishId,
      name: z.string(),
      quantity: z.number(),
      unit_price: z.number(),
    }),
  ),
  total: z.number(),
});

const OrderOutput = z.object({
  order_id: z.string(),
  total: z.number(),
  eta_minutes: z.number(),
  status: z.enum([
    "PLACED",
    "ACCEPTED",
    "PREPARING",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
    "CANCELLED",
  ]),
});

function formatToolError(err: unknown) {
  if (err instanceof ServiceError) {
    const payload = {
      error: {
        code: err.code,
        message: err.message,
        next_step:
          err.nextStep ?? "Adjust your request parameters and try again.",
      },
    };
    return {
      isError: true as const,
      content: [{ type: "text" as const, text: JSON.stringify(payload) }],
    };
  }
  const message =
    err instanceof Error ? err.message : "Unexpected internal error.";
  return {
    isError: true as const,
    content: [
      {
        type: "text" as const,
        text: JSON.stringify({
          error: {
            code: "INTERNAL_ERROR",
            message,
            next_step: "Retry the tool call.",
          },
        }),
      },
    ],
  };
}

function formatToolSuccess<T extends Record<string, unknown>>(data: T) {
  return {
    structuredContent: data,
    content: [{ type: "text" as const, text: JSON.stringify(data) }],
  };
}

export function createTwiggyMcpServer(db: Database, authUser: AuthUser): McpServer {
  const server = new McpServer({
    name: "twiggy-genie",
    version: "1.0.0",
  });

  server.registerTool(
    "search_restaurants",
    {
      description:
        "Search the user's city. Results already respect their diet and allergens, and include matching dishes.",
      inputSchema: SearchRestaurantsInputSchema,
      outputSchema: z.object({
        results: z.array(
          RestaurantOutput.extend({ dishes: z.array(DishOutput).max(5) }),
        ),
      }),
    },
    async (args) => {
      try {
        const result = await searchRestaurants(db, authUser, args);
        return formatToolSuccess(result);
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  server.registerTool(
    "get_menu",
    {
      description:
        "Menu of one restaurant. Dishes unsafe for this user are left out.",
      inputSchema: z.object({ restaurant_id: RestaurantId }),
      outputSchema: z.object({
        restaurant: RestaurantOutput,
        dishes: z.array(DishOutput),
        hidden_unsafe_count: z.number(),
      }),
    },
    async (args) => {
      try {
        const result = await getRestaurantMenu(
          db,
          authUser,
          args.restaurant_id,
        );
        return formatToolSuccess(result);
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  server.registerTool(
    "add_to_cart",
    {
      description:
        "Add a dish, or set its quantity. quantity 0 with mode 'set' removes it.",
      inputSchema: AddToCartInputSchema,
      outputSchema: CartOutput,
    },
    async (args) => {
      try {
        const { restaurant_name: _rn, ...result } = await addToCart(
          db,
          authUser,
          args,
        );
        return formatToolSuccess(result);
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  server.registerTool(
    "view_cart",
    {
      description: "Show the current cart.",
      inputSchema: z.object({}),
      outputSchema: CartOutput,
    },
    async () => {
      try {
        const { restaurant_name: _rn, ...result } = await viewCart(
          db,
          authUser.userId,
        );
        return formatToolSuccess(result);
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  server.registerTool(
    "preview_order",
    {
      description:
        "Price the cart and get a confirmation_id. Show this to the user and wait for their yes.",
      inputSchema: PreviewOrderInputSchema,
      outputSchema: CartOutput.extend({
        confirmation_id: z.string(),
        expires_at: z.string(),
        eta_minutes: z.number(),
        address: z.string(),
        over_default_budget: z.boolean(),
        requires_total_acknowledgement: z.boolean(),
      }),
    },
    async (args) => {
      try {
        const { restaurant_name: _rn, ...result } = await previewOrder(
          db,
          authUser,
          args,
        );
        return formatToolSuccess(result);
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  server.registerTool(
    "place_order",
    {
      description: "Place a previewed order, only after the user says yes.",
      inputSchema: PlaceOrderInputSchema,
      outputSchema: OrderOutput,
    },
    async (args) => {
      try {
        const result = await placeOrder(db, authUser, args);
        return formatToolSuccess(result);
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  server.registerTool(
    "track_order",
    {
      description: "Order status.",
      inputSchema: z.object({ order_id: z.string().uuid() }),
      outputSchema: OrderOutput,
    },
    async (args) => {
      try {
        const result = await trackOrder(db, authUser, args.order_id);
        return formatToolSuccess({
          order_id: result.order_id,
          total: result.total,
          eta_minutes: result.eta_minutes,
          status: result.status,
        });
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  server.registerTool(
    "cancel_order",
    {
      description: "Cancel before preparation starts.",
      inputSchema: z.object({ order_id: z.string().uuid() }),
      outputSchema: OrderOutput,
    },
    async (args) => {
      try {
        const result = await cancelOrder(db, authUser, args.order_id);
        return formatToolSuccess(result);
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  return server;
}
