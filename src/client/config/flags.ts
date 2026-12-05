/**
 * 构建开关，由 vite.config.ts 的 define 注入。
 * 正式构建里 __SMOKE_HOOKS__ 被替换成 false，相关代码被 tree-shaking 去除。
 */
declare const __SMOKE_HOOKS__: boolean;

export const SMOKE_HOOKS: boolean = __SMOKE_HOOKS__;
