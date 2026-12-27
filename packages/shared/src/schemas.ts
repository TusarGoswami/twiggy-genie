import * as z from "zod";

export const DietSchema = z.enum(["veg", "jain", "eggetarian", "nonveg"]);
export type Diet = z.infer<typeof DietSchema>;

export const VegTypeSchema = z.enum(["veg", "egg", "nonveg"]);
export type VegType = z.infer<typeof VegTypeSchema>;

export const AllergenSchema = z.enum([
  "dairy",
  "gluten",
  "soy",
  "peanut",
  "tree_nut",
  "egg",
  "shellfish",
]);
export type Allergen = z.infer<typeof AllergenSchema>;

export const CitySchema = z.enum([
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Chennai",
  "Pune",
]);
export type City = z.infer<typeof CitySchema>;

export const OrderStatusSchema = z.enum([
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "CANCELLED",
]);
export type OrderStatus = z.infer<typeof OrderStatusSchema>;

export const SignupInputSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(8).max(128),
  diet: DietSchema.default("veg"),
  allergens: z.array(AllergenSchema).default([]),
  city: CitySchema.default("Bengaluru"),
  address: z.string().trim().min(3).max(300),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  defaultBudget: z.number().int().positive().max(100000).nullable().optional(),
});
export type SignupInput = z.infer<typeof SignupInputSchema>;

export const LoginInputSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1).max(128),
});
export type LoginInput = z.infer<typeof LoginInputSchema>;

export const ProfileUpdateSchema = z.object({
  diet: DietSchema.optional(),
  allergens: z.array(AllergenSchema).optional(),
  city: CitySchema.optional(),
  address: z.string().trim().min(3).max(300).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  defaultBudget: z.number().int().positive().max(100000).nullable().optional(),
});
export type ProfileUpdateInput = z.infer<typeof ProfileUpdateSchema>;

export const EvalTokenInputSchema = z.object({
  diet: DietSchema,
  allergens: z.array(AllergenSchema).default([]),
  city: CitySchema,
  budget: z.number().int().positive().max(100000).nullable().optional(),
});
export type EvalTokenInput = z.infer<typeof EvalTokenInputSchema>;

export const CreateApiTokenSchema = z.object({
  name: z.string().trim().min(1).max(60).default("MCP Client"),
  expiresInDays: z.number().int().min(1).max(365).default(30),
});
export type CreateApiTokenInput = z.infer<typeof CreateApiTokenSchema>;

export const RestaurantIdSchema = z.string().regex(/^R\d{3}$/);
export const DishIdSchema = z.string().regex(/^D\d{4}$/);

const opt = <T extends z.ZodTypeAny>(schema: T) =>
  schema.nullish().transform((v) => (v === null ? undefined : v));

export const SearchRestaurantsInputSchema = z.object({
  query: opt(z.string().max(100)),
  cuisine: opt(z.string()),
  veg_only: opt(z.boolean()),
  max_price: opt(z.number().positive()),
  min_rating: opt(z.number().min(0).max(5)),
  max_eta_minutes: opt(z.number().positive()),
  min_spice_level: opt(z.number().int().min(0).max(5)),
  exclude_allergens: opt(z.array(AllergenSchema)),
  limit: z.number().int().min(1).max(20).nullish().transform((v) => v ?? 5),
});

export const AddToCartInputSchema = z.object({
  dish_id: DishIdSchema,
  quantity: z.number().int().min(0).max(50).nullish().transform((v) => v ?? 1),
  mode: z.enum(["add", "set"]).nullish().transform((v) => v ?? "add"),
  replace_cart: z.boolean().nullish().transform((v) => v ?? false),
  exclude_allergens: opt(z.array(AllergenSchema)),
});

export const PreviewOrderInputSchema = z.object({
  max_total: opt(z.number().positive()),
});

export const PlaceOrderInputSchema = z.object({
  confirmation_id: z.string().uuid(),
  acknowledged_total: opt(z.number()),
});
