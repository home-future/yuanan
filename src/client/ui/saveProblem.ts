import type { ContentDb } from "../../content";
import type { SaveError } from "../../save";

const STYLE = `
#save-problem { position: fixed; inset: 0; display: flex; align-items: center; justify-content: center;
  background: rgba(16, 24, 29, 0.94); color: #e8f1f5; font-family: sans-serif; z-index: 10; }
#save-problem .box { max-width: 520px; margin: 16px; padding: 24px; background: #1c2a33;
  border: 2px solid #c4473a; border-radius: 8px; }
#save-problem h2 { margin: 0 0 12px; font-size: 20px; }
#save-problem p { margin: 0 0 12px; line-height: 1.6; }
#save-problem code { display: block; margin: 0 0 16px; padding: 8px; background: #10181d;
  font-size: 12px; white-space: pre-wrap; word-break: break-all; color: #9fc3d6; }
#save-problem button { margin: 0 8px 0 0; padding: 8px 14px; font-size: 14px; cursor: pointer;
  background: #3a4a54; color: #e8f1f5; border: 1px solid #5c6770; border-radius: 4px; }
#save-problem button.danger { background: #8a2f26; border-color: #c4473a; }
`;

/**
 * 存档损坏或来自更新版本时的提示页（程序设计 §5.4）：说明发生了什么、原文没有被删除，
 * 可以导出原文，或者确认后开始新游戏（会覆盖主存档）。用户确认后 resolve。
 */
export function showSaveProblem(content: ContentDb, error: SaveError): Promise<void> {
  return new Promise((resolve) => {
    const kind = error.kind === "newer" ? "newer" : "corrupt";
    const style = document.createElement("style");
    style.textContent = STYLE;

    const root = document.createElement("div");
    root.id = "save-problem";
    root.setAttribute("role", "alertdialog");
    root.setAttribute("data-testid", "save-problem");
    root.setAttribute("data-kind", kind);

    const box = document.createElement("div");
    box.className = "box";
    const title = document.createElement("h2");
    title.textContent = content.text(`ui.save.${kind}.title`);
    const body = document.createElement("p");
    body.textContent = content.text(`ui.save.${kind}.body`);
    const detail = document.createElement("code");
    detail.textContent = error.message;
    box.append(title, body, detail);

    if (error.raw !== null) {
      const raw = error.raw;
      const exportButton = document.createElement("button");
      exportButton.textContent = content.text("ui.save.export");
      exportButton.addEventListener("click", () => {
        const url = URL.createObjectURL(new Blob([raw], { type: "text/plain" }));
        const link = document.createElement("a");
        link.href = url;
        link.download = "yuanan-save-damaged.txt";
        link.click();
        URL.revokeObjectURL(url);
      });
      box.append(exportButton);
    }

    const newButton = document.createElement("button");
    newButton.className = "danger";
    newButton.setAttribute("data-testid", "save-problem-new");
    // 过新的存档不会被覆盖，本次只是不存档地玩，不需要二次确认
    const overwrites = kind === "corrupt";
    newButton.textContent = content.text(overwrites ? "ui.save.new" : "ui.save.newer.play");
    let armed = !overwrites;
    newButton.addEventListener("click", () => {
      if (!armed) {
        // 覆盖存档前要二次确认
        armed = true;
        newButton.textContent = content.text("ui.save.confirm");
        return;
      }
      root.remove();
      style.remove();
      resolve();
    });
    box.append(newButton);

    root.append(box);
    document.head.append(style);
    document.body.append(root);
  });
}
