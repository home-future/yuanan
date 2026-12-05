import { z } from "zod";
import { contentId } from "./common";

export const monsterSchema = z.strictObject({
  id: contentId,
  tier: z.enum(["normal", "elite", "boss"]),
  level: z.number().int().min(1).max(10),
  maxHp: z.number().int().positive(),
});

export type MonsterDef = z.infer<typeof monsterSchema>;
