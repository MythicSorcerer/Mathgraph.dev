import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "path";

// Minimal Vitest config for this project. We use the Node environment
// because none of the pure lib modules need a DOM. The src/app/ files
// (React components) are tested via their lib deps rather than through
// a React Testing Library tree.
export default defineConfig({
  plugins: [
    // Vite JSX support. Not strictly needed for the pure lib tests,
    // but included in case someone adds component tests later.
    react(),
  ],
  test: {
    environment: "node",
    globals: true,
    include: ["src/**/__tests__/**/*.test.ts"],
    // Fast mode: don't watch by default (use `vitest` for watch mode).
    watch: false,
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
});