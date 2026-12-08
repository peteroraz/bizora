import { defineConfig } from "vitest/config";

// Component tests (ADR-096) use React's automatic JSX, as Next does; tsconfig keeps "preserve" for Next itself.
export default defineConfig({ esbuild: { jsx: "automatic" } });
