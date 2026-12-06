import Phaser from "phaser";
import type { Command } from "../../sim";
import { screenDirToSim } from "../iso/iso";

type KeyList = Phaser.Input.Keyboard.Key[];

/**
 * 键盘到 Command 的映射：移动（WASD 按屏幕方向，经 screenDirToSim 换成规则层方向）、
 * 技能栏 1–6 号键、Tab 切换目标、Esc 关对话窗口 / 取消施法 / 取消目标、
 * F 交互（拾取或对话，对象由场景决定，见 interactPressed）、B 打开或关闭背包（bagPressed）、L 打开或关闭任务日志（questLogPressed）。
 */
export class InputController {
  private readonly move: { up: KeyList; down: KeyList; left: KeyList; right: KeyList };
  private readonly skillKeys: Phaser.Input.Keyboard.Key[];
  private readonly tab: Phaser.Input.Keyboard.Key;
  private readonly esc: Phaser.Input.Keyboard.Key;
  private readonly interact: Phaser.Input.Keyboard.Key;
  private readonly bag: Phaser.Input.Keyboard.Key;
  private readonly questLog: Phaser.Input.Keyboard.Key;
  private lastDirKey = "0,0";

  constructor(scene: Phaser.Scene, slotCount: number) {
    const kb = scene.input.keyboard;
    if (!kb) throw new Error("键盘输入不可用");
    const K = Phaser.Input.Keyboard.KeyCodes;
    this.move = {
      up: [kb.addKey(K.W), kb.addKey(K.UP)],
      down: [kb.addKey(K.S), kb.addKey(K.DOWN)],
      left: [kb.addKey(K.A), kb.addKey(K.LEFT)],
      right: [kb.addKey(K.D), kb.addKey(K.RIGHT)],
    };
    const digits = [K.ONE, K.TWO, K.THREE, K.FOUR, K.FIVE, K.SIX];
    this.skillKeys = digits.slice(0, slotCount).map((code) => kb.addKey(code));
    this.tab = kb.addKey(K.TAB);
    this.esc = kb.addKey(K.ESC);
    this.interact = kb.addKey(K.F);
    this.bag = kb.addKey(K.B);
    this.questLog = kb.addKey(K.L);
    kb.addCapture([K.TAB, K.UP, K.DOWN, K.LEFT, K.RIGHT]); // 不让浏览器抢走这些键
  }

  /**
   * 每个渲染帧调用一次。skillIds 是技能栏按顺序对应的技能；panelOpen（对话窗口、出售界面、背包或任务日志开着）
   * 和 playerCasting 决定 Esc 的含义：先关窗口，其次取消施法，最后取消目标。
   */
  collect(skillIds: readonly string[], playerCasting: boolean, panelOpen = false): Command[] {
    const commands: Command[] = [];

    const down = (list: KeyList): boolean => list.some((k) => k.isDown);
    const x = (down(this.move.right) ? 1 : 0) - (down(this.move.left) ? 1 : 0);
    const y = (down(this.move.down) ? 1 : 0) - (down(this.move.up) ? 1 : 0);
    const dirKey = `${x},${y}`;
    if (dirKey !== this.lastDirKey) {
      this.lastDirKey = dirKey;
      commands.push({ type: "move", dir: screenDirToSim({ dx: x, dy: y }) });
    }

    this.skillKeys.forEach((key, i) => {
      const skillId = skillIds[i];
      if (skillId && Phaser.Input.Keyboard.JustDown(key)) {
        commands.push({ type: "useSkill", skillId });
      }
    });
    if (Phaser.Input.Keyboard.JustDown(this.tab)) commands.push({ type: "cycleTarget" });
    if (Phaser.Input.Keyboard.JustDown(this.esc)) {
      commands.push(
        panelOpen
          ? { type: "closeDialogue" }
          : playerCasting
            ? { type: "cancelCast" }
            : { type: "selectTarget", targetId: null },
      );
    }
    return commands;
  }

  /** 本帧是否按下了交互键 F（每次按下只返回一次 true）。 */
  interactPressed(): boolean {
    return Phaser.Input.Keyboard.JustDown(this.interact);
  }

  /** 本帧是否按下了背包键 B（每次按下只返回一次 true）。 */
  bagPressed(): boolean {
    return Phaser.Input.Keyboard.JustDown(this.bag);
  }

  /** 本帧是否按下了任务日志键 L（每次按下只返回一次 true）。 */
  questLogPressed(): boolean {
    return Phaser.Input.Keyboard.JustDown(this.questLog);
  }
}
