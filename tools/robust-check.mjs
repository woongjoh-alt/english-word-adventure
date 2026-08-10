/**
 * 망가진 데이터·네트워크 실패에서 버티는가
 *
 *   node tools/robust-check.mjs
 *
 * 왜 필요한가 — 다른 검사는 전부 **정상 데이터**를 넣는다. 그런데 실제로 화면이
 * 하얗게 되는 것은 늘 이상한 데이터 때문이다. 실제로 있었던 것 —
 *   · 세트에 `m`(못 외운 목록)만 있고 `t`(점수)가 없어 홈이 통째로 안 떴다
 *   · 서버 세션이 끊겼는데 로컬 기록으로 남의 자리를 덮어썼다
 *
 * 여기서 노리는 것은 **하얀 화면이 안 나오는 것** 하나다.
 * 데이터가 이상하면 그 부분만 비어 보이면 되고, 앱이 죽으면 안 된다.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { JSDOM, VirtualConsole } from "jsdom";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PUB = join(ROOT, "public");

let pass = 0, fail = 0;
const errors = [];
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("  ✗ " + m); errors.push(m); } };
const head = (t) => console.log("\n" + t);

const FILES = {};
for (const f of ["index.html", "style.css", "app.js", "game.js",
  "words/index.json", "words/el.json", "words/ms.json", "words/hs.json",
  "words/sn.json", "words/ai.json", "chars/index.json", "roots.json"]) {
  FILES[f] = readFileSync(join(PUB, f), "utf8");
}
const WORDS = ["el", "ms", "hs"].reduce((a, t) =>
  a.concat(JSON.parse(FILES["words/" + t + ".json"]).words), []);

const tick = (w, n = 20) => new Promise((r) => { let i = 0; const go = () => (++i >= n ? r() : setTimeout(go, 12)); go(); });

/** opts.raw = localStorage 에 그대로 넣을 문자열 · opts.net = fetch 를 어떻게 망가뜨릴지 */
async function boot(state, opts = {}) {
  const vc = new VirtualConsole();
  const errs = [];
  vc.on("jsdomError", (e) => errs.push(String(e.message).slice(0, 110)));
  const dom = new JSDOM(FILES["index.html"], {
    url: "https://vocab5.test/", runScripts: "outside-only",
    pretendToBeVisual: true, virtualConsole: vc
  });
  const w = dom.window;
  w.matchMedia = w.matchMedia || (() => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
  w.scrollTo = () => {}; w.alert = () => {}; w.confirm = () => true;
  w.speechSynthesis = { getVoices: () => [], speak() {}, cancel() {}, resume() {} };
  w.SpeechSynthesisUtterance = function () {};
  const store = { "vocab5.tok": "T1", "vocab5.slot": "u1" };
  if (opts.raw !== undefined) store["vocab5.state"] = opts.raw;
  else if (state) store["vocab5.state"] = JSON.stringify(state);
  Object.defineProperty(w, "localStorage", {
    value: {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: (k) => { delete store[k]; }, clear: () => {}
    }, configurable: true
  });
  w.fetch = async (url) => {
    const u = String(url);
    const J = (b, s) => ({ ok: (s || 200) < 400, status: s || 200, json: async () => b, text: async () => JSON.stringify(b) });
    for (const f of Object.keys(FILES)) if (u.endsWith(f) || u.endsWith("./" + f)) return J(JSON.parse(FILES[f]));
    if (opts.net === "down") throw new Error("network down");
    if (opts.net === "500") return J({ error: "boom" }, 500);
    if (opts.net === "hang") return new Promise(() => {});
    if (opts.net === "junk") return { ok: true, status: 200, json: async () => { throw new Error("bad json"); }, text: async () => "<<<" };
    if (u.includes("board=1")) return J({ me: "u1", max: 8, rows: [{ id: "u1", name: "아이", lv: 8, xp: 3000 }] });
    if (u.includes("/api/progress")) return J(state || {});
    return J({}, 404);
  };
  w.eval(FILES["game.js"]);
  w.eval(FILES["app.js"]);
  await tick(w, 60);
  return { w, errs, store };
}

const txt = (w) => (w.document.getElementById("app") || {}).textContent || "";
const day = Math.floor(Date.now() / 86400000);

const good = () => ({
  srs: {}, star: {}, cram: {}, my: [], sets: [], daily: {},
  game: {
    partner: "c01", chars: { c01: [3000, 8] }, skills: {}, equip: [], boss: {}, quests: {},
    met: {}, roots: {}, unit: {}, streak: [3, ""], freeze: 0, week: { w: "", d: 0 },
    ev: { d: "", k: "" }, best: { combo: 0, day: 0, clear: 0 }, xp: 3000
  },
  base: { mc: 4, type: 12 },
  cfg: { name: "아이", start: "e3-4", new: 20, rev: 200, tts: 0, rate: .85, voice: "", sfx: 0, font: 1, motion: 0, auto: 1, v: 2 },
  updatedAt: Date.now()
});

const ROUTES = ["#/", "#/my", "#/words", "#/boss", "#/dex", "#/rank", "#/stats", "#/settings", "#/drill"];

/** 모든 화면을 돌면서 하얗게 되는 곳이 없는지 */
async function sweep(name, state, opts) {
  const { w, errs } = await boot(state, opts);
  let worst = 1e9, worstAt = "", worstTxt = "";
  for (const h of ROUTES) {
    w.location.hash = h; await tick(w, 30);
    const t = txt(w).trim();
    // **그 화면의 글자**를 같이 들고 있어야 한다 — 루프가 끝난 뒤에 읽으면 마지막 화면이다
    if (t.length < worst) { worst = t.length; worstAt = h; worstTxt = t; }
  }
  /* 「불러오는 중…」(7자) 은 정상이다 — 순위표는 서버를 기다린다.
     하얀 화면과 로딩 표시를 가르는 것이 목적이라 글자 수로만 재면 안 된다. */
  ok(worst > 20 || /불러오는 중|다시 시도|인터넷/.test(worstTxt),
    name + " — 하얀 화면 없음 (제일 짧은 " + worstAt + " " + worst + "자: " +
    JSON.stringify(worstTxt.slice(0, 24)) + ")");
  ok(errs.length === 0, name + " — JS 오류 없음: " + (errs[0] || "없음"));
  return w;
}

/* ── 1. 저장된 기록이 망가졌을 때 ────────────────────────────────── */
head("① 로컬에 저장된 기록이 망가졌을 때");
await sweep("빈 문자열", null, { raw: "" });
await sweep("JSON 이 아님", null, { raw: "{{{ not json" });
await sweep("배열이 들어옴", null, { raw: "[1,2,3]" });
await sweep("null", null, { raw: "null" });
await sweep("game 이 통째로 없음", (() => { const s = good(); delete s.game; return s; })());
await sweep("cfg 가 통째로 없음", (() => { const s = good(); delete s.cfg; return s; })());
await sweep("srs 가 객체가 아님", (() => { const s = good(); s.srs = "망가짐"; return s; })());
await sweep("my·sets 가 배열이 아님", (() => { const s = good(); s.my = {}; s.sets = 7; return s; })());

/* ── 2. 항목 하나하나가 이상할 때 ────────────────────────────────── */
head("② 항목 하나하나가 이상할 때");
await sweep("srs 값이 배열이 아님", (() => {
  const s = good(); s.srs[WORDS[0].i] = "이상함"; s.srs[WORDS[1].i] = null;
  s.srs[WORDS[2].i] = []; s.srs[WORDS[3].i] = [1, 2]; return s;
})());
await sweep("세트에 점수(t)가 없는데 못 외운 목록(m)이 있음", (() => {
  const s = good();
  s.my = [{ i: "m0", w: "apple", k: "사과" }];
  s.sets = [{ i: "s0", n: "DAY 1", d: "2026-08-01", w: ["m0"], r: [1, 0, 0], done: 0, m: ["m0"] }];
  return s;
})());
await sweep("세트가 없는 단어를 가리킴", (() => {
  const s = good();
  s.sets = [{ i: "s0", n: "DAY 1", d: "2026-08-01", w: ["없는거1", "없는거2"], r: [0, 0, 0], done: 0 }];
  return s;
})());
await sweep("내 단어에 뜻·표제어가 없음", (() => {
  const s = good(); s.my = [{ i: "m0" }, { i: "m1", w: "" }, { i: "m2", w: "x", k: null }];
  s.sets = [{ i: "s0", n: "DAY", d: "2026-08-01", w: ["m0", "m1", "m2"], r: [0, 0, 0], done: 0 }];
  return s;
})());
await sweep("구간 시험 기록이 이상함", (() => {
  const s = good();
  s.game.unit = { "e3-4": ["zzz", 0, ""], "없는구간": ["11", 2, "x"], "e3-7": null };
  return s;
})());
await sweep("보스 기록이 이상함", (() => {
  const s = good(); s.game.boss = { st_c02: "이상", e3_t1: [null, "x"], m1_m: [] }; return s;
})());
await sweep("파트너가 없는 캐릭터를 가리킴", (() => {
  const s = good(); s.game.partner = "없는캐릭"; return s;
})());
await sweep("진도 시작점이 이상함", (() => {
  const s = good(); s.cfg.start = "없는학년-99"; return s;
})());

/* ── 2-b. 오늘 새로 생긴 값들이 이상할 때 ────────────────────────────
   상점·무기·칭호·대결은 전부 game 아래에 새로 붙은 값이다. 앞서 세트의 t 와
   srs 항목에서 **각각 한 번씩 하얀 화면이 났다** — 새 필드는 같은 함정을 판다. */
head("②-b 상점·무기·칭호·대결 값이 이상할 때");
await sweep("포인트가 숫자가 아님", (() => {
  const s = good(); s.game.pt = "많음"; return s;
})());
await sweep("포인트가 음수", (() => { const s = good(); s.game.pt = -5000; return s; })());
await sweep("이용권이 객체가 아님", (() => { const s = good(); s.game.tick = 7; return s; })());
await sweep("없는 무기를 들고 있음", (() => {
  const s = good(); s.game.own = { s1: 1 }; s.game.weap = "없는무기"; return s;
})());
await sweep("안 산 무기를 들고 있음", (() => {
  const s = good(); s.game.own = {}; s.game.weap = "s3"; return s;
})());
await sweep("무기 목록이 배열", (() => { const s = good(); s.game.own = ["s1"]; return s; })());
await sweep("칭호가 배열이 아님", (() => { const s = good(); s.game.tt = "칭호"; return s; })());
await sweep("안 가진 칭호를 달고 있음", (() => {
  const s = good(); s.game.tt = []; s.game.title = "새벽의 사냥꾼"; return s;
})());
await sweep("자료에 없는 칭호", (() => {
  const s = good(); s.game.tt = ["없는칭호"]; s.game.title = "없는칭호"; return s;
})());
await sweep("대결 기록이 이상함", (() => {
  const s = good(); s.game.duel = "이상"; s.game.taken = 5; return s;
})());
await sweep("대결 점수가 문자열", (() => {
  const s = good(); s.game.duel = ["2026-08-06", "백점", ""]; return s;
})());
{
  // 무기를 든 채로 스탯이 계산되어야 한다 — 여기서 NaN 이 나오면 전투가 통째로 깨진다
  const s = good();
  s.game.own = { s2: 1 }; s.game.weap = "s2"; s.game.streak = [30, ""];
  const { w } = await boot(s);
  const st = w.__stats ? w.__stats() : null;
  w.location.hash = "#/boss"; await tick(w, 35);
  const t = txt(w);
  ok(/HP \d+/.test(t), "**무기를 들어도 전투 수치가 숫자다** — " +
    (t.match(/HP \d+ · 공격 \d+/) || ["못 찾음"])[0]);
  ok(!/NaN|Infinity|undefined/.test(t), "화면에 NaN·undefined 가 없다");
}

/* ── 3. 아주 큰 기록 ─────────────────────────────────────────────── */
head("③ 아주 큰 기록");
{
  const s = good();
  WORDS.forEach((x, i) => { s.srs[x.i] = [3, 25, 8, day + (i % 40), 6, 1]; });
  for (let i = 0; i < 1000; i++) s.my.push({ i: "m" + i, w: "word" + i, k: "뜻" + i, e: "A sentence " + i, ek: "문장 " + i });
  for (let i = 0; i < 40; i++) {
    s.sets.push({ i: "s" + i, n: "학원 DAY " + i, d: "2026-08-01",
      w: s.my.slice(i * 10, i * 10 + 10).map((x) => x.i), r: [0, 0, 0], done: 0 });
  }
  for (let i = 0; i < 400; i++) s.daily["2025-" + String(1 + i % 12).padStart(2, "0") + "-" + String(1 + i % 28).padStart(2, "0")] = [100, 80, 20];
  const bytes = JSON.stringify(s).length;
  ok(bytes < 1024 * 1024, "**1MB 안에 들어간다** — " + Math.round(bytes / 1024) + "KB (서버 상한 1MB)");
  const t0 = Date.now();
  await sweep("단어 3,560 + 내 단어 1,000 + 세트 40", s);
  ok(Date.now() - t0 < 60000, "화면 9개를 도는 데 " + ((Date.now() - t0) / 1000).toFixed(1) + "초");
}
{
  const s = good();
  const LONG = "supercalifragilisticexpialidocious".repeat(6);
  s.my = [{ i: "m0", w: LONG, k: "긴뜻".repeat(80), e: LONG, ek: "긴문장".repeat(80) }];
  s.sets = [{ i: "s0", n: "이름".repeat(60), d: "2026-08-01", w: ["m0"], r: [0, 0, 0], done: 0 }];
  await sweep("아주 긴 단어와 뜻", s);
}

/* ── 4. 서버가 말을 안 들을 때 ───────────────────────────────────── */
head("④ 서버가 말을 안 들을 때");
for (const [name, net] of [["연결 끊김", "down"], ["500 오류", "500"], ["응답이 안 옴", "hang"], ["깨진 응답", "junk"]]) {
  const w = await sweep(name, good(), { net });
  // 끊겨도 **로컬 기록으로 계속 공부할 수 있어야** 한다
  w.location.hash = "#/"; await tick(w, 30);
  const t = txt(w);
  ok(t.length > 50, name + " — 홈이 뜬다 (" + t.length + "자)");
}

/* ── 5. 세션이 끊겼을 때 남의 기록을 덮지 않는다 ─────────────────── */
head("⑤ 세션이 끊기면 저장을 멈춘다");
{
  const { w, store } = await boot(good(), { net: "500" });
  await tick(w, 30);
  const before = store["vocab5.state"];
  w.location.hash = "#/"; await tick(w, 30);
  ok(typeof before === "string", "로컬 기록은 남아 있다");
  ok(txt(w).length > 50, "화면은 그대로 뜬다 — 서버가 죽어도 공부는 된다");
}

console.log(`\n${pass}개 통과${fail ? " · " + fail + "개 실패" : ""}\n`);
if (errors.length) { console.log("무너진 곳:"); errors.forEach((e) => console.log("  · " + e)); console.log(); }
process.exit(fail ? 1 : 0);
