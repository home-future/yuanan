import { describe, expect, it } from "vitest";
import { SaveScheduler } from "../../../src/client/save/SaveScheduler";
import {
  buildContentDb,
  respawnPosition,
  safeZoneRespawnPoint,
  type ContentDb,
  type MapData,
  type RawContent,
} from "../../../src/content";
import { fromSaveFile, LocalStorageSaveStore, SAVE_KEY } from "../../../src/save";
import {
  canSave,
  createNewGame,
  step,
  type Command,
  type GameState,
  type SimEvent,
} from "../../../src/sim";
import { loadContentFromFs } from "../../../tools/content/loadFs";
import { fixtureRaw, newGame, run } from "../helpers";
import { MemoryStorage } from "../save/memoryStorage";

/**
 * M1-22 玩家死亡与复活：在离倒下位置最近的安全区满血复活，无惩罚；倒下期间不能执行指令；
 * 倒下时关页面再打开，角色在安全区、存档数据完好。
 */

/** 在夹具地图 arena（12×9）上加两个安全区：左上 A (1,1)-(4,4)、右下 B (8,5)-(11,8)。出生点 (2.5, 4.5) 不在两者之内。 */
function withSafeZones(mutate?: (raw: RawContent) => void): RawContent {
  const raw = structuredClone(fixtureRaw());
  const arena = raw.maps["arena"] as { layers: unknown[] };
  arena.layers.push({
    id: 9,
    name: "zones",
    type: "objectgroup",
    objects: [
      { id: 10, name: "zone-a", type: "safe", x: 32, y: 32, width: 96, height: 96 },
      { id: 11, name: "zone-b", type: "safe", x: 256, y: 160, width: 96, height: 96 },
    ],
  });
  mutate?.(raw);
  return raw;
}

const zoned = buildContentDb(withSafeZones());
const ZONE_A_POINT = { x: 2.5, y: 2.5 }; // A 的中心格
const ZONE_B_POINT = { x: 9.5, y: 6.5 }; // B 的中心格

function inZone(map: MapData, pos: { x: number; y: number }): boolean {
  return map.safeZones.some(
    (z) => pos.x >= z.x && pos.x <= z.x + z.w && pos.y >= z.y && pos.y <= z.y + z.h,
  );
}

/** 让玩家在 pos 倒下并推进一个逻辑步（死亡在第 7 步处理）。 */
function dieAt(state: GameState, content: ContentDb, pos: { x: number; y: number }): SimEvent[] {
  state.player.pos = { ...pos };
  state.player.hp = 0;
  state.player.dead = true;
  return step(state, [], content);
}

/** 推进到复活为止（最多 n 步），返回这期间的事件。 */
function untilRespawn(state: GameState, content: ContentDb, n = 1000): SimEvent[] {
  const events: SimEvent[] = [];
  for (let i = 0; i < n && state.player.dead; i++) events.push(...step(state, [], content));
  return events;
}

/** 复活前后应保持不变的部分（经验、等级、背包、金币、装备、任务）。 */
function progressOf(state: GameState) {
  const p = state.player;
  return structuredClone({
    level: p.level,
    xp: p.xp,
    inventory: p.inventory,
    gold: p.gold,
    equipment: p.equipment,
    quests: state.quests,
  });
}

describe("respawnPosition：最近的安全区", () => {
  const map = zoned.getMap("arena");

  it("按到安全区矩形的距离选最近的一个，复活点是区内离中心最近的可走格", () => {
    expect(respawnPosition(map, { x: 10.5, y: 3.5 })).toEqual(ZONE_B_POINT);
    expect(respawnPosition(map, { x: 4.5, y: 6.5 })).toEqual(ZONE_A_POINT);
    expect(respawnPosition(map, { x: 2, y: 2 })).toEqual(ZONE_A_POINT); // 倒在区内
  });

  it("安全区包含出生点时在出生点复活", () => {
    const raw = withSafeZones((r) => {
      const zones = (
        r.maps["arena"] as { layers: { name: string; objects?: object[] }[] }
      ).layers.find((l) => l.name === "zones")!;
      zones.objects = [
        { id: 10, name: "town", type: "safe", x: 32, y: 96, width: 128, height: 96 },
      ];
    });
    const m = buildContentDb(raw).getMap("arena");
    expect(respawnPosition(m, { x: 10.5, y: 7.5 })).toEqual(m.playerSpawn);
  });

  it("地图没有安全区时退回出生点", () => {
    const plain = newGame(buildContentDb(fixtureRaw()));
    const m = buildContentDb(fixtureRaw()).getMap("arena");
    expect(m.safeZones).toEqual([]);
    expect(respawnPosition(m, { x: 10.5, y: 7.5 })).toEqual(plain.player.pos);
  });

  it("安全区里没有可走格时跳过它，选下一个最近的", () => {
    const wall = { x: 1, y: 0, w: 2, h: 1 }; // 第 0 行全是墙
    expect(safeZoneRespawnPoint(map, wall)).toBeNull();
    const m: MapData = { ...map, safeZones: [wall, ...map.safeZones] };
    expect(respawnPosition(m, { x: 2, y: 0.5 })).toEqual(ZONE_A_POINT);
  });
});

describe("玩家死亡与复活（夹具地图）", () => {
  it("下一次复活出现在最近的安全区，满血满资源，经验、背包、金币、装备、任务不变", () => {
    for (const [deathPos, expected] of [
      [{ x: 10.5, y: 2.5 }, ZONE_B_POINT],
      [{ x: 2.5, y: 7.5 }, ZONE_A_POINT],
    ] as const) {
      const state = newGame(zoned, { level: 3, xp: 25 });
      state.player.gold = 37;
      state.player.inventory[0] = { defId: "x-item", quality: "fine" };
      state.player.inventory[5] = { defId: "y-item", quality: "common" };
      state.quests.completed.push("q-done");
      state.player.resource!.value = 4;
      const before = progressOf(state);

      const deathEvents = dieAt(state, zoned, deathPos);
      expect(deathEvents).toContainEqual({ type: "death", entityId: state.player.id });
      expect(state.player.dead).toBe(true);
      expect(state.player.respawnAt).toBe(state.tick - 1 + zoned.balance.playerRespawnTicks);

      const events = untilRespawn(state, zoned);
      expect(state.player.dead).toBe(false);
      expect(state.player.pos).toEqual(expected);
      expect(inZone(zoned.getMap("arena"), state.player.pos)).toBe(true);
      expect(state.player.hp).toBe(state.player.maxHp);
      expect(state.player.resource!.value).toBe(state.player.resource!.max);
      expect(progressOf(state)).toEqual(before);
      // 复活即进入安全区：请求存档
      expect(events).toContainEqual({ type: "saveRequested", reason: "safeZone" });
      expect(canSave(state)).toBe(true);
    }
  });

  it("倒下期间任何指令都被拒绝（dead），状态不变；复活后不会因为倒下时按过的键而走动", () => {
    const state = newGame(zoned);
    dieAt(state, zoned, { x: 10.5, y: 2.5 });
    const pos = { ...state.player.pos };
    const commands: Command[] = [
      { type: "move", dir: { x: 1, y: 0 } },
      { type: "useSkill", skillId: "bolt" },
      { type: "selectTarget", targetId: state.monsters[0]!.id },
      { type: "cycleTarget" },
      { type: "cancelCast" },
      { type: "equip", inventoryIndex: 0 },
      { type: "unequip", slot: "weapon" },
    ];
    const events = step(state, commands, zoned);
    const rejects = events.filter((e) => e.type === "commandRejected");
    expect(rejects).toHaveLength(commands.length);
    expect(rejects.every((e) => e.type === "commandRejected" && e.reason === "dead")).toBe(true);
    expect(rejects[1]).toMatchObject({ skillId: "bolt" });
    expect(state.player.moveDir).toBeNull();
    expect(state.player.targetId).toBeNull();
    expect(state.player.cast).toBeNull();
    expect(state.player.pos).toEqual(pos);
    expect(canSave(state)).toBe(false);

    untilRespawn(state, zoned);
    const at = { ...state.player.pos };
    run(state, zoned, 20);
    expect(state.player.pos).toEqual(at);
    // 复活后指令照常生效
    step(state, [{ type: "move", dir: { x: 1, y: 0 } }], zoned);
    expect(state.player.pos.x).toBeGreaterThan(at.x);
  });
});

describe("玩家死亡与复活（灯塔湾）", () => {
  const content = buildContentDb(loadContentFromFs(new URL("../../../content/", import.meta.url)));
  const map = content.getMap("lighthouse-bay");

  function bayGame(): GameState {
    const state = createNewGame(content, {
      mapId: "lighthouse-bay",
      classId: "mist-mage",
      name: "潮生",
      seed: 3,
      level: 5,
      xp: 100,
    });
    state.monsters = []; // 只测复活本身，不让怪物参与
    return state;
  }

  it("倒在礁石海滩，复活在港口小镇安全区（出生点）", () => {
    const state = bayGame();
    expect(inZone(map, { x: 30.5, y: 15.5 })).toBe(false);
    dieAt(state, content, { x: 30.5, y: 15.5 });
    untilRespawn(state, content);
    expect(state.player.pos).toEqual(map.playerSpawn);
    expect(inZone(map, state.player.pos)).toBe(true);
    expect(state.player.hp).toBe(state.player.maxHp);
    expect({ level: state.player.level, xp: state.player.xp }).toEqual({ level: 5, xp: 100 });
  });

  it("倒下时关页面再打开：倒下期间不写存档，读档后角色在安全区，数据和倒下前的存档一致", async () => {
    const storage = new MemoryStorage();
    const store = new LocalStorageSaveStore(storage);
    const state = bayGame();
    const scheduler = new SaveScheduler(
      store,
      () => state,
      (e) => {
        throw e;
      },
    );

    // 倒下前有一次存档
    scheduler.handleEvents([{ type: "saveRequested", reason: "kill" }]);
    await scheduler.flush();
    const savedBefore = storage.data.get(SAVE_KEY);
    expect(savedBefore).toBeDefined();

    // 野外倒下；又来了一个存档请求，然后页面被关（visibilitychange / pagehide 时 flush）
    dieAt(state, content, { x: 30.5, y: 15.5 });
    scheduler.handleEvents([{ type: "saveRequested", reason: "levelUp" }]);
    await scheduler.flush();
    expect(storage.data.get(SAVE_KEY)).toBe(savedBefore); // 倒下时不存，不会写出死亡中的状态

    // 再打开页面：读档重建世界
    const file = await new LocalStorageSaveStore(storage).load();
    expect(file).not.toBeNull();
    const reopened = fromSaveFile(file!, content, { mapId: "lighthouse-bay", seed: 9 });
    expect(reopened.player.dead).toBe(false);
    expect(inZone(map, reopened.player.pos)).toBe(true);
    expect(reopened.player.hp).toBe(reopened.player.maxHp);
    expect(reopened.player).toMatchObject({
      classId: "mist-mage",
      name: "潮生",
      level: 5,
      xp: 100,
    });
  });
});
