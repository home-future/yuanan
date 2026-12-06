import { v1ToV2 } from "./v1-to-v2";

/** 一步迁移：把版本 from 的存档转成版本 to。run 只做结构转换，校验在 migrate() 末尾统一做。 */
export interface Migration {
  from: number;
  to: number;
  run(raw: unknown): unknown;
}

/** 迁移表，按版本顺序。每升一个版本在这里加一个文件（例如 v2-to-v3.ts）并登记。 */
export const MIGRATIONS: readonly Migration[] = [v1ToV2];
