import Phaser from "phaser";
import { loadContentFromBundle } from "./loadContent";
import { WorldScene } from "./scenes/WorldScene";

const content = loadContentFromBundle();
const map = content.getMap("training-yard");

const game = new Phaser.Game({
  type: Phaser.AUTO,
  parent: "game",
  width: map.width * 48,
  height: map.height * 48,
  backgroundColor: "#1c2a33",
  scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
  scene: [],
});

game.scene.add("World", WorldScene, true, { content });
