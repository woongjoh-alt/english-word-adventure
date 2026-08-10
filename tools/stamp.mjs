/**
 * 배포 직전에 app.js 의 BUILD 를 지금 시각으로 갈아 끼운다.
 *
 *   node tools/stamp.mjs
 *
 * 화면에 뜬 코드가 몇 시 것인지 알 방법이 없으면
 * "고쳤는데 그대로"일 때 배포가 안 나간 건지 캐시인지 구분할 수가 없다.
 * 실제로 --branch main 을 빠뜨려 미리보기로만 나간 적이 두 번 있었다.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const P = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "app.js");
const KST = new Date(Date.now() + 9 * 3600000).toISOString();
const stamp = KST.slice(2, 10).replace(/-/g, "") + "." + KST.slice(11, 16).replace(":", "");

const src = readFileSync(P, "utf8");
const out = src.replace(/^var BUILD = "[^"]*";$/m, 'var BUILD = "' + stamp + '";');
if (out === src) { console.error("BUILD 줄을 못 찾았습니다."); process.exit(1); }
writeFileSync(P, out);
console.log("BUILD = " + stamp + " (KST)");
