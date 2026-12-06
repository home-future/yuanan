import { INVENTORY_SIZE } from "../../sim/constants";
import type { Migration } from "./index";

/**
 * v1（M1-01：只有职业、名字、等级、经验）-> v2（M1-23：完整存档）。
 * v1 没有记录的部分按新角色补齐：没有装备、空背包、没有金币和任务、没有世界标记。
 * 位置与随机数状态记为 null（读档时放在出生点、用新种子）。
 * 地图记为灯塔湾：v1 存档都是在只有这一张世界地图的构建里写出的。
 */
export const v1ToV2: Migration = {
  from: 1,
  to: 2,
  run(raw: unknown): unknown {
    const old = raw as Record<string, unknown>;
    const character = old["character"];
    return {
      schemaVersion: 2,
      savedAt: old["savedAt"],
      character:
        typeof character === "object" && character !== null
          ? { ...(character as Record<string, unknown>), equipment: {} }
          : character,
      inventory: { gold: 0, slots: Array.from({ length: INVENTORY_SIZE }, () => null) },
      quests: { active: [], completed: [] },
      world: { mapId: "lighthouse-bay", pos: null, flags: [], rngState: null },
    };
  },
};
