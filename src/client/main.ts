import Phaser from "phaser";
import { LocalStorageSaveStore, SaveError, type SaveFile, type SaveStore } from "../save";
import { MAP_ID, VIEW_H, VIEW_W } from "./layout";
import { loadContentFromBundle, loadPresentationFromBundle } from "./loadContent";
import { BootScene } from "./scenes/BootScene";
import { CharacterCreateScene } from "./scenes/CharacterCreateScene";
import { WorldScene } from "./scenes/WorldScene";
import { UiScene } from "./ui/UiScene";
import { showSaveProblem } from "./ui/saveProblem";

async function main(): Promise<void> {
  const content = loadContentFromBundle();
  const view = loadPresentationFromBundle(content);
  const tiledMap = (
    import.meta.glob("../../content/maps/*.json", { eager: true, import: "default" }) as Record<
      string,
      unknown
    >
  )[`../../content/maps/${MAP_ID}.json`];

  // 读存档。损坏或来自更新版本：给出明确提示，用户确认后才开始新游戏，不白屏。
  let store: SaveStore | null = null;
  let save: SaveFile | null = null;
  try {
    store = new LocalStorageSaveStore(window.localStorage);
    save = await store.load();
  } catch (error) {
    if (error instanceof SaveError && error.kind === "corrupt" && store) {
      // 原文已另存为 .corrupt；用户二次确认后新开角色，覆盖主键（程序设计 §5.4）
      await showSaveProblem(content, error);
      await store.clear();
      save = null;
    } else if (error instanceof SaveError && error.kind === "newer") {
      // 来自更新版本：拒绝加载，不覆盖（程序设计 §5.4）。本次不存档，原存档留给新版本读取。
      await showSaveProblem(content, error);
      store = null;
      save = null;
    } else {
      // 浏览器存储不可用：照常开始，只是不存档
      console.warn(content.text("ui.save.unavailable"), error);
      store = null;
    }
  }

  const game = new Phaser.Game({
    type: Phaser.AUTO,
    parent: "game",
    width: VIEW_W,
    height: VIEW_H,
    backgroundColor: "#16323d",
    pixelArt: false,
    roundPixels: true,
    scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
    scene: [],
  });
  game.scene.add("Boot", BootScene, false);
  game.scene.add("CharacterCreate", CharacterCreateScene, false);
  game.scene.add("World", WorldScene, false);
  game.scene.add("UiOverlay", UiScene, false);
  game.scene.start("Boot", { content, view, tiledMap, save, store });
}

main().catch((error: unknown) => {
  console.error(error);
  const note = document.createElement("pre");
  note.style.cssText = "color:#ff8a7a;padding:16px;white-space:pre-wrap";
  note.textContent = `启动失败：${error instanceof Error ? error.message : String(error)}`;
  document.body.append(note);
});
