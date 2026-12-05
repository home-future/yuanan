import { defineConfig } from "vitest/config";

// 冒烟测试专用构建（--mode smoke）才带测试开关；正式构建里被替换成 false 并由 tree-shaking 去除（ADR 0006）。
export default defineConfig(({ mode }) => ({
  base: "./",
  define: {
    __SMOKE_HOOKS__: JSON.stringify(mode === "smoke"),
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: { phaser: ["phaser"] },
      },
    },
    chunkSizeWarningLimit: 1500,
  },
  server: { port: 5173 },
  test: {
    include: ["tests/unit/**/*.test.ts"],
    environment: "node",
  },
}));
