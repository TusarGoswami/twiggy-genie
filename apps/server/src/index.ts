import "dotenv/config";
import { serve } from "@hono/node-server";
import { getDb } from "./db/index.js";
import { createApp } from "./app.js";

const port = Number(process.env.PORT ?? 4000);
const db = getDb();
const app = createApp({ db });

serve({ fetch: app.fetch, port }, (info) => {
  console.log(`Twiggy server listening on http://localhost:${info.port}`);
});
