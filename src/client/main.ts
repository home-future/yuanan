import Phaser from "phaser";
import { LocalStorageSaveStore, SaveError, type SaveFile, type SaveStore } from "../save";
import { HUD_HEIGHT, TILE, MAP_ID } from "./layout";
import { loadContentFromBundle } from "./loadContent";
import { BootScene } from "./scenes/BootScene";
import { WorldScene } from "./scenes/WorldScene";
import { showSaveProblem } from "./ui/saveProblem";

async function main(): Promise<void> {
  const content = loadContentFromBundle();
  const map = content.getMap(MAP_ID);

  // 读存档。损坏或来自更新版本：给出明确提示，用户确认后才开始新游戏，不白屏。
  let store: SaveStore | null = null;
  let save: SaveFile | null = null;
  try {
    store = new LocalStorageSaveStore(window.localStorage);
    save = await store.load();
  } catch (error) {
    if (
      error instanceof SaveError &&
      (error.kind === "corrupt" || error.kind === "newer") &&
      store
    ) {
      await showSaveProblem(content, error);
      await store.clear();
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
    width: map.width * TILE,
    height: map.height * TILE + HUD_HEIGHT,
    backgroundColor: "#1c2a33",
    scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
    scene: [],
  });
  game.scene.add("Boot", BootScene, false);
  game.scene.add("World", WorldScene, false);
  game.scene.start("Boot", { content, save, store });
}

main().catch((error: unknown) => {
  console.error(error);
  const note = document.createElement("pre");
  note.style.cssText = "color:#ff8a7a;padding:16px;white-space:pre-wrap";
  note.textContent = `启动失败：${error instanceof Error ? error.message : String(error)}`;
  document.body.append(note);
});
