import type Phaser from "phaser";

/** 飘字：向上飘并淡出，播完销毁。 */
export function floatText(
  scene: Phaser.Scene,
  x: number,
  y: number,
  text: string,
  color: string,
  size = 18,
): void {
  const label = scene.add
    .text(x, y, text, {
      fontFamily: "sans-serif",
      fontSize: `${size}px`,
      fontStyle: "bold",
      color,
      stroke: "#10181d",
      strokeThickness: 3,
    })
    .setOrigin(0.5, 1)
    .setDepth(20);
  scene.tweens.add({
    targets: label,
    y: y - 36,
    alpha: 0,
    duration: 900,
    ease: "Cubic.easeOut",
    onComplete: () => label.destroy(),
  });
}
