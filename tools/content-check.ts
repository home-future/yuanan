import { loadContentFromFs } from "./content/loadFs";
import { validateContent } from "../src/content";

const root = new URL("../content/", import.meta.url);
const result = validateContent(loadContentFromFs(root));

if (!result.ok) {
  console.error(`内容校验失败（${result.errors.length} 个问题）：`);
  for (const error of result.errors) console.error(`  - ${error}`);
  process.exit(1);
}
console.log(
  `内容校验通过：${Object.keys(result.db.maps).length} 张地图，${Object.keys(result.db.monsters).length} 种怪物。`,
);
