import { SaveError } from "./errors";
import { MIGRATIONS, type Migration } from "./migrations";
import { LATEST_SCHEMA_VERSION, saveFileSchema, type SaveFile } from "./schema";

/**
 * 读出 schemaVersion，按 from → to 逐个迁移到最新版，再用最新 Schema 校验（程序设计 §5.4）。
 * - 版本比代码已知的最高版本还高：SaveError("newer")，不加载。
 * - 其他任何问题：SaveError("corrupt")。
 * migrations 参数只给测试用，生产代码用默认表。
 */
export function migrate(raw: unknown, migrations: readonly Migration[] = MIGRATIONS): SaveFile {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new SaveError("corrupt", "存档不是一个对象");
  }
  const current0: unknown = raw;
  const declared = (raw as Record<string, unknown>)["schemaVersion"];
  if (typeof declared !== "number" || !Number.isInteger(declared) || declared < 1) {
    throw new SaveError("corrupt", "存档缺少有效的 schemaVersion");
  }
  const version: number = declared;
  if (version > LATEST_SCHEMA_VERSION) {
    throw new SaveError(
      "newer",
      `存档版本 ${version} 高于当前支持的 ${LATEST_SCHEMA_VERSION}`,
    );
  }

  const current = applyMigrations(current0, version, LATEST_SCHEMA_VERSION, migrations);

  const parsed = saveFileSchema.safeParse(current);
  if (!parsed.success) {
    const detail = parsed.error.issues
      .map((i) => `${i.path.length > 0 ? i.path.join(".") : "(根)"}: ${i.message}`)
      .join("；");
    throw new SaveError("corrupt", `存档内容不符合格式：${detail}`);
  }
  return parsed.data;
}

/**
 * 把 raw 从 from 版本逐步迁移到 target 版本。找不到某一步，或某一步没有写出预期的新版本号，
 * 都当作存档损坏。单独导出是为了在最新版本只有 1 的时候也能测试多步链条。
 */
export function applyMigrations(
  raw: unknown,
  from: number,
  target: number,
  migrations: readonly Migration[],
): unknown {
  let current = raw;
  let version = from;
  while (version < target) {
    const at = version;
    const migration = migrations.find((m) => m.from === at);
    if (!migration) throw new SaveError("corrupt", `没有从版本 ${at} 开始的迁移`);
    current = migration.run(current);
    version = migration.to;
    if ((current as Record<string, unknown> | null)?.["schemaVersion"] !== version) {
      throw new SaveError(
        "corrupt",
        `迁移 ${migration.from} -> ${migration.to} 没有写出新的 schemaVersion`,
      );
    }
  }
  return current;
}
