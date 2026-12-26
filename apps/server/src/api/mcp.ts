import { Hono } from "hono";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { requireBearerAuth, type AppEnv } from "../auth/middleware.js";
import { createTwiggyMcpServer } from "../mcp/server.js";

export function createMcpRoutes() {
  const app = new Hono<AppEnv>();

  app.use("*", requireBearerAuth);

  app.all("/", async (c) => {
    const db = c.get("db");
    const authUser = c.get("authUser");

    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });
    const server = createTwiggyMcpServer(db, authUser);
    await server.connect(transport);

    return transport.handleRequest(c.req.raw);
  });

  return app;
}
