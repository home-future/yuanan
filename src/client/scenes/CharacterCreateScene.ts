import Phaser from "phaser";
import type { SaveFile } from "../../save";
import { START_LEVEL } from "../layout";
import { newCharacterSave } from "../ui/characterCreate";
import { mountCharacterCreate } from "../ui/characterCreateForm";
import type { BootInit, WorldInit } from "./BootScene";

/**
 * 启动页（程序设计 §1 的 CharacterCreate 场景）：已有存档时可以继续；也可以选职业、输入名字新建角色。
 * 已有存档时新建要先确认覆盖，确认后才写入新存档（旧档由 SaveStore 留作 .bak）。
 */
export class CharacterCreateScene extends Phaser.Scene {
  private payload!: BootInit;
  private unmount: (() => void) | null = null;

  constructor() {
    super("CharacterCreate");
  }

  init(data: BootInit): void {
    this.payload = data;
  }

  create(): void {
    const { content, save } = this.payload;
    this.unmount = mountCharacterCreate({
      content,
      existing: save,
      onContinue: () => {
        if (save) this.enterWorld(save);
      },
      onCreate: ({ classId, name }) => void this.createCharacter(classId, name),
      onImport: (file) => this.importSave(file),
    });
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.unmount?.();
      this.unmount = null;
    });
  }

  private async createCharacter(classId: string, name: string): Promise<void> {
    const file = newCharacterSave(
      this.payload.content,
      { classId, name, level: START_LEVEL },
      new Date(),
    );
    const { store } = this.payload;
    if (store) {
      try {
        // 立刻写入，刷新后读到的就是新角色；写失败时照常进入，自动存档之后再试
        await store.save(file);
      } catch (error) {
        console.warn(this.payload.content.text("ui.save.failed"), error);
      }
    }
    this.enterWorld(file);
  }

  /**
   * 用户已确认的导入（程序设计 §5.5）：写入成功才进入世界；写入失败时抛出，界面显示错误，
   * 旧档不变（SaveStore 先写临时键）。本次不存档（store 为 null）时直接用导入的存档进入。
   */
  private async importSave(file: SaveFile): Promise<void> {
    const { store } = this.payload;
    if (store) await store.save(file);
    this.enterWorld(file);
  }

  private enterWorld(save: SaveFile): void {
    const init: WorldInit = { ...this.payload, save };
    this.scene.start("World", init);
  }
}
