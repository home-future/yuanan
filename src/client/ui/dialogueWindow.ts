import type { ContentDb } from "../../content";
import type { DialogueModel, ShopModel } from "./dialogue";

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
`;

export interface NpcPanelHandlers {
  onChoice: (npcId: number, choiceId: string) => void;
  /** 点了任务按钮：接取或交付（M1-16，任务界面是 M1-20）。 */
  onQuest: (npcId: number, questId: string, action: "accept" | "turnIn") => void;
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

  update(dialogue: DialogueModel | null, shop: ShopModel | null): void {
    const key = JSON.stringify({ dialogue, shop });
    if (key === this.lastKey) return;
    this.lastKey = key;
    this.root.replaceChildren();
    if (dialogue) this.renderDialogue(dialogue);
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

  private renderDialogue(d: DialogueModel): void {
    this.header(
      d.name,
      d.title,
      this.content.text("ui.dialogue.close"),
      this.handlers.onCloseDialogue,
    );
    const p = document.createElement("p");
    p.textContent = d.text;
    p.setAttribute("data-testid", "dialogue-text");
    this.root.append(p);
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
