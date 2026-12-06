import type { ContentDb, PresentationDb } from "../../content";
import type { Slot } from "../../sim";
import { VIEW_H, VIEW_W } from "../layout";
import { ATLAS_IMAGES, ATLAS_JSON } from "../loadContent";
import { itemLabel, statText, type InventoryModel, type ItemView } from "./inventory";

/**
 * 背包与装备界面的位置（画面坐标，1280×720，和 UiScene 同一坐标系）。
 * 装备栏在左侧、头像框下方；背包在右侧、小地图下方。底部中间的动作条和施法条、左上的头像框、
 * 头像框右侧的目标框都不被挡住（冒烟测试按 UiScene 的 hudRegions 检查）。
 */
export const INVENTORY_LAYOUT = {
  equipment: { x: 12, y: 96, w: 280 },
  bag: { x: VIEW_W - 16 - 372, y: 196, w: 372 },
  tooltipW: 220,
  /** 提示框顶边最低到这里（约 6 行高 150 像素，底边仍在施法条之上）。 */
  tooltipMaxY: 400,
} as const;

const STYLE = `
#inventory-ui { position: fixed; left: 0; top: 0; width: ${VIEW_W}px; height: ${VIEW_H}px;
  transform-origin: 0 0; pointer-events: none; z-index: 3; font-family: sans-serif; color: #e8f1f5; }
#inventory-ui[hidden] { display: none; }
#inventory-ui .panel { position: absolute; box-sizing: border-box; padding: 10px 12px; pointer-events: auto;
  background: rgba(16, 24, 29, 0.94); border: 2px solid #6f8796; border-radius: 8px; }
#inventory-ui header { display: flex; justify-content: space-between; align-items: baseline; margin: 0 0 6px; }
#inventory-ui h2 { margin: 0; font-size: 15px; color: #f4e7c5; }
#inventory-ui h3 { margin: 8px 0 4px; font-size: 13px; color: #9fc3d6; }
#inventory-ui .close { padding: 2px 8px; font-size: 13px; cursor: pointer; background: #3a4a54; color: #e8f1f5;
  border: 1px solid #5c6770; border-radius: 4px; }
#inventory-ui .hint { margin: 0 0 8px; font-size: 12px; color: #9fb3bf; }
#inventory-ui .grid { display: grid; grid-template-columns: repeat(5, 64px); gap: 4px; }
#inventory-ui .cell { position: relative; width: 64px; height: 64px; padding: 0; cursor: pointer;
  background: #0c1216; border: 2px solid #3a4a54; border-radius: 6px; }
#inventory-ui .cell:hover, #inventory-ui .cell:focus-visible { border-color: #e8c46a; }
#inventory-ui .cell.empty { cursor: default; }
#inventory-ui .cell .icon { position: absolute; left: 6px; top: 4px; }
#inventory-ui .cell .q { position: absolute; left: 0; right: 0; bottom: 1px; font-size: 11px; font-weight: bold;
  text-align: center; text-shadow: 0 0 2px #10181d, 0 0 2px #10181d; }
#inventory-ui .icon { display: inline-block; width: 48px; height: 48px; background-repeat: no-repeat; }
#inventory-ui footer { display: flex; justify-content: space-between; margin: 8px 0 0; font-size: 13px; }
#inventory-ui .gold { color: #f2c14e; font-weight: bold; }
#inventory-ui .who { display: flex; align-items: center; gap: 10px; margin: 0 0 4px; }
#inventory-ui .portrait { width: 56px; height: 56px; border: 2px solid #9fc3d6; border-radius: 50%;
  background-color: #0c1216; background-repeat: no-repeat; overflow: hidden; }
#inventory-ui .who .name { font-size: 14px; font-weight: bold; }
#inventory-ui .who .level { font-size: 12px; color: #9fb3bf; }
#inventory-ui ol { margin: 0; padding: 0; list-style: none; }
#inventory-ui .equip { display: flex; align-items: center; gap: 8px; width: 100%; height: 44px; margin: 0 0 4px;
  padding: 0 6px; box-sizing: border-box; cursor: pointer; text-align: left; font-size: 13px; color: #e8f1f5;
  background: #0c1216; border: 2px solid #3a4a54; border-radius: 6px; }
#inventory-ui .equip:hover, #inventory-ui .equip:focus-visible { border-color: #e8c46a; }
#inventory-ui .equip.empty { cursor: default; color: #6f8796; }
#inventory-ui .equip .icon { transform: scale(0.75); margin: -6px; flex: none; }
#inventory-ui .equip .slot { width: 32px; flex: none; color: #9fb3bf; font-size: 12px; }
#inventory-ui .stats { display: grid; grid-template-columns: 1fr 1fr; gap: 2px 12px; font-size: 13px; }
#inventory-ui .stats span b { color: #f4e7c5; }
#inventory-ui .tooltip { position: absolute; width: ${INVENTORY_LAYOUT.tooltipW}px; padding: 8px 10px; box-sizing: border-box;
  pointer-events: none; background: rgba(12, 18, 22, 0.97); border: 1px solid #9fc3d6; border-radius: 6px;
  font-size: 13px; line-height: 1.5; }
#inventory-ui .tooltip[hidden] { display: none; }
#inventory-ui .tooltip .name { font-size: 14px; font-weight: bold; }
#inventory-ui .tooltip .meta { color: #9fb3bf; }
#inventory-ui .tooltip .stat { color: #8fe0a0; }
#inventory-ui .tooltip .price { color: #f2c14e; }
#inventory-ui .tooltip .action { color: #e8c46a; margin-top: 2px; }
`;

export interface InventoryHandlers {
  onEquip: (inventoryIndex: number) => void;
  onUnequip: (slot: Slot) => void;
  onSell: (inventoryIndex: number, npcId: number) => void;
  onClose: () => void;
}

/** 角色信息：装备栏顶部的头像、名字和等级。 */
export interface InventoryOwner {
  name: string;
  levelText: string;
  spriteId: string;
}

type Hover = { kind: "bag"; index: number } | { kind: "equip"; slot: Slot } | null;

/**
 * 叠在画布上的背包（20 格）与装备栏（HTML，按钮可以用鼠标和键盘操作）。
 * 整层按画布的实际大小缩放，里面的位置都用画面坐标（INVENTORY_LAYOUT）。
 * 每帧用 update 交给它最新的界面数据；数据没变时不重建 DOM。
 */
export class InventoryWindow {
  private readonly style: HTMLStyleElement;
  private readonly root: HTMLElement;
  private readonly tooltip: HTMLElement;
  private lastKey = "";
  private lastRect = "";
  private hover: Hover = null;
  private model: InventoryModel | null = null;

  constructor(
    private readonly content: ContentDb,
    private readonly view: PresentationDb,
    private readonly canvas: HTMLCanvasElement,
    private readonly handlers: InventoryHandlers,
  ) {
    this.style = document.createElement("style");
    this.style.textContent = STYLE;
    this.root = document.createElement("div");
    this.root.id = "inventory-ui";
    this.root.hidden = true;
    this.tooltip = document.createElement("div");
    this.tooltip.className = "tooltip";
    this.tooltip.hidden = true;
    this.tooltip.setAttribute("data-testid", "item-tooltip");
    document.head.append(this.style);
    document.body.append(this.root);
  }

  /** model 为 null 时关闭界面。 */
  update(model: InventoryModel | null, owner: InventoryOwner): void {
    this.fitToCanvas();
    const key = JSON.stringify({ model, owner });
    if (key === this.lastKey) return;
    this.lastKey = key;
    this.model = model;
    this.root.hidden = model === null;
    if (!model) {
      this.hover = null;
      this.root.replaceChildren();
      return;
    }
    this.root.replaceChildren(
      this.renderEquipment(model, owner),
      this.renderBag(model),
      this.tooltip,
    );
    this.renderTooltip();
  }

  /** 整层对齐画布（Phaser 的 FIT 缩放会让画布小于或大于 1280×720）。 */
  private fitToCanvas(): void {
    const r = this.canvas.getBoundingClientRect();
    const key = `${r.left},${r.top},${r.width}`;
    if (key === this.lastRect) return;
    this.lastRect = key;
    this.root.style.left = `${r.left}px`;
    this.root.style.top = `${r.top}px`;
    this.root.style.transform = `scale(${r.width / VIEW_W})`;
  }

  /** 图集里一帧的 CSS 背景（图集图片和帧的位置）。找不到时返回 null。 */
  private frameBackground(frame: string): string | null {
    const atlas = this.view.frameAtlas[frame];
    const url = atlas ? ATLAS_IMAGES[atlas] : undefined;
    const table = atlas
      ? (ATLAS_JSON[atlas] as
          { frames?: Record<string, { frame: { x: number; y: number } }> } | undefined)
      : undefined;
    const rect = table?.frames?.[frame]?.frame;
    if (!url || !rect) return null;
    return `url("${url}") -${rect.x}px -${rect.y}px no-repeat`;
  }

  private icon(item: ItemView): HTMLElement {
    const span = document.createElement("span");
    span.className = "icon";
    const bg = this.frameBackground(item.iconId);
    if (bg) span.style.background = bg;
    else span.style.background = item.color;
    return span;
  }

  private header(title: string, testId: string | null): HTMLElement {
    const header = document.createElement("header");
    const h = document.createElement("h2");
    h.textContent = title;
    header.append(h);
    if (testId) {
      const close = document.createElement("button");
      close.type = "button";
      close.className = "close";
      close.textContent = this.content.text("ui.bag.close");
      close.setAttribute("data-testid", testId);
      close.addEventListener("click", () => this.handlers.onClose());
      header.append(close);
    }
    return header;
  }

  private place(el: HTMLElement, box: { x: number; y: number; w: number }): void {
    el.style.left = `${box.x}px`;
    el.style.top = `${box.y}px`;
    el.style.width = `${box.w}px`;
  }

  private hoverable(el: HTMLElement, hover: Exclude<Hover, null>): void {
    const show = (): void => {
      this.hover = hover;
      this.renderTooltip();
    };
    const hide = (): void => {
      this.hover = null;
      this.renderTooltip();
    };
    el.addEventListener("pointerenter", show);
    el.addEventListener("focus", show);
    el.addEventListener("pointerleave", hide);
    el.addEventListener("blur", hide);
  }

  private renderEquipment(model: InventoryModel, owner: InventoryOwner): HTMLElement {
    const panel = document.createElement("section");
    panel.className = "panel";
    panel.setAttribute("data-testid", "equipment");
    this.place(panel, INVENTORY_LAYOUT.equipment);
    panel.append(this.header(this.content.text("ui.bag.equipment"), null));

    const who = document.createElement("div");
    who.className = "who";
    const portrait = document.createElement("span");
    portrait.className = "portrait";
    portrait.setAttribute("data-testid", "equipment-portrait");
    const frame = this.view.sprites[owner.spriteId]?.portraitFrame;
    const bg = frame ? this.frameBackground(frame) : null;
    if (bg) portrait.style.background = `${bg}, #0c1216`;
    const names = document.createElement("div");
    const name = document.createElement("div");
    name.className = "name";
    name.textContent = owner.name;
    const level = document.createElement("div");
    level.className = "level";
    level.textContent = owner.levelText;
    names.append(name, level);
    who.append(portrait, names);
    panel.append(who);

    const list = document.createElement("ol");
    for (const entry of model.equipment) {
      const li = document.createElement("li");
      const b = document.createElement("button");
      b.type = "button";
      b.className = entry.item ? "equip" : "equip empty";
      b.setAttribute("data-testid", `equip-slot-${entry.slot}`);
      const slot = document.createElement("span");
      slot.className = "slot";
      slot.textContent = entry.label;
      b.append(slot);
      if (entry.item) {
        const item = entry.item;
        const label = document.createElement("span");
        label.className = "item-name";
        label.style.color = item.color;
        label.textContent = itemLabel(this.content, item);
        b.append(this.icon(item), label);
        b.setAttribute("aria-label", `${entry.label}：${itemLabel(this.content, item)}`);
        b.addEventListener("click", () => {
          if (!model.bagFull) this.handlers.onUnequip(entry.slot);
        });
        this.hoverable(b, { kind: "equip", slot: entry.slot });
      } else {
        const empty = document.createElement("span");
        empty.textContent = this.content.text("ui.bag.empty");
        b.append(empty);
      }
      li.append(b);
      list.append(li);
    }
    panel.append(list);

    const h = document.createElement("h3");
    h.textContent = this.content.text("ui.bag.stats");
    const stats = document.createElement("div");
    stats.className = "stats";
    for (const line of model.stats) {
      const s = document.createElement("span");
      s.setAttribute("data-testid", `char-stat-${line.key}`);
      s.setAttribute("data-value", String(line.value));
      const v = document.createElement("b");
      v.textContent = String(line.value);
      s.append(`${line.label} `, v);
      stats.append(s);
    }
    panel.append(h, stats);
    return panel;
  }

  private renderBag(model: InventoryModel): HTMLElement {
    const panel = document.createElement("section");
    panel.className = "panel";
    panel.setAttribute("data-testid", "inventory");
    panel.setAttribute("data-mode", model.mode);
    this.place(panel, INVENTORY_LAYOUT.bag);
    panel.append(this.header(this.content.text("ui.bag.title"), "inventory-close"));
    const hint = document.createElement("p");
    hint.className = "hint";
    hint.textContent = model.hint;
    hint.setAttribute("data-testid", "inventory-hint");
    panel.append(hint);

    const grid = document.createElement("div");
    grid.className = "grid";
    model.slots.forEach((item, index) => {
      const b = document.createElement("button");
      b.type = "button";
      b.setAttribute("data-testid", `bag-slot-${index}`);
      if (!item) {
        b.className = "cell empty";
        b.setAttribute("aria-label", this.content.text("ui.bag.empty"));
        grid.append(b);
        return;
      }
      b.className = "cell";
      b.style.borderColor = item.color;
      b.setAttribute("data-quality", item.quality);
      b.setAttribute("aria-label", itemLabel(this.content, item));
      const q = document.createElement("span");
      q.className = "q";
      q.style.color = item.color;
      q.textContent = item.qualityLabel;
      b.append(this.icon(item), q);
      b.addEventListener("click", () => {
        if (model.mode === "sell" && model.shopNpcId !== null) {
          this.handlers.onSell(index, model.shopNpcId);
        } else {
          this.handlers.onEquip(index);
        }
      });
      this.hoverable(b, { kind: "bag", index });
      grid.append(b);
    });
    panel.append(grid);

    const footer = document.createElement("footer");
    const used = document.createElement("span");
    used.textContent = model.usedText;
    used.setAttribute("data-testid", "inventory-used");
    const gold = document.createElement("span");
    gold.className = "gold";
    gold.textContent = model.goldText;
    gold.setAttribute("data-testid", "inventory-gold");
    gold.setAttribute("data-value", String(model.gold));
    footer.append(used, gold);
    panel.append(footer);
    return panel;
  }

  /** 提示框：名称（品质颜色）、品质与部位、属性、出售价、点击会做什么。 */
  private renderTooltip(): void {
    const model = this.model;
    const hover = this.hover;
    let item: ItemView | null = null;
    let action = "";
    let box: { x: number; y: number } = { x: 0, y: 0 };
    if (model && hover?.kind === "bag") {
      item = model.slots[hover.index] ?? null;
      action = this.content.text(
        model.mode === "sell" ? "ui.bag.action.sell" : "ui.bag.action.equip",
      );
      const row = Math.floor(hover.index / 5);
      box = {
        x: INVENTORY_LAYOUT.bag.x - INVENTORY_LAYOUT.tooltipW - 8,
        // 最下面几行的提示框往上提，不压到底部的施法条
        y: Math.min(INVENTORY_LAYOUT.bag.y + 56 + row * 68, INVENTORY_LAYOUT.tooltipMaxY),
      };
    } else if (model && hover?.kind === "equip") {
      const index = model.equipment.findIndex((e) => e.slot === hover.slot);
      item = model.equipment[index]?.item ?? null;
      action = this.content.text(model.bagFull ? "ui.bag.action.bagFull" : "ui.bag.action.unequip");
      box = {
        x: INVENTORY_LAYOUT.equipment.x + INVENTORY_LAYOUT.equipment.w + 8,
        y: INVENTORY_LAYOUT.equipment.y + 100 + index * 48,
      };
    }
    if (!item) {
      this.tooltip.hidden = true;
      this.tooltip.replaceChildren();
      return;
    }
    const line = (cls: string, text: string): HTMLElement => {
      const d = document.createElement("div");
      d.className = cls;
      d.textContent = text;
      return d;
    };
    const name = line("name", item.name);
    name.style.color = item.color;
    name.setAttribute("data-testid", "item-tooltip-name");
    this.tooltip.replaceChildren(
      name,
      line("meta", `${item.qualityLabel} · ${item.slotLabel}`),
      ...item.stats.map((s) => line("stat", statText(s, true))),
      line(
        "price",
        this.content.text("ui.bag.sellPrice").replace("{gold}", String(item.sellPrice)),
      ),
      line("action", action),
    );
    this.tooltip.style.left = `${box.x}px`;
    this.tooltip.style.top = `${box.y}px`;
    this.tooltip.hidden = false;
  }

  destroy(): void {
    this.root.remove();
    this.style.remove();
  }
}
