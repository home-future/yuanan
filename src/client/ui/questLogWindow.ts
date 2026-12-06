import type { ContentDb, PresentationDb } from "../../content";
import { VIEW_H, VIEW_W } from "../layout";
import { frameBackground } from "./atlasCss";
import { itemLabel } from "./inventory";
import type { QuestLogEntry } from "./quests";

/**
 * 任务日志的位置（画面坐标，1280×720，和 UiScene 同一坐标系）：左侧、头像框下方，
 * 底边在施法条之上，不挡头像框、目标框、动作条、施法条和小地图（冒烟测试按 hudRegions 检查）。
 * 和装备栏在同一位置，所以任务日志和背包不同时打开（WorldScene 负责）。
 */
export const QUEST_LOG_LAYOUT = { x: 12, y: 96, w: 360, maxH: 470 } as const;

const STYLE = `
#quest-log-ui { position: fixed; left: 0; top: 0; width: ${VIEW_W}px; height: ${VIEW_H}px;
  transform-origin: 0 0; pointer-events: none; z-index: 3; font-family: sans-serif; color: #e8f1f5; }
#quest-log-ui[hidden] { display: none; }
#quest-log-ui .panel { position: absolute; box-sizing: border-box; padding: 10px 12px; pointer-events: auto;
  overflow-y: auto; background: rgba(16, 24, 29, 0.94); border: 2px solid #6f8796; border-radius: 8px; }
#quest-log-ui header { display: flex; justify-content: space-between; align-items: baseline; margin: 0 0 6px; }
#quest-log-ui h2 { margin: 0; font-size: 15px; color: #f4e7c5; }
#quest-log-ui .close { padding: 2px 8px; font-size: 13px; cursor: pointer; background: #3a4a54; color: #e8f1f5;
  border: 1px solid #5c6770; border-radius: 4px; }
#quest-log-ui .empty { margin: 0; font-size: 13px; color: #9fb3bf; line-height: 1.6; }
#quest-log-ui article { margin: 0 0 10px; padding: 8px 0 0; border-top: 1px solid #3a4a54; }
#quest-log-ui h3 { margin: 0 0 4px; font-size: 14px; color: #f2c14e; }
#quest-log-ui h3.ready { color: #8fe0a0; }
#quest-log-ui p { margin: 0 0 6px; font-size: 13px; line-height: 1.5; color: #d9e4ea; }
#quest-log-ui ul { margin: 0 0 6px; padding: 0 0 0 16px; font-size: 13px; }
#quest-log-ui li.done { color: #8fe0a0; }
#quest-log-ui .meta { color: #9fc3d6; }
#quest-log-ui .rewards { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; font-size: 13px; }
#quest-log-ui .rewards .xp { color: #b9a3dd; font-weight: bold; }
#quest-log-ui .rewards .gold { color: #f2c14e; font-weight: bold; }
#quest-log-ui .rewards .item { display: inline-flex; align-items: center; gap: 4px; font-weight: bold; }
#quest-log-ui .icon { display: inline-block; width: 48px; height: 48px; transform: scale(0.5); margin: -12px; }
`;

/**
 * 叠在画布上的任务日志（HTML，L 键打开或关闭）。整层按画布的实际大小缩放，和背包窗口同样的做法。
 * 每帧用 update 交给它最新的数据；数据没变时不重建 DOM。
 */
export class QuestLogWindow {
  private readonly style: HTMLStyleElement;
  private readonly root: HTMLElement;
  private lastKey = "";
  private lastRect = "";

  constructor(
    private readonly content: ContentDb,
    private readonly view: PresentationDb,
    private readonly canvas: HTMLCanvasElement,
    private readonly onClose: () => void,
  ) {
    this.style = document.createElement("style");
    this.style.textContent = STYLE;
    this.root = document.createElement("div");
    this.root.id = "quest-log-ui";
    this.root.hidden = true;
    document.head.append(this.style);
    document.body.append(this.root);
  }

  /** entries 为 null 时关闭任务日志。 */
  update(entries: QuestLogEntry[] | null): void {
    this.fitToCanvas();
    const key = JSON.stringify(entries);
    if (key === this.lastKey) return;
    this.lastKey = key;
    this.root.hidden = entries === null;
    this.root.replaceChildren();
    if (entries) this.root.append(this.render(entries));
  }

  private fitToCanvas(): void {
    const r = this.canvas.getBoundingClientRect();
    const key = `${r.left},${r.top},${r.width}`;
    if (key === this.lastRect) return;
    this.lastRect = key;
    this.root.style.left = `${r.left}px`;
    this.root.style.top = `${r.top}px`;
    this.root.style.transform = `scale(${r.width / VIEW_W})`;
  }

  private el<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    text: string,
    cls = "",
  ): HTMLElementTagNameMap[K] {
    const e = document.createElement(tag);
    e.textContent = text;
    if (cls) e.className = cls;
    return e;
  }

  private render(entries: QuestLogEntry[]): HTMLElement {
    const panel = document.createElement("section");
    panel.className = "panel";
    panel.setAttribute("data-testid", "quest-log");
    const box = QUEST_LOG_LAYOUT;
    panel.style.left = `${box.x}px`;
    panel.style.top = `${box.y}px`;
    panel.style.width = `${box.w}px`;
    panel.style.maxHeight = `${box.maxH}px`;

    const header = document.createElement("header");
    const close = this.el("button", this.content.text("ui.quest.log.close"), "close");
    close.type = "button";
    close.setAttribute("data-testid", "quest-log-close");
    close.addEventListener("click", () => this.onClose());
    header.append(this.el("h2", this.content.text("ui.quest.log.title")), close);
    panel.append(header);

    if (entries.length === 0) {
      panel.append(this.el("p", this.content.text("ui.quest.log.empty"), "empty"));
      return panel;
    }
    for (const entry of entries) {
      const article = document.createElement("article");
      article.setAttribute("data-testid", `quest-log-${entry.questId}`);
      article.append(this.el("h3", entry.name, entry.ready ? "ready" : ""));
      article.append(this.el("p", entry.description));
      const list = document.createElement("ul");
      for (const line of entry.objectives) {
        list.append(this.el("li", line.text, line.done ? "done" : ""));
      }
      if (entry.turnInHint) list.append(this.el("li", entry.turnInHint, "done"));
      article.append(list);
      article.append(this.el("p", entry.turnInText, "meta"));
      const rewards = this.el("div", "", "rewards");
      rewards.append(this.el("span", this.content.text("ui.quest.rewards"), "meta"));
      if (entry.rewards.xp > 0) rewards.append(this.el("span", entry.rewards.xpText, "xp"));
      if (entry.rewards.gold > 0) rewards.append(this.el("span", entry.rewards.goldText, "gold"));
      for (const item of entry.rewards.items) {
        const span = this.el("span", "", "item");
        const icon = this.el("span", "", "icon");
        icon.style.background = frameBackground(this.view, item.iconId) ?? item.color;
        const name = this.el("span", itemLabel(this.content, item));
        name.style.color = item.color;
        span.append(icon, name);
        rewards.append(span);
      }
      article.append(rewards);
      panel.append(article);
    }
    return panel;
  }

  destroy(): void {
    this.root.remove();
    this.style.remove();
  }
}
