import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // tsconfig keeps `jsx: "preserve"` for Next.js; tests need Vite (Oxc) to compile JSX itself.
  oxc: {
    jsx: { runtime: "automatic" }
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url))
    }
  },
  test: {
    environment: "node",
    exclude: ["node_modules/**", "e2e/**", ".next/**"]
  }
});
