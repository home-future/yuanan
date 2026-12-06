import type { ContentDb } from "../../content";
import {
  NAME_MAX_LENGTH,
  exportFileName,
  exportSaveText,
  importSaveText,
  type SaveFile,
} from "../../save";
import { checkName, classOptions, existingCharacterLabel, nameHint } from "./characterCreate";
import { bundledCredits, mountCredits } from "./creditsWindow";
import { downloadText } from "./download";
import { importConfirmText, importErrorText } from "./saveTransfer";

const STYLE = `
#character-create { position: fixed; inset: 0; display: flex; align-items: center; justify-content: center;
  background: rgba(16, 24, 29, 0.82); color: #e8f1f5; font-family: sans-serif; z-index: 5; }
#character-create .box { width: 420px; max-width: calc(100% - 32px); padding: 24px; background: #1c2a33;
  border: 2px solid #5c6770; border-radius: 8px; max-height: calc(100% - 32px); overflow-y: auto;
  box-sizing: border-box; }
#character-create h1 { margin: 0 0 16px; font-size: 24px; }
#character-create h2 { margin: 0 0 8px; font-size: 16px; }
#character-create section { margin: 0 0 20px; }
#character-create fieldset { margin: 0 0 16px; padding: 0; border: 0; }
#character-create legend { margin: 0 0 8px; padding: 0; font-size: 14px; color: #9fc3d6; }
#character-create .classes { display: flex; flex-wrap: wrap; gap: 8px; }
#character-create .classes label { padding: 8px 14px; border: 1px solid #5c6770; border-radius: 4px;
  cursor: pointer; background: #24353f; }
#character-create .classes label:has(input:checked) { border-color: #e8c46a; background: #34495a; }
#character-create .classes input { margin: 0 6px 0 0; }
#character-create label.name { display: block; margin: 0 0 6px; font-size: 14px; color: #9fc3d6; }
#character-create input[type=text] { box-sizing: border-box; width: 100%; padding: 8px; font-size: 16px;
  background: #10181d; color: #e8f1f5; border: 1px solid #5c6770; border-radius: 4px; }
#character-create input[type=text][aria-invalid=true] { border-color: #c4473a; }
#character-create .row { display: flex; justify-content: space-between; margin: 6px 0 16px; font-size: 13px;
  min-height: 1.4em; }
#character-create .hint { color: #ff8a7a; }
#character-create .count { color: #9fc3d6; }
#character-create button { margin: 0 8px 0 0; padding: 8px 14px; font-size: 14px; cursor: pointer;
  background: #3a4a54; color: #e8f1f5; border: 1px solid #5c6770; border-radius: 4px; }
#character-create button.primary { background: #2f6b4f; border-color: #4f9c76; }
#character-create button.danger { background: #8a2f26; border-color: #c4473a; }
#character-create button:disabled { opacity: 0.45; cursor: not-allowed; }
#character-create .confirm { margin: 16px 0 0; padding: 12px; border: 1px solid #c4473a; border-radius: 4px; }
#character-create .confirm p { margin: 0 0 12px; line-height: 1.6; }
#character-create .save-file { margin: 20px 0 0; padding: 16px 0 0; border-top: 1px solid #3a4a54; }
#character-create .credits-row { margin: 16px 0 0; text-align: right; }
#character-create .save-file .error { margin: 12px 0 0; color: #ff8a7a; line-height: 1.6; font-size: 13px;
  word-break: break-all; }
`;

export interface CharacterCreateOptions {
  content: ContentDb;
  /** 已有的存档；有时显示\"继续\"，新建前要求确认覆盖。 */
  existing: SaveFile | null;
  /** 选\"继续\"已有角色。 */
  onContinue: () => void;
  /** 确认新建（已有存档时是在用户确认覆盖之后才调用）。 */
  onCreate: (choice: { classId: string; name: string }) => void;
  /**
   * 用户确认导入之后调用，file 已经过 migrate。写入成功后进入世界；
   * 写入失败时 reject，界面显示错误，当前存档不变。
   */
  onImport: (file: SaveFile) => Promise<void>;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: { text?: string; className?: string; testId?: string } = {},
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props.text !== undefined) node.textContent = props.text;
  if (props.className) node.className = props.className;
  if (props.testId) node.setAttribute("data-testid", props.testId);
  return node;
}

/**
 * 创建角色界面（叠在画布上的 HTML 表单，名字输入要用原生输入框才能支持中文输入法）。
 * 返回销毁函数。
 */
export function mountCharacterCreate(options: CharacterCreateOptions): () => void {
  const { content, existing } = options;
  const t = (key: string): string => content.text(key);

  const style = document.createElement("style");
  style.textContent = STYLE;
  const root = el("div", { testId: "character-create" });
  root.id = "character-create";
  const box = el("div", { className: "box" });
  box.append(el("h1", { text: t("ui.create.title") }));

  if (existing) {
    const section = el("section");
    const button = el("button", {
      className: "primary",
      text: existingCharacterLabel(content, existing),
      testId: "create-continue",
    });
    button.type = "button";
    button.addEventListener("click", () => options.onContinue());
    section.append(el("h2", { text: t("ui.create.existing") }), button);
    box.append(section);
  }

  const form = el("form");
  form.noValidate = true;
  form.append(el("h2", { text: t("ui.create.new") }));

  // 职业：内容里有几个列几个，默认选第一个
  const fieldset = el("fieldset");
  fieldset.append(el("legend", { text: t("ui.create.class") }));
  const classes = el("div", { className: "classes" });
  classOptions(content).forEach((option, i) => {
    const label = el("label", { testId: `create-class-${option.id}` });
    const radio = el("input");
    radio.type = "radio";
    radio.name = "classId";
    radio.value = option.id;
    radio.checked = i === 0;
    label.append(radio, document.createTextNode(option.name));
    classes.append(label);
  });
  fieldset.append(classes);

  const nameLabel = el("label", { className: "name", text: t("ui.create.name") });
  nameLabel.htmlFor = "character-name";
  const nameInput = el("input", { testId: "create-name" });
  nameInput.id = "character-name";
  nameInput.type = "text";
  nameInput.autocomplete = "off";
  nameInput.spellcheck = false;
  nameInput.placeholder = t("ui.create.name.placeholder").replace("{max}", String(NAME_MAX_LENGTH));
  nameInput.setAttribute("aria-describedby", "character-name-hint");
  const row = el("div", { className: "row" });
  const hint = el("span", { className: "hint", testId: "create-hint" });
  hint.id = "character-name-hint";
  hint.setAttribute("role", "status");
  const count = el("span", { className: "count", testId: "create-count" });
  row.append(hint, count);

  const submit = el("button", { className: "primary", text: t("ui.create.confirm") });
  submit.type = "submit";
  submit.setAttribute("data-testid", "create-confirm");

  // 已有存档时的覆盖确认；确认前不写任何东西
  const confirmBox = el("div", { className: "confirm", testId: "create-overwrite" });
  confirmBox.hidden = true;
  const confirmText = el("p");
  const confirmYes = el("button", {
    className: "danger",
    text: t("ui.create.overwrite.yes"),
    testId: "create-overwrite-yes",
  });
  confirmYes.type = "button";
  const confirmNo = el("button", {
    text: t("ui.create.overwrite.no"),
    testId: "create-overwrite-no",
  });
  confirmNo.type = "button";
  confirmBox.append(confirmText, confirmYes, confirmNo);

  form.append(fieldset, nameLabel, nameInput, row, submit, confirmBox);
  box.append(form);
  root.append(box);

  const selectedClass = (): string =>
    form.querySelector<HTMLInputElement>("input[name=classId]:checked")?.value ?? "";

  // 名字一变就重新检查：不合法时按钮不可用，并显示原因
  const refresh = (): ReturnType<typeof checkName> => {
    const check = checkName(nameInput.value);
    const text = nameHint(content, check);
    hint.textContent = text ?? "";
    count.textContent = `${check.length}/${NAME_MAX_LENGTH}`;
    nameInput.setAttribute("aria-invalid", String(!check.ok));
    submit.disabled = !check.ok || selectedClass() === "";
    return check;
  };
  const hideConfirm = (): void => {
    confirmBox.hidden = true;
    submit.hidden = false;
  };
  nameInput.addEventListener("input", () => {
    hideConfirm();
    refresh();
  });
  fieldset.addEventListener("change", () => {
    hideConfirm();
    refresh();
  });

  let done = false;
  const create = (name: string): void => {
    if (done) return;
    done = true;
    options.onCreate({ classId: selectedClass(), name });
  };

  /**
   * "存档文件"：有存档时可以导出；随时可以导入。导入先经 migrate 校验，不合法就只显示错误；
   * 合法也要用户确认才交给 onImport 写入，因为会替换当前存档。
   */
  function saveFileSection(): HTMLElement {
    const section = el("section", { className: "save-file", testId: "save-file" });
    section.append(el("h2", { text: t("ui.save.file.title") }));

    if (existing) {
      const exportButton = el("button", { text: t("ui.save.file.export"), testId: "save-export" });
      exportButton.type = "button";
      exportButton.addEventListener("click", () => {
        downloadText(exportSaveText(existing), exportFileName(new Date()), "application/json");
      });
      section.append(exportButton);
    }

    const picker = el("input", { testId: "save-import-file" });
    picker.type = "file";
    picker.accept = ".json,application/json";
    picker.hidden = true;
    const importButton = el("button", { text: t("ui.save.file.import"), testId: "save-import" });
    importButton.type = "button";
    importButton.addEventListener("click", () => picker.click());

    const error = el("p", { className: "error", testId: "save-import-error" });
    error.setAttribute("role", "alert");
    error.hidden = true;

    const confirm = el("div", { className: "confirm", testId: "save-import-confirm" });
    confirm.hidden = true;
    const confirmBody = el("p");
    const yes = el("button", {
      className: "danger",
      text: t("ui.save.import.yes"),
      testId: "save-import-yes",
    });
    yes.type = "button";
    const no = el("button", { text: t("ui.save.import.no"), testId: "save-import-no" });
    no.type = "button";
    confirm.append(confirmBody, yes, no);

    let pending: SaveFile | null = null;
    const showError = (e: unknown): void => {
      pending = null;
      confirm.hidden = true;
      error.textContent = importErrorText(content, e);
      error.hidden = false;
    };

    picker.addEventListener("change", () => {
      const chosen = picker.files?.[0];
      // 清空选择，同一个文件改过以后可以再选一次
      picker.value = "";
      if (!chosen || done) return;
      error.hidden = true;
      confirm.hidden = true;
      pending = null;
      chosen.text().then(
        (text) => {
          try {
            pending = importSaveText(text);
          } catch (e) {
            showError(e);
            return;
          }
          confirmBody.textContent = importConfirmText(content, pending, existing);
          confirm.hidden = false;
          no.focus();
        },
        (e: unknown) => showError(e),
      );
    });

    no.addEventListener("click", () => {
      pending = null;
      confirm.hidden = true;
    });
    yes.addEventListener("click", () => {
      const file = pending;
      if (!file || done) return;
      done = true;
      yes.disabled = true;
      options.onImport(file).catch((e: unknown) => {
        // 写入失败：旧档由 SaveStore 保证不变，回到可操作的状态
        done = false;
        yes.disabled = false;
        showError(e);
      });
    });

    section.append(importButton, picker, error, confirm);
    return section;
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const check = refresh();
    if (!check.ok || submit.disabled) return;
    if (!existing) {
      create(check.name);
      return;
    }
    confirmText.textContent = t("ui.create.overwrite.body").replace(
      "{name}",
      existing.character.name,
    );
    confirmBox.hidden = false;
    submit.hidden = true;
    confirmNo.focus();
  });
  confirmYes.addEventListener("click", () => {
    // 确认时再检查一次：确认框出现后名字没变（改名字会收起确认框），这里只是防御
    const check = refresh();
    if (check.ok) create(check.name);
  });
  confirmNo.addEventListener("click", () => {
    hideConfirm();
    nameInput.focus();
  });

  box.append(saveFileSection());

  // 致谢（ADR 0008）：从素材台账生成的署名清单
  let closeCredits: (() => void) | null = null;
  const creditsRow = el("div", { className: "credits-row" });
  const creditsButton = el("button", { text: t("ui.credits.open"), testId: "credits-open" });
  creditsButton.type = "button";
  creditsButton.addEventListener("click", () => {
    closeCredits?.();
    closeCredits = mountCredits(content, bundledCredits(), () => {
      closeCredits = null;
      creditsButton.focus();
    });
  });
  creditsRow.append(creditsButton);
  box.append(creditsRow);

  refresh();
  document.head.append(style);
  document.body.append(root);
  nameInput.focus();

  return () => {
    closeCredits?.();
    root.remove();
    style.remove();
  };
}
