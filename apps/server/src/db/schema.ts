import {
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

export const diet = pgEnum("diet", ["veg", "jain", "eggetarian", "nonveg"]);
export const vegType = pgEnum("veg_type", ["veg", "egg", "nonveg"]);
export const orderStatus = pgEnum("order_status", [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "CANCELLED",
]);
export const chatRole = pgEnum("chat_role", ["user", "assistant", "tool"]);

const ts = (name: string) => timestamp(name, { withTimezone: true });

export type Line = {
  dishId: string;
  name: string;
  quantity: number;
  unitPrice: number;
};

export type ToolTrace = {
  toolCallId: string;
  toolName: string;
  args: Record<string, unknown>;
  result?: unknown;
  error?: { code: string; message: string };
};

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").unique(), // null for eval users
  passwordHash: text("password_hash"), // argon2id
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const profiles = pgTable("profiles", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  diet: diet("diet").notNull(),
  allergens: text("allergens").array().notNull(),
  city: text("city").notNull(),
  address: text("address").notNull(), // changed only from the web profile page, never by an MCP tool
  lat: doublePrecision("lat").notNull(),
  lng: doublePrecision("lng").notNull(),
  defaultBudget: integer("default_budget"),
});

export const webSessions = pgTable(
  "web_sessions",
  {
    tokenHash: text("token_hash").primaryKey(), // SHA-256 of a random 32-byte cookie value
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: ts("expires_at").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index().on(t.userId)],
);

export const apiTokens = pgTable(
  "api_tokens",
  {
    tokenHash: text("token_hash").primaryKey(), // SHA-256 of a random 32-byte token
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull().default("MCP Client"),
    expiresAt: ts("expires_at").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index().on(t.userId)],
);

export const restaurants = pgTable(
  "restaurants",
  {
    id: text("id").primaryKey(), // R001, keep dataset ids
    name: text("name").notNull(),
    city: text("city").notNull(),
    cuisine: text("cuisine").notNull(),
    description: text("description").notNull(), // untrusted: never sent to the model
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    rating: doublePrecision("rating").notNull(),
    openHours: text("open_hours").notNull(),
    isOpen: boolean("is_open").notNull(),
    priceBand: integer("price_band").notNull(),
  },
  (t) => [index().on(t.city, t.cuisine)],
);

export const dishes = pgTable(
  "dishes",
  {
    id: text("id").primaryKey(), // D0001
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    name: text("name").notNull(),
    vegType: vegType("veg_type").notNull(),
    jainFriendly: boolean("jain_friendly").notNull(),
    spiceLevel: integer("spice_level").notNull(), // data has 0-5
    allergens: text("allergens").array().notNull(),
    price: integer("price").notNull(), // rupees
    prepMinutes: integer("prep_minutes").notNull(),
    rating: doublePrecision("rating").notNull(),
  },
  (t) => [index().on(t.restaurantId)],
);

// One cart per user, one restaurant per cart.
export const carts = pgTable("carts", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  restaurantId: text("restaurant_id").references(() => restaurants.id),
  extraAllergens: text("extra_allergens").array().notNull(), // said in chat, e.g. "no peanuts"
  version: integer("version").notNull().default(0), // bump on every change
});

export const cartItems = pgTable(
  "cart_items",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => carts.userId, { onDelete: "cascade" }),
    dishId: text("dish_id")
      .notNull()
      .references(() => dishes.id),
    quantity: integer("quantity").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.dishId] })],
);

// The id is the confirmation_id.
export const previews = pgTable("previews", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  cartVersion: integer("cart_version").notNull(),
  items: jsonb("items").$type<Line[]>().notNull(),
  total: integer("total").notNull(),
  expiresAt: ts("expires_at").notNull(), // now + 5 min
  usedAt: ts("used_at"),
});

export const orders = pgTable(
  "orders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    previewId: uuid("preview_id")
      .notNull()
      .unique()
      .references(() => previews.id), // blocks double orders
    items: jsonb("items").$type<Line[]>().notNull(),
    total: integer("total").notNull(),
    address: text("address").notNull(),
    status: orderStatus("status").notNull().default("PLACED"),
    placedAt: ts("placed_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index().on(t.userId)],
);

export const chatSessions = pgTable(
  "chat_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index().on(t.userId)],
);

export const chatMessages = pgTable(
  "chat_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => chatSessions.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: chatRole("role").notNull(),
    content: text("content").notNull(),
    toolCalls: jsonb("tool_calls").$type<ToolTrace[]>(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index().on(t.sessionId, t.createdAt), index().on(t.userId)],
);
