import { z } from "zod";
import { contentId, stringKey, vec2 } from "./common";

/**
 * 任务目标（程序设计 §2.5 的 Objective，按 kind 区分）。M1-15 实现击杀与收集两种；
 * M1-16 加入护送与对话（这两种没有 count，做一次就完成）。
 * 一个任务的目标按顺序完成：做完第 0 个才开始计第 1 个（存档里的 objectiveIndex）。
 */
export const killObjectiveSchema = z.strictObject({
  kind: z.literal("kill"),
  monsterId: contentId,
  count: z.number().int().positive(),
});

/** 收集：拾取掉落物或采集到 count 个 itemId 物品。交付时从背包里收走这么多件。 */
export const collectObjectiveSchema = z.strictObject({
  kind: z.literal("collect"),
  itemId: contentId,
  count: z.number().int().positive(),
});

/**
 * 护送（M1-16）：这个目标开始时，npcId 的 NPC 离开原位、变成跟着玩家走的护送对象（有血量，怪物会攻击它）。
 * 走到 destination 的 radius 格内目标完成，NPC 回到原位；途中被打死则任务失败，从任务日志里移除，可以重新接取。
 * destination 是 NPC 所在地图上的格坐标，必须可走。
 */
export const escortObjectiveSchema = z.strictObject({
  kind: z.literal("escort"),
  npcId: contentId,
  destination: vec2,
  radius: z.number().positive(),
  maxHp: z.number().int().positive(),
});

/** 对话（M1-16）：在和 npcId 的对话里选 choiceId 选项即完成。choiceId 必须是这个 NPC 的对话选项。 */
export const talkObjectiveSchema = z.strictObject({
  kind: z.literal("talk"),
  npcId: contentId,
  choiceId: contentId,
});

export const objectiveSchema = z.discriminatedUnion("kind", [
  killObjectiveSchema,
  collectObjectiveSchema,
  escortObjectiveSchema,
  talkObjectiveSchema,
]);

/** 任务（content/quests/<任务线>/<id>.json，ADR 0004）。 */
export const questSchema = z
  .strictObject({
    id: contentId,
    /** 任务名，任务追踪和任务界面（M1-20）显示。 */
    nameKey: stringKey,
    /** 任务线，例如 lighthouse。 */
    line: contentId,
    /** GDD §6 的四种类型之一：击杀、收集（M1-15），护送、对话（M1-16）。 */
    type: z.enum(["kill", "collect", "escort", "talk"]),
    /** 接取任务的 NPC（content/npcs/）。 */
    giverNpcId: contentId,
    /** 交付任务的 NPC。 */
    turnInNpcId: contentId,
    requiresLevel: z.number().int().min(1).max(10),
    /** 这些任务都交付过才能接取。 */
    requiresQuestIds: z.array(contentId),
    objectives: z.array(objectiveSchema).min(1),
    /** 物品奖励按物品定义里最低的品质发放；每件占一格背包。 */
    rewards: z.strictObject({
      xp: z.number().int().nonnegative(),
      gold: z.number().int().nonnegative(),
      itemIds: z.array(contentId),
    }),
    dialogueKeys: z.strictObject({ offer: stringKey, progress: stringKey, complete: stringKey }),
  })
  .superRefine((quest, ctx) => {
    quest.objectives.forEach((objective, i) => {
      if (objective.kind !== quest.type) {
        ctx.addIssue({
          code: "custom",
          message: `${quest.type} 类任务的目标不能是 ${objective.kind}`,
          path: ["objectives", i, "kind"],
        });
      }
    });
    if (quest.requiresQuestIds.includes(quest.id)) {
      ctx.addIssue({
        code: "custom",
        message: "前置任务不能是自己",
        path: ["requiresQuestIds"],
      });
    }
  });

export type QuestDef = z.infer<typeof questSchema>;
export type Objective = z.infer<typeof objectiveSchema>;
