import ledgerCsv from "../../../assets/LICENSES.csv?raw";
import { creditsFromLedger, type ContentDb, type Credits } from "../../content";

const STYLE = `
#credits { position: fixed; inset: 0; display: flex; align-items: center; justify-content: center;
  background: rgba(16, 24, 29, 0.88); color: #e8f1f5; font-family: sans-serif; z-index: 6; }
#credits .box { width: 520px; max-width: calc(100% - 32px); max-height: calc(100% - 32px); overflow-y: auto;
  box-sizing: border-box; padding: 20px 24px; background: #10181d; border: 2px solid #6f8796; border-radius: 8px; }
#credits header { display: flex; justify-content: space-between; align-items: baseline; margin: 0 0 8px; }
#credits h2 { margin: 0; font-size: 20px; color: #f4e7c5; }
#credits h3 { margin: 16px 0 8px; font-size: 15px; color: #9fc3d6; }
#credits p { margin: 0 0 8px; font-size: 13px; line-height: 1.6; color: #d9e4ea; }
#credits ul { margin: 0; padding: 0; list-style: none; }
#credits li { margin: 0 0 10px; padding: 8px 0 0; border-top: 1px solid #3a4a54; font-size: 13px; line-height: 1.6; }
#credits .author { font-weight: bold; color: #f2c14e; }
#credits a { color: #9fc3d6; word-break: break-all; }
#credits .meta { color: #9fb3bf; }
#credits button { padding: 4px 12px; font-size: 13px; cursor: pointer; background: #3a4a54; color: #e8f1f5;
  border: 1px solid #5c6770; border-radius: 4px; }
`;

/** 台账在构建时以文本打包进来（Vite ?raw），致谢清单由它生成，不另外维护。 */
export function bundledCredits(): Credits {
  return creditsFromLedger(ledgerCsv);
}

/** 只给 http(s) 地址做链接；其余（如生成脚本路径）原样显示为文字。 */
export function safeHref(url: string): string | null {
  return /^https?:\/\//i.test(url) ? url : null;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text = "",
  className = "",
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function link(url: string, text = url): HTMLElement {
  const href = safeHref(url);
  if (!href) return el("span", text);
  const a = el("a", text);
  a.href = href;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  return a;
}

/**
 * 致谢界面（ADR 0008）：列出每个 CC-BY 素材的作者、来源和授权，以及 CC0 与自制素材的数量。
 * 叠在页面上的 HTML，返回关闭函数；点"关闭"或按 Esc 也会关闭。
 */
export function mountCredits(
  content: ContentDb,
  credits: Credits,
  onClose: () => void,
): () => void {
  const t = (key: string): string => content.text(key);
  const style = el("style");
  style.textContent = STYLE;
  const root = el("div");
  root.id = "credits";
  root.setAttribute("data-testid", "credits");
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-label", t("ui.credits.title"));
  const box = el("div", "", "box");

  const header = el("header");
  const close = el("button", t("ui.credits.close"));
  close.type = "button";
  close.setAttribute("data-testid", "credits-close");
  header.append(el("h2", t("ui.credits.title")), close);
  box.append(header, el("p", t("ui.credits.intro")));

  box.append(el("h3", t("ui.credits.attributions")));
  if (credits.attributions.length === 0) {
    const none = el("p", t("ui.credits.none"));
    none.setAttribute("data-testid", "credits-none");
    box.append(none);
  } else {
    const list = el("ul");
    for (const entry of credits.attributions) {
      const li = el("li");
      li.setAttribute("data-testid", "credits-entry");
      li.append(el("div", t("ui.credits.author").replace("{author}", entry.author), "author"));
      const source = el("div", t("ui.credits.source"));
      source.append(link(entry.sourceUrl));
      const license = el("div", t("ui.credits.license"));
      license.append(link(entry.licenseUrl, entry.license));
      const meta = el(
        "div",
        [
          t("ui.credits.files").replace("{count}", String(entry.files.length)),
          entry.modified ? t("ui.credits.modified") : "",
        ]
          .filter(Boolean)
          .join("，"),
        "meta",
      );
      li.append(source, license, meta);
      list.append(li);
    }
    box.append(list);
  }
  const others = el(
    "p",
    t("ui.credits.others")
      .replace("{cc0}", String(credits.cc0Files))
      .replace("{project}", String(credits.projectFiles)),
    "meta",
  );
  others.setAttribute("data-testid", "credits-others");
  box.append(others);
  root.append(box);

  let closed = false;
  const destroy = (): void => {
    if (closed) return;
    closed = true;
    root.remove();
    style.remove();
    window.removeEventListener("keydown", onKey, true);
  };
  const finish = (): void => {
    destroy();
    onClose();
  };
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === "Escape") {
      e.stopPropagation();
      finish();
    }
  };
  close.addEventListener("click", finish);
  window.addEventListener("keydown", onKey, true);
  document.head.append(style);
  document.body.append(root);
  close.focus();
  return destroy;
}
