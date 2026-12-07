/** 能订阅“按下”事件的按键（Phaser.Input.Keyboard.Key 满足这个接口）。 */
export interface DownEmitter {
  on(event: "down", fn: () => void): unknown;
}

/**
 * 记住按键自上次读取以来是否被按下过，每次按下只读出一次 true（M1-30）。
 *
 * 不用 Phaser 的 JustDown：Phaser 每帧把排队的键盘事件一次处理完，按下和松开落在同一帧时
 * （快速轻点，或者打怪时帧率掉下来），松开会把 _justDown 清掉，这一下按键就丢了。
 * 订阅按键的 down 事件不受松开影响；长按的自动重复不会再触发 down，和 JustDown 一样只算一次。
 */
export class PressLatch {
  private pressed = false;

  constructor(key: DownEmitter) {
    key.on("down", () => {
      this.pressed = true;
    });
  }

  /** 自上次调用以来是否按下过；读一次就清掉。 */
  take(): boolean {
    const pressed = this.pressed;
    this.pressed = false;
    return pressed;
  }
}
