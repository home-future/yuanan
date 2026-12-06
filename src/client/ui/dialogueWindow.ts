import type { ContentDb, PresentationDb } from "../../content";
import { frameBackground } from "./atlasCss";
import type { DialogueModel, ShopModel } from "./dialogue";
import { itemLabel } from "./inventory";
import type { RewardView } from "./quests";

const STYLE = `
#npc-panel { position: fixed; left: 50%; bottom: 180px; transform: translateX(-50%); width: 440px;
  max-width: calc(100% - 32px); padding: 14px 16px; box-sizing: border-box; background: rgba(16, 24, 29, 0.94);
  border: 2px solid #6f8796; border-radius: 8px; color: #e8f1f5; font-family: sans-serif; z-index: 4; }
#npc-panel[hidden] { display: none; }
#npc-panel header { display: flex; justify-content: space-between; align-items: baseline; margin: 0 0 8px; }
#npc-panel h2 { margin: 0; font-size: 16px; color: #f4e7c5; }
#npc-panel .title { margin: 0 0 0 8px; font-size: 13px; color: #9fc3d6; }
#npc-panel .close { padding: 2px 8px; font-size: 13px; cursor: pointer; background: #3a4a54; color: #e8f1f5;
  border: 1px solid #5c6770; border-radius: 4px; }
#npc-panel p { margin: 0 0 12px; line-height: 1.6; font-size: 14px; }
#npc-panel ol { margin: 0; padding: 0; list-style: none; }
#npc-panel li { margin: 0 0 6px; }
#npc-panel li button { width: 100%; text-align: left; padding: 6px 10px; font-size: 14px; cursor: pointer;
  background: #24353f; color: #f2c14e; border: 1px solid #5c6770; border-radius: 4px; }
#npc-panel li button:hover, #npc-panel li button:focus-visible { border-color: #e8c46a; background: #34495a; }
#npc-panel li button.shop { color: #8fe0a0; }
#npc-panel .quests { margin: 0 0 10px; padding: 8px 10px; border: 1px solid #5c6770; border-radius: 4px;
  background: rgba(36, 53, 63, 0.6); }
#npc-panel .quests p { margin: 0 0 6px; font-size: 13px; color: #d9e4ea; }
#npc-panel li button.quest { color: #f4e7c5; font-weight: bold; }
#npc-panel .rewards { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; margin: 0 0 8px;
  font-size: 13px; color: #d9e4ea; }
#npc-panel .rewards .label { color: #9fc3d6; }
#npc-panel .rewards .xp { color: #b9a3dd; font-weight: bold; }
#npc-panel .rewards .gold { color: #f2c14e; font-weight: bold; }
#npc-panel .rewards .item { display: inline-flex; align-items: center; gap: 4px; font-weight: bold; }
#npc-panel .rewards .icon { display: inline-block; width: 48px; height: 48px; transform: scale(0.67); margin: -8px;
  border-radius: 6px; }
#npc-panel .reward-box { margin: 0 0 10px; padding: 8px 10px; border: 1px solid #e8c46a; border-radius: 4px;
  background: rgba(36, 53, 63, 0.75); }
#npc-panel .reward-box h3 { margin: 0 0 6px; font-size: 14px; color: #f4e7c5; }
#npc-panel .reward-box p { margin: 0 0 6px; font-size: 13px; color: #9fb3bf; }
#npc-panel li button.confirm { color: #8fe0a0; font-weight: bold; }
`;

/** 对话窗口里和任务有关的额外数据（M1-20）。 */
export interface DialogueQuestInfo {
  /** dialogue.quests 里每个任务的奖励。 */
  rewards: Record<string, RewardView>;
  /** 点了"交付任务"之后，确认之前：显示奖励和"确认交付"按钮。 */
  preview: { questId: string; name: string } | null;
}

export interface NpcPanelHandlers {
  onChoice: (npcId: number, choiceId: string) => void;
  /** 点了任务按钮：接取，或打开交付的奖励确认（M1-20）。 */
  onQuest: (npcId: number, questId: string, action: "accept" | "turnIn") => void;
  /** 奖励确认里点了"确认交付"。 */
  onConfirmTurnIn: (npcId: number, questId: string) => void;
  /** 奖励确认里点了"返回"。 */
  onCancelTurnIn: () => void;
  onCloseDialogue: () => void;
  onCloseShop: () => void;
}

/**
 * 叠在画布上的对话窗口与出售入口（HTML，按钮可以用鼠标和键盘操作）。
 * 每帧用 update 交给它最新的界面数据；数据没变时不重建 DOM。返回销毁函数在 destroy 里。
 */
export class NpcPanel {
  private readonly style: HTMLStyleElement;
  private readonly root: HTMLElement;
  private lastKey = "";

  constructor(
    private readonly content: ContentDb,
    private readonly view: PresentationDb,
    private readonly handlers: NpcPanelHandlers,
  ) {
    this.style = document.createElement("style");
    this.style.textContent = STYLE;
    this.root = document.createElement("section");
    this.root.id = "npc-panel";
    this.root.hidden = true;
    document.head.append(this.style);
    document.body.append(this.root);
  }

  update(
    dialogue: DialogueModel | null,
    shop: ShopModel | null,
    quests: DialogueQuestInfo = { rewards: {}, preview: null },
  ): void {
    const key = JSON.stringify({ dialogue, shop, quests });
    if (key === this.lastKey) return;
    this.lastKey = key;
    this.root.replaceChildren();
    if (dialogue) this.renderDialogue(dialogue, quests);
    else if (shop) this.renderShop(shop);
    this.root.hidden = !dialogue && !shop;
    this.root.setAttribute("data-testid", dialogue ? "dialogue" : shop ? "shop" : "npc-panel");
  }

  private header(name: string, title: string | null, closeText: string, onClose: () => void): void {
    const header = document.createElement("header");
    const h = document.createElement("h2");
    h.textContent = name;
    if (title) {
      const t = document.createElement("span");
      t.className = "title";
      t.textContent = `<${title}>`;
      h.append(t);
    }
    const close = document.createElement("button");
    close.type = "button";
    close.className = "close";
    close.textContent = closeText;
    close.setAttribute("data-testid", "npc-panel-close");
    close.addEventListener("click", onClose);
    header.append(h, close);
    this.root.append(header);
  }

  private renderDialogue(d: DialogueModel, info: DialogueQuestInfo): void {
    this.header(
      d.name,
      d.title,
      this.content.text("ui.dialogue.close"),
      this.handlers.onCloseDialogue,
    );
    const preview = info.preview
      ? d.quests.find((q) => q.questId === info.preview?.questId && q.action === "turnIn")
      : undefined;
    const p = document.createElement("p");
    p.textContent = preview ? preview.text : d.text;
    p.setAttribute("data-testid", "dialogue-text");
    this.root.append(p);
    const previewRewards = preview ? info.rewards[preview.questId] : undefined;
    if (preview && info.preview && previewRewards) {
      this.renderTurnIn(d.npcId, preview.questId, info.preview.name, previewRewards);
      return;
    }
    if (d.quests.length > 0) {
      const box = document.createElement("div");
      box.className = "quests";
      box.setAttribute("data-testid", "dialogue-quests");
      const buttons = document.createElement("ol");
      for (const quest of d.quests) {
        const text = document.createElement("p");
        text.textContent = quest.text;
        box.append(text);
        const action = quest.action;
        if (quest.button === null || action === "progress") continue;
        // 接取前先看到奖励（交付时在确认窗口里再显示一次）
        const rewards = info.rewards[quest.questId];
        if (action === "accept" && rewards) {
          box.append(this.rewardLine(rewards, `quest-offer-rewards-${quest.questId}`));
        }
        const li = document.createElement("li");
        const b = document.createElement("button");
        b.type = "button";
        b.className = "quest";
        b.textContent = quest.button;
        b.setAttribute("data-testid", `quest-${action}-${quest.questId}`);
        b.addEventListener("click", () => this.handlers.onQuest(d.npcId, quest.questId, action));
        li.append(b);
        buttons.append(li);
      }
      box.append(buttons);
      this.root.append(box);
    }
    const list = document.createElement("ol");
    for (const choice of d.choices) {
      const li = document.createElement("li");
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = choice.text;
      if (choice.opensShop) b.className = "shop";
      b.setAttribute("data-testid", `dialogue-choice-${choice.id}`);
      b.addEventListener("click", () => this.handlers.onChoice(d.npcId, choice.id));
      li.append(b);
      list.append(li);
    }
    this.root.append(list);
  }

  /** 一行奖励：经验、金币、物品（图标加带品质的名字）。 */
  private rewardLine(r: RewardView, testId: string): HTMLElement {
    const line = document.createElement("div");
    line.className = "rewards";
    line.setAttribute("data-testid", testId);
    const label = document.createElement("span");
    label.className = "label";
    label.textContent = this.content.text("ui.quest.rewards");
    line.append(label);
    const add = (cls: string, text: string, id: string): HTMLElement => {
      const span = document.createElement("span");
      span.className = cls;
      span.textContent = text;
      span.setAttribute("data-testid", id);
      line.append(span);
      return span;
    };
    if (r.xp > 0) add("xp", r.xpText, `${testId}-xp`).setAttribute("data-value", String(r.xp));
    if (r.gold > 0) {
      add("gold", r.goldText, `${testId}-gold`).setAttribute("data-value", String(r.gold));
    }
    for (const item of r.items) {
      const span = add("item", "", `${testId}-item-${item.defId}`);
      const icon = document.createElement("span");
      icon.className = "icon";
      icon.style.background = frameBackground(this.view, item.iconId) ?? item.color;
      const name = document.createElement("span");
      name.style.color = item.color;
      name.textContent = itemLabel(this.content, item);
      span.append(icon, name);
    }
    return line;
  }

  /** 交付确认：任务完成的话、奖励，确认后才发 turnInQuest。 */
  private renderTurnIn(npcId: number, questId: string, name: string, rewards: RewardView): void {
    const box = document.createElement("div");
    box.className = "reward-box";
    box.setAttribute("data-testid", "quest-reward");
    const h = document.createElement("h3");
    h.textContent = this.content.text("ui.quest.reward.title").replace("{name}", name);
    const note = document.createElement("p");
    note.textContent = this.content.text("ui.quest.reward.note");
    box.append(h, note, this.rewardLine(rewards, "quest-reward-list"));
    this.root.append(box);
    const list = document.createElement("ol");
    const button = (text: string, cls: string, testId: string, onClick: () => void): void => {
      const li = document.createElement("li");
      const b = document.createElement("button");
      b.type = "button";
      b.className = cls;
      b.textContent = text;
      b.setAttribute("data-testid", testId);
      b.addEventListener("click", onClick);
      li.append(b);
      list.append(li);
    };
    button(this.content.text("ui.quest.confirm"), "confirm", `quest-confirm-${questId}`, () =>
      this.handlers.onConfirmTurnIn(npcId, questId),
    );
    button(this.content.text("ui.quest.back"), "", "quest-back", () =>
      this.handlers.onCancelTurnIn(),
    );
    this.root.append(list);
  }

  private renderShop(s: ShopModel): void {
    this.header(s.title, null, this.content.text("ui.shop.close"), this.handlers.onCloseShop);
    const p = document.createElement("p");
    p.textContent = s.note;
    this.root.append(p);
  }

  destroy(): void {
    this.root.remove();
    this.style.remove();
  }
}
