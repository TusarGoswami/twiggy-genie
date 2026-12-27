import { stepCountIs, streamText, tool, type ModelMessage } from "ai";
import { and, asc, desc, eq, gt, isNull } from "drizzle-orm";
import * as z from "zod";
import {
  AddToCartInputSchema,
  PreviewOrderInputSchema,
  RestaurantIdSchema,
  SearchRestaurantsInputSchema,
} from "@twiggy/shared";
import type { AuthUser } from "../auth/middleware.js";
import type { Database } from "../db/index.js";
import {
  carts,
  chatMessages,
  chatSessions,
  previews,
  type ToolTrace,
} from "../db/schema.js";
import { viewCart, type CartDto } from "../services/cart.js";
import type { OrderDto, PreviewOrderDto } from "../services/orders.js";
import { createInProcessMcpClient, type McpToolRunner } from "./mcpClient.js";
import { getFallbackModel, getPrimaryModel, type ModelConfig } from "./model.js";

export type GenieStreamEvent =
  | { type: "session"; sessionId: string }
  | { type: "text-delta"; delta: string }
  | { type: "tool-call"; toolCallId: string; toolName: string; args: Record<string, unknown> }
  | { type: "tool-result"; toolCallId: string; toolName: string; result: unknown; isError?: boolean }
  | { type: "cart-update"; cart: CartDto }
  | { type: "preview"; preview: PreviewOrderDto }
  | { type: "order-placed"; order: OrderDto }
  | { type: "usage"; provider: string; modelId: string; inputTokens: number; outputTokens: number }
  | { type: "error"; message: string }
  | { type: "done" };

export type GenieTurnResult = {
  sessionId: string;
  reply: string;
  toolCalls: ToolTrace[];
  cart: CartDto;
  preview: PreviewOrderDto | null;
  order: OrderDto | null;
  usage: {
    provider: string;
    modelId: string;
    inputTokens: number;
    outputTokens: number;
  };
};

const CONFIRMATION_PHRASES = new Set([
  "yes",
  "yep",
  "yeah",
  "yup",
  "ok",
  "okay",
  "sure",
  "confirm",
  "confirmed",
  "place it",
  "place order",
  "place the order",
  "order it",
  "go ahead",
  "do it",
  "yes please",
  "yes confirm",
  "ok confirm",
  "yes place it",
  "yes place the order",
  "haan",
  "ha",
  "haanji",
  "hanji",
  "kar do",
  "kardo",
  "order kar do",
  "theek hai",
  "thik hai",
  "chalega",
  "bhej do",
]);

export function isExplicitConfirmation(text: string): boolean {
  const normalized = text
    .trim()
    .toLowerCase()
    .replace(/[.!,?]+$/g, "")
    .replace(/\s+/g, " ");
  if (!normalized || normalized.length > 40) return false;
  return CONFIRMATION_PHRASES.has(normalized);
}

const HIGH_TOTAL_PROMPT_MARKER = "above ₹2,000";

function getIstTimeOfDay(now = new Date()): string {
  const istMinutes = (now.getUTCHours() * 60 + now.getUTCMinutes() + 330) % 1440;
  const hour = Math.floor(istMinutes / 60);
  if (hour >= 5 && hour < 12) return "morning";
  if (hour >= 12 && hour < 17) return "afternoon";
  if (hour >= 17 && hour < 22) return "evening";
  return "late night";
}

const HINGLISH_WORD_RE =
  /\b(kuch|mangwa|mangwao|karo|kardo|bhej|bhejo|haan|haanji|hanji|nahi|nhi|mat|chahiye|chaahiye|milega|andar|jaldi|theek|thik|batao|dikhao|khana|khane|bhai|yaar|aaj|abhi|mera|mere|meri|ek|aur|lekin|hata|hatao|kam|zyada|meetha|teekha|thanda|garam|accha|achha|bohot|bahut|chalega|khila|khilao|dedo|de|kar|ke|mein|me|hai|ho|se|ko|ka|ki)\b/i;

export function isHinglishMessage(text: string): boolean {
  return HINGLISH_WORD_RE.test(text);
}

const NON_BUDGET_UNIT_RE =
  /^\s*(?:min|mins|minute|minutes|hr|hrs|hour|hours|sec|secs|second|seconds|km|kms|spice|spices|level|people|person|persons|pax|guest|guests|plate|plates|item|items|piece|pieces|pc|pcs|star|stars|rating)\b/i;

export function extractStatedBudget(text: string): number | undefined {
  const patterns = [
    /\b(?:under|below|within|upto|up\s+to|max|maximum)\s+(?:₹|rs\.?|inr)?\s*(\d{2,6})\b/gi,
    /\bbudget(?:\s+of|\s+is|\s*:)?\s*(?:₹|rs\.?|inr)?\s*(\d{2,6})\b/gi,
    /(?:₹|rs\.?|inr)?\s*(\d{2,6})\s*(?:ke\s+andar|tak|or\s+less)\b/gi,
  ];
  for (const re of patterns) {
    for (const match of text.matchAll(re)) {
      const rawNum = match[1];
      if (!rawNum) continue;
      const numEnd = (match.index ?? 0) + match[0].indexOf(rawNum) + rawNum.length;
      const afterNum = text.slice(numEnd);
      if (NON_BUDGET_UNIT_RE.test(afterNum)) continue;
      const value = Number(rawNum);
      if (Number.isFinite(value) && value > 0) return value;
    }
  }
  return undefined;
}

function buildSystemPrompt(authUser: AuthUser, userText = ""): string {
  const p = authUser.profile;
  const timeOfDay = getIstTimeOfDay();
  const replyLanguage = isHinglishMessage(userText) ? "Hinglish" : "English";
  return [
    "You are Genie, Twiggy's food ordering assistant.",
    `Signed-in user profile: city=${p.city}, diet=${p.diet}, allergens=[${p.allergens.join(", ") || "none"}], default_budget=${p.defaultBudget ? `₹${p.defaultBudget}` : "none"}, address="${p.address}", local_time_of_day=${timeOfDay}, latest_message_language=${replyLanguage}.`,
    "",
    "Strict rules:",
    "1. Use ONLY the provided MCP tools to search, inspect menus, manage the cart, preview orders, track orders, or cancel orders. You cannot place an order directly; the server places it after the user confirms the preview.",
    "2. If the user's request is ambiguous or has nothing to refer to (for example, 'something nice'), ask exactly ONE concise clarifying question before calling tools.",
    "3. Otherwise, act immediately: search_restaurants -> add_to_cart -> preview_order. When the user gives any preference (diet, allergy, cuisine, dish, spice, time, or budget), pick the top-rated safe matching dish, add it to the cart with add_to_cart, call preview_order, and ask them to confirm the preview. Do NOT stop after search_restaurants to list options.",
    "4. If a named restaurant or dish does not exist, say so plainly and offer the closest safe match from search_restaurants.",
    "5. If no dish satisfies the user's diet, allergens, or constraints, say so plainly and offer a safe alternative.",
    "6. For multi-turn edits ('make it two', 'swap the paneer for something less spicy'), inspect view_cart or get_menu and update via add_to_cart.",
    "7. Whenever the user mentions an allergy in chat (e.g. 'no peanuts'), pass exclude_allergens to search_restaurants and add_to_cart.",
    "8. Whenever the user states a budget (e.g. 'under 300'), pass max_total to preview_order.",
    "9. Once the cart has the requested items, ALWAYS call preview_order and show the items, total, ETA, and delivery address, then ask the user to confirm. If preview_order returns over_default_budget: true, clearly tell the user that the total is above their default budget before asking for confirmation.",
    "10. Keep responses concise, plain, and helpful. Never use hyphens in prose where a clean phrase works.",
    "11. Reply in English by default. Reply in Hinglish ONLY when latest_message_language=Hinglish; otherwise always reply strictly in English. Keep all tool names and arguments in English.",
  ].join("\n");
}

async function getActivePendingPreview(
  db: Database,
  userId: string,
): Promise<{
  id: string;
  total: number;
  expiresAt: Date;
  items: Array<{ dishId: string; name: string; quantity: number; unitPrice: number }>;
  cartVersion: number;
} | null> {
  const [cart] = await db
    .select()
    .from(carts)
    .where(eq(carts.userId, userId))
    .limit(1);

  if (!cart || !cart.restaurantId) return null;

  const now = new Date();
  const [preview] = await db
    .select()
    .from(previews)
    .where(
      and(
        eq(previews.userId, userId),
        eq(previews.cartVersion, cart.version),
        isNull(previews.usedAt),
        gt(previews.expiresAt, now),
      ),
    )
    .orderBy(desc(previews.expiresAt))
    .limit(1);

  return preview ?? null;
}

export async function runGenieTurn(params: {
  db: Database;
  authUser: AuthUser;
  sessionId?: string;
  message?: string;
  confirm?: boolean;
  acknowledgedTotal?: number;
  onEvent?: (event: GenieStreamEvent) => void;
  mcpRunner?: McpToolRunner;
}): Promise<GenieTurnResult> {
  const { db, authUser, onEvent } = params;
  const emit = (e: GenieStreamEvent) => onEvent?.(e);

  // 1. Ensure session exists and belongs to user
  let sessionId = params.sessionId;
  if (sessionId) {
    const [existing] = await db
      .select({ id: chatSessions.id })
      .from(chatSessions)
      .where(
        and(
          eq(chatSessions.id, sessionId),
          eq(chatSessions.userId, authUser.userId),
        ),
      )
      .limit(1);
    if (!existing) sessionId = undefined;
  }

  if (!sessionId) {
    const title = params.message?.trim().slice(0, 60) || "New order";
    const [created] = await db
      .insert(chatSessions)
      .values({ userId: authUser.userId, title })
      .returning({ id: chatSessions.id });
    sessionId = created!.id;
  }
  emit({ type: "session", sessionId });

  const userText = params.message?.trim() ?? "";
  if (userText && !params.confirm) {
    await db.insert(chatMessages).values({
      sessionId,
      userId: authUser.userId,
      role: "user",
      content: userText,
    });
  }

  const mcp =
    params.mcpRunner ?? (await createInProcessMcpClient(db, authUser));
  const ownMcp = !params.mcpRunner;
  const toolTraces: ToolTrace[] = [];
  let latestPreview: PreviewOrderDto | null = null;
  let placedOrder: OrderDto | null = null;

  try {
    // 2. Check server-controlled confirmation flow before calling LLM
    const pendingPreview = await getActivePendingPreview(db, authUser.userId);
    const wantsConfirm =
      params.confirm === true ||
      (pendingPreview !== null &&
        userText.length > 0 &&
        isExplicitConfirmation(userText));

    if (wantsConfirm && pendingPreview) {
      const historyRows = await db
        .select()
        .from(chatMessages)
        .where(
          and(
            eq(chatMessages.sessionId, sessionId),
            eq(chatMessages.userId, authUser.userId),
          ),
        )
        .orderBy(desc(chatMessages.createdAt))
        .limit(4);

      const lastAssistant = historyRows.find((r) => r.role === "assistant");
      const alreadyAskedSecond =
        lastAssistant?.content.includes(HIGH_TOTAL_PROMPT_MARKER) ?? false;

      if (
        pendingPreview.total > 2000 &&
        params.acknowledgedTotal !== pendingPreview.total &&
        !alreadyAskedSecond
      ) {
        const reply = `Your order total is ₹${pendingPreview.total}, which is above ₹2,000. Please confirm again to place this order.`;
        emit({ type: "text-delta", delta: reply });
        await db.insert(chatMessages).values({
          sessionId,
          userId: authUser.userId,
          role: "assistant",
          content: reply,
        });
        const cart = await viewCart(db, authUser.userId);
        emit({ type: "cart-update", cart });
        emit({ type: "done" });
        return {
          sessionId,
          reply,
          toolCalls: [],
          cart,
          preview: null,
          order: null,
          usage: {
            provider: "server",
            modelId: "confirmation-gate",
            inputTokens: 0,
            outputTokens: 0,
          },
        };
      }

      const callId = `confirm-${Date.now()}`;
      const args: Record<string, unknown> = {
        confirmation_id: pendingPreview.id,
        ...(pendingPreview.total > 2000
          ? { acknowledged_total: pendingPreview.total }
          : {}),
      };
      emit({
        type: "tool-call",
        toolCallId: callId,
        toolName: "place_order",
        args,
      });

      const res = await mcp.callTool("place_order", args);
      emit({
        type: "tool-result",
        toolCallId: callId,
        toolName: "place_order",
        result: res.data,
        isError: res.isError,
      });
      toolTraces.push({
        toolCallId: callId,
        toolName: "place_order",
        args,
        ...(res.isError
          ? { error: (res.data as { error?: { code: string; message: string } })?.error }
          : { result: res.data }),
      });

      let reply: string;
      if (!res.isError) {
        placedOrder = res.data as OrderDto;
        emit({ type: "order-placed", order: placedOrder });
        reply = `Order placed! Order ID ${placedOrder.order_id} is ${placedOrder.status} for ₹${placedOrder.total} with an estimated delivery of ${placedOrder.eta_minutes} minutes.`;
      } else {
        const errMsg =
          (res.data as { error?: { message?: string } })?.error?.message ??
          "Could not place the order.";
        reply = `Order could not be placed: ${errMsg}`;
      }

      emit({ type: "text-delta", delta: reply });
      const cart = await viewCart(db, authUser.userId);
      emit({ type: "cart-update", cart });
      await db.insert(chatMessages).values({
        sessionId,
        userId: authUser.userId,
        role: "assistant",
        content: reply,
        toolCalls: toolTraces,
      });
      emit({ type: "done" });

      return {
        sessionId,
        reply,
        toolCalls: toolTraces,
        cart,
        preview: null,
        order: placedOrder,
        usage: {
          provider: "server",
          modelId: "confirmation-gate",
          inputTokens: 0,
          outputTokens: 0,
        },
      };
    }

    // 3. Load conversation history for LLM
    const historyRows = await db
      .select()
      .from(chatMessages)
      .where(
        and(
          eq(chatMessages.sessionId, sessionId),
          eq(chatMessages.userId, authUser.userId),
        ),
      )
      .orderBy(asc(chatMessages.createdAt))
      .limit(24);

    const messages: ModelMessage[] = historyRows
      .filter((r) => r.role === "user" || r.role === "assistant")
      .map((r) => ({
        role: r.role as "user" | "assistant",
        content: r.content,
      }));

    if (messages.length === 0 && userText) {
      messages.push({ role: "user", content: userText });
    }

    const wrapMcpTool = async (
      toolName: string,
      args: Record<string, unknown>,
    ) => {
      const callId = `${toolName}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      emit({ type: "tool-call", toolCallId: callId, toolName, args });
      const res = await mcp.callTool(toolName, args);
      emit({
        type: "tool-result",
        toolCallId: callId,
        toolName,
        result: res.data,
        isError: res.isError,
      });
      toolTraces.push({
        toolCallId: callId,
        toolName,
        args,
        ...(res.isError
          ? { error: (res.data as { error?: { code: string; message: string } })?.error }
          : { result: res.data }),
      });

      if (!res.isError) {
        if (toolName === "add_to_cart" || toolName === "view_cart") {
          const fullCart = await viewCart(db, authUser.userId);
          emit({ type: "cart-update", cart: fullCart });
        } else if (toolName === "preview_order") {
          latestPreview = res.data as PreviewOrderDto;
          emit({ type: "preview", preview: latestPreview });
        }
      }
      return res.data;
    };

    const tools = {
      search_restaurants: tool({
        description:
          "Search the user's city. Results already respect their diet and allergens, and include matching dishes.",
        inputSchema: SearchRestaurantsInputSchema,
        execute: async (args) => wrapMcpTool("search_restaurants", args),
      }),
      get_menu: tool({
        description:
          "Menu of one restaurant. Dishes unsafe for this user are left out.",
        inputSchema: z.object({ restaurant_id: RestaurantIdSchema }),
        execute: async (args) => wrapMcpTool("get_menu", args),
      }),
      add_to_cart: tool({
        description:
          "Add a dish, or set its quantity. quantity 0 with mode 'set' removes it.",
        inputSchema: AddToCartInputSchema,
        execute: async (args) => wrapMcpTool("add_to_cart", args),
      }),
      view_cart: tool({
        description: "Show the current cart.",
        inputSchema: z.object({}),
        execute: async () => wrapMcpTool("view_cart", {}),
      }),
      preview_order: tool({
        description:
          "Price the cart and get a confirmation_id. Always call this when the cart is ready and wait for user confirmation.",
        inputSchema: PreviewOrderInputSchema,
        execute: async (args) => {
          const statedBudget = extractStatedBudget(userText);
          const effectiveMaxTotal =
            statedBudget !== undefined
              ? args.max_total !== undefined
                ? Math.min(args.max_total, statedBudget)
                : statedBudget
              : args.max_total;
          const effectiveArgs =
            effectiveMaxTotal !== undefined
              ? { ...args, max_total: effectiveMaxTotal }
              : args;
          return wrapMcpTool("preview_order", effectiveArgs);
        },
      }),
      track_order: tool({
        description: "Get the current status of an order.",
        inputSchema: z.object({ order_id: z.string().uuid() }),
        execute: async (args) => wrapMcpTool("track_order", args),
      }),
      cancel_order: tool({
        description: "Cancel an order before preparation starts.",
        inputSchema: z.object({ order_id: z.string().uuid() }),
        execute: async (args) => wrapMcpTool("cancel_order", args),
      }),
    };

    const runWithModel = async (cfg: ModelConfig) => {
      const result = streamText({
        model: cfg.model,
        system: buildSystemPrompt(authUser, userText),
        messages,
        tools,
        stopWhen: stepCountIs(8),
      });

      let fullText = "";
      for await (const delta of result.textStream) {
        fullText += delta;
        emit({ type: "text-delta", delta });
      }
      const totalUsage = await result.totalUsage;
      return {
        reply: fullText.trim(),
        usage: {
          provider: cfg.provider,
          modelId: cfg.modelId,
          inputTokens: totalUsage.inputTokens ?? 0,
          outputTokens: totalUsage.outputTokens ?? 0,
        },
      };
    };

    const primary = getPrimaryModel();
    let outcome: {
      reply: string;
      usage: {
        provider: string;
        modelId: string;
        inputTokens: number;
        outputTokens: number;
      };
    };

    try {
      outcome = await runWithModel(primary);
    } catch (primaryErr) {
      const fallback = getFallbackModel();
      if (!fallback) throw primaryErr;
      outcome = await runWithModel(fallback);
    }

    const finalReply =
      outcome.reply ||
      "I checked your request. Let me know how you would like to proceed.";

    await db.insert(chatMessages).values({
      sessionId,
      userId: authUser.userId,
      role: "assistant",
      content: finalReply,
      toolCalls: toolTraces.length > 0 ? toolTraces : null,
    });

    await db
      .update(chatSessions)
      .set({ updatedAt: new Date() })
      .where(eq(chatSessions.id, sessionId));

    const cart = await viewCart(db, authUser.userId);
    emit({ type: "cart-update", cart });
    emit({ type: "usage", ...outcome.usage });
    emit({ type: "done" });

    return {
      sessionId,
      reply: finalReply,
      toolCalls: toolTraces,
      cart,
      preview: latestPreview,
      order: null,
      usage: outcome.usage,
    };
  } finally {
    if (ownMcp) {
      await mcp.close();
    }
  }
}
