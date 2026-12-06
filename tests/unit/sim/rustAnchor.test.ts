import { describe, expect, it } from "vitest";
import { bossDefeatedFlag, buildContentDb, validateContent } from "../../../src/content";
import { createNewGame, step, type GameState, type MonsterState } from "../../../src/sim";
import { loadContentFromFs } from "../../../tools/content/loadFs";

/** M1-09：首领「锈锚」，用真实内容测。机制清单见 docs/boss-rust-anchor.md。 */
const raw = () => loadContentFromFs(new URL("../../../content/", import.meta.url));
const real = buildContentDb(raw());
const MAP = "lighthouse-bay";
const BOSS = "rust-anchor";
const FLAG = "boss.rust-anchor.defeated";

function bossGame(worldFlags?: string[]): { state: GameState; boss: MonsterState | undefined } {
  const state = createNewGame(real, {
    mapId: MAP,
    classId: "mist-mage",
    name: "测试",
    seed: 3,
    level: 9,
    ...(worldFlags ? { worldFlags } : {}),
  });
  return { state, boss: state.monsters.find((m) => m.defId === BOSS) };
}

describe("M1-09 锈锚：内容", () => {
  it("锈锚是首领，不重生（respawnTicks 为 null），地图上有刷新点", () => {
    const def = real.getMonster(BOSS);
    expect(def.tier).toBe("boss");
    expect(def.respawnTicks).toBeNull();
    expect(real.getMap(MAP).monsterSpawns.some((s) => s.monsterId === BOSS)).toBe(true);
    expect(bossDefeatedFlag(BOSS)).toBe(FLAG);
  });

  it("Schema：首领写了 respawnTicks、非首领写 null 都报错", () => {
    const r = raw();
    (r.monsters[BOSS] as { respawnTicks: number | null }).respawnTicks = 600;
    (r.monsters["tide-crawler"] as { respawnTicks: number | null }).respawnTicks = null;
    const result = validateContent(r);
    expect(result.ok).toBe(false);
    const text = result.errors.join("\n");
    expect(text).toMatch(/rust-anchor.*首领不重生/);
    expect(text).toMatch(/tide-crawler.*非首领必须有 respawnTicks/);
  });

  it("沉锚重砸是可被打断的读条技能；锈蚀锁链只在目标离得远（minRange）时使用", () => {
    const def = real.getMonster(BOSS);
    expect(real.getSkill("anchor-slam").castTicks).toBeGreaterThan(0);
    expect(def.skills.find((s) => s.skillId === "rust-chain")?.minRange).toBeGreaterThan(
      def.attackRange,
    );
  });
});

describe("M1-09 锈锚：死亡后不重生", () => {
  it("首领死亡：写入 boss.rust-anchor.defeated 标记，之后一直不重生、不重复发经验", () => {
    const { state, boss } = bossGame();
    if (!boss) throw new Error("地图上没有锈锚");
    expect(state.world.flags).toEqual([]);
    boss.hp = 1;
    boss.dead = true;
    const levelXp = () => state.player.level * 1e6 + state.player.xp;
    const before = levelXp();
    const events = step(state, [], real);
    expect(events.filter((e) => e.type === "death" && e.entityId === boss.id)).toHaveLength(1);
    expect(state.world.flags).toEqual([FLAG]);
    expect(boss.respawnAt).toBeNull();
    const afterKill = levelXp();
    expect(afterKill).toBeGreaterThan(before);

    // 远超任何怪物的重生时间
    const deathsLater: number[] = [];
    for (let i = 0; i < 2400; i++) {
      for (const e of step(state, [], real)) {
        if (e.type === "death" && e.entityId === boss.id) deathsLater.push(state.tick);
      }
    }
    expect(boss.dead).toBe(true);
    expect(boss.hp).toBe(0);
    expect(deathsLater).toEqual([]);
    expect(levelXp()).toBe(afterKill);
    expect(state.world.flags).toEqual([FLAG]);
  });

  it("同一局里的普通怪照常重生（对照）", () => {
    const { state } = bossGame();
    const crawler = state.monsters.find((m) => m.defId === "tide-crawler");
    if (!crawler) throw new Error("没有潮裔爬行者");
    crawler.hp = 0;
    crawler.dead = true;
    step(state, [], real);
    expect(crawler.respawnAt).not.toBeNull();
    expect(state.world.flags).toEqual([]);
  });

  it("世界状态里已有标记时，新开局（读档）不再生成锈锚，其余怪照常生成", () => {
    const fresh = bossGame();
    const { state, boss } = bossGame([FLAG]);
    expect(boss).toBeUndefined();
    expect(state.world.flags).toEqual([FLAG]);
    expect(state.monsters).toHaveLength(fresh.state.monsters.length - 1);
  });

  it("世界标记可往返序列化", () => {
    const { state, boss } = bossGame();
    if (!boss) throw new Error("地图上没有锈锚");
    boss.dead = true;
    step(state, [], real);
    const copy = JSON.parse(JSON.stringify(state)) as GameState;
    expect(copy.world).toEqual({ flags: [FLAG] });
  });
});
