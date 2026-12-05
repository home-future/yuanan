import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildContentDb,
  convertTiledMap,
  convertTiledRender,
  validatePresentation,
  type RawPresentation,
} from "../../../src/content";
import { loadContentFromFs, loadPresentationFromFs } from "../../../tools/content/loadFs";
import { fixtureContent } from "../helpers";

type Obj = Record<string, unknown>;

const fixtureRoot = new URL("../../fixtures/presentation/", import.meta.url);
const realContentRoot = new URL("../../../content/", import.meta.url);
const realAssetsRoot = new URL("../../../assets/", import.meta.url);

/** 表现层最小内容集：caster、dummy 两个精灵（5 方向、每种动画 1 帧），4 份 VfxDef，1 个粒子预设。 */
function fixturePresentation(): RawPresentation {
  const raw = loadPresentationFromFs(fixtureRoot, fixtureRoot);
  // fixture 的图集放在 presentation/atlas/ 下；地图不参与（墙格检查用真实地图）
  return { ...raw, atlases: readAtlases(), maps: {} };
}

function readAtlases(): Record<string, unknown> {
  const read = (name: string): unknown =>
    JSON.parse(readFileSync(new URL(`atlas/${name}.json`, fixtureRoot), "utf8"));
  return { chars: read("chars"), fx: read("fx") };
}

function check(mutate: (raw: RawPresentation) => void): string {
  const raw = structuredClone(fixturePresentation());
  mutate(raw);
  const result = validatePresentation(raw, fixtureContent());
  expect(result.ok).toBe(false);
  return result.errors.join("\n");
}

describe("content（表现层）", () => {
  it("最小内容集通过", () => {
    const result = validatePresentation(fixturePresentation(), fixtureContent());
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it("真实内容通过：雾术师与潮裔爬行者五种动画 5 个方向帧齐全，三个技能都有 VfxDef", () => {
    const db = buildContentDb(loadContentFromFs(realContentRoot));
    const result = validatePresentation(
      loadPresentationFromFs(realContentRoot, realAssetsRoot),
      db,
    );
    expect(result.errors).toEqual([]);
    if (!result.ok) return;
    for (const id of ["mist-mage", "tide-crawler"]) {
      expect(Object.keys(result.db.sprites[id]?.anims ?? {}).sort()).toEqual([
        "cast",
        "death",
        "hit",
        "idle",
        "walk",
      ]);
    }
    for (const skill of ["mist-bolt", "frost-bolt", "kindle"]) {
      expect(result.db.vfx[skill]?.projectile).toBeDefined();
    }
  });

  it("缺精灵：职业引用的 spriteId 不存在", () => {
    expect(check((raw) => delete raw.sprites["caster"])).toContain('不存在的精灵 "caster"');
  });

  it("缺某方向某动画的帧", () => {
    const msg = check((raw) => {
      const atlas = raw.atlases["chars"] as { frames: Obj };
      delete atlas.frames["dummy/death/ne/00"];
    });
    expect(msg).toContain("动画 death 方向 ne 缺 1 帧");
  });

  it("职业或怪物缺五种动画之一", () => {
    const msg = check((raw) => {
      delete ((raw.sprites["dummy"] as Obj)["anims"] as Obj)["hit"];
    });
    expect(msg).toContain('缺少动画 "hit"');
  });

  it("不翻转的精灵要 8 个方向的帧", () => {
    const msg = check((raw) => {
      (raw.sprites["caster"] as Obj)["mirrored"] = false;
    });
    expect(msg).toContain("方向 sw");
  });

  it("技能缺 VfxDef", () => {
    expect(check((raw) => delete raw.vfx["zap"])).toContain("content/vfx/skills/zap.json");
  });

  it("粒子预设悬空", () => {
    const msg = check((raw) => {
      ((raw.vfx["bolt"] as Obj)["impact"] as Obj)["particles"] = "nope";
    });
    expect(msg).toContain('不存在的粒子预设 "nope"');
  });

  it("帧名不在图集里（弹道、粒子贴图）", () => {
    const msg = check((raw) => {
      ((raw.vfx["bolt"] as Obj)["projectile"] as Obj)["frame"] = "fx/missing";
      (raw.particles["spark"] as Obj)["frame"] = "fx/gone";
    });
    expect(msg).toContain('"fx/missing"');
    expect(msg).toContain('"fx/gone"');
  });

  it("flightMs > 300", () => {
    const msg = check((raw) => {
      ((raw.vfx["bolt"] as Obj)["projectile"] as Obj)["flightMs"] = 301;
    });
    expect(msg).toContain("flightMs 是 301，上限 300");
  });

  it("技能图标不在图集里", () => {
    const msg = check((raw) => {
      delete (raw.atlases["fx"] as { frames: Obj }).frames["icon.test"];
    });
    expect(msg).toContain('图标 "icon.test"');
  });

  it("墙格没有碰撞格；props 图层只警告", () => {
    const db = buildContentDb(loadContentFromFs(realContentRoot));
    const raw = loadPresentationFromFs(realContentRoot, realAssetsRoot);
    const map = structuredClone(raw.maps["landing-beach"]) as { width: number; layers: Obj[] };
    const walls = map.layers.find((l) => l["name"] === "walls") as { data: number[] };
    const propsLayer = { ...walls, name: "props", data: walls.data.map(() => 0) };
    const inner = 6 * map.width + 8; // (8, 6) 在 collision 图层上可走
    walls.data[inner] = walls.data[0] ?? 7;
    propsLayer.data[inner + 1] = walls.data[0] ?? 7;
    map.layers.push(propsLayer);
    const result = validatePresentation({ ...raw, maps: { "landing-beach": map } }, db);
    expect(result.ok).toBe(false);
    expect(result.errors.join("\n")).toContain("walls 图层 (8, 6) 在 collision 图层上是可走格");
    expect(result.warnings.join("\n")).toContain("props 图层 (9, 6)");
  });
});

describe("tiled（等距）", () => {
  const realMap = (): Obj =>
    JSON.parse(readFileSync(new URL("maps/landing-beach.json", realContentRoot), "utf8")) as Obj;

  it("已知位置的对象换算成格坐标：两个轴都除以 tileheight", () => {
    const raw = realMap();
    expect(raw["orientation"]).toBe("isometric");
    const spawns = (raw["layers"] as Obj[]).find((l) => l["name"] === "spawns") as {
      objects: Obj[];
    };
    const player = spawns.objects.find((o) => o["type"] === "player") as Obj;
    expect([player["x"], player["y"]]).toEqual([144, 208]);
    const result = convertTiledMap("landing-beach", raw);
    if (!result.ok) throw new Error(result.errors.join("\n"));
    expect(result.map.playerSpawn).toEqual({ x: 4.5, y: 6.5 });
    expect(result.map.monsterSpawns[0]?.pos).toEqual({ x: 11.5, y: 5.5 });
  });

  it("walls、props 图层转成 RenderMapData.props，decals 单列", () => {
    const raw = realMap();
    const layers = raw["layers"] as Obj[];
    const walls = layers.find((l) => l["name"] === "walls") as { data: number[] };
    const props = { ...walls, name: "props", data: walls.data.map(() => 0) };
    props.data[6 * 20 + 8] = 7;
    layers.push(props);
    const result = convertTiledRender(raw);
    if (!result.ok) throw new Error(result.errors.join("\n"));
    const r = result.render;
    expect(r.tileW).toBe(64);
    expect(r.groundLayers).toEqual(["ground"]);
    expect(r.props.filter((p) => p.layer === "walls")).toHaveLength(
      walls.data.filter((g) => g !== 0).length,
    );
    expect(r.props.find((p) => p.layer === "props")).toEqual({
      cell: { x: 8, y: 6 },
      frame: "shore/rock-tall-a",
      layer: "props",
    });
    expect(r.props.find((p) => p.cell.x === 0 && p.cell.y === 0)?.frame).toBe("shore/rock-tall-a");
    expect(r.props.find((p) => p.cell.x === 19 && p.cell.y === 5)?.frame).toBe("shore/rock-low");
    expect(r.decals.length).toBeGreaterThan(0);
  });

  it("非等距或图块不是 64×32 时报错；瓦片缺 frame 属性时报错", () => {
    const ortho = realMap();
    ortho["orientation"] = "orthogonal";
    ortho["tilewidth"] = 48;
    const a = convertTiledRender(ortho);
    expect(a.ok).toBe(false);
    if (!a.ok) expect(a.errors.join()).toMatch(/isometric[\s\S]*64×32/);

    const raw = realMap();
    const sets = raw["tilesets"] as { tiles?: { properties?: unknown[] }[] }[];
    const props = sets.find((s) => (s as Obj)["name"] === "shore-props");
    if (props?.tiles?.[0]) props.tiles[0].properties = [];
    const b = convertTiledRender(raw);
    expect(b.ok).toBe(false);
    if (!b.ok) expect(b.errors.join()).toContain("没有 frame 属性");
  });
});
