import { inSafeZone, type ContentDb } from "../../content";
import { canSave, type GameState, type SimEvent } from "../../sim";
import { toSaveFile, type SaveStore } from "../../save";

export interface SaveSchedulerOptions {
  now?: () => Date;
  /** 给了内容库时，玩家站在安全区里也可以存（即使还有怪在追）。 */
  content?: ContentDb;
}

/**
 * 自动存档调度（程序设计 §3.1、M1-23）：订阅 saveRequested（升级、交任务、拾取、进入安全区），
 * 页面隐藏 / 关闭时也请求一次。战斗中或玩家倒下时不存：请求一直挂着，等到脱战或进入安全区再写。
 * 写入是异步的，同一时间只有一次写入在进行；写入失败时保持待存，下次再试。
 */
export class SaveScheduler {
  private dirty = false;
  private writing: Promise<void> | null = null;
  private readonly now: () => Date;
  private readonly content: ContentDb | null;

  constructor(
    private readonly store: SaveStore,
    private readonly getState: () => GameState,
    private readonly onError: (error: unknown) => void,
    options: SaveSchedulerOptions = {},
  ) {
    this.now = options.now ?? (() => new Date());
    this.content = options.content ?? null;
  }

  /** 把一批事件交进来；含 saveRequested 就标记需要存档。 */
  handleEvents(events: readonly SimEvent[]): void {
    if (events.some((e) => e.type === "saveRequested")) this.dirty = true;
  }

  /** 不经规则层事件直接请求存档（页面隐藏、关闭）。 */
  request(): void {
    this.dirty = true;
  }

  get pending(): boolean {
    return this.dirty;
  }

  /** 现在能不能写：不在战斗中且活着（canSave），或活着并站在安全区里。 */
  canWriteNow(state: GameState): boolean {
    if (canSave(state)) return true;
    if (state.player.dead || !this.content) return false;
    return inSafeZone(this.content.getMap(state.mapId), state.player.pos);
  }

  /** 每帧调用，也在页面隐藏时调用：需要存且现在能存就写。返回写入完成的 Promise（没写则立即完成）。 */
  flush(): Promise<void> {
    if (!this.dirty) return this.writing ?? Promise.resolve();
    if (this.writing) return this.writing;
    const state = this.getState();
    if (!this.canWriteNow(state)) return Promise.resolve();

    this.dirty = false;
    const file = toSaveFile(state, this.now());
    this.writing = this.store
      .save(file)
      .catch((error: unknown) => {
        this.dirty = true; // 写失败，下次再试
        this.onError(error);
      })
      .finally(() => {
        this.writing = null;
      });
    return this.writing;
  }
}
