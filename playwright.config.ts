import { defineConfig, devices } from "@playwright/test";

const PORT = 4173;

export default defineConfig({
  testDir: "tests/smoke",
  testMatch: "**/*.smoke.ts",
  fullyParallel: false,
  forbidOnly: !!process.env["CI"],
  retries: process.env["CI"] ? 1 : 0,
  reporter: process.env["CI"] ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    ...devices["Desktop Chrome"],
    baseURL: `http://127.0.0.1:${PORT}`,
    // 本机没有 Playwright 自带浏览器时：PW_CHANNEL=chrome pnpm test:smoke
    channel: process.env["PW_CHANNEL"],
    trace: "retain-on-failure",
  },
  webServer: {
    // 冒烟构建带测试开关，输出到 dist-smoke；正式产物 dist/ 另行检查。
    command: `pnpm build:smoke && pnpm exec vite preview --outDir dist-smoke --host 127.0.0.1 --port ${PORT} --strictPort`,
    url: `http://127.0.0.1:${PORT}`,
    reuseExistingServer: !process.env["CI"],
    timeout: 120_000,
  },
});
