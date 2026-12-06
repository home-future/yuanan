import { describe, expect, it } from "vitest";
import { validateContent, type RawContent } from "../../../src/content";
import { loadContentFromFs } from "../../../tools/content/loadFs";

/**
 * M1-17：任务可达性检查（程序设计 §4.2 第 5 条）。在真实内容上故意改坏一处，必须报错；
 * 收集物品有掉落源或采集点时通过。
 */
const real = loadContentFromFs(new URL("../../../content/", import.meta.url));

type Obj = Record<string, unknown>;
interface TiledLayer {
  name: string;
  objects?: { properties?: { name: string; value: unknown }[] }[];
}

function check(mutate: (raw: RawContent) => void): string[] {
  const raw = structuredClone(real);
  mutate(raw);
  return validateContent(raw).errors;
}

function quest(raw: RawContent, id: string): Obj {
  return raw.quests[id] as Obj;
}

/** 从灯塔湾的对象层里删掉某个属性值等于 value 的对象（NPC 位置、刷新点）。 */
function removeObjects(raw: RawContent, layer: string, value: string): void {
  const map = raw.maps["lighthouse-bay"] as { layers: TiledLayer[] };
  const found = map.layers.find((l) => l.name === layer);
  if (!found?.objects) throw new Error(`没有对象层 ${layer}`);
  const before = found.objects.length;
  found.objects = found.objects.filter((o) => !o.properties?.some((p) => p.value === value));
  expect(found.objects.length).toBeLessThan(before);
}

/** 加一个收集 itemId 的任务（发布人与交付人是镇门守卫）。 */
function addCollectQuest(raw: RawContent, itemId: string): void {
  raw.quests["test-collect"] = {
    ...structuredClone(quest(raw, "gate-crawlers")),
    id: "test-collect",
    line: "test",
    type: "collect",
    requiresQuestIds: [],
    objectives: [{ kind: "collect", itemId, count: 2 }],
  };
}

function trinket(id: string): Obj {
  return {
    id,
    nameKey: "item.lighthouse-charm.name",
    slot: "trinket",
    iconId: "icon.lighthouse-charm",
    qualities: { common: { resist: 1 } },
  };
}

describe("任务可达性检查", () => {
  it("真实内容通过", () => {
    expect(check(() => {})).toEqual([]);
  });

  it("前置链成环时报错，每个环只报一次", () => {
    const errors = check((raw) => {
      quest(raw, "gate-crawlers").requiresQuestIds = ["relight"];
    });
    const cycles = errors.filter((e) => e.includes("前置任务成环"));
    expect(cycles).toHaveLength(1);
    expect(cycles[0]).toBe(
      "quests/gate-crawlers.json: 前置任务成环（箭头指向前置任务）：gate-crawlers → relight → kelp-clearing → keeper-plea → gate-crawlers",
    );
  });

  it("两个任务互为前置也算环", () => {
    const errors = check((raw) => {
      quest(raw, "harbor-message").requiresQuestIds = ["escort-scout"];
      quest(raw, "escort-scout").requiresQuestIds = ["harbor-message"];
    });
    expect(errors.filter((e) => e.includes("前置任务成环"))).toHaveLength(1);
  });

  it("交付 NPC、发布 NPC、对话目标 NPC 不在地图上时报错", () => {
    const errors = check((raw) => removeObjects(raw, "npcs", "lighthouse-keeper"));
    expect(errors).toContain(
      'quests/keeper-plea.json: 交付 NPC "lighthouse-keeper" 不在任何地图上',
    );
    expect(errors).toContain(
      'quests/keeper-plea.json: 对话目标 NPC "lighthouse-keeper" 不在任何地图上',
    );
    expect(errors).toContain('quests/relight.json: 发布 NPC "lighthouse-keeper" 不在任何地图上');
  });

  it("击杀目标在地图上没有刷新点时报错", () => {
    const errors = check((raw) => removeObjects(raw, "spawns", "kelp-shambler"));
    expect(errors).toContain(
      'quests/kelp-clearing.json: 击杀目标 "kelp-shambler" 在地图上没有刷新点',
    );
  });

  it("收集物品没有掉落源也没有采集点时报错", () => {
    const errors = check((raw) => {
      raw.items["test-pearl"] = trinket("test-pearl");
      addCollectQuest(raw, "test-pearl");
    });
    expect(errors).toEqual([
      'quests/test-collect.json: 收集物品 "test-pearl" 没有来源（地图上的怪物不掉它，也没有它的采集点）',
    ]);
  });

  it("只有没刷新点的怪掉的物品不算有来源", () => {
    const errors = check((raw) => {
      raw.items["test-pearl"] = trinket("test-pearl");
      const table = raw.loot["kelp-shambler-loot"] as { entries: Obj[] };
      table.entries.push({ itemId: "test-pearl", quality: "common", weight: 1 });
      removeObjects(raw, "spawns", "kelp-shambler");
      addCollectQuest(raw, "test-pearl");
    });
    expect(errors).toContain(
      'quests/test-collect.json: 收集物品 "test-pearl" 没有来源（地图上的怪物不掉它，也没有它的采集点）',
    );
  });

  it("收集物品有掉落源或采集点时通过", () => {
    // 潮裔爬行者的掉落表里有 kelp-vest
    expect(check((raw) => addCollectQuest(raw, "kelp-vest"))).toEqual([]);
    // 灯塔湾的 gather 图层有 driftwood 采集点
    expect(
      check((raw) => {
        raw.items["driftwood"] = trinket("driftwood");
        addCollectQuest(raw, "driftwood");
      }),
    ).toEqual([]);
  });
});
