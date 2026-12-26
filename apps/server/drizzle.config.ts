import { config } from "dotenv";
import { defineConfig } from "drizzle-kit";

config({ path: "../../.env" });

export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url:
      (process.env.DB_TARGET === "test"
        ? process.env.TEST_DATABASE_URL
        : process.env.DATABASE_URL) ?? "",
  },
});
