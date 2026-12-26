// Run inside the twiggy-genie folder: node setup.mjs
import { mkdirSync, writeFileSync, existsSync } from "node:fs";

const dirs = [
    "docs/dataset",
    "apps/web",
    "apps/server/src/api",
    "apps/server/src/mcp",
    "apps/server/src/agent",
    "apps/server/src/db",
    "apps/server/src/auth",
    "packages/shared/src/policy",
    "evals",
];
for (const d of dirs) mkdirSync(d, { recursive: true });

// Existing files are never overwritten.
const files = {
    "package.json": JSON.stringify({ name: "twiggy-genie", private: true }, null, 2) + "\n",
    "pnpm-workspace.yaml": 'packages:\n  - "apps/*"\n  - "packages/*"\n',
    ".gitignore": "node_modules/\n.env\n.env.*\n!.env.example\n.next/\ndist/\n",
    ".env.example": "DATABASE_URL=\nSESSION_SECRET=\nMODEL_PROVIDER=\nMODEL_ID=\nMODEL_API_KEY=\n",
    "README.md": "# Twiggy Genie\n",
    "ARCHITECTURE.md": "# Architecture\n",
};
for (const [path, text] of Object.entries(files)) {
    if (!existsSync(path)) writeFileSync(path, text);
}

const needed = [
    "MASTER_PROMPT.md", "brief.md", "SKILL.md", "schema.ts", "tools.ts",
    "dataset/README.md", "dataset/restaurants.json", "dataset/dishes.json", "dataset/intents.json",
];
const missing = needed.filter((f) => !existsSync(`docs/${f}`));
console.log("Folder structure ready.");
console.log(missing.length ? `Add these to docs/: ${missing.join(", ")}` : "All docs are in place.");