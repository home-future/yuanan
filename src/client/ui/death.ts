import type { ContentDb } from "../../content";
import { TICKS_PER_SECOND, type GameState } from "../../sim";

/**
 * 玩家倒下时画面正中的提示（M1-22）：第一行“你被击败了”，第二行复活倒计时（整秒，向上取整）
 * 和“在最近的安全区满血复活、不损失经验和物品”。活着时返回 null。纯函数，可单测。
 */
export function deathNotice(content: ContentDb, state: GameState): string | null {
  const player = state.player;
  if (!player.dead) return null;
  const left = player.respawnAt === null ? null : Math.max(0, player.respawnAt - state.tick);
  const seconds =
    left === null
      ? Math.ceil(content.balance.playerRespawnTicks / TICKS_PER_SECOND)
      : Math.ceil(left / TICKS_PER_SECOND);
  const detail = content.text("ui.dead.respawn").replace("{seconds}", String(seconds));
  return `${content.text("ui.dead")}\n${detail}`;
}
