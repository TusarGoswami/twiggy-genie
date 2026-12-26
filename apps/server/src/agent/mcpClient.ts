import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { AuthUser } from "../auth/middleware.js";
import type { Database } from "../db/index.js";
import { createTwiggyMcpServer } from "../mcp/server.js";

export type McpToolRunner = {
  callTool: (
    name: string,
    args: Record<string, unknown>,
  ) => Promise<{ isError: boolean; data: unknown }>;
  close: () => Promise<void>;
};

export async function createInProcessMcpClient(
  db: Database,
  authUser: AuthUser,
): Promise<McpToolRunner> {
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  const server = createTwiggyMcpServer(db, authUser);
  const client = new Client({ name: "genie-agent", version: "1.0.0" });

  await Promise.all([
    server.connect(serverTransport),
    client.connect(clientTransport),
  ]);

  return {
    async callTool(name, args) {
      const res = await client.callTool({ name, arguments: args });
      if (res.isError) {
        const text =
          (res.content as Array<{ type: string; text?: string }>)?.[0]?.text ??
          "{}";
        try {
          return { isError: true, data: JSON.parse(text) };
        } catch {
          return { isError: true, data: { error: { message: text } } };
        }
      }
      if (res.structuredContent !== undefined) {
        return { isError: false, data: res.structuredContent };
      }
      const text =
        (res.content as Array<{ type: string; text?: string }>)?.[0]?.text ??
        "{}";
      try {
        return { isError: false, data: JSON.parse(text) };
      } catch {
        return { isError: false, data: text };
      }
    },
    async close() {
      await client.close();
      await server.close();
    },
  };
}
