/**
 * 흐름 점검 — **어느 상태에서든 다음에 할 일이 있는가.**
 *
 *   node tools/ux-check.mjs
 *
 * 왜 필요한가 — 기능이 다 되는데도 아이가 막히는 경우가 있다. 실제로 두 번 있었다:
 *   · 보스 화면이 `due > 0` 이면 전 버튼을 잠갔다. 복습은 매일 쌓이므로 **늘 잠겨 있었다**
 *   · 도전 보스가 배운 단어에서 문제를 내는데, 첫날 아이는 배운 게 없어 튕겼다
 * 둘 다 단위 검사는 전부 통과하고 있었다. "눌러서 갈 데가 있는가" 를 아무도 안 쟀기 때문이다.
 *
 * 현실적인 상태 몇 개를 띄워 놓고 **화면마다 누를 수 있는 것이 있는지** 센다.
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

const EMPTY = () => ({
  srs: {}, star: {}, cram: {}, my: [], sets: [], daily: {},
  game: {
    partner: "c01", chars: { c01: [3000, 8] }, skills: {}, equip: [], boss: {}, quests: {},
    met: {}, roots: {}, unit: {}, streak: [3, ""], freeze: 0, week: { w: "", d: 0 },
    ev: { d: "", k: "" }, best: { combo: 0, day: 0, clear: 0 }, xp: 0
  },
  base: { mc: 4, type: 12 },
  cfg: {
    name: "아이", start: "e3-4", new: 20, rev: 200, tts: 0, rate: .85, voice: "",
    sfx: 0, font: 1, motion: 0, auto: 1, v: 2
  },
  updatedAt: Date.now()
});

const tick = (w, n = 20) => new Promise((r) => { let i = 0; const go = () => (++i >= n ? r() : setTimeout(go, 12)); go(); });

async function boot(state) {
  const vc = new VirtualConsole();
  const errs = [];
  vc.on("jsdomError", (e) => errs.push(String(e.message).slice(0, 120)));
  const dom = new JSDOM(FILES["index.html"], {
    url: "https://vocab5.test/", runScripts: "outside-only",
    pretendToBeVisual: true, virtualConsole: vc
  });
  const w = dom.window;
  w.matchMedia = w.matchMedia || (() => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
  w.scrollTo = () => {};
  w.alert = () => {}; w.confirm = () => true;
  w.speechSynthesis = { getVoices: () => [], speak() {}, cancel() {}, resume() {} };
  w.SpeechSynthesisUtterance = function () {};
  const store = {
    "vocab5.tok": "T1", "vocab5.slot": "u1", "vocab5.state": JSON.stringify(state)
  };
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
    if (u.includes("board=1")) return J({ me: "u1", max: 8, rows: [{ id: "u1", name: "아이", lv: 8, xp: 3000 }] });
    if (u.includes("/api/progress")) return J(state);
    for (const f of Object.keys(FILES)) if (u.endsWith(f) || u.endsWith("./" + f)) return J(JSON.parse(FILES[f]));
    return J({}, 404);
  };
  const run = (src) => w.eval(src);
  run(FILES["game.js"]);
  run(FILES["app.js"]);
  await tick(w, 55);
  return { w, errs };
}

const txt = (w) => (w.document.getElementById("app") || {}).textContent || "";
/* 누를 수 있는 것 — **버튼과 링크만 세면 안 된다.** 도감은 `<span data-dtab>`,
   `<div data-dex>` 로 누르고 세트·보스도 data- 속성에 핸들러가 붙는다.
   버튼만 세다가 도감을 "막다른 길" 로 잘못 짚었다. */
const CLICKABLE = "button:not([disabled]), a[href], [data-dex], [data-dtab], [data-boss], " +
  "[data-run], [data-exam], [data-exretry], [data-unit], [data-unretry], [data-grp], " +
  "[data-skill], [data-partner], [data-star], [data-cram], [data-setxd], [data-grad], " +
  "[data-buyw], [data-weap], [data-title]";
function actions(w) {
  const app = w.document.getElementById("app");
  if (!app) return [];
  const out = [];
  app.querySelectorAll(CLICKABLE).forEach((e) => {
    if (e.disabled) return;
    // <a href><button> 처럼 겹쳐 있으면 하나로 센다 — 안 그러면 「넣기 | 넣기」로 보인다
    if (e.parentElement && e.parentElement.closest(CLICKABLE)) return;
    const t = (e.textContent || "").replace(/\s+/g, " ").trim();
    out.push(t ? t.slice(0, 24) : "(" + (e.getAttribute("data-dex") || e.tagName) + ")");
  });
  return out;
}
/** 어느 화면에서든 아래 탭으로 빠져나갈 수 있어야 한다 */
function navLinks(w) {
  return [...w.document.querySelectorAll("[data-nav]")].map((e) => e.getAttribute("data-nav"));
}
function deadButtons(w) {
  const app = w.document.getElementById("app");
  if (!app) return [];
  return [...app.querySelectorAll("button[disabled]")]
    .map((e) => (e.textContent || "").replace(/\s+/g, " ").trim()).filter(Boolean);
}

const day = Math.floor(Date.now() / 86400000);
const EL0 = WORDS.filter((x) => x.g === "e3" && +x.mo === 4);

/* ── 현실적인 상태들 ─────────────────────────────────────────────── */
const CASES = [
  ["오늘 처음 온 아이 (아무 기록 없음)", (s) => s],
  ["복습 30개 밀림", (s) => {
    for (let i = 0; i < 30; i++) s.srs[EL0[i % EL0.length].i] = [3, 25, 8, day - 2, 5, 1];
    return s;
  }],
  ["학원 세트가 열려 있고 복습 0", (s) => {
    s.my = EL0.slice(0, 20).map((x) => ({ i: "m" + x.i, w: x.w, k: x.k }));
    s.sets = [{ i: "s0", n: "학원 DAY 1", d: "2026-08-01", w: s.my.map((x) => x.i), r: [0, 0, 0], done: 0 }];
    return s;
  }],
  ["구간을 다 배워 시험을 볼 수 있음", (s) => {
    EL0.forEach((x) => { s.srs[x.i] = [4, 25, 30, day + 30, 8, 0]; });
    s.cfg.new = 0;
    return s;
  }],
  ["더 할 게 없음 (복습 0 · 새 단어 0)", (s) => {
    WORDS.forEach((x) => { s.srs[x.i] = [5, 26, 40, day + 40, 9, 0]; });
    return s;
  }]
];

const ROUTES = [
  ["홈", "#/"], ["보스", "#/boss"], ["도감", "#/dex"],
  ["내 단어", "#/my"], ["단어장", "#/words"], ["기록", "#/stats"],
  ["상점", "#/shop"], ["설정", "#/settings"]
];

for (const [name, make] of CASES) {
  head("● " + name);
  const st = make(EMPTY());
  const { w, errs } = await boot(st);
  for (const [rn, hash] of ROUTES) {
    w.location.hash = hash;
    await tick(w, 30);
    const act = actions(w);
    const dead = deadButtons(w);
    const body = txt(w).replace(/\s+/g, " ").trim();
    ok(body.length > 20, rn + " — 화면이 비어 있지 않다 (" + body.length + "자)");
    if (process.env.UX_SHOW && rn === "홈") {
      console.log("      홈 첫 화면 → " + act.slice(0, 6).join(" | "));
      const lead = (body.match(/지금 진도[^가-힣]*([가-힣0-9 ]{0,18})/) || [])[1] || "";
      console.log("      진도 " + lead.trim() + " · 안내: " +
        (body.match(/(오늘 복습[^.]{0,44}|학원 단어가[^.]{0,34}|밀린 복습[^.]{0,30})/) || ["없음"])[0]);
    }
    /* 「기록」처럼 읽기만 하는 화면은 누를 게 없어도 된다. 대신 **나갈 길**이 있어야 한다.
       아래 탭은 늘 붙어 있으므로 그것으로 확인한다. */
    const nav = navLinks(w);
    ok(act.length > 0 || nav.length >= 4,
      "**" + rn + " — 다음 할 일이 있다** (누를 것 " + act.length + "개 · 탭 " + nav.length + "개" +
      (act.length ? ": " + act.slice(0, 3).join(" / ") : "") + ")");
    if (dead.length) {
      // 잠긴 버튼이 있으면 **왜 잠겼는지**가 같은 화면에 있어야 한다
      // 잠긴 버튼마다 **왜인지가 같은 화면에 있어야** 한다. 문구가 늘면 여기도 늘린다 —
      // 늘리는 게 귀찮아지면 그건 잠긴 버튼이 너무 많다는 뜻이다.
      const why = /남았어요|끝내면|채우면|하면 열려|60%|먼저|완료|다니는 중|가득|모으면/.test(body);
      ok(why, rn + " — 잠긴 버튼(" + dead.slice(0, 2).join(",") + ")의 이유가 화면에 있다");
    }
  }
  ok(errs.length === 0, "JS 오류 없음 — " + (errs[0] || ""));
}

/* ── 키보드로도 닿는가 ───────────────────────────────────────────
   보스 목록은 학년별 아코디언이고 접힌 몸통은 `display:none` 이다.
   여는 머리(`div.grph`)에 tabindex 가 없으면 **보스 버튼 전체에 못 닿는다.** */
head("● 눌러야 하는 것에 키보드로 닿는다");
{
  const { w } = await boot(CASES[1][1](EMPTY()));
  for (const [rn, hash] of [["보스", "#/boss"], ["도감", "#/dex"]]) {
    w.location.hash = hash; await tick(w, 35);
    const app = w.document.getElementById("app");
    const taps = [...app.querySelectorAll("[data-dex],[data-dtab],.grph")]
      .filter((e) => !/^(BUTTON|A)$/.test(e.tagName));
    ok(taps.length > 0, rn + " — 버튼이 아닌 누를 것이 있다 (" + taps.length + "개)");
    const noKey = taps.filter((e) => e.getAttribute("tabindex") === null);
    ok(noKey.length === 0, "**" + rn + " — 전부 키보드로 닿는다** — 못 닿는 것 " + noKey.length + "개");
    ok(taps.every((e) => e.getAttribute("role") === "button"), rn + " — 눌리는 것이라고 알려준다");
  }
  // 아코디언을 키보드로 열면 실제로 보스 버튼이 보여야 한다
  w.location.hash = "#/boss"; await tick(w, 35);
  const grph = w.document.querySelector(".grp:not(.open) .grph");
  ok(!!grph, "접혀 있는 학년 묶음이 있다");
  if (grph) {
    ok(grph.getAttribute("aria-expanded") === "false", "접혔다고 알려준다");
    const ev = new w.KeyboardEvent("keydown", { key: "Enter", bubbles: true });
    grph.dispatchEvent(ev);
    await tick(w, 15);
    ok(grph.parentNode.classList.contains("open"), "**Enter 로 열린다** — 안 열리면 보스에 못 닿는다");
  }
}

/* ── 보스 화면은 어떤 상태에서도 전부 열려 있어야 한다 ───────────── */
head("● 보스 — 어떤 상태에서도 잠기지 않는다");
for (const [name, make] of CASES) {
  const { w } = await boot(make(EMPTY()));
  w.location.hash = "#/boss";
  await tick(w, 35);
  const btns = [...w.document.querySelectorAll("[data-boss]")];
  const locked = btns.filter((x) => x.disabled);
  ok(btns.length > 5 && locked.length === 0,
    name + " — 보스 " + btns.length + "개 중 잠김 " + locked.length);
}

console.log(`\n${pass}개 통과${fail ? " · " + fail + "개 실패" : ""}\n`);
if (errors.length) { console.log("막힌 곳:"); errors.forEach((e) => console.log("  · " + e)); console.log(); }
process.exit(fail ? 1 : 0);
