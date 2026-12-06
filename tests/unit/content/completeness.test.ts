import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import {
  checkContentCompleteness,
  GDD_COUNTS,
  validateContent,
  type ContentDb,
  type RawContent,
} from "../../../src/content";
import { loadContentFromFs } from "../../../tools/content/loadFs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const contentUrl = new URL("../../../content/", import.meta.url);

function dbOf(mutate: (raw: RawContent) => void = () => {}): ContentDb {
  const raw = loadContentFromFs(contentUrl);
  mutate(raw);
  const result = validateContent(raw);
  expect(result.errors).toEqual([]);
  if (!result.ok) throw new Error("应通过 validateContent");
  return result.db;
}

type Obj = Record<string, unknown>;

describe("内容完整度（程序设计 §4.2 第 4 条，M1-27）", () => {
  it("真实内容满足 GDD 的全部数量约束", () => {
    const db = dbOf();
    expect(checkContentCompleteness(db)).toEqual([]);
    expect(Object.keys(db.classes)).toHaveLength(GDD_COUNTS.classes);
    for (const cls of Object.values(db.classes)) {
      const actives = cls.skills.filter((s) => s.unlockLevel > 1).map((s) => s.unlockLevel);
      expect(actives).toEqual([2, 4, 6, 8]);
      expect(cls.passive).toBeDefined();
    }
    const tiers = Object.values(db.monsters).map((m) => m.tier);
    expect(tiers.filter((t) => t === "normal")).toHaveLength(3);
    expect(tiers.filter((t) => t === "elite")).toHaveLength(2);
    expect(tiers.filter((t) => t === "boss")).toHaveLength(1);
    const quests = Object.values(db.quests);
    expect(quests).toHaveLength(12);
    expect(new Set(quests.map((q) => q.line)).size).toBe(3);
    expect(new Set(quests.map((q) => q.type))).toEqual(
      new Set(["kill", "collect", "escort", "talk"]),
    );
    expect(Object.keys(db.npcs)).toHaveLength(8);
  });

  it("删掉一个任务：检查报错", () => {
    // relight 是灯塔线最后一个任务，没有任务以它为前置，删掉后 validateContent 仍通过
    const db = dbOf((raw) => {
      delete raw.quests["relight"];
    });
    const errors = checkContentCompleteness(db);
    expect(errors).toEqual(["quests: 有 11 个任务，GDD 要求 12 个"]);
  });

  it("少一种任务类型、少一条任务线：检查报错", () => {
    const db = dbOf((raw) => {
      delete raw.quests["escort-scout"];
      const next = raw.quests["brute-shells"] as Obj;
      next["requiresQuestIds"] = [];
      for (const id of ["anchor-depths", "brute-shells", "seer-rites"]) {
        (raw.quests[id] as Obj)["line"] = "lighthouse";
      }
    });
    const errors = checkContentCompleteness(db).join("\n");
    expect(errors).toContain("有 11 个任务");
    expect(errors).toContain("有 2 条任务线");
    expect(errors).toContain("没有 escort 类任务");
  });

  it("职业缺主动技能或被动、解锁等级不对：检查报错", () => {
    const db = dbOf((raw) => {
      const mage = raw.classes["mist-mage"] as { skills: { unlockLevel: number }[]; passive?: Obj };
      mage.skills.pop();
      const hunter = raw.classes["tide-hunter"] as { skills: { unlockLevel: number }[] };
      hunter.skills[4]!.unlockLevel = 9;
      delete (raw.classes["tide-warden"] as Obj)["passive"];
    });
    const errors = checkContentCompleteness(db).join("\n");
    expect(errors).toContain(
      "classes/mist-mage.json: 主动技能（1 级基础攻击之外）的解锁等级是 [2、4、6]",
    );
    expect(errors).toContain(
      "classes/tide-hunter.json: 主动技能（1 级基础攻击之外）的解锁等级是 [2、4、6、9]",
    );
    expect(errors).toContain("classes/tide-warden.json: 没有被动技能");
  });

  it("怪物、NPC、职业数量不对、装备缺格：检查报错", () => {
    const db = dbOf();
    const errors = checkContentCompleteness({
      classes: { "mist-mage": db.classes["mist-mage"]! },
      monsters: Object.fromEntries(
        Object.entries(db.monsters).filter(([, m]) => m.tier !== "boss"),
      ),
      quests: db.quests,
      npcs: Object.fromEntries(Object.entries(db.npcs).slice(1)),
      items: {},
    }).join("\n");
    expect(errors).toContain("classes: 有 1 个职业，GDD 要求 3 个");
    expect(errors).toContain("monsters: boss 怪有 0 种，GDD 要求 1 种");
    expect(errors).toContain("npcs: 有 7 个 NPC，GDD 要求 8 个");
    expect(errors).toContain("items: 部位 weapon 没有 common 品质的装备");
  });
});

// 跑一次完整的 pnpm content:check（含素材台账），CI 上和其他测试并行时较慢
const CLI_TIMEOUT_MS = 120_000;

describe(
  "tools/content-check: 命令行退出码（验收：数量不足时 CI 失败）",
  { timeout: CLI_TIMEOUT_MS + 30_000 },
  () => {
    const tmp = mkdtempSync(join(tmpdir(), "yuanan-content-"));
    afterAll(() => rmSync(tmp, { recursive: true, force: true }));

    function runCli(contentDir?: string) {
      const args = ["--import", "tsx", "tools/content-check.ts"];
      if (contentDir) args.push("--content", contentDir);
      const result = spawnSync(process.execPath, args, {
        cwd: root,
        encoding: "utf8",
        timeout: CLI_TIMEOUT_MS,
      });
      expect(result.error).toBeUndefined();
      return result;
    }

    it("内容正常：退出码 0", () => {
      const result = runCli();
      expect(result.stdout).toContain("内容校验通过");
      expect(result.status).toBe(0);
    });

    it("删掉一个任务文件：退出码非 0，报出任务数量", () => {
      const dir = join(tmp, "missing-quest");
      cpSync(join(root, "content"), dir, { recursive: true });
      rmSync(join(dir, "quests", "lighthouse", "relight.json"));
      const result = runCli(dir);
      expect(result.stderr).toContain("内容完整度检查失败");
      expect(result.stderr).toContain("quests: 有 11 个任务，GDD 要求 12 个");
      expect(result.status).not.toBe(0);
    });
  },
);
