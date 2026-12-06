export { SaveError, type SaveErrorKind } from "./errors";
export { fromSaveFile, toSaveFile, type LoadParams } from "./codec";
export { applyMigrations, migrate } from "./migrate";
export {
  damagedExportFileName,
  exportFileName,
  exportSaveText,
  importSaveText,
} from "./exportImport";
export type { Migration } from "./migrations";
export {
  LATEST_SCHEMA_VERSION,
  NAME_MAX_LENGTH,
  nameLength,
  saveFileSchema,
  type SaveFile,
} from "./schema";
export type { SaveStore } from "./SaveStore";
export {
  LocalStorageSaveStore,
  SAVE_KEY,
  SAVE_KEY_BAK,
  SAVE_KEY_CORRUPT,
  SAVE_KEY_TMP,
  type StorageLike,
} from "./LocalStorageSaveStore";
