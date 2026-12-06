import { describe, expect, it } from "vitest";
import { buildContentDb, checkMonsterRoster, validateContent } from "../../../src/content";
import {
  createNewGame,
  step,
  type GameState,
  type MonsterState,
  type SimEvent,
} from "../../../src/sim";
import { lineClear } from "../../../src/sim/geometry";
import { loadContentFromFs } from "../../../tools/content/loadFs";
import { mistMageBot } from "../../../tools/sim/bots/mistMage";

/** M1-08：灯塔湾的 3 种普通怪、2 种精英怪，用真实内容测。 */
const raw = () => loadContentFromFs(new URL("../../../content/", import.meta.url));
const real = buildContentDb(raw());
const MAP = "lighthouse-bay";
const MONSTER_IDS = [
  "kelp-shambler",
  "tide-crawler",
  "cave-flitter",
  "barnacle-brute",
  "tide-seer",
];

/** 新开一局，只留下 defId 的第一只怪，其余的标成已死、永不重生，避免干扰。 */
function soloGame(
  defId: string,
  options: { classId?: string; level?: number } = {},
): { state: GameState; monster: MonsterState } {
  const state = createNewGame(real, {
    mapId: MAP,
    classId: options.classId ?? "mist-mage",
    name: "测试",
    seed: 7,
    level: options.level ?? 8,
  });
  const monster = state.monsters.find((m) => m.defId === defId);
  if (!monster) throw new Error(`地图上没有 ${defId}`);
  for (const other of state.monsters) {
    if (other === monster) continue;
    other.dead = true;
    other.respawnAt = 1e9;
  }
  return { state, monster };
}

/** 把玩家放到离怪 dist 格、可走且视线通畅的位置。 */
function placeNear(state: GameState, monster: MonsterState, dist: number): void {
  const map = real.getMap(MAP);
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const pos = { x: monster.home.x + dist * Math.cos(a), y: monster.home.y + dist * Math.sin(a) };
    if (map.tiles[Math.floor(pos.y)]?.[Math.floor(pos.x)] !== ".") continue;
    if (!lineClear(map, pos, monster.home)) continue;
    state.player.pos = pos;
    return;
  }
  throw new Error(`${monster.defId} 附近找不到站位`);
}

describe("M1-08 怪物名册", () => {
  it("真实内容：3 种普通怪、2 种精英怪（另有 1 个首领），等级 1–10，都有刷新点，名册检查无错误", () => {
    const tiers = Object.values(real.monsters).map((m) => m.tier);
    expect(tiers.filter((t) => t === "normal")).toHaveLength(3);
    expect(tiers.filter((t) => t === "elite")).toHaveLength(2);
    for (const m of Object.values(real.monsters)) {
      expect(m.level).toBeGreaterThanOrEqual(1);
      expect(m.level).toBeLessThanOrEqual(10);
      expect(m.lootTableId in real.loot).toBe(true);
    }
    const spawned = new Set(real.getMap(MAP).monsterSpawns.map((s) => s.monsterId));
    // 另有首领「锈锚」（M1-09）的刷新点
    expect([...spawned].sort()).toEqual([...MONSTER_IDS, "rust-anchor"].sort());
    expect(checkMonsterRoster(real)).toEqual([]);
  });

  it("名册检查：精英怪不比同级普通怪强、缺读条技能、没有刷新点时报错", () => {
    const r = raw();
    (r.monsters["tide-seer"] as { stats: { maxHp: number } }).stats.maxHp = 10;
    (r.monsters["barnacle-brute"] as { skills: unknown[] }).skills = [
      { skillId: "brute-pincer", weight: 1 },
    ];
    const db = buildContentDb(r);
    const errors = checkMonsterRoster({
      ...db,
      maps: { [MAP]: { ...db.getMap(MAP), monsterSpawns: [] } },
    });
    expect(errors.join("\n")).toMatch(/tide-seer.*maxHp 和 power 应高于/);
    expect(errors.join("\n")).toMatch(/barnacle-brute.*读条技能/);
    expect(errors.join("\n")).toMatch(/kelp-shambler.json: 没有任何地图的刷新点/);
  });

  it("掉落表引用：怪物引用不存在的掉落表、掉落表引用不存在的物品或品质时报错", () => {
    const r = raw();
    (r.monsters["kelp-shambler"] as { lootTableId: string }).lootTableId = "no-such-loot";
    (r.loot["tide-seer-loot"] as { entries: { itemId: string }[] }).entries[0]!.itemId = "no-item";
    const result = validateContent(r);
    expect(result.ok).toBe(false);
    expect(result.errors.join("\n")).toMatch(
      /kelp-shambler.json: 引用了不存在的掉落表 "no-such-loot"/,
    );
    expect(result.errors.join("\n")).toMatch(/tide-seer-loot.json: 引用了不存在的物品 "no-item"/);
  });
});

describe("M1-08 重生", () => {
  it.each(MONSTER_IDS)("%s 死后正好在 respawnTicks 后于刷新点满血重生", (defId) => {
    const { state, monster } = soloGame(defId);
    const def = real.getMonster(defId);
    const respawnTicks = def.respawnTicks ?? Number.NaN;
    placeNear(state, monster, 4);
    monster.hp = 1;
    const xpBefore = state.player.xp;
    const events = step(
      state,
      [{ type: "useSkill", skillId: "kindle", targetId: monster.id }],
      real,
    );
    // 火种有读条：推进到怪死
    const all: SimEvent[] = [...events];
    for (let i = 0; i < 40 && !monster.dead; i++) all.push(...step(state, [], real));
    expect(monster.dead).toBe(true);
    expect(all.some((e) => e.type === "death" && e.entityId === monster.id)).toBe(true);
    expect(state.player.xp).toBeGreaterThan(xpBefore); // 发放经验
    const diedAt = state.tick - 1;
    expect(monster.respawnAt).toBe(diedAt + respawnTicks);

    while (state.tick < diedAt + respawnTicks) step(state, [], real);
    expect(monster.dead).toBe(true); // 到点之前一直是死的
    step(state, [], real);
    expect(monster.dead).toBe(false);
    expect(monster.hp).toBe(def.stats.maxHp);
    expect(monster.pos).toEqual(monster.home);
    expect(monster.respawnAt).toBeNull();
  });
});

describe("M1-08 精英怪的施法可被打断", () => {
  it.each([
    ["barnacle-brute", "shell-crush"],
    ["tide-seer", "drowning-hex"],
  ])(
    "%s 读条 %s 时被潮卫盾击打断：castInterrupted(interrupted)，该技能进入 2 秒冷却",
    (defId, skillId) => {
      const { state, monster } = soloGame(defId, { classId: "tide-warden", level: 8 });
      placeNear(state, monster, 1.2);
      state.player.resource!.value = 100;
      monster.ai = "fight";
      monster.threat = [{ sourceId: state.player.id, value: 10 }];
      monster.cast = {
        skillId,
        targetId: state.player.id,
        startedAt: state.tick,
        endsAt: state.tick + real.getSkill(skillId).castTicks,
      };
      const events = step(
        state,
        [{ type: "useSkill", skillId: "shield-bash", targetId: monster.id }],
        real,
      );
      const interrupted = events.find((e) => e.type === "castInterrupted");
      expect(interrupted).toEqual({
        type: "castInterrupted",
        entityId: monster.id,
        skillId,
        reason: "interrupted",
      });
      expect(monster.cast === null || monster.cast.skillId !== skillId).toBe(true);
      expect(monster.cooldowns[skillId]).toBeGreaterThanOrEqual(state.tick - 1 + 40);
    },
  );

  it("没有被打断时，精英怪会自己开始读条（AI 会选读条技能）", () => {
    const { state, monster } = soloGame("tide-seer", { level: 9 });
    placeNear(state, monster, 5);
    const events: SimEvent[] = [];
    for (let i = 0; i < 400; i++) events.push(...step(state, [], real));
    const started = events.filter((e) => e.type === "castStart" && e.entityId === monster.id);
    expect(started.length).toBeGreaterThan(0);
  });
});

describe("M1-08 每种怪都能被打死并发放经验", () => {
  it.each(MONSTER_IDS)("比 %s 高一级的雾术师站桩施法能打死它，并得到经验", (defId) => {
    const def = real.getMonster(defId);
    const { state, monster } = soloGame(defId, { level: Math.min(9, def.level + 1) });
    placeNear(state, monster, 6);
    const xpBefore = state.player.xp;
    const levelBefore = state.player.level;
    for (let i = 0; i < 2400 && !monster.dead && !state.player.dead; i++) {
      step(state, mistMageBot.decide(state, real), real);
    }
    expect(state.player.dead, "玩家没有被打死").toBe(false);
    expect(monster.dead).toBe(true);
    expect(state.player.level * 1e6 + state.player.xp).toBeGreaterThan(
      levelBefore * 1e6 + xpBefore,
    );
  });
});
