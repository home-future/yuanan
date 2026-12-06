import { describe, expect, it } from "vitest";
import { SaveScheduler } from "../../../src/client/save/SaveScheduler";
import { buildContentDb, inSafeZone } from "../../../src/content";
import { LocalStorageSaveStore, SAVE_KEY, SAVE_KEY_TMP, type SaveFile } from "../../../src/save";
import { createNewGame, step, type GameState, type SimEvent } from "../../../src/sim";
import { loadContentFromFs } from "../../../tools/content/loadFs";
import { MemoryStorage } from "../save/memoryStorage";

/**
 * M1-23 自动存档：触发条件（拾取、采集、走进安全区），战斗中触发的请求推迟到脱战或进入安全区，
 * 配额满时写入失败、旧档不变。用真实内容（灯塔湾，镇子是安全区 x 1–21、y 3–35）。
 */

const content = buildContentDb(loadContentFromFs(new URL("../../../content/", import.meta.url)));
const map = content.getMap("lighthouse-bay");
const NOW = () => new Date("2026-12-06T12:00:00.000Z");

function bay(): GameState {
  return createNewGame(content, {
    mapId: "lighthouse-bay",
    classId: "tide-hunter",
    name: "存档",
    seed: 3,
    level: 4,
  });
}

function setup(withContent = true) {
  const state = bay();
  const storage = new MemoryStorage();
  const errors: unknown[] = [];
  const scheduler = new SaveScheduler(
    new LocalStorageSaveStore(storage),
    () => state,
    (e) => errors.push(e),
    withContent ? { now: NOW, content } : { now: NOW },
  );
  const saved = (): SaveFile | null => {
    const raw = storage.data.get(SAVE_KEY);
    return raw === undefined ? null : (JSON.parse(raw) as SaveFile);
  };
  return { state, storage, errors, scheduler, saved };
}

const request: SimEvent[] = [{ type: "saveRequested", reason: "levelUp" }];

describe("自动存档触发", () => {
  it("拾取掉落物：请求存档（loot）", () => {
    const state = bay();
    const id = state.nextEntityId++;
    state.groundObjects.push({
      kind: "loot",
      id,
      item: { defId: "reef-blade", quality: "common" },
      pos: { x: state.player.pos.x + 0.5, y: state.player.pos.y },
      sourceId: 0,
      droppedAt: 0,
    });
    const events = step(state, [{ type: "interact", targetId: id }], content);
    expect(events).toContainEqual({ type: "saveRequested", reason: "loot" });
    expect(state.player.inventory[0]).toEqual({ defId: "reef-blade", quality: "common" });
  });

  it("采集：请求存档（loot）", () => {
    const state = bay();
    const point = state.gatherPoints[0]!;
    state.player.pos = { x: point.pos.x + 0.5, y: point.pos.y };
    const events = step(state, [{ type: "interact", targetId: point.id }], content);
    expect(events).toContainEqual({ type: "saveRequested", reason: "loot" });
  });

  it("从镇外走进安全区：那一步请求存档（safeZone）；在安全区里走动不再请求", () => {
    const state = bay();
    state.player.pos = { x: 21.6, y: 16.5 };
    expect(inSafeZone(map, state.player.pos)).toBe(false);
    let entered: SimEvent[] | null = null;
    step(state, [{ type: "move", dir: { x: -1, y: 0 } }], content);
    for (let i = 0; i < 20 && !entered; i++) {
      const events = step(state, [], content);
      if (events.some((e) => e.type === "saveRequested")) entered = events;
    }
    expect(entered).toContainEqual({ type: "saveRequested", reason: "safeZone" });
    expect(inSafeZone(map, state.player.pos)).toBe(true);
    for (let i = 0; i < 10; i++) {
      expect(step(state, [], content).some((e) => e.type === "saveRequested")).toBe(false);
    }
  });
});

describe("战斗中触发的存档请求被推迟，直到脱战或进入安全区", () => {
  it("镇外战斗中：不写；脱战后补写", async () => {
    const { state, scheduler, saved } = setup();
    state.player.pos = { x: 30.5, y: 15.5 };
    state.monsters[0]!.ai = "fight";
    scheduler.handleEvents(request);
    await scheduler.flush();
    await scheduler.flush();
    expect(saved()).toBeNull();
    expect(scheduler.pending).toBe(true);

    state.monsters[0]!.ai = "leash";
    await scheduler.flush();
    expect(saved()?.world.pos).toEqual({ x: 30.5, y: 15.5 });
    expect(scheduler.pending).toBe(false);
  });

  it("战斗中走进安全区：即使怪还在追，也补写", async () => {
    const { state, scheduler, saved } = setup();
    state.player.pos = { x: 30.5, y: 15.5 };
    state.monsters[0]!.ai = "chase";
    scheduler.handleEvents(request);
    await scheduler.flush();
    expect(saved()).toBeNull();

    state.player.pos = { x: 17.5, y: 16.5 };
    await scheduler.flush();
    expect(saved()?.world.pos).toEqual({ x: 17.5, y: 16.5 });
  });

  it("没给内容库时只认脱战（安全区判断需要地图）", async () => {
    const { state, scheduler, saved } = setup(false);
    state.monsters[0]!.ai = "chase";
    scheduler.handleEvents(request);
    await scheduler.flush();
    expect(saved()).toBeNull();
  });

  it("倒下时即使在安全区也不存", async () => {
    const { state, scheduler, saved } = setup();
    state.player.dead = true;
    scheduler.request();
    await scheduler.flush();
    expect(saved()).toBeNull();
    expect(scheduler.pending).toBe(true);
  });

  it("页面隐藏时的请求（request）同样受战斗限制", async () => {
    const { state, scheduler, saved } = setup();
    state.player.pos = { x: 30.5, y: 15.5 };
    state.monsters[0]!.ai = "fight";
    scheduler.request();
    await scheduler.flush();
    expect(saved()).toBeNull();
    state.monsters[0]!.ai = "idle";
    await scheduler.flush();
    expect(saved()).not.toBeNull();
  });
});

describe("配额已满", () => {
  it("写入失败，旧档保持不变，不留临时键；空间恢复后重试成功", async () => {
    const { state, storage, errors, scheduler, saved } = setup();
    scheduler.request();
    await scheduler.flush();
    const before = storage.data.get(SAVE_KEY);
    expect(saved()?.inventory.gold).toBe(0);

    state.player.gold = 500;
    state.player.inventory[0] = { defId: "reef-blade", quality: "rare" };
    storage.failWrites = true; // 任何写入都抛 QuotaExceededError
    scheduler.request();
    await scheduler.flush();
    expect(errors).toHaveLength(1);
    expect((errors[0] as { kind: string }).kind).toBe("storage");
    expect(storage.data.get(SAVE_KEY)).toBe(before);
    expect(storage.data.has(SAVE_KEY_TMP)).toBe(false);
    expect(scheduler.pending).toBe(true);

    storage.failWrites = false;
    await scheduler.flush();
    expect(saved()?.inventory.gold).toBe(500);
  });
});
