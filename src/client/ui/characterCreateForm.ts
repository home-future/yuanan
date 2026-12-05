import type { ContentDb } from "../../content";
import { NAME_MAX_LENGTH, type SaveFile } from "../../save";
import { checkName, classOptions, existingCharacterLabel, nameHint } from "./characterCreate";

const STYLE = `
#character-create { position: fixed; inset: 0; display: flex; align-items: center; justify-content: center;
  background: rgba(16, 24, 29, 0.82); color: #e8f1f5; font-family: sans-serif; z-index: 5; }
#character-create .box { width: 420px; max-width: calc(100% - 32px); padding: 24px; background: #1c2a33;
  border: 2px solid #5c6770; border-radius: 8px; }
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
`;

export interface CharacterCreateOptions {
  content: ContentDb;
  /** 已有的存档；有时显示\"继续\"，新建前要求确认覆盖。 */
  existing: SaveFile | null;
  /** 选\"继续\"已有角色。 */
  onContinue: () => void;
  /** 确认新建（已有存档时是在用户确认覆盖之后才调用）。 */
  onCreate: (choice: { classId: string; name: string }) => void;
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

  refresh();
  document.head.append(style);
  document.body.append(root);
  nameInput.focus();

  return () => {
    root.remove();
    style.remove();
  };
}
