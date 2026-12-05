import { canSave, type GameState, type SimEvent } from "../../sim";
import { toSaveFile, type SaveStore } from "../../save";

/**
 * 自动存档调度（程序设计 §3.1）：订阅 saveRequested，战斗中不存，脱战后再补存；
 * 页面隐藏 / 关闭时也尝试存。写入是异步的，同一时间只有一次写入在进行。
 */
export class SaveScheduler {
  private dirty = false;
  private writing: Promise<void> | null = null;

  constructor(
    private readonly store: SaveStore,
    private readonly getState: () => GameState,
    private readonly onError: (error: unknown) => void,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** 把一批事件交进来；含 saveRequested 就标记需要存档。 */
  handleEvents(events: readonly SimEvent[]): void {
    if (events.some((e) => e.type === "saveRequested")) this.dirty = true;
  }

  get pending(): boolean {
    return this.dirty;
  }

  /** 每帧调用，也在页面隐藏时调用：需要存且现在能存就写。返回写入完成的 Promise（没写则立即完成）。 */
  flush(): Promise<void> {
    if (!this.dirty) return this.writing ?? Promise.resolve();
    if (this.writing) return this.writing;
    const state = this.getState();
    if (!canSave(state)) return Promise.resolve();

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
