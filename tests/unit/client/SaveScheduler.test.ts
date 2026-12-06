import { describe, expect, it } from "vitest";
import { SaveScheduler } from "../../../src/client/save/SaveScheduler";
import { LocalStorageSaveStore, SAVE_KEY, type SaveFile } from "../../../src/save";
import { step, type SimEvent } from "../../../src/sim";
import { fixtureContent, monsterOf, newGame } from "../helpers";
import { MemoryStorage } from "../save/memoryStorage";

const content = fixtureContent();
const requested: SimEvent[] = [{ type: "saveRequested", reason: "kill" }];
const NOW = () => new Date("2026-12-05T12:00:00.000Z");

function setup() {
  const state = newGame(content, { level: 3, xp: 20 });
  const storage = new MemoryStorage();
  const errors: unknown[] = [];
  const scheduler = new SaveScheduler(
    new LocalStorageSaveStore(storage),
    () => state,
    (e) => errors.push(e),
    { now: NOW },
  );
  return { state, storage, errors, scheduler };
}

describe("SaveScheduler", () => {
  it("没有 saveRequested 就不存", async () => {
    const { storage, scheduler } = setup();
    scheduler.handleEvents([{ type: "death", entityId: 2 }]);
    await scheduler.flush();
    expect(storage.data.has(SAVE_KEY)).toBe(false);
  });

  it("收到 saveRequested 且不在战斗中：写入当前等级和经验", async () => {
    const { storage, scheduler } = setup();
    scheduler.handleEvents(requested);
    await scheduler.flush();
    const saved = JSON.parse(storage.data.get(SAVE_KEY)!) as SaveFile;
    expect(saved.character).toEqual({
      classId: "caster",
      name: "测试",
      level: 3,
      xp: 20,
      equipment: {},
    });
    expect(saved.savedAt).toBe("2026-12-05T12:00:00.000Z");
    expect(scheduler.pending).toBe(false);
  });

  it("战斗中不存，脱战后补存", async () => {
    const { state, storage, scheduler } = setup();
    monsterOf(state).ai = "fight";
    scheduler.handleEvents(requested);
    await scheduler.flush();
    expect(storage.data.has(SAVE_KEY)).toBe(false);
    expect(scheduler.pending).toBe(true);

    monsterOf(state).ai = "idle";
    await scheduler.flush();
    expect(storage.data.has(SAVE_KEY)).toBe(true);
    expect(scheduler.pending).toBe(false);
  });

  it("玩家死亡时不存", async () => {
    const { state, storage, scheduler } = setup();
    state.player.dead = true;
    scheduler.handleEvents(requested);
    await scheduler.flush();
    expect(storage.data.has(SAVE_KEY)).toBe(false);
  });

  it("写入失败：报告错误，保持待存，下次重试成功", async () => {
    const { storage, errors, scheduler } = setup();
    storage.failWrites = true;
    scheduler.handleEvents(requested);
    await scheduler.flush();
    expect(errors).toHaveLength(1);
    expect(scheduler.pending).toBe(true);

    storage.failWrites = false;
    await scheduler.flush();
    expect(storage.data.has(SAVE_KEY)).toBe(true);
    expect(scheduler.pending).toBe(false);
  });

  it("用真实的 step 事件驱动：击杀后请求存档", async () => {
    const { state, storage, scheduler } = setup();
    state.player.pos = { x: 4.5, y: 3.5 };
    state.player.targetId = monsterOf(state).id;
    monsterOf(state).hp = 1;
    const events = step(state, [{ type: "useSkill", skillId: "zap" }], content);
    scheduler.handleEvents(events);
    expect(scheduler.pending).toBe(true);
    // 怪物此时已死，不再是战斗状态，可以存
    await scheduler.flush();
    const saved = JSON.parse(storage.data.get(SAVE_KEY)!) as SaveFile;
    expect(saved.character.xp).toBeGreaterThan(20);
  });
});
