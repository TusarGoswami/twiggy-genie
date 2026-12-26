import * as z from "zod";

export const Allergen = z.enum(["dairy", "gluten", "soy", "peanut", "tree_nut", "egg", "shellfish"]);
const RestaurantId = z.string().regex(/^R\d{3}$/);
const DishId = z.string().regex(/^D\d{4}$/);

const Dish = z.object({
    dish_id: DishId, name: z.string(), price: z.number(),
    veg_type: z.enum(["veg", "egg", "nonveg"]), jain_friendly: z.boolean(),
    spice_level: z.number(), allergens: z.array(Allergen), rating: z.number(), eta_minutes: z.number(),
});
// No description field: restaurant text never reaches the model.
const Restaurant = z.object({
    restaurant_id: RestaurantId, name: z.string(), cuisine: z.string(),
    rating: z.number(), price_band: z.number(), is_open: z.boolean(),
});
const Cart = z.object({
    restaurant_id: RestaurantId.nullable(),
    items: z.array(z.object({ dish_id: DishId, name: z.string(), quantity: z.number(), unit_price: z.number() })),
    total: z.number(),
});
const Order = z.object({
    order_id: z.string(), total: z.number(), eta_minutes: z.number(),
    status: z.enum(["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"]),
});

export const tools = {
    search_restaurants: {
        description: "Search the user's city. Results already respect their diet and allergens, and include matching dishes.",
        input: z.object({
            query: z.string().max(100).optional().describe("Dish or restaurant name"),
            cuisine: z.string().optional(),
            veg_only: z.boolean().optional(),
            max_price: z.number().positive().optional().describe("Per dish, in rupees"),
            min_rating: z.number().min(0).max(5).optional(),
            max_eta_minutes: z.number().positive().optional(),
            min_spice_level: z.number().int().min(0).max(5).optional(),
            exclude_allergens: z.array(Allergen).optional().describe("Added on top of the profile"),
            limit: z.number().int().min(1).max(20).default(5),
        }),
        output: z.object({ results: z.array(Restaurant.extend({ dishes: z.array(Dish).max(5) })) }),
    },
    get_menu: {
        description: "Menu of one restaurant. Dishes unsafe for this user are left out.",
        input: z.object({ restaurant_id: RestaurantId }),
        output: z.object({ restaurant: Restaurant, dishes: z.array(Dish), hidden_unsafe_count: z.number() }),
    },
    add_to_cart: {
        description: "Add a dish, or set its quantity. quantity 0 with mode 'set' removes it.",
        input: z.object({
            dish_id: DishId,
            quantity: z.number().int().min(0).max(50).default(1),
            mode: z.enum(["add", "set"]).default("add"),
            replace_cart: z.boolean().default(false).describe("Needed to switch restaurants"),
            exclude_allergens: z.array(Allergen).optional().describe("Allergies the user mentioned in chat"),
        }),
        output: Cart,
    },
    view_cart: { description: "Show the current cart.", input: z.object({}), output: Cart },
    preview_order: {
        description: "Price the cart and get a confirmation_id. Show this to the user and wait for their yes.",
        input: z.object({ max_total: z.number().positive().optional().describe("Budget the user stated") }),
        output: Cart.extend({
            confirmation_id: z.string(), expires_at: z.string(), eta_minutes: z.number(),
            address: z.string(), over_default_budget: z.boolean(), requires_total_acknowledgement: z.boolean(),
        }),
    },
    place_order: {
        description: "Place a previewed order, only after the user says yes.",
        input: z.object({
            confirmation_id: z.string().uuid(),
            acknowledged_total: z.number().optional().describe("Required above 2000: the total the user agreed to"),
        }),
        output: Order,
    },
    track_order: { description: "Order status.", input: z.object({ order_id: z.string().uuid() }), output: Order },
    cancel_order: { description: "Cancel before preparation starts.", input: z.object({ order_id: z.string().uuid() }), output: Order },
};