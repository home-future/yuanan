import { fileURLToPath } from "node:url";
import { checkRepoAssets } from "./checkAssets";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
const result = checkRepoAssets(repoRoot);
for (const w of result.warnings) console.warn(`警告：${w}`);
if (result.errors.length > 0) {
  console.error(`素材检查失败（${result.errors.length} 个问题）：`);
  for (const e of result.errors) console.error(`  - ${e}`);
  process.exit(1);
}
console.log(
  `素材检查通过：图集与图块合计 ${(result.atlasBytes / 1024).toFixed(1)} KB（预算 12 MB）。`,
);
