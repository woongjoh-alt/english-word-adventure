/**
 * 클라이언트가 저장하는 상태가 **서버 sanitize 를 통과하는지** 검사한다.
 *
 *   node tools/state-check.mjs
 *
 * 왜 필요한가 — `sanitize()` 는 화이트리스트다. 목록에 없는 필드는 **조용히 버려진다.**
 * 화면에서는 잘 되는데 다른 기기에서 열면 없다. 오류도 안 난다.
 * 실제로 두 번 당했다 —
 *   · 세트의 t·x·m·ok·rd (모의 시험 점수) 가 통째로 사라졌다
 *   · cfg.auto (자동 넘김) 를 넣고 화이트리스트를 안 고쳤다
 *
 * app.js 에서 `S.cfg.X` · `S.game.X` · 세트 필드를 긁어 서버 목록과 대조한다.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const APP = readFileSync(join(ROOT, "public", "app.js"), "utf8");
const SRV = readFileSync(join(ROOT, "functions", "api", "progress.js"), "utf8");

let bad = 0;
const err = (m) => { bad++; console.log("  ✗ " + m); };

/** `시작표시` 부터 짝이 맞는 닫는 괄호까지 잘라낸다 */
function block(src, startMark, open, close) {
  const i = src.indexOf(startMark);
  if (i < 0) return null;
  let j = src.indexOf(open, i);
  if (j < 0) return null;
  let depth = 0;
  for (let k = j; k < src.length; k++) {
    if (src[k] === open) depth++;
    else if (src[k] === close) { depth--; if (!depth) return src.slice(i, k + 1); }
  }
  return null;
}

/** 그 블록이 이 키를 **받아들이는가** — `키:` 로 시작하거나 `og.키` / `out.키` 를 쓰면 통과 */
function accepts(blk, key) {
  return new RegExp("(^|[\\s{,])" + key + "\\s*:", "m").test(blk) ||
         new RegExp("\\b(og|out)\\.(game\\.)?" + key + "\\b").test(blk);
}

/* ── cfg ─────────────────────────────────────────────────────────── */
const cfgBlk = block(SRV, "out.cfg = {", "{", "}");
if (!cfgBlk) err("서버에서 out.cfg 블록을 못 찾았습니다");
const cfgKeys = [...new Set([...APP.matchAll(/S\.cfg\.([a-zA-Z0-9_]+)/g)].map((m) => m[1]))];
cfgKeys.forEach((k) => { if (cfgBlk && !accepts(cfgBlk, k)) err(`cfg.${k} 가 서버에서 버려집니다`); });

/* ── game ────────────────────────────────────────────────────────── */
// game 은 키마다 따로 검사하므로 sanitize 함수 전체를 본다
const gameBlk = SRV.slice(SRV.indexOf("const og = out.game"), SRV.indexOf("out.base"));
if (!gameBlk) err("서버에서 game sanitize 구간을 못 찾았습니다");
const gameKeys = [...new Set([...APP.matchAll(/S\.game\.([a-zA-Z0-9_]+)/g)].map((m) => m[1]))];
gameKeys.forEach((k) => {
  if (!new RegExp("\\bog\\." + k + "\\b|\\bg\\." + k + "\\b").test(gameBlk)) {
    err(`game.${k} 가 서버에서 버려집니다`);
  }
});

/* ── 세트 ────────────────────────────────────────────────────────── */
const setBlk = block(SRV, "out.sets = ", "{", "}");
if (!setBlk) err("서버에서 out.sets 블록을 못 찾았습니다");
// app.js 가 세트에 쓰는 필드 — `s.X =` · `es.X =` · S.sets.push({...}) 안의 키
const setKeys = new Set(["i", "n", "d", "w", "r", "done"]);
[...APP.matchAll(/\b(?:s|es|s0|set)\.([a-z]{1,3})\s*=(?!=)/g)].forEach((m) => setKeys.add(m[1]));
const pushBlk = block(APP, "S.sets.push(", "{", "}");
if (pushBlk) [...pushBlk.matchAll(/^\s*([a-z]{1,3}):/gm)].forEach((m) => setKeys.add(m[1]));
[...setKeys].forEach((k) => { if (setBlk && !accepts(setBlk, k)) err(`세트.${k} 가 서버에서 버려집니다`); });

/* ── EMPTY 기본값이 blank() 와 어긋나지 않는가 ───────────────────── */
const blankBlk = block(APP, "function blank()", "{", "}");
const emptyBlk = block(SRV, "const EMPTY = {", "{", "}");
if (blankBlk && emptyBlk) {
  for (const k of ["rev", "new", "auto", "v"]) {
    const a = (blankBlk.match(new RegExp(k + ":\\s*([0-9]+)")) || [])[1];
    const b = (emptyBlk.match(new RegExp(k + ":\\s*([0-9]+)")) || [])[1];
    if (a !== undefined && b !== undefined && a !== b) {
      err(`기본값이 다릅니다 — cfg.${k} 는 클라 ${a} · 서버 ${b}`);
    }
  }
}

console.log(bad
  ? `\n상태 ${bad}건 — 저장해도 서버에서 사라집니다\n`
  : `\ncfg ${cfgKeys.length} · game ${gameKeys.length} · 세트 ${setKeys.size} — 전부 서버를 통과합니다\n`);
process.exit(bad ? 1 : 0);
