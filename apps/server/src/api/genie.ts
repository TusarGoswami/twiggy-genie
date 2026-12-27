import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { and, asc, desc, eq } from "drizzle-orm";
import * as z from "zod";
import { requireAuth, type AppEnv } from "../auth/middleware.js";
import { chatMessages, chatSessions } from "../db/schema.js";
import { runGenieTurn } from "../agent/genie.js";
import { trackOrder } from "../services/orders.js";
import { ServiceError } from "../services/errors.js";
import {
  getContextSuggestions,
  getUsualSuggestions,
} from "../services/suggestions.js";

const ChatRequestSchema = z.object({
  sessionId: z.string().uuid().optional(),
  message: z.string().trim().min(1).max(2000),
});

const ConfirmRequestSchema = z.object({
  sessionId: z.string().uuid().optional(),
  acknowledgedTotal: z.number().optional(),
});

export function createGenieRoutes() {
  const app = new Hono<AppEnv>();

  app.use("/chat", requireAuth);
  app.use("/chat/*", requireAuth);
  app.use("/suggestions/*", requireAuth);
  app.use("/orders/*/stream", requireAuth);

  app.get("/chat/sessions", async (c) => {
    const authUser = c.get("authUser");
    const db = c.get("db");
    const sessions = await db
      .select()
      .from(chatSessions)
      .where(eq(chatSessions.userId, authUser.userId))
      .orderBy(desc(chatSessions.updatedAt))
      .limit(20);
    return c.json({ sessions });
  });

  app.get("/chat/sessions/:id", async (c) => {
    const idParsed = z.string().uuid().safeParse(c.req.param("id"));
    if (!idParsed.success) {
      return c.json(
        { error: { code: "VALIDATION_ERROR", message: "Invalid session ID." } },
        400,
      );
    }
    const authUser = c.get("authUser");
    const db = c.get("db");

    const [session] = await db
      .select()
      .from(chatSessions)
      .where(
        and(
          eq(chatSessions.id, idParsed.data),
          eq(chatSessions.userId, authUser.userId),
        ),
      )
      .limit(1);

    if (!session) {
      return c.json(
        { error: { code: "NOT_FOUND", message: "Chat session not found." } },
        404,
      );
    }

    const messages = await db
      .select()
      .from(chatMessages)
      .where(
        and(
          eq(chatMessages.sessionId, session.id),
          eq(chatMessages.userId, authUser.userId),
        ),
      )
      .orderBy(asc(chatMessages.createdAt));

    return c.json({ session, messages });
  });

  app.post("/chat", async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = ChatRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid chat request.",
          },
        },
        400,
      );
    }

    const db = c.get("db");
    const authUser = c.get("authUser");

    return streamSSE(c, async (stream) => {
      try {
        await runGenieTurn({
          db,
          authUser,
          sessionId: parsed.data.sessionId,
          message: parsed.data.message,
          onEvent: (event) => {
            void stream.writeSSE({
              event: event.type,
              data: JSON.stringify(event),
            });
          },
        });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Genie failed to respond.";
        await stream.writeSSE({
          event: "error",
          data: JSON.stringify({ type: "error", message }),
        });
      }
    });
  });

  app.post("/chat/confirm", async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const parsed = ConfirmRequestSchema.safeParse(body ?? {});
    if (!parsed.success) {
      return c.json(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid confirm request.",
          },
        },
        400,
      );
    }

    const result = await runGenieTurn({
      db: c.get("db"),
      authUser: c.get("authUser"),
      sessionId: parsed.data.sessionId,
      confirm: true,
      acknowledgedTotal: parsed.data.acknowledgedTotal,
    });
    return c.json(result);
  });

  app.get("/orders/:id/stream", async (c) => {
    const idParsed = z.string().uuid().safeParse(c.req.param("id"));
    if (!idParsed.success) {
      return c.json(
        { error: { code: "VALIDATION_ERROR", message: "Invalid order ID." } },
        400,
      );
    }

    const db = c.get("db");
    const authUser = c.get("authUser");
    const orderId = idParsed.data;

    try {
      await trackOrder(db, authUser, orderId);
    } catch (err) {
      if (err instanceof ServiceError) {
        return c.json(
          { error: { code: err.code, message: err.message } },
          err.status,
        );
      }
      throw err;
    }

    return streamSSE(c, async (stream) => {
      let active = true;
      stream.onAbort(() => {
        active = false;
      });

      let lastStatus: string | null = null;
      while (active) {
        const order = await trackOrder(db, authUser, orderId);
        if (order.status !== lastStatus) {
          lastStatus = order.status;
          await stream.writeSSE({
            event: "status",
            data: JSON.stringify(order),
          });
        }
        if (order.status === "DELIVERED" || order.status === "CANCELLED") {
          break;
        }
        await stream.sleep(5000);
      }
    });
  });

  app.get("/suggestions/usual", async (c) => {
    const suggestions = await getUsualSuggestions(
      c.get("db"),
      c.get("authUser"),
    );
    return c.json({ suggestions });
  });

  app.get("/suggestions/context", async (c) => {
    const context = await getContextSuggestions(c.get("authUser"));
    return c.json(context);
  });

  return app;
}
