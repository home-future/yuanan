import { z } from "zod";
import { contentId, stringKey } from "./common";

/**
 * 对话选项。玩家选它时：
 * - 有 next：转到同一 NPC 的 next 节点；
 * - opensShop 为 true：结束对话并打开出售界面（只有商人可以用）；
 * - 两者都没有：结束对话。
 * id 在同一个 NPC 的全部节点里唯一，dialogueChoice 指令只带 choiceId（程序设计 §2.3）。
 */
export const dialogueChoiceSchema = z.strictObject({
  id: contentId,
  textKey: stringKey,
  next: contentId.optional(),
  opensShop: z.literal(true).optional(),
});

/** 对话节点：NPC 说的一段话和玩家可选的回答。 */
export const dialogueNodeSchema = z.strictObject({
  id: contentId,
  textKey: stringKey,
  choices: z.array(dialogueChoiceSchema).min(1),
});

/** NPC（content/npcs/<id>.json）。位置在地图的 npcs 对象层（MapData.npcPlacements）。 */
export const npcSchema = z
  .strictObject({
    id: contentId,
    nameKey: stringKey,
    /** 名字下面的头衔，例如"铁匠"。 */
    titleKey: stringKey,
    /** 只给客户端，规则层不读（ADR 0009）；精灵至少要有 idle、walk 两种动画。 */
    spriteId: contentId,
    /** 商人：可以向他出售背包里的物品（sell 指令）。商人的对话里必须有 opensShop 选项。 */
    vendor: z.boolean(),
    /** 对话节点；第一个是交互时的开场白。 */
    dialogue: z.array(dialogueNodeSchema).min(1),
  })
  .superRefine((npc, ctx) => {
    const nodeIds = new Set<string>();
    npc.dialogue.forEach((node, i) => {
      if (nodeIds.has(node.id)) {
        ctx.addIssue({
          code: "custom",
          message: `对话节点 id "${node.id}" 重复`,
          path: ["dialogue", i, "id"],
        });
      }
      nodeIds.add(node.id);
    });
    const choiceIds = new Set<string>();
    let shop = false;
    npc.dialogue.forEach((node, i) => {
      node.choices.forEach((choice, j) => {
        const path = ["dialogue", i, "choices", j];
        if (choiceIds.has(choice.id)) {
          ctx.addIssue({ code: "custom", message: `对话选项 id "${choice.id}" 重复`, path });
        }
        choiceIds.add(choice.id);
        if (choice.next !== undefined && !nodeIds.has(choice.next)) {
          ctx.addIssue({
            code: "custom",
            message: `选项 "${choice.id}" 的 next 指向不存在的节点 "${choice.next}"`,
            path,
          });
        }
        if (choice.next !== undefined && choice.opensShop) {
          ctx.addIssue({
            code: "custom",
            message: `选项 "${choice.id}" 不能同时有 next 和 opensShop`,
            path,
          });
        }
        if (choice.opensShop) shop = true;
      });
    });
    if (shop && !npc.vendor) {
      ctx.addIssue({
        code: "custom",
        message: "不是商人（vendor 为 false）却有 opensShop 选项",
        path: ["vendor"],
      });
    }
    if (npc.vendor && !shop) {
      ctx.addIssue({
        code: "custom",
        message: "商人的对话里没有 opensShop 选项，玩家打不开出售界面",
        path: ["dialogue"],
      });
    }
  });

export type NpcDef = z.infer<typeof npcSchema>;
export type DialogueNode = z.infer<typeof dialogueNodeSchema>;
export type DialogueChoice = z.infer<typeof dialogueChoiceSchema>;
