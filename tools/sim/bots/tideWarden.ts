import type { ContentDb } from "../../../src/content";
import { distance, type Command, type GameState, type Vec2 } from "../../../src/sim";
import { tileSolid } from "../../../src/sim/geometry";
import { canUseSkill } from "./canUse";
import type { Bot } from "./types";

/** 离目标这么近就停下出手（技能射程 1.8，留一点余量）。 */
const MELEE_STOP = 1.5;
/** 探路：往前看这么远（格），碰撞盒半边长取得比玩家的 0.3 略大。 */
const PROBE = 0.2;
const PROBE_HALF = 0.32;

function boxClear(state: Readonly<GameState>, content: ContentDb, p: Vec2): boolean {
  const map = content.getMap(state.mapId);
  for (const dy of [-PROBE_HALF, PROBE_HALF])
    for (const dx of [-PROBE_HALF, PROBE_HALF])
      if (tileSolid(map, Math.floor(p.x + dx), Math.floor(p.y + dy))) return false;
  return true;
}

/** 简单走位：直线方向被墙挡住时，改走沿墙的两个垂直方向中没被挡、离目标更近的那个。 */
function steer(state: Readonly<GameState>, content: ContentDb, from: Vec2, to: Vec2): Vec2 {
  const len = distance(from, to) || 1;
  const dir = { x: (to.x - from.x) / len, y: (to.y - from.y) / len };
  const ahead = (d: Vec2): Vec2 => ({ x: from.x + d.x * PROBE, y: from.y + d.y * PROBE });
  if (boxClear(state, content, ahead(dir))) return dir;
  const options = [
    { x: -dir.y, y: dir.x },
    { x: dir.y, y: -dir.x },
  ].filter((d) => boxClear(state, content, ahead(d)));
  options.sort((a, b) => distance(ahead(a), to) - distance(ahead(b), to));
  return options[0] ?? dir;
}

/**
 * 潮卫单刷打法：走到怪身边，站定后按优先级出手。
 * 1. 血量低于一半 -> 坚守（不占公共冷却）
 * 2. 目标在读条 -> 盾击（打断）
 * 3. 怒意够 -> 碎浪
 * 4. 怒意够 -> 盾击
 * 5. 否则 -> 潮击（生成怒意）
 * 走位只做一件事：直线被墙挡住时沿墙绕。单刷不用嘲讽。机器人自己先判断冷却和怒意，避免提交必被拒绝的指令。
 */
export const tideWardenBot: Bot = {
  classId: "tide-warden",
  decide(state: Readonly<GameState>, content: ContentDb): Command[] {
    const player = state.player;
    const target = state.monsters.find((m) => !m.dead);
    if (!target || player.dead || player.cast) return [];

    const commands: Command[] = [];
    if (player.targetId !== target.id) commands.push({ type: "selectTarget", targetId: target.id });
    const dist = distance(player.pos, target.pos);
    if (dist > MELEE_STOP) {
      commands.push({ type: "move", dir: steer(state, content, player.pos, target.pos) });
      return commands;
    }
    if (player.moveDir) commands.push({ type: "move", dir: null });

    const use = (skillId: string): Command[] => [
      ...commands,
      { type: "useSkill", skillId, targetId: target.id },
    ];
    if (player.hp < player.maxHp * 0.5 && canUseSkill(state, content, "hold-fast"))
      return use("hold-fast");
    if (state.tick < player.gcdUntil) return commands;
    if (target.cast && canUseSkill(state, content, "shield-bash")) return use("shield-bash");
    if (canUseSkill(state, content, "breaking-wave")) return use("breaking-wave");
    if (canUseSkill(state, content, "shield-bash")) return use("shield-bash");
    if (canUseSkill(state, content, "tide-strike")) return use("tide-strike");
    return commands;
  },
};
