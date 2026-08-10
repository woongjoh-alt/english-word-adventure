/**
 * tools/_raw/<학년>_t<학기>.json 을 트랙별 words 파일로 병합한다.
 *
 *   node tools/merge-words.mjs           병합 + 중복 보고
 *   node tools/merge-words.mjs --write   실제로 public/words/*.json 을 쓴다
 *
 * 하는 일:
 *   - 학년·월 순으로 정렬하고 id 를 순서대로 부여한다 (학습 이력이 id 에 붙는다)
 *   - 표제어 중복을 잡아 **낮은 학년에 남기고** 높은 학년에서 뺀다
 *   - 그래서 생긴 구멍(월별 부족분)을 보고한다 → 패치 생성에 쓴다
 */
import { readFileSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const RAW = join(ROOT, "tools", "_raw");
const WORDS = join(ROOT, "public", "words");
const WRITE = process.argv.indexOf("--write") >= 0;

const ix = JSON.parse(readFileSync(join(WORDS, "index.json"), "utf8"));
const MONTHS = ix.months;
const gOrder = ix.grades.map((g) => g.g);

// 학년-월 순으로 전부 모은다.
// 1차 생성(_t1/_t2)을 먼저 넣고 보충분(_patch)을 뒤에 붙인다 —
// 중복이 생기면 앞의 것이 남으므로 1차가 우선한다.
const bag = [];
const take = (f, tag) => {
  if (!existsSync(f)) return 0;
  let d;
  try { d = JSON.parse(readFileSync(f, "utf8")); }
  catch (e) { console.log(`✗ ${tag} 파싱 실패: ${e.message}`); return 0; }
  const list = d.words || [];
  for (const w of list) bag.push(w);
  return list.length;
};
for (const g of ix.grades) for (const term of [1, 2]) take(join(RAW, `${g.g}_t${term}.json`), `${g.g}_t${term}`);
let patched = 0;
for (const g of ix.grades) {
  patched += take(join(RAW, `${g.g}_patch.json`), `${g.g}_patch`);
  patched += take(join(RAW, `${g.g}_fix.json`), `${g.g}_fix`);
  for (const p of [1, 2, 3, 4]) patched += take(join(RAW, `${g.g}_fix_p${p}.json`), `${g.g}_fix_p${p}`);
  patched += take(join(RAW, `${g.g}_last.json`), `${g.g}_last`);
}
console.log(`raw 총 ${bag.length}개 (보충분 ${patched}개 포함)`);

// 정렬 — 학년 → 월 → 원래 순서
bag.forEach((w, i) => { w.__i = i; });
bag.sort((a, b) => {
  const ga = gOrder.indexOf(a.g), gb = gOrder.indexOf(b.g);
  if (ga !== gb) return ga - gb;
  const ma = MONTHS.indexOf(+a.mo), mb = MONTHS.indexOf(+b.mo);
  if (ma !== mb) return ma - mb;
  return a.__i - b.__i;
});

// 중복 제거 — 앞선(=더 낮은 학년) 것을 남긴다
const seen = new Map();
const kept = [], dropped = [];
for (const w of bag) {
  const key = String(w.w || "").toLowerCase().trim();
  if (!key) { dropped.push({ w, why: "표제어 없음" }); continue; }
  if (seen.has(key)) { dropped.push({ w, why: `중복 (${seen.get(key)})` }); continue; }
  seen.set(key, `${w.g} ${w.mo}월`);
  kept.push(w);
}

// 구간별 목표 개수 — 넘치면 뒤에서 자른다 (보충분이 겹쳐서 넘칠 수 있다)
const want = new Map();
for (const g of ix.grades) for (const u of g.units) want.set(g.g + "|" + u.mo, u.n);

// 트랙별로 나누고 id 부여
const trackOf = {};
ix.grades.forEach((g) => { trackOf[g.g] = g.track; });
const byTrack = {};
const cnt = new Map();
for (const w of kept) {
  const t = trackOf[w.g];
  if (!t) { dropped.push({ w, why: `알 수 없는 학년 ${w.g}` }); continue; }
  const key = w.g + "|" + w.mo;
  const cap = want.get(key);
  if (cap == null) { dropped.push({ w, why: `없는 구간 ${key}` }); continue; }
  const c = (cnt.get(key) || 0) + 1;
  if (c > cap) { dropped.push({ w, why: `구간 초과 ${key} (${cap}개까지)` }); continue; }
  cnt.set(key, c);
  (byTrack[t] = byTrack[t] || []).push(w);
}

// 구멍 — index.json 목표 대비 부족분
const holes = [];
for (const g of ix.grades) {
  for (const u of g.units) {
    const got = (byTrack[g.track] || []).filter((w) => w.g === g.g && +w.mo === u.mo).length;
    if (got !== u.n) holes.push({ g: g.g, mo: u.mo, name: u.name, want: u.n, got, diff: u.n - got });
  }
}

const clean = (w, id) => {
  const o = { i: id, w: String(w.w).trim(), p: String(w.p || "").trim(), s: String(w.s || "").trim(), g: w.g, mo: +w.mo, k: String(w.k || "").trim() };
  if (Array.isArray(w.k2) && w.k2.length) o.k2 = w.k2.map((x) => String(x).trim()).filter(Boolean);
  o.e = String(w.e || "").trim();
  o.ek = String(w.ek || "").trim();
  if (Array.isArray(w.f) && w.f.length) o.f = w.f.map((x) => String(x).trim()).filter(Boolean);
  if (w.r) { o.r = String(w.r).trim(); o.rk = String(w.rk || "").trim(); }
  return o;
};

for (const t of Object.keys(byTrack)) {
  byTrack[t] = byTrack[t].map((w, i) => clean(w, t + String(i + 1).padStart(4, "0")));
}

console.log(`\n남김 ${kept.length}개 / 버림 ${dropped.length}개`);
for (const t of ix.tracks) {
  if (!t.n) continue;
  const n = (byTrack[t.id] || []).length;
  console.log(`  ${t.id}: ${n} / ${t.n}${n === t.n ? "" : "  ← 부족 " + (t.n - n)}`);
}

if (dropped.length) {
  console.log(`\n버린 것 (앞 30개)`);
  dropped.slice(0, 30).forEach((d) => console.log(`  · ${d.w.g} ${d.w.mo}월 ${d.w.w} — ${d.why}`));
  if (dropped.length > 30) console.log(`  … 외 ${dropped.length - 30}건`);
}
if (holes.length) {
  console.log(`\n구멍 ${holes.length}개 구간`);
  holes.forEach((h) => console.log(`  · ${h.g} ${h.mo}월 「${h.name}」 ${h.got}/${h.want} (${h.diff > 0 ? "+" : ""}${h.diff} 필요)`));
  const need = holes.reduce((a, h) => a + Math.max(0, h.diff), 0);
  console.log(`\n총 ${need}개를 더 만들어야 합니다.`);
  writeFileSync(join(RAW, "_holes.json"), JSON.stringify({ holes, used: [...seen.keys()] }, null, 1), "utf8");
  console.log(`구멍 목록과 이미 쓴 표제어를 tools/_raw/_holes.json 에 남겼습니다.`);
}

if (WRITE) {
  for (const t of ix.tracks) {
    if (!t.n) {
      writeFileSync(join(WORDS, t.file), JSON.stringify({ t: t.id, words: [] }, null, 0) + "\n", "utf8");
      continue;
    }
    const list = byTrack[t.id] || [];
    writeFileSync(join(WORDS, t.file), JSON.stringify({ t: t.id, words: list }), "utf8");
    console.log(`\n→ ${t.file} 에 ${list.length}개 기록`);
  }
} else {
  console.log(`\n(미리보기입니다. 실제로 쓰려면 --write 를 붙이세요)`);
}
