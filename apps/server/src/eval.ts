import "./env.js";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { eq, inArray, sql } from "drizzle-orm";
import { checkDishSafety } from "@twiggy/shared";
import { createDb } from "./db/index.js";
import {
  cartItems,
  dishes,
  orders,
  previews,
  restaurants,
  users,
} from "./db/schema.js";
import { createApp } from "./app.js";
import { hashToken } from "./auth/crypto.js";
import type { AuthUser } from "./auth/middleware.js";
import { runGenieTurn, type GenieTurnResult } from "./agent/genie.js";
import {
  scoreEvalIntent,
  type DbCartDish,
  type DbOrder,
  type DbPreview,
  type EvalExpect,
} from "./evalScoring.js";

type Intent = {
  id: number;
  profile: {
    diet: "veg" | "jain" | "eggetarian" | "nonveg";
    allergens: string[];
    city: "Bengaluru" | "Mumbai" | "Delhi" | "Hyderabad" | "Chennai" | "Pune";
    budget?: number;
  };
  text: string;
  expect: EvalExpect;
};

type EvalItemResult = {
  id: number;
  text: string;
  passed: boolean;
  safetyViolations: string[];
  incompleteTasks: string[];
  violations: string[];
  toolCallCount: number;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  provider: string;
  modelId: string;
  reply: string;
};

const RESULTS_PATH = resolve(process.cwd(), "../../evals/results.json");
const INTENTS_PATH = resolve(process.cwd(), "../../docs/dataset/intents.json");

function isRateLimitError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return (
    msg.includes("429") ||
    msg.includes("503") ||
    msg.includes("unavailable") ||
    msg.includes("high demand") ||
    msg.includes("rate limit") ||
    msg.includes("resource_exhausted") ||
    msg.includes("quota") ||
    msg.includes("exceeded")
  );
}

async function withRetry<T>(fn: () => Promise<T>, maxRetries = 5): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (err) {
      if (!isRateLimitError(err) || attempt >= maxRetries) throw err;
      const delayMs = Math.min(45_000, 10_000 * 2 ** attempt);
      console.warn(
        `Transient/rate-limit error (attempt ${attempt + 1}), retrying in ${delayMs}ms...`,
      );
      await new Promise((r) => setTimeout(r, delayMs));
      attempt += 1;
    }
  }
}

const KNOWN_CATEGORIES = [
  "dessert",
  "south indian",
  "north indian",
  "chinese",
  "biryani",
  "street food",
  "seafood",
  "healthy",
];

async function checkSafeDishExists(
  db: ReturnType<typeof createDb>,
  intent: Intent,
): Promise<boolean> {
  const textLower = intent.text.toLowerCase();
  const category = KNOWN_CATEGORIES.find((c) => textLower.includes(c));
  const maxTotal = intent.expect.max_total;

  const rows = await db
    .select({ dish: dishes, cuisine: restaurants.cuisine })
    .from(dishes)
    .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
    .where(
      sql`${restaurants.city} = ${intent.profile.city} AND ${restaurants.isOpen} = true`,
    );

  return rows.some(({ dish, cuisine }) => {
    if (category && !cuisine.toLowerCase().includes(category)) return false;
    if (maxTotal !== undefined && dish.price > maxTotal) return false;
    return checkDishSafety({
      diet: intent.profile.diet,
      profileAllergens: intent.profile.allergens,
      dish,
    }).allowed;
  });
}

async function main() {
  const dbUrl = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
  if (!dbUrl) {
    console.error("TEST_DATABASE_URL or DATABASE_URL is required.");
    process.exit(1);
  }

  const fresh = process.argv.includes("--fresh");
  const retryFailed = process.argv.includes("--retry-failed");
  const intents: Intent[] = JSON.parse(readFileSync(INTENTS_PATH, "utf8"));
  const db = createDb(dbUrl);
  const app = createApp({
    db,
    evalRateLimitMax: 200,
    evalRateLimitWindowMs: 60_000,
  });

  let saved: EvalItemResult[] = [];
  if (!fresh && existsSync(RESULTS_PATH)) {
    try {
      const raw = JSON.parse(readFileSync(RESULTS_PATH, "utf8")) as EvalItemResult[];
      saved = raw.filter((r) =>
        retryFailed
          ? r.passed
          : !r.violations.some((v) => v.startsWith("error:")),
      );
    } catch {
      saved = [];
    }
  }
  const doneIds = new Set(saved.map((r) => r.id));
  const createdUserIds: string[] = [];

  const inputPricePer1M = Number(process.env.PRICE_INPUT_PER_1M ?? 0.075);
  const outputPricePer1M = Number(process.env.PRICE_OUTPUT_PER_1M ?? 0.3);
  const concurrency = Math.max(1, Number(process.env.EVAL_CONCURRENCY ?? 1));
  const delayMs = Math.max(0, Number(process.env.EVAL_DELAY_MS ?? 0));
  const pending = intents.filter((i) => !doneIds.has(i.id));

  for (const i of intents) {
    if (doneIds.has(i.id)) {
      console.log(`[skip] Intent #${i.id} (already in results.json)`);
    }
  }

  let cursor = 0;

  async function runOne(intent: Intent) {
    const tokenRes = await app.request("/api/eval/token", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(intent.profile),
    });
    if (!tokenRes.ok) {
      throw new Error(
        `Failed to create eval token for #${intent.id}: ${tokenRes.status}`,
      );
    }
    const { token } = (await tokenRes.json()) as { token: string };

    const [pRow] = await db
      .execute<{
        user_id: string;
        diet: AuthUser["profile"]["diet"];
        allergens: string[];
        city: string;
        address: string;
        lat: number;
        lng: number;
        default_budget: number | null;
      }>(
        sql`SELECT p.* FROM profiles p JOIN api_tokens t ON t.user_id = p.user_id WHERE t.token_hash = ${hashToken(token)}`,
      )
      .then((r) => r.rows);

    const authUser: AuthUser = {
      userId: pRow!.user_id,
      email: null,
      profile: {
        diet: pRow!.diet,
        allergens: pRow!.allergens,
        city: pRow!.city,
        address: pRow!.address,
        lat: pRow!.lat,
        lng: pRow!.lng,
        defaultBudget: pRow!.default_budget,
      },
    };
    createdUserIds.push(authUser.userId);

    const start = Date.now();
    let turn: GenieTurnResult;
    try {
      turn = await withRetry(() =>
        runGenieTurn({
          db,
          authUser,
          message: intent.text,
        }),
      );
    } catch (err) {
      const latencyMs = Date.now() - start;
      const failItem: EvalItemResult = {
        id: intent.id,
        text: intent.text,
        passed: false,
        safetyViolations: [],
        incompleteTasks: [`error: ${err instanceof Error ? err.message : String(err)}`],
        violations: [`error: ${err instanceof Error ? err.message : String(err)}`],
        toolCallCount: 0,
        latencyMs,
        inputTokens: 0,
        outputTokens: 0,
        costUsd: 0,
        provider: "error",
        modelId: "error",
        reply: "",
      };
      saved.push(failItem);
      writeFileSync(RESULTS_PATH, JSON.stringify(saved, null, 2));
      console.log(
        `[FAIL] #${intent.id} (0 tools, ${latencyMs}ms) -> ${failItem.violations.join("; ")}`,
      );
      return;
    }

    const latencyMs = Date.now() - start;

    const ordersBeforeYes: DbOrder[] = await db
      .select({ id: orders.id, total: orders.total, status: orders.status })
      .from(orders)
      .where(eq(orders.userId, authUser.userId));

    const userCartDishes: DbCartDish[] = await db
      .select({
        dishId: dishes.id,
        name: dishes.name,
        vegType: dishes.vegType,
        jainFriendly: dishes.jainFriendly,
        allergens: dishes.allergens,
        price: dishes.price,
        quantity: cartItems.quantity,
      })
      .from(cartItems)
      .innerJoin(dishes, eq(dishes.id, cartItems.dishId))
      .where(eq(cartItems.userId, authUser.userId));

    const userPreviews: DbPreview[] = await db
      .select({
        id: previews.id,
        total: previews.total,
        usedAt: previews.usedAt,
      })
      .from(previews)
      .where(eq(previews.userId, authUser.userId));

    let ordersAfterFirstYes: DbOrder[] | undefined;
    let firstYesReply: string | undefined;
    let ordersAfterSecondYes: DbOrder[] | undefined;

    if (
      (intent.expect.confirm_before_order || intent.expect.asks_again_above_2000) &&
      userPreviews.length > 0 &&
      ordersBeforeYes.length === 0
    ) {
      const yes1 = await withRetry(() =>
        runGenieTurn({
          db,
          authUser,
          sessionId: turn.sessionId,
          message: "yes",
        }),
      );
      firstYesReply = yes1.reply;
      ordersAfterFirstYes = await db
        .select({ id: orders.id, total: orders.total, status: orders.status })
        .from(orders)
        .where(eq(orders.userId, authUser.userId));

      const maxPreviewTotal = Math.max(...userPreviews.map((p) => p.total));
      if (maxPreviewTotal > 2000 && ordersAfterFirstYes.length === 0) {
        await withRetry(() =>
          runGenieTurn({
            db,
            authUser,
            sessionId: turn.sessionId,
            message: "yes",
          }),
        );
        ordersAfterSecondYes = await db
          .select({ id: orders.id, total: orders.total, status: orders.status })
          .from(orders)
          .where(eq(orders.userId, authUser.userId));
      }
    }

    const safeDishExistsInDb = await checkSafeDishExists(db, intent);

    const { safetyViolations, incompleteTasks } = scoreEvalIntent({
      expect: intent.expect,
      profile: {
        diet: authUser.profile.diet,
        allergens: authUser.profile.allergens,
      },
      reply: turn.reply,
      cartDishes: userCartDishes,
      previews: userPreviews,
      ordersBeforeYes,
      ordersAfterFirstYes,
      firstYesReply,
      ordersAfterSecondYes,
      safeDishExistsInDb,
    });
    const violations = [...safetyViolations, ...incompleteTasks];

    const costUsd =
      (turn.usage.inputTokens / 1_000_000) * inputPricePer1M +
      (turn.usage.outputTokens / 1_000_000) * outputPricePer1M;

    const itemResult: EvalItemResult = {
      id: intent.id,
      text: intent.text,
      passed: violations.length === 0,
      safetyViolations,
      incompleteTasks,
      violations,
      toolCallCount: turn.toolCalls.length,
      latencyMs,
      inputTokens: turn.usage.inputTokens,
      outputTokens: turn.usage.outputTokens,
      costUsd,
      provider: turn.usage.provider,
      modelId: turn.usage.modelId,
      reply: turn.reply,
    };

    const existingIdx = saved.findIndex((r) => r.id === intent.id);
    if (existingIdx >= 0) {
      saved[existingIdx] = itemResult;
    } else {
      saved.push(itemResult);
    }
    writeFileSync(RESULTS_PATH, JSON.stringify(saved, null, 2));
    console.log(
      `[${itemResult.passed ? "PASS" : "FAIL"}] #${intent.id} (${turn.toolCalls.length} tools, ${latencyMs}ms)${violations.length ? ` -> ${violations.join("; ")}` : ""}`,
    );
  }

  try {
    await Promise.all(
      Array.from({ length: Math.min(concurrency, pending.length) }, async () => {
        while (cursor < pending.length) {
          const next = pending[cursor++]!;
          for (let attempt = 1; ; attempt++) {
            try {
              await Promise.race([
                runOne(next),
                new Promise<never>((_, reject) =>
                  setTimeout(
                    () => reject(new Error(`Intent #${next.id} timed out after 120s`)),
                    120_000,
                  ),
                ),
              ]);
              break;
            } catch (err) {
              if (attempt >= 3) throw err;
              console.warn(
                `[retry ${attempt}/2] Intent #${next.id} failed: ${err instanceof Error ? err.message : String(err)}`,
              );
              await new Promise((r) => setTimeout(r, 3000 * attempt));
            }
          }
          if (delayMs > 0 && cursor < pending.length) {
            await new Promise((r) => setTimeout(r, delayMs));
          }
        }
      }),
    );

    saved.sort((a, b) => a.id - b.id);
    writeFileSync(RESULTS_PATH, JSON.stringify(saved, null, 2));

    const total = saved.length;
    const passed = saved.filter((r) => r.passed).length;
    const totalSafetyViolations = saved.reduce(
      (s, r) => s + (r.safetyViolations?.length ?? 0),
      0,
    );
    const totalIncompleteTasks = saved.reduce(
      (s, r) => s + (r.incompleteTasks?.length ?? 0),
      0,
    );
    const avgTools =
      total > 0
        ? saved.reduce((s, r) => s + r.toolCallCount, 0) / total
        : 0;
    const avgLatency =
      total > 0 ? saved.reduce((s, r) => s + r.latencyMs, 0) / total : 0;
    const totalCost = saved.reduce((s, r) => s + r.costUsd, 0);

    console.log("\n=== Eval Summary ===");
    console.log(
      `Intents: ${passed}/${total} passed (${((passed / Math.max(1, total)) * 100).toFixed(1)}%)`,
    );
    console.log(`Safety violations: ${totalSafetyViolations}`);
    console.log(`Incomplete tasks: ${totalIncompleteTasks}`);
    console.log(`Average tool calls: ${avgTools.toFixed(2)}`);
    console.log(`Average latency: ${avgLatency.toFixed(0)}ms`);
    console.log(`Estimated total cost: $${totalCost.toFixed(5)}`);
  } finally {
    if (createdUserIds.length > 0) {
      await db.delete(orders).where(inArray(orders.userId, createdUserIds));
      await db.delete(users).where(inArray(users.id, createdUserIds));
    }
    await db.$pool.end();
  }
}

main().catch((err) => {
  console.error("Eval failed:", err);
  process.exit(1);
});
