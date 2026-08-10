/**
 * 생성된 캐릭터 그림을 내려받아 WebP 로 줄여 public/chars/img/ 에 넣는다.
 *
 *   node tools/fetch-art.mjs <c01=url> <c02=url> ...
 *   node tools/fetch-art.mjs --from tools/_art/urls.txt     "c01 https://..." 한 줄에 하나
 *
 * 원본 PNG 는 tools/_art/ 에 남겨둔다 (다시 줄일 때 쓴다. git 에는 안 올라간다).
 * 1024px PNG 660KB → 512px WebP 약 12KB. 38장 다 넣어도 500KB 안쪽이다.
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const RAW = join(ROOT, "tools", "_art");
const OUT = join(ROOT, "public", "chars", "img");
for (const d of [RAW, OUT]) if (!existsSync(d)) mkdirSync(d, { recursive: true });

// 인자 모으기
let pairs = [];
const args = process.argv.slice(2);
const fi = args.indexOf("--from");
if (fi >= 0) {
  const f = args[fi + 1];
  pairs = readFileSync(f, "utf8").split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
    .map((l) => { const i = l.search(/\s/); return [l.slice(0, i), l.slice(i + 1).trim()]; });
} else {
  pairs = args.filter((a) => a.includes("=")).map((a) => { const i = a.indexOf("="); return [a.slice(0, i), a.slice(i + 1)]; });
}
if (!pairs.length) { console.log("받을 것이 없습니다."); process.exit(0); }

let ok = 0, fail = 0;
for (const [id, url] of pairs) {
  if (!/^c\d\d$/.test(id) || !/^https?:/.test(url)) { console.log(`  ✗ ${id} 형식이 이상합니다`); fail++; continue; }
  const png = join(RAW, id + ".png");
  const webp = join(OUT, id + ".webp");
  try {
    if (!existsSync(png)) {
      const r = await fetch(url);
      if (!r.ok) throw new Error("HTTP " + r.status);
      writeFileSync(png, Buffer.from(await r.arrayBuffer()));
    }
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", png,
      "-vf", "scale=512:512:flags=lanczos", "-c:v", "libwebp", "-quality", "88", webp]);
    const kb = Math.round(readFileSync(webp).length / 1024);
    console.log(`  ✓ ${id}  ${kb}KB`);
    ok++;
  } catch (e) {
    console.log(`  ✗ ${id}  ${e.message}`);
    fail++;
  }
}

// 빠진 캐릭터 확인
const CH = JSON.parse(readFileSync(join(ROOT, "public", "chars", "index.json"), "utf8"));
const missing = CH.chars.filter((c) => !existsSync(join(OUT, c.id + ".webp")));
let total = 0;
CH.chars.forEach((c) => { const p = join(OUT, c.id + ".webp"); if (existsSync(p)) total += readFileSync(p).length; });

console.log(`\n받음 ${ok} · 실패 ${fail}`);
console.log(`그림 ${CH.chars.length - missing.length}/${CH.chars.length}장 · 합계 ${Math.round(total / 1024)}KB`);
if (missing.length) console.log(`아직 없음: ${missing.map((c) => c.id).join(" ")}`);
else console.log("38장 전부 준비됐습니다.");
