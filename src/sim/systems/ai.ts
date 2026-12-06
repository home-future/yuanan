import type { ContentDb } from "../../content";
import { distance, lineClear } from "../geometry";
import { nextFloat } from "../rng";
import { getCombatant, isHostile } from "../combatants";
import { addThreat, clearForcedTarget, currentTargetId } from "../threat";
import type { GameState, MonsterState, SimEvent } from "../types";
import { beginSkill, checkUseSkill } from "./casting";

/** 回归时离出生点这么近就算到家。 */
const HOME_EPSILON = 0.05;

function leash(monster: MonsterState): void {
  monster.ai = "leash";
  monster.threat = [];
  monster.cast = null;
  clearForcedTarget(monster);
}

/** 回到出生点：满血、清状态、回到待机。 */
function arriveHome(monster: MonsterState): void {
  monster.pos = { x: monster.home.x, y: monster.home.y };
  monster.hp = monster.maxHp;
  monster.statuses = [];
  monster.mitigations = [];
  monster.threat = [];
  clearForcedTarget(monster);
  monster.ai = "idle";
}

/**
 * step 第 4 步：怪物选目标、换状态、决定用哪个技能。
 * 技能走与玩家相同的 checkUseSkill / beginSkill，冷却规则一致。
 */
export function aiSystem(state: GameState, content: ContentDb, events: SimEvent[]): void {
  const player = state.player;
  const map = content.getMap(state.mapId);

  for (const monster of state.monsters) {
    if (monster.dead) continue;
    const def = content.getMonster(monster.defId);

    if (monster.ai === "leash") {
      if (distance(monster.pos, monster.home) <= HOME_EPSILON) arriveHome(monster);
      continue;
    }

    if (monster.ai === "idle") {
      // 先看玩家，再看护送对象（M1-16）：进入警戒范围且视线通畅的第一个
      const seen = [player, ...state.escorts].find(
        (c) =>
          !c.dead &&
          distance(monster.pos, c.pos) <= def.aggroRange &&
          lineClear(map, monster.pos, c.pos),
      );
      if (!seen) continue;
      addThreat(monster, seen.id, 1);
      monster.ai = "chase";
    }

    // chase / fight：目标没了或被拉得太远就回归。嘲讽生效时目标是嘲讽者（threat.ts）
    const targetId = currentTargetId(state, monster);
    const found = targetId === null ? undefined : getCombatant(state, targetId);
    const target = found && !found.dead && isHostile(state, monster, found) ? found : null;
    if (!target || distance(monster.pos, monster.home) > def.leashRange) {
      leash(monster);
      continue;
    }

    monster.ai = distance(monster.pos, target.pos) <= def.attackRange ? "fight" : "chase";
    if (monster.cast) continue;

    // 能用的技能里按权重抽一个（用 state.rng，可复现）
    const distToTarget = distance(monster.pos, target.pos);
    const candidates = def.skills.filter(
      (entry) =>
        distToTarget >= (entry.minRange ?? 0) &&
        checkUseSkill(state, content, monster, entry.skillId, target.id) === null,
    );
    if (candidates.length === 0) continue;
    const total = candidates.reduce((sum, c) => sum + c.weight, 0);
    let roll = nextFloat(state.rng) * total;
    const chosen =
      candidates.find((c) => {
        roll -= c.weight;
        return roll < 0;
      }) ?? candidates[candidates.length - 1];
    if (chosen) beginSkill(state, content, monster, chosen.skillId, target.id, events);
  }
}
