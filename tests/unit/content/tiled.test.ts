import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { convertTiledMap } from "../../../src/content";

type Obj = Record<string, unknown>;

function realMap(): Obj {
  return JSON.parse(
    readFileSync(new URL("../../../content/maps/landing-beach.json", import.meta.url), "utf8"),
  ) as Obj;
}

describe("tiled: Tiled JSON -> MapData", () => {
  it("转换 landing-beach：尺寸、墙、出生点和刷新点（像素换算成格）", () => {
    const result = convertTiledMap("landing-beach", realMap());
    if (!result.ok) throw new Error(result.errors.join("\n"));
    const map = result.map;
    expect(map.id).toBe("landing-beach");
    expect([map.width, map.height]).toEqual([20, 12]);
    expect(map.tiles).toHaveLength(12);
    expect(map.tiles[0]).toBe("#".repeat(20));
    expect(map.tiles[1]).toBe("#" + ".".repeat(18) + "#");
    expect(map.tiles[3]?.[5]).toBe("#"); // 中间的礁石
    expect(map.playerSpawn).toEqual({ x: 4.5, y: 6.5 });
    expect(map.monsterSpawns).toEqual([
      { spawnId: "beach-crawler-1", monsterId: "tide-crawler", pos: { x: 11.5, y: 5.5 } },
    ]);
  });

  it("没有 collision 图层", () => {
    const raw = realMap();
    (raw["layers"] as Obj[])[0]!["name"] = "ground";
    const result = convertTiledMap("x", raw);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.join()).toContain("collision");
  });

  it("collision 数据长度与 width × height 不符", () => {
    const raw = realMap();
    ((raw["layers"] as Obj[])[0]!["data"] as number[]).pop();
    const result = convertTiledMap("x", raw);
    expect(result.ok).toBe(false);
  });

  it("没有玩家出生点 / 刷新点缺 monsterId / 对象类型未知", () => {
    const noPlayer = realMap();
    const objects = (noPlayer["layers"] as Obj[])[1]!["objects"] as Obj[];
    objects.shift();
    const a = convertTiledMap("x", noPlayer);
    expect(a.ok === false && a.errors.join()).toContain("player");

    const noMonsterId = realMap();
    ((noMonsterId["layers"] as Obj[])[1]!["objects"] as Obj[])[1]!["properties"] = [];
    const b = convertTiledMap("x", noMonsterId);
    expect(b.ok === false && b.errors.join()).toContain("monsterId");

    const weird = realMap();
    ((weird["layers"] as Obj[])[1]!["objects"] as Obj[])[1]!["type"] = "chest";
    const c = convertTiledMap("x", weird);
    expect(c.ok === false && c.errors.join()).toContain("type");
  });

  it("不是 Tiled 结构时给出路径明确的错误", () => {
    const result = convertTiledMap("x", { width: "wide" });
    expect(result.ok).toBe(false);
  });

  it("solid 属性决定哪些瓦片不可走（不是写死 gid）", () => {
    const raw = realMap();
    const tiles = ((raw["tilesets"] as Obj[])[0]!["tiles"] as Obj[]);
    tiles[1]!["properties"] = [{ name: "solid", type: "bool", value: false }];
    const result = convertTiledMap("x", raw);
    if (!result.ok) throw new Error("应转换成功");
    expect(result.map.tiles.every((row) => !row.includes("#"))).toBe(true);
  });
});
