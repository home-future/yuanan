import { describe, expect, it } from "vitest";
import {
  buildContentDb,
  checkNpcRoster,
  NPC_COUNT,
  validateContent,
  validatePresentation,
} from "../../../src/content";
import { createNewGame, step, type GameState, type NpcState } from "../../../src/sim";
import { dialogueModel, nearestNpc, shopModel } from "../../../src/client/ui/dialogue";
import { loadContentFromFs, loadPresentationFromFs } from "../../../tools/content/loadFs";

/** M1-14：NPC 名册、对话数据、interact / dialogueChoice / closeDialogue 与商人入口。 */

const contentRoot = new URL("../../../content/", import.meta.url);
const assetsRoot = new URL("../../../assets/", import.meta.url);
const raw = loadContentFromFs(contentRoot);
const content = buildContentDb(raw);
const MAP_ID = "lighthouse-bay";

function game(): GameState {
  const state = createNewGame(content, {
    mapId: MAP_ID,
    classId: "mist-mage",
    name: "对话",
    seed: 1,
    level: 4,
  });
  state.monsters = [];
  return state;
}

function npc(state: GameState, defId: string): NpcState {
  const found = state.npcs.find((n) => n.defId === defId);
  if (!found) throw new Error(`没有 ${defId}`);
  return found;
}

function standBy(state: GameState, target: NpcState): void {
  state.player.pos = { x: target.pos.x + 1, y: target.pos.y };
}

describe("NPC 内容", () => {
  it("8 个 NPC，全部在地图上有位置", () => {
    expect(Object.keys(content.npcs)).toHaveLength(NPC_COUNT);
    expect(checkNpcRoster(content)).toEqual([]);
    const placed = content
      .getMap(MAP_ID)
      .npcPlacements.map((p) => p.npcId)
      .sort();
    expect(placed).toEqual(Object.keys(content.npcs).sort());
  });

  it("所有 *Key 在字符串表里", () => {
    for (const def of Object.values(content.npcs)) {
      const keys = [def.nameKey, def.titleKey];
      for (const node of def.dialogue) {
        keys.push(node.textKey, ...node.choices.map((c) => c.textKey));
      }
      for (const key of keys) expect(content.strings[key], key).toBeTypeOf("string");
    }
  });

  it("铁匠和药师是商人，开场白里就有打开出售界面的选项", () => {
    for (const id of ["blacksmith", "herbalist"]) {
      const def = content.getNpc(id);
      expect(def.vendor).toBe(true);
      expect(def.dialogue[0]?.choices.some((c) => c.opensShop)).toBe(true);
    }
  });

  it("每个 NPC 的精灵有 idle、walk 两种动画且帧齐全", () => {
    const view = validatePresentation(loadPresentationFromFs(contentRoot, assetsRoot), content);
    expect(view.errors).toEqual([]);
    if (!view.ok) return;
    for (const def of Object.values(content.npcs)) {
      const sprite = view.db.sprites[def.spriteId];
      expect(sprite?.anims.idle, def.id).toBeDefined();
      expect(sprite?.anims.walk, def.id).toBeDefined();
    }
  });

  it("缺文字键、悬空的 next、非商人带出售选项、地图引用不存在的 NPC 都报错", () => {
    const bad = structuredClone(raw);
    const guard = bad.npcs["town-guard"] as {
      nameKey: string;
      dialogue: { choices: { next?: string; opensShop?: boolean }[] }[];
    };
    guard.nameKey = "npc.town-guard.missing";
    const first = guard.dialogue[0]?.choices[0];
    if (first) first.next = "nowhere";
    const second = guard.dialogue[0]?.choices[1];
    if (second) second.opensShop = true;
    const merchant = bad.npcs["merchant"];
    delete bad.npcs["merchant"];
    const result = validateContent(bad);
    expect(result.ok).toBe(false);
    const text = result.errors.join("\n");
    expect(text).toContain("nowhere");
    expect(text).toContain("vendor 为 false");
    expect(text).toContain('NPC 位置引用了不存在的 NPC "merchant"');
    expect(merchant).toBeDefined();

    const missingKey = structuredClone(raw);
    (missingKey.npcs["town-guard"] as { nameKey: string }).nameKey = "npc.town-guard.missing";
    expect(validateContent(missingKey).errors.join("\n")).toContain(
      '文字键 "npc.town-guard.missing" 不存在',
    );
  });
});

describe("对话", () => {
  it("NPC 跟在怪物之后分配 EntityId，不进入战斗目标", () => {
    const state = createNewGame(content, {
      mapId: MAP_ID,
      classId: "mist-mage",
      name: "x",
      seed: 1,
    });
    const lastMonster = state.monsters[state.monsters.length - 1];
    expect(state.npcs).toHaveLength(NPC_COUNT);
    expect(state.npcs[0]?.id).toBe((lastMonster?.id ?? 1) + 1);
    const events = step(
      state,
      [{ type: "selectTarget", targetId: state.npcs[0]?.id ?? 0 }],
      content,
    );
    expect(events).toContainEqual({ type: "commandRejected", reason: "noTarget" });
  });

  it("走近交互开始对话，选项转到下一段，再选结束选项关闭", () => {
    const state = game();
    const guard = npc(state, "town-guard");
    standBy(state, guard);
    let events = step(state, [{ type: "interact", targetId: guard.id }], content);
    expect(events).toContainEqual({ type: "dialogue", npcId: guard.id, nodeId: "greeting" });
    expect(guard.dialogue).toEqual({ withId: state.player.id, nodeId: "greeting" });
    // NPC 转身面向玩家
    expect(guard.facing.x).toBeCloseTo(1);
    expect(dialogueModel(content, state)?.choices.map((c) => c.id)).toEqual(["ask-danger", "bye"]);

    events = step(
      state,
      [{ type: "dialogueChoice", npcId: guard.id, choiceId: "ask-danger" }],
      content,
    );
    expect(events).toContainEqual({
      type: "dialogueChoice",
      npcId: guard.id,
      npcDefId: "town-guard",
      choiceId: "ask-danger",
    });
    expect(guard.dialogue?.nodeId).toBe("danger");

    events = step(
      state,
      [{ type: "dialogueChoice", npcId: guard.id, choiceId: "bye-danger" }],
      content,
    );
    expect(events).toContainEqual({ type: "dialogueClosed", npcId: guard.id, reason: "choice" });
    expect(guard.dialogue).toBeNull();
    expect(dialogueModel(content, state)).toBeNull();
  });

  it("太远、不在当前节点的选项、没在对话时被拒，状态不变", () => {
    const state = game();
    const guard = npc(state, "town-guard");
    state.player.pos = { x: guard.pos.x + 3, y: guard.pos.y };
    expect(step(state, [{ type: "interact", targetId: guard.id }], content)).toContainEqual({
      type: "commandRejected",
      reason: "outOfRange",
    });
    expect(guard.dialogue).toBeNull();
    expect(
      step(state, [{ type: "dialogueChoice", npcId: guard.id, choiceId: "bye" }], content),
    ).toContainEqual({ type: "commandRejected", reason: "invalid" });

    standBy(state, guard);
    step(state, [{ type: "interact", targetId: guard.id }], content);
    // bye-danger 在下一个节点上，不在开场白里
    expect(
      step(state, [{ type: "dialogueChoice", npcId: guard.id, choiceId: "bye-danger" }], content),
    ).toContainEqual({ type: "commandRejected", reason: "invalid" });
    expect(guard.dialogue?.nodeId).toBe("greeting");
  });

  it("关闭指令、走远、和别的 NPC 交谈、倒下都会结束对话", () => {
    const state = game();
    const guard = npc(state, "town-guard");
    standBy(state, guard);
    step(state, [{ type: "interact", targetId: guard.id }], content);
    expect(step(state, [{ type: "closeDialogue" }], content)).toContainEqual({
      type: "dialogueClosed",
      npcId: guard.id,
      reason: "closed",
    });

    step(state, [{ type: "interact", targetId: guard.id }], content);
    state.player.pos = { x: guard.pos.x + 2.5, y: guard.pos.y };
    expect(step(state, [], content)).toContainEqual({
      type: "dialogueClosed",
      npcId: guard.id,
      reason: "outOfRange",
    });

    // 两个 NPC 都在交互距离内：后开始的对话顶掉前一个
    const merchant = npc(state, "merchant");
    standBy(state, guard);
    step(state, [{ type: "interact", targetId: guard.id }], content);
    merchant.pos = { x: state.player.pos.x, y: state.player.pos.y + 1 };
    const events = step(state, [{ type: "interact", targetId: merchant.id }], content);
    expect(events).toContainEqual({ type: "dialogueClosed", npcId: guard.id, reason: "replaced" });
    expect(state.npcs.filter((n) => n.dialogue !== null).map((n) => n.id)).toEqual([merchant.id]);

    state.player.hp = 0;
    state.player.dead = true;
    expect(step(state, [], content)).toContainEqual({
      type: "dialogueClosed",
      npcId: merchant.id,
      reason: "dead",
    });
  });

  it("铁匠和药师的出售选项打开出售界面入口，走远后入口关闭", () => {
    for (const id of ["blacksmith", "herbalist"]) {
      const state = game();
      const vendor = npc(state, id);
      standBy(state, vendor);
      step(state, [{ type: "interact", targetId: vendor.id }], content);
      const events = step(
        state,
        [{ type: "dialogueChoice", npcId: vendor.id, choiceId: "sell" }],
        content,
      );
      expect(events).toContainEqual({ type: "dialogueClosed", npcId: vendor.id, reason: "shop" });
      expect(events).toContainEqual({ type: "shopOpened", npcId: vendor.id });
      const name = content.text(content.getNpc(id).nameKey);
      expect(shopModel(content, state, vendor.id)?.title).toBe(`${name} · 出售`);
      state.player.pos = { x: vendor.pos.x + 3, y: vendor.pos.y };
      expect(shopModel(content, state, vendor.id)).toBeNull();
    }
  });

  it("F 键选最近的 NPC", () => {
    const state = game();
    const keeper = npc(state, "lighthouse-keeper");
    standBy(state, keeper);
    expect(nearestNpc(state)?.npc.id).toBe(keeper.id);
  });
});
