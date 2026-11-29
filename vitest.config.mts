import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

const alias = { "@": fileURLToPath(new URL("./src", import.meta.url)) };

export default defineConfig({
  plugins: [react()],
  resolve: { alias },
  test: {
    projects: [
      {
        // Pure logic and components: parser, analytics, mapping, migration planning.
        extends: true,
        test: {
          name: "unit",
          environment: "jsdom",
          globals: true,
          setupFiles: ["./src/test/setup.ts"],
          include: ["src/**/*.test.{ts,tsx}"],
          exclude: ["src/**/*.cloud.test.ts", "e2e/**", "node_modules/**"],
        },
      },
      {
        // Real Supabase (local Docker stack or a dedicated test project).
        // Auth, RLS, CRUD, transactions, sync, migration, backup. No mocks.
        extends: true,
        test: {
          name: "cloud",
          environment: "node",
          globals: true,
          include: ["src/**/*.cloud.test.ts"],
          fileParallelism: false,
          testTimeout: 30_000,
          hookTimeout: 30_000,
        },
      },
    ],
  },
});
