import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

const simBoundary = {
  paths: [
    { name: "phaser", message: "src/sim 是规则层，不得引用 Phaser（ADR 0001/0002）。" },
    { name: "vite", message: "src/sim 不得引用构建工具。" },
  ],
  patterns: [
    { group: ["**/client", "**/client/**"], message: "规则层不得依赖表现层。" },
    { group: ["node:*", "fs", "path"], message: "规则层不得读文件系统，由 tools/ 装入内容。" },
  ],
};

export default tseslint.config(
  {
    ignores: [
      "dist",
      "dist-smoke",
      "node_modules",
      "docs",
      "playwright-report",
      "test-results",
      "sim-report",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.ts"],
    languageOptions: { globals: { ...globals.es2021 } },
  },
  {
    files: ["src/client/**/*.ts", "tests/smoke/**/*.ts"],
    languageOptions: { globals: { ...globals.browser } },
  },
  {
    files: ["tools/**/*.ts", "tests/**/*.ts", "*.ts", "*.js"],
    languageOptions: { globals: { ...globals.node } },
  },
  {
    // 规则层：纯 TS，不引用 phaser / window / document / localStorage（程序设计 §1.1）
    files: ["src/sim/**/*.ts"],
    rules: {
      "no-restricted-imports": ["error", simBoundary],
      "no-restricted-globals": [
        "error",
        { name: "window", message: "规则层不得使用 window。" },
        { name: "document", message: "规则层不得使用 document。" },
        { name: "localStorage", message: "规则层不得使用 localStorage。" },
        { name: "Date", message: "时间以 tick 计，不用 Date（ADR 0001）。" },
      ],
      "no-restricted-properties": [
        "error",
        { object: "Math", property: "random", message: "使用可播种的 PRNG（src/sim/rng.ts）。" },
      ],
    },
  },
  {
    // 内容层不依赖规则层、存档层和表现层
    files: ["src/content/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["**/sim", "**/sim/**", "**/client", "**/client/**", "**/save", "**/save/**"],
            },
          ],
        },
      ],
    },
  },
);
