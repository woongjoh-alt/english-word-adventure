/**
 * 사용자가 넣은 글자가 **HTML 로 실행되지 않는가**
 *
 *   node tools/xss-check.mjs
 *
 * 왜 필요한가 — 화면을 전부 문자열 이어붙이기로 만든다. `esc()` 를 한 군데만 빠뜨려도
 * 아이가 붙여넣은 학원 단어나 사진에서 읽은 글자가 그대로 태그가 된다.
 * 정적으로 훑으면 116곳이 후보로 잡히는데 대부분 숫자라 판정이 안 된다.
 * **실제로 넣어 보는 것**이 유일하게 확실한 방법이다.
 *
 * 여기서는 남의 계정을 터는 공격을 상정하지 않는다(혼자 쓰는 자리다).
 * 노리는 것은 **화면이 깨지는 것** — 아이가 `<` 가 든 뜻을 적었을 때
 * 단어장이 통째로 사라지면 그게 버그다.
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

/* 심는 것 —
   MARK  태그로 해석되면 id 가 생긴다. 안 되면 글자 그대로 보인다.
   FIRE  실행되면 window.__XSS 가 켜진다.                                  */
const MARK = '<i id="xsshere">X</i>';
const FIRE = '<img src=x onerror="window.__XSS=1">';
const PAY = MARK + FIRE + '"><script>window.__XSS=1</script>';

const tick = (w, n = 20) => new Promise((r) => { let i = 0; const go = () => (++i >= n ? r() : setTimeout(go, 12)); go(); });

async function boot(state) {
  const vc = new VirtualConsole();
  const errs = [];
  vc.on("jsdomError", (e) => errs.push(String(e.message).slice(0, 100)));
  const dom = new JSDOM(FILES["index.html"], {
    url: "https://vocab5.test/", runScripts: "outside-only",
    pretendToBeVisual: true, virtualConsole: vc
  });
  const w = dom.window;
  w.matchMedia = w.matchMedia || (() => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
  w.scrollTo = () => {}; w.alert = () => {}; w.confirm = () => true;
  w.speechSynthesis = { getVoices: () => [], speak() {}, cancel() {}, resume() {} };
  w.SpeechSynthesisUtterance = function () {};
  const store = { "vocab5.tok": "T1", "vocab5.slot": "u1", "vocab5.state": JSON.stringify(state) };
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
    // 순위표에 남의 이름이 섞여 들어온다 — 서버가 걸러도 클라가 또 걸러야 한다
    if (u.includes("board=1")) {
      return J({ me: "u1", max: 8, rows: [
        { id: "u1", name: "아이", lv: 8, xp: 3000, mature: 3, seen: 10, streak: 2, tro: 1, dex: 2, partner: "c01", plv: 8 },
        { id: "u2", name: PAY, lv: 5, xp: 900, mature: 1, seen: 5, streak: 1, tro: 0, dex: 1, partner: "c01", plv: 5 }
      ] });
    }
    if (u.includes("/api/progress")) return J(state);
    for (const f of Object.keys(FILES)) if (u.endsWith(f) || u.endsWith("./" + f)) return J(JSON.parse(FILES[f]));
    return J({}, 404);
  };
  w.eval(FILES["game.js"]);
  w.eval(FILES["app.js"]);
  await tick(w, 55);
  return { w, errs };
}

const day = Math.floor(Date.now() / 86400000);
const base = () => ({
  srs: {}, star: {}, cram: {}, my: [], sets: [], daily: {},
  game: {
    partner: "c01", chars: { c01: [3000, 8] }, skills: {}, equip: [], boss: {}, quests: {},
    met: {}, roots: {}, unit: {}, streak: [3, ""], freeze: 1, week: { w: "", d: 2 },
    ev: { d: "", k: "" }, best: { combo: 5, day: 30, clear: 12 }, xp: 3000
  },
  base: { mc: 4, type: 12 },
  cfg: {
    name: "아이", start: "e3-4", new: 20, rev: 200, tts: 0, rate: .85, voice: "",
    sfx: 0, font: 1, motion: 0, auto: 1, v: 2
  },
  updatedAt: Date.now()
});

/** 심은 자리가 태그가 됐는가 */
function bad(w) {
  return {
    tag: !!w.document.getElementById("xsshere"),
    fired: !!w.__XSS,
    img: !!w.document.querySelector('img[src="x"]')
  };
}

const ROUTES = ["#/", "#/my", "#/words", "#/boss", "#/dex", "#/rank", "#/stats", "#/settings", "#/drill"];

/* ── 1. 내 단어 · 세트 이름 ──────────────────────────────────────── */
head("① 아이가 붙여넣은 학원 단어와 세트 이름");
{
  const st = base();
  st.my = [
    { i: "m0", w: PAY, k: PAY, e: PAY, ek: PAY },
    { i: "m1", w: "apple", k: PAY }
  ];
  st.sets = [{ i: "s0", n: PAY, d: "2026-08-01", w: ["m0", "m1"], r: [1, 0, 0], done: 0, m: ["m0"] }];
  st.srs.m0 = [1, 25, 1, day, 2, 1];
  st.cram.m0 = "2026-08-06";
  const { w, errs } = await boot(st);
  for (const h of ROUTES.concat(["#/set/s0"])) {
    w.location.hash = h; await tick(w, 30);
    const r = bad(w);
    ok(!r.tag && !r.fired && !r.img, h + " — 태그로 안 새어 나간다 (" + JSON.stringify(r) + ")");
  }
  ok(errs.length === 0, "JS 오류 없음 — " + (errs[0] || ""));
}

/* ── 2. 내 이름 ──────────────────────────────────────────────────── */
head("② 내가 정한 이름");
{
  const st = base();
  st.cfg.name = PAY;
  const { w, errs } = await boot(st);
  for (const h of ROUTES) {
    w.location.hash = h; await tick(w, 30);
    const r = bad(w);
    ok(!r.tag && !r.fired && !r.img, h + " — 태그로 안 새어 나간다");
  }
  ok(errs.length === 0, "JS 오류 없음 — " + (errs[0] || ""));
}

/* ── 3. 순위표에 들어온 남의 이름 ────────────────────────────────── */
head("③ 순위표에 남의 이름으로 들어오는 글자");
{
  const { w, errs } = await boot(base());
  for (const h of ["#/", "#/rank"]) {
    w.location.hash = h; await tick(w, 35);
    const r = bad(w);
    ok(!r.tag && !r.fired && !r.img, h + " — 태그로 안 새어 나간다");
  }
  ok(errs.length === 0, "JS 오류 없음 — " + (errs[0] || ""));
}

/* ── 4. 붙여넣기·사진에서 들어오는 글자 ──────────────────────────── */
head("④ 붙여넣기 상자에 직접 넣었을 때");
{
  const { w, errs } = await boot(base());
  w.location.hash = "#/my"; await tick(w, 35);
  const nm = w.document.getElementById("setName");
  const inp = w.document.getElementById("myIn");
  ok(!!nm && !!inp, "붙여넣기 화면이 열린다");
  if (nm && inp) {
    nm.value = PAY;
    inp.value = PAY + " 사과\n" + PAY + " : " + PAY;
    const btn = w.document.getElementById("setAdd");
    if (btn) { btn.click(); await tick(w, 40); }
    const r = bad(w);
    ok(!r.tag && !r.fired && !r.img, "세트를 만들어도 안 새어 나간다 (" + JSON.stringify(r) + ")");
    w.location.hash = "#/"; await tick(w, 30);
    const r2 = bad(w);
    ok(!r2.tag && !r2.fired && !r2.img, "홈으로 와도 안 새어 나간다");
  }
  ok(errs.length === 0, "JS 오류 없음 — " + (errs[0] || ""));
}

/* ── 5. 화면이 실제로 살아 있는가 ────────────────────────────────── */
head("⑤ 위험한 글자가 있어도 화면이 안 깨진다");
{
  const st = base();
  st.my = [{ i: "m0", w: '<script>x</script>', k: '뜻 & "따옴표" <b>굵게</b>', e: "a < b", ek: "가 < 나" }];
  st.sets = [{ i: "s0", n: 'DAY <1> & "특강"', d: "2026-08-01", w: ["m0"], r: [0, 0, 0], done: 0 }];
  const { w, errs } = await boot(st);
  // 단어 목록은 세트 화면에 있다. 「내 단어」는 붙여넣기 화면이다.
  w.location.hash = "#/set/s0"; await tick(w, 35);
  const t = (w.document.getElementById("app") || {}).textContent || "";
  ok(t.length > 100, "세트 화면이 통째로 사라지지 않는다 — " + t.length + "자");
  ok(t.includes("따옴표") && t.includes("굵게"),
    "**적은 글자가 글자 그대로 보인다** — 지워지지 않는다");
  ok(t.includes('DAY <1> & "특강"'), "세트 이름도 그대로 보인다");
  ok(t.includes("<script>x</script>"), "표제어의 꺾쇠도 글자로 보인다");
  w.location.hash = "#/"; await tick(w, 30);
  const h = (w.document.getElementById("app") || {}).textContent || "";
  ok(h.includes('DAY <1> & "특강"'), "홈 카드에도 세트 이름이 그대로 보인다");
  ok(errs.length === 0, "JS 오류 없음 — " + (errs[0] || ""));
}

console.log(`\n${pass}개 통과${fail ? " · " + fail + "개 실패" : ""}\n`);
if (errors.length) { console.log("샌 곳:"); errors.forEach((e) => console.log("  · " + e)); console.log(); }
process.exit(fail ? 1 : 0);
