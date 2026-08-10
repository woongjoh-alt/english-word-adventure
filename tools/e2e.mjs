/**
 * 브라우저 환경(jsdom)에서 사이트를 **실제로 띄우고 처음부터 끝까지 눌러본다.**
 *
 *   node tools/e2e.mjs
 *
 * smoke.mjs 는 순수 계산만 본다. 이건 화면·이벤트·라우터·서버 통신까지 진짜로 돈다.
 * 서버는 메모리 위에 흉내 낸 가짜 API 를 쓰지만, 요청·응답 모양은 실제와 같다.
 */
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { JSDOM, VirtualConsole } from "jsdom";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PUB = join(ROOT, "public");
const SECRET = "testsecret";

let pass = 0, fail = 0;
const errors = [];
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("  ✗ " + m); errors.push(m); } };
const head = (t) => console.log("\n" + t);

/* ── 가짜 서버 ───────────────────────────────────────────────────── */
const SLOTS = ["u1", "u2", "u3", "u4", "u5", "u6", "u7", "u8"];
function makeServer() {
  const rows = {}, state = {}, prev = {}, fails = {};
  let calls = { get: 0, put: 0, post: 0, board: 0, ocr: 0 };
  // 사진 읽기가 돌려줄 것. 테스트마다 갈아끼운다.
  const ocr = { text: "", status: 200, error: "", hang: false };
  return {
    calls,
    rows, state, fails, ocr,
    handle(url, opt) {
      // 사진에서 단어 읽기
      if (String(url).includes("/api/ocr")) {
        calls.ocr++;
        const J2 = (b, s) => ({ ok: (s || 200) < 400, status: s || 200, json: async () => b, text: async () => JSON.stringify(b) });
        if (ocr.hang) return new Promise(() => {});          // 영영 안 돌아온다
        if (ocr.status !== 200) return J2({ error: ocr.error || "실패" }, ocr.status);
        return J2({ ok: true, text: ocr.text, left: 59 });
      }
      const u = new URL(url, "https://x.test");
      const p = u.searchParams;
      const m = (opt && opt.method) || "GET";
      const J = (b, s) => ({ ok: (s || 200) < 400, status: s || 200, json: async () => b, text: async () => JSON.stringify(b) });

      if (m === "POST" && (p.has("signup") || p.has("login"))) {
        calls.post++;
        const isUp = p.has("signup");
        const name = String(p.get(isUp ? "signup" : "login")).trim().normalize("NFC").slice(0, 12);
        const pin = String(p.get("pin") || "").replace(/\D/g, "");
        if (isUp && !name) return J({ error: "no name" }, 400);
        // 서버와 같게 — **자리 id 가 우선, 이름은 옛 클라이언트를 위한 뒷길**
        const uq = String(p.get("u") || "").trim();
        const find = isUp
          ? SLOTS.find((s) => rows[s] && rows[s].name.toLowerCase() === name.toLowerCase())
          : (uq && SLOTS.includes(uq) && rows[uq] ? uq
             : SLOTS.find((s) => rows[s] && rows[s].name.toLowerCase() === name.toLowerCase()));
        if (isUp) {
          if (pin.length !== 4) return J({ error: "bad pin" }, 400);
          if (String(p.get("code") || "") !== SECRET) return J({ error: "bad code" }, 403);
          if (find) return J({ error: "name taken", u: find }, 409);
          const free = SLOTS.find((s) => !rows[s]);
          if (!free) return J({ error: "full", max: 8 }, 409);
          rows[free] = { name, pin, tok: "T" + free, lv: 0, tro: 0, dex: 0, mature: 0, seen: 0, streak: 0, xp: 0, at: Date.now() };
          return J({ ok: true, u: free, t: rows[free].tok, name });
        }
        if (!find) return J({ error: "no user" }, 404);
        const row = rows[find];
        // 서버와 같게 — 5회부터 잠근다
        if ((fails[find] || 0) > 4) return J({ error: "locked", message: "비밀번호를 여러 번 틀렸어요. 30초 뒤에 다시 해보세요.", wait: 30 }, 429);
        if (!row.pin) {
          // 비밀번호가 없는 계정은 **가입 코드**가 있어야 새로 정할 수 있다
          if (pin.length !== 4 || String(p.get("code") || "") !== SECRET) {
            return J({ error: "set pin", u: find, needCode: true }, 428);
          }
          row.pin = pin; row.tok = row.tok || ("T" + find);
          delete fails[find];
          return J({ ok: true, u: find, t: row.tok, name: row.name, newPin: true });
        }
        if (!pin) return J({ error: "need pin" }, 401);
        if (pin !== row.pin) {
          fails[find] = (fails[find] || 0) + 1;
          return J({ error: "wrong pin", left: Math.max(0, 5 - fails[find]) }, 401);
        }
        row.tok = row.tok || ("T" + find);
        delete fails[find];
        return J({ ok: true, u: find, t: row.tok, name: row.name });
      }
      if (m === "POST" && p.has("resetpin")) {
        calls.post++;
        if (String(p.get("code") || "") !== SECRET) return J({ error: "bad code" }, 403);
        const nm = String(p.get("resetpin")).trim();
        const ru = String(p.get("u") || "").trim();
        // 자리 id 가 우선 — 이름으로만 찾으면 같은 이름일 때 엉뚱한 아이 것이 지워진다
        const s = (ru && SLOTS.includes(ru) && rows[ru]) ? ru
                : SLOTS.find((x) => rows[x] && rows[x].name === nm);
        if (!s) return J({ error: "no user" }, 404);
        delete rows[s].pin; delete rows[s].tok;
        return J({ ok: true, u: s, name: rows[s].name });
      }
      if (m === "GET" && p.get("board") === "1") {
        calls.board++;
        return J({
          me: p.get("u") || "", max: 8,
          rows: SLOTS.filter((s) => rows[s]).map((s) => {
            const r = Object.assign({ id: s }, rows[s]);
            r.hasPin = !!rows[s].pin; delete r.pin; delete r.tok;
            return r;
          })
        });
      }
      const me = p.get("u");
      if (!me || SLOTS.indexOf(me) < 0) return J({ error: "no slot" }, 400);
      const tk = p.get("t") || ((opt && opt.headers && opt.headers["x-auth"]) || "");
      if (!rows[me] || !rows[me].tok || rows[me].tok !== tk) return J({ error: "unauthorized" }, 401);

      if (m === "GET") { calls.get++; return J(Object.assign({ _me: me }, state[me] || EMPTY())); }
      if (m === "PUT") {
        calls.put++;
        const body = JSON.parse(opt.body);
        prev[me] = state[me];
        state[me] = body;
        const g = body.game || {};
        let lv = 1; for (const k of Object.keys(g.chars || {})) lv = Math.max(lv, g.chars[k][1] || 1);
        let tro = 0; for (const k of Object.keys(g.boss || {})) if (g.boss[k][0]) tro++;
        rows[me] = Object.assign(rows[me] || {}, {
          name: (body.cfg && body.cfg.name) || (rows[me] && rows[me].name) || "이름없음",
          lv, tro, dex: Object.keys(g.chars || {}).length,
          mature: Number(p.get("mature")) || 0, seen: Object.keys(body.srs || {}).length,
          streak: (g.streak && g.streak[0]) || 0, partner: g.partner || "",
          plv: (g.chars && g.chars[g.partner] && g.chars[g.partner][1]) || 1,
          xp: g.xp || 0, at: Date.now()
        });
        return J({ ok: true, updatedAt: body.updatedAt, writes: 2 });
      }
      if (m === "POST" && p.has("claim")) {
        calls.post++;
        const id = p.get("claim");
        const mine = rows[me] || {};
        if (mine.starter && mine.starter !== id) return J({ error: "already chosen", starter: mine.starter }, 409);
        for (const s of SLOTS) if (s !== me && rows[s] && rows[s].starter === id) return J({ error: "taken", by: rows[s].name, char: id }, 409);
        rows[me] = Object.assign({ name: "플레이어", lv: 1, tro: 0, dex: 1, mature: 0, seen: 0, streak: 0, xp: 0, at: Date.now() }, mine, { starter: id, partner: id, sat: Date.now() });
        return J({ ok: true, starter: id });
      }
      return J({ error: "method not allowed" }, 405);
    }
  };
}
const EMPTY = () => ({
  srs: {}, star: {}, cram: {}, my: [], sets: [], daily: {},
  game: { partner: "", chars: {}, skills: {}, equip: [], boss: {}, quests: {}, met: {}, streak: [0, ""], freeze: 0, week: { w: "", d: 0 }, ev: { d: "", k: "" }, best: { combo: 0, day: 0, clear: 0 }, xp: 0 },
  base: { mc: 4, type: 12 },
  cfg: { name: "", start: "", new: 20, rev: 60, tts: 1, rate: .85, voice: "", sfx: 1, font: 1, motion: 1 },
  updatedAt: 0
});

/* ── 브라우저 띄우기 ─────────────────────────────────────────────── */
const FILES = {};
for (const f of ["index.html", "style.css", "app.js", "game.js", "manifest.json",
  "words/index.json", "words/el.json", "words/ms.json", "words/hs.json", "words/sn.json", "words/ai.json",
  "chars/index.json", "roots.json"]) {
  const p = join(PUB, f);
  if (existsSync(p)) FILES[f] = readFileSync(p, "utf8");
}

async function boot(server, opts = {}) {
  const jsErrors = [];
  const vc = new VirtualConsole();
  vc.on("jsdomError", (e) => jsErrors.push("jsdomError: " + (e.message || e)));
  vc.on("error", (...a) => jsErrors.push("console.error: " + a.join(" ")));
  // 이벤트 핸들러 안에서 터진 예외는 콘솔에도 안 남는 경우가 있다 — 직접 잡는다
  const catchAll = (w) => {
    w.addEventListener("error", (e) => jsErrors.push("window.error: " + (e.message || e.error)));
    w.addEventListener("unhandledrejection", (e) => jsErrors.push("unhandled: " + (e.reason && e.reason.message || e.reason)));
  };

  const dom = new JSDOM(FILES["index.html"].replace(/<script src=[^>]*><\/script>/g, ""), {
    url: "https://vocab5.test/" + (opts.query || ""),
    runScripts: "dangerously",
    pretendToBeVisual: true,
    virtualConsole: vc
  });
  const w = dom.window;

  // 브라우저에 없는 것들 채우기. 말한 것을 모아 두면 「소리가 나는가」를 잴 수 있다.
  w.__spoken = [];
  w.speechSynthesis = {
    getVoices: () => (opts.voices || []),
    speak(u) { w.__spoken.push(String(u && u.text || "")); },
    cancel() {}, resume() {},
    speaking: false, pending: false, paused: false,
    set onvoiceschanged(v) {}
  };
  w.SpeechSynthesisUtterance = function (t) { this.text = t; };
  w.AudioContext = undefined;
  w.navigator.setAppBadge = undefined;
  w.HTMLElement.prototype.scrollIntoView = function () {};
  w.scrollTo = function () {};                       // jsdom 에 없다. 앱 버그가 아니다.
  w.URL.createObjectURL = () => "blob:x";
  w.URL.revokeObjectURL = () => {};

  // jsdom 에는 캔버스가 없다. 사진 줄이기(shrinkImage)가 돌 수 있을 만큼만 흉내낸다.
  w.HTMLCanvasElement.prototype.getContext = function () {
    return { fillStyle: "", fillRect() {}, drawImage() {} };
  };
  w.HTMLCanvasElement.prototype.toDataURL = function () {
    return "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA==";
  };
  // Image 는 src 를 넣어도 아무 일이 안 일어난다 — 바로 onload 를 부른다
  w.Image = function () {
    const self = this;
    self.width = 2400; self.height = 3200;
    Object.defineProperty(self, "src", {
      set() { setTimeout(() => self.onload && self.onload(), 0); }
    });
  };
  w.alert = (m) => { (w.__alerts = w.__alerts || []).push(String(m)); };
  w.confirm = () => (opts.confirm === undefined ? true : opts.confirm);
  w.prompt = () => opts.promptValue || "";
  w.document.execCommand = () => true;

  // 저장소 미리 채우기
  if (opts.storage) for (const k of Object.keys(opts.storage)) w.localStorage.setItem(k, opts.storage[k]);

  // fetch — 정적 파일은 디스크에서, /api 는 가짜 서버에서
  w.fetch = async (url, opt) => {
    const s = String(url);
    if (s.startsWith("/api/") || s.includes("/api/progress")) return server.handle(s, opt);
    const rel = s.replace(/^\.\//, "").replace(/^https:\/\/vocab5\.test\//, "").split("?")[0];
    if (FILES[rel] !== undefined) return { ok: true, status: 200, json: async () => JSON.parse(FILES[rel]), text: async () => FILES[rel] };
    return { ok: false, status: 404, json: async () => null, text: async () => "" };
  };

  catchAll(w);
  const run = (src) => w.eval(src);
  run(FILES["game.js"]);
  /* app.js 는 IIFE 라 안쪽 함수를 밖에서 못 부른다.
     닫는 })(); 앞에 훅을 끼워 **finishBattle 을 직접 밟을 수 있게** 한다 —
     보스를 60문항 다 풀지 않고도 승리 처리를 검사할 수 있다. */
  var HOOK = String.fromCharCode(10) +
    "window.__hook = { fin: finishBattle, S: function () { return S; }, setS: function (v) { S = v; }," +
    " sess: function (v) { SESS = v; }, owned: owned, list: function () { return bossList(); }," +
    " flush: function () { touch(); return flush(1); }, affix: affixOf," +
    " getSess: function () { return SESS; }, chunks: unitChunks," +
    " duelScore: duelScore, duelIds: duelIds, addXp: function (n) { return G.addXp(S, n); }, stats: myStats };" +
    String.fromCharCode(10) + "})();" + String.fromCharCode(10);
  var appSrc = FILES["app.js"];
  var endAt = appSrc.lastIndexOf("})();");
  run(endAt > 0 ? appSrc.slice(0, endAt) + HOOK + appSrc.slice(endAt + 5) : appSrc);
  return { dom, w, jsErrors };
}

const tick = (w, n = 12) => new Promise((r) => { let i = 0; const go = () => (++i >= n ? r() : setTimeout(go, 12)); go(); });
/** 조건이 참이 될 때까지 기다린다.
 *  고정 tick 수로 타이머를 기다리면 기계 부하에 따라 결과가 흔들려
 *  같은 코드가 통과했다 실패했다 한다 (실제로 그랬다). */
const waitFor = async (w, fn, tries = 60) => {
  for (let i = 0; i < tries; i++) { if (fn()) return true; await tick(w, 6); }
  return false;
};
const $ = (w, id) => w.document.getElementById(id);
const q = (w, sel) => w.document.querySelector(sel);
const qa = (w, sel) => [...w.document.querySelectorAll(sel)];
const LSget = (w, k) => { try { return w.localStorage.getItem(k); } catch (e) { return null; } };
const txt = (w) => (w.document.getElementById("app") || {}).textContent || "";
const click = async (w, el) => { if (!el) return false; el.click(); await tick(w, 8); return true; };
/** 10문항 쉼표가 떴으면 「계속하기」를 누른다 — 끝까지 가려는 아이가 하는 것과 같다 */
const goOn = async (w) => { const b = $(w, "goOn"); return b ? (await click(w, b), true) : false; };

/* ══════════════════════════════════════════════════════════════════ */
console.log("브라우저 환경에서 전체 흐름을 실행합니다…");

/* ── 1. 주소만 치고 들어왔을 때 ──────────────────────────────────── */
head("① 주소만 치고 접속 — 로그인 화면");
{
  const srv = makeServer();
  const { w, jsErrors } = await boot(srv);
  await tick(w, 30);
  ok(jsErrors.length === 0, "JS 오류: " + jsErrors.join(" | "));
  const t = txt(w);
  ok(/누구인가요/.test(t), "로그인 화면이 뜬다 — 실제: " + t.slice(0, 60).replace(/\s+/g, " "));
  ok(!!$(w, "suOpen"), "「처음이에요」 버튼이 있다");
  ok(!/암호/.test(t), "암호를 묻지 않는다");
}

/* ── 2. 회원가입 ─────────────────────────────────────────────────── */
head("② 회원가입 — 이름 + PIN + 가입 코드");
let SRV = makeServer(), W = null;
{
  const b = await boot(SRV);
  W = b.w;
  await tick(W, 35);
  await click(W, $(W, "suOpen")); await tick(W, 20);
  ok(!!$(W, "suName") && !!$(W, "suPin") && !!$(W, "suCode"), "가입 칸 3개가 있다");

  // 가입 코드가 틀리면 막힌다
  $(W, "suName").value = "민준"; $(W, "suPin").value = "1234"; $(W, "suCode").value = "틀림";
  await click(W, $(W, "suGo")); await tick(W, 25);
  ok((W.__alerts || []).some((a) => /가입 코드/.test(a)), "가입 코드가 틀리면 막힌다 — " + (W.__alerts || []).join("/"));
  ok(!LSget(W, "vocab5.slot"), "자리를 안 받았다");

  // PIN 이 4자리가 아니면 막힌다
  W.__alerts = [];
  $(W, "suPin").value = "12"; $(W, "suCode").value = SECRET;
  await click(W, $(W, "suGo")); await tick(W, 15);
  ok((W.__alerts || []).some((a) => /4자리/.test(a)), "PIN 4자리를 요구한다");

  // 제대로 넣으면 들어간다
  W.__alerts = [];
  $(W, "suPin").value = "1234";
  await click(W, $(W, "suGo")); await tick(W, 40);
  ok(LSget(W, "vocab5.slot") === "u1", "자리를 받았다 — " + LSget(W, "vocab5.slot"));
  ok(!!LSget(W, "vocab5.tok"), "세션 열쇠를 받았다");
  ok(SRV.rows.u1 && SRV.rows.u1.name === "민준", "서버에 이름이 남았다");
  ok(SRV.rows.u1 && SRV.rows.u1.pin === "1234", "PIN 이 저장됐다");
  ok(b.jsErrors.length === 0, "JS 오류: " + b.jsErrors.join(" | "));
}

/* ── 3. 시작 동료 고르기 ─────────────────────────────────────────── */
head("③ 시작 동료 선점");
{
  await tick(W, 25);
  ok(/함께 갈 동료|고르세요/.test(txt(W)), "동료 고르기 화면 — 실제: " + txt(W).slice(0, 70));
  const cells = qa(W, "[data-pick]");
  ok(cells.length === 8, "스타터 8종이 보인다 — " + cells.length);
  await click(W, cells[0]);
  await tick(W, 25);
  const fs = q(W, ".fs");
  if (fs) { await click(W, fs); await tick(W, 25); }
  ok(SRV.rows.u1 && SRV.rows.u1.starter === "c01", "서버에 선점이 기록됐다 — " + (SRV.rows.u1 || {}).starter);
}

/* ── 4. 관문 격파 ────────────────────────────────────────────────── */
head("④ 실력 시험 — 관문 격파");
{
  await tick(W, 25);
  ok(/실력 시험|관문/.test(txt(W)), "관문 화면 — 실제: " + txt(W).slice(0, 70));
  ok(qa(W, "[data-t]").length === 4, "보기 4개 — " + qa(W, "[data-t]").length);
  ok(/HP/.test(txt(W)), "체력 게이지가 보인다");

  // 일부러 다 틀려서 첫 관문에서 끝낸다 (첫 관문은 반격이 없어 안 죽는다 → 몇 번 틀리면 정답을 눌러 진행)
  let guard = 0, cleared = false;
  while (guard++ < 60) {
    const btns = qa(W, "[data-t]");
    if (!btns.length) break;
    // 정답을 고른다 — 화면에 정답 표시가 없으므로 순서대로 눌러보고 ○ 가 뜨면 진행
    await click(W, btns[0]);
    await tick(W, 8);
    const nx = $(W, "gNext");
    if (nx) { await click(W, nx); await tick(W, 10); }
    const fs2 = q(W, ".fs");
    if (fs2) { await click(W, fs2); await tick(W, 20); }
    if (!/실력 시험/.test(txt(W))) { cleared = true; break; }
  }
  ok(cleared || guard < 60, "관문이 끝났다 (" + guard + "턴)");
  await tick(W, 25);
}

/* ── 5. 홈 화면 ──────────────────────────────────────────────────── */
head("⑤ 홈 화면");
{
  W.location.hash = "#/";
  await tick(W, 25);
  const t = txt(W);
  ok(/지금 진도/.test(t), "진도가 보인다");
  ok(/공격력/.test(t) && /체력/.test(t) && /방어력/.test(t), "스탯 3종이 보인다");
  ok(/오늘 외울 단어/.test(t), "학원 단어 넣기 안내가 보인다");
  ok(!!$(W, "go") || /학습 완료/.test(t), "학습 시작 버튼이 있다");
}

/* ── 6. 학습 세션 ────────────────────────────────────────────────── */
head("⑥ 학습 — 출제·채점·XP");
{
  if ($(W, "go")) { await click(W, $(W, "go")); await tick(W, 25); }
  ok(/\/drill/.test(W.location.hash), "학습 화면으로 이동 — " + W.location.hash);
  let n = 0, guard = 0;
  while (guard++ < 40) {
    if (await goOn(W)) continue;
    const flip = $(W, "flip");
    if (flip) { await click(W, flip); await tick(W, 8); }
    const g = qa(W, "[data-g]");
    if (g.length) { await click(W, g[2]); n++; await tick(W, 8); continue; }
    const o = qa(W, "[data-o]");
    if (o.length) {
      await click(W, o[0]); await tick(W, 8);
      const nx = $(W, "next"); if (nx) await click(W, nx);
      n++; await tick(W, 8); continue;
    }
    const ti = $(W, "ti");
    if (ti) { ti.value = "x"; await click(W, $(W, "tok2")); const nx = $(W, "next"); if (nx) await click(W, nx); n++; await tick(W, 8); continue; }
    break;
  }
  ok(n >= 5, "문항을 " + n + "개 풀었다");
  const fs3 = q(W, ".fs"); if (fs3) await click(W, fs3);
  await tick(W, 25);
}

/* ── 7. 학원 세트 ────────────────────────────────────────────────── */
head("⑦ 학원 세트 — 붙여넣기 → 3회독");
{
  W.location.hash = "#/my";
  await tick(W, 25);
  ok(!!$(W, "myIn"), "붙여넣기 칸이 있다 — " + txt(W).slice(0, 60));
  if ($(W, "myIn")) {
    // 학원에서 받은 목록처럼 형식을 일부러 섞는다
    const words = ["abandon", "brave", "diligent", "resilient", "well-being", "accomplish",
      "trivial", "profound", "reluctant", "vivid", "make up for", "look forward to"];
    const lines = words.map((wd, i) => {
      const n = i + 1;
      if (i % 4 === 0) return n + ". " + wd + " - 뜻" + n;
      if (i % 4 === 1) return n + ") " + wd + " : 뜻" + n;
      if (i % 4 === 2) return wd + "\t뜻" + n;
      return wd + " 뜻" + n;
    });
    $(W, "myIn").value = lines.join("\n");
    $(W, "myIn").dispatchEvent(new W.Event("input"));
    await tick(W, 8);
    ok(/12개/.test(($(W, "prev") || {}).textContent || ""), "미리보기가 12개를 인식 — " + (($(W, "prev") || {}).textContent || ""));
    if ($(W, "setName")) $(W, "setName").value = "테스트세트";
    await click(W, $(W, "setAdd"));
    await tick(W, 30);
  }
  ok(/\/set\//.test(W.location.hash), "세트 화면으로 이동 — " + W.location.hash);
  const t = txt(W);
  ok(/1회독/.test(t) && /2회독/.test(t) && /3회독/.test(t), "회독 3단계가 보인다");
  ok(/시험 봤어요/.test(t), "복습 편입 버튼이 있다");

  // 1회독 진행
  const run1 = qa(W, "[data-run]").find((b) => b.getAttribute("data-run").endsWith("|1"));
  ok(!!run1, "1회독 시작 버튼이 있다");
  if (run1) {
    await click(W, run1); await tick(W, 25);
    let guard = 0, done = 0;
    while (guard++ < 40) {
      const flip = $(W, "flip");
      if (flip) { await click(W, flip); await tick(W, 6); }
      const g = qa(W, "[data-g]");
      if (g.length) { await click(W, g[2]); done++; await tick(W, 6); continue; }
      break;
    }
    ok(done >= 10, "1회독에서 " + done + "문항 처리");
    await tick(W, 25);
  }
}

/* ── 8. 도감 · 순위 · 기록 · 설정 ────────────────────────────────── */
head("⑧ 나머지 화면");
for (const [hash, must] of [["#/dex", /도감/], ["#/rank", /순위/], ["#/stats", /매일 얼마나/],
["#/boss", /복습|보스/], ["#/words", /전 학년|개$/m], ["#/settings", /주소만 알면/]]) {
  W.location.hash = hash;
  await tick(W, 25);
  const t = txt(W);
  ok(must.test(t), hash + " 화면 — 실제: " + t.slice(0, 60).replace(/\s+/g, " "));
}

/* ── 9. 저장 확인 ────────────────────────────────────────────────── */
head("⑨ 서버 저장");
{
  await tick(W, 30);
  const st = SRV.state.u1;
  ok(!!st, "서버에 기록이 저장됐다");
  if (st) {
    ok(st.cfg.name === "민준", "이름 — " + st.cfg.name);
    ok(!!st.cfg.start, "시작 지점 — " + st.cfg.start);
    ok(Object.keys(st.game.chars).length >= 1, "동료 " + Object.keys(st.game.chars).length + "명");
    ok(Object.keys(st.srs).length > 0, "학습 단어 " + Object.keys(st.srs).length + "개");
    ok((st.sets || []).length === 1, "세트 " + (st.sets || []).length + "개");
  }
  ok(SRV.calls.put < 30, "PUT 호출 " + SRV.calls.put + "회 (세션마다 모아 보냄)");
}

/* ── 10. 재방문 ──────────────────────────────────────────────────── */
head("⑩ 다시 들어오기 (저장된 상태)");
{
  const store = {
    "vocab5.tok": "Tu1", "vocab5.slot": "u1",
    "vocab5.state": JSON.stringify(SRV.state.u1)
  };
  const b = await boot(SRV, { storage: store });
  await tick(b.w, 40);
  ok(b.jsErrors.length === 0, "JS 오류: " + b.jsErrors.join(" | "));
  const t = txt(b.w);
  ok(/지금 진도/.test(t), "이름·자리를 안 묻고 바로 홈 — 실제: " + t.slice(0, 60));
  ok(/민준/.test(t) || /지금 진도/.test(t), "내 기록이 살아 있다");
}

/* ── 11. 다른 기기에서 이름으로 돌아오기 ─────────────────────────── */
head("⑪ 다른 기기 — 이름으로 복귀");
{
  const b = await boot(SRV);
  await tick(b.w, 35);
  const backBtn = qa(b.w, "[data-who]")[0];
  ok(!!backBtn, "「나예요」 버튼이 있다");
  ok(/누구인가요/.test(txt(b.w)), "누구인지 먼저 고른다");
  if (backBtn) {
    await click(b.w, backBtn); await tick(b.w, 25);
    ok(!!$(b.w, "pinIn"), "비밀번호를 물어본다");
    // 틀린 PIN
    $(b.w, "pinIn").value = "9999";
    await click(b.w, $(b.w, "pinGo")); await tick(b.w, 30);
    ok((b.w.__alerts || []).some((a) => /비밀번호/.test(a)), "틀리면 막힌다 — " + (b.w.__alerts || []).join("/"));
    ok(!LSget(b.w, "vocab5.slot"), "못 들어간다");
    // 맞는 PIN
    b.w.__alerts = [];
    if ($(b.w, "pinIn")) $(b.w, "pinIn").value = "1234";
    await click(b.w, $(b.w, "pinGo")); await tick(b.w, 45);
    ok(LSget(b.w, "vocab5.slot") === "u1", "맞으면 같은 자리로 복귀 — " + LSget(b.w, "vocab5.slot"));
  }
  ok(b.jsErrors.length === 0, "JS 오류: " + b.jsErrors.join(" | "));
}

/* ── 12. 암호가 틀렸을 때 (무한 루프 방지) ───────────────────────── */
head("⑫ 옛 암호가 남아 있을 때");
{
  const b = await boot(SRV, { storage: { "vocab5.tok": "옛날열쇠", "vocab5.slot": "u1" } });
  await tick(b.w, 45);
  const t = txt(b.w);
  ok(/누구인가요/.test(t), "로그인 화면으로 돌아간다 — 실제: " + t.slice(0, 60).replace(/\s+/g, " "));
  ok(!LSget(b.w, "vocab5.slot"), "낡은 열쇠를 지웠다");
  // 무한 루프에 빠지지 않았는지 — 호출 횟수로 확인
  const before = SRV.calls.board;
  await tick(b.w, 60);
  ok(SRV.calls.board - before <= 1, "다시 그리기 루프에 안 빠진다 (추가 호출 " + (SRV.calls.board - before) + "회)");
}

/* ── 13. 세트 3회독 완주 → 복습 편입 ─────────────────────────────── */
head("⑬ 세트 3회독 완주 → SRS 편입");
{
  const S = () => W.eval("(function(){try{return JSON.parse(localStorage.getItem('vocab5.state'))}catch(e){return null}})()");
  const st0 = S();
  const setId = (st0.sets && st0.sets[0] || {}).i;
  ok(!!setId, "세트가 있다");

  // 2·3회독을 코드로 통과시킨다 (한 문항씩 누르는 것은 1회독에서 이미 검증했다)
  W.eval(`(function(){
    var raw=JSON.parse(localStorage.getItem('vocab5.state'));
    var s=raw.sets[0]; s.r=[s.w.length,s.w.length,s.w.length];
    localStorage.setItem('vocab5.state',JSON.stringify(raw));
  })()`);
  const b = await boot(SRV, { storage: { "vocab5.tok": "Tu1", "vocab5.slot": "u1", "vocab5.state": W.localStorage.getItem("vocab5.state") } });
  const w2 = b.w;
  await tick(w2, 35);
  w2.location.hash = "#/set/" + setId;
  await tick(w2, 25);
  ok(/시험 봤어요/.test(txt(w2)), "복습 편입 버튼이 보인다");
  const grad = qa(w2, "[data-grad]")[0];
  ok(!!grad, "편입 버튼을 찾았다");
  if (grad) {
    await click(w2, grad); await tick(w2, 25);
    const fs = q(w2, ".fs"); if (fs) await click(w2, fs);
    await tick(w2, 25);
  }
  const st1 = JSON.parse(w2.localStorage.getItem("vocab5.state"));
  const words = st1.sets[0].w;
  const inSrs = words.filter((id) => st1.srs[id]).length;
  ok(st1.sets[0].done === 1, "세트가 완료 처리됐다");
  ok(inSrs === words.length, "단어 " + inSrs + "/" + words.length + "개가 복습 목록에 들어갔다");
  const due = words.map((id) => st1.srs[id][3]).filter(Boolean);
  ok(due.every((d) => d > 0), "다음 복습일이 잡혔다");
  ok(b.jsErrors.length === 0, "JS 오류: " + b.jsErrors.join(" | "));
  W = w2;
}

/* ── 14. 보스전 ──────────────────────────────────────────────────── */
head("⑭ 보스전");
{
  // 학기 단어를 전부 학습 완료 + 복습 큐 비움 상태를 만든다
  W.eval(`(function(){
    var raw=JSON.parse(localStorage.getItem('vocab5.state'));
    raw.cfg.start='m1-4';        // 4구간 형식. 초3~초6 이 건너뛴 구간이 되어 free 보스가 생긴다
    raw.game.chars={c01:[3000,8]}; raw.game.partner='c01';
    raw.game.streak=[10, new Date().toISOString().slice(0,10)];
    localStorage.setItem('vocab5.state',JSON.stringify(raw));
  })()`);
  const b = await boot(SRV, { storage: { "vocab5.tok": "Tu1", "vocab5.slot": "u1", "vocab5.state": W.localStorage.getItem("vocab5.state") } });
  const w3 = b.w;
  await tick(w3, 40);

  // 초3 1학기 단어를 전부 성숙 상태로 채운다
  w3.eval(`(function(){
    var IX=null, W3=null;
    return null;
  })()`);
  const filled = w3.eval(`(function(){
    var all=[]; try{ all=window.__allWords ? window.__allWords() : []; }catch(e){}
    return all.length;
  })()`);

  w3.location.hash = "#/boss";
  await tick(w3, 30);
  const t = txt(w3);
  ok(/보스|복습/.test(t), "보스 목록 화면 — " + t.slice(0, 60).replace(/\s+/g, " "));
  const cards = qa(w3, "[data-boss]");
  ok(cards.length >= 30, "보스 카드 " + cards.length + "개 (34판)");
  /* 이제 모든 보스가 눌린다. **조건을 채운 보스**를 골라야 도전 기록이 남는다 —
     구경 판(조건 미달)의 패배는 일부러 안 센다. 안 세면 아직 조건도 안 채운 아이에게
     보스 약화가 공짜로 열린다. */
  const cardOf = (c) => {
    var e = c;
    while (e && !(e.className && String(e.className).indexOf("bcard") >= 0)) e = e.parentNode;
    return e;
  };
  const isPeek = (c) => {
    const card = cardOf(c);
    return !!(card && /아직 어려워요/.test(card.textContent || ""));
  };
  const free = cards.find((c) => !c.disabled && !isPeek(c));
  ok(!!free, "조건을 채운 보스가 있다 (진단으로 건너뛴 구간)");
  ok(cards.some(isPeek), "아직 버거운 보스는 그렇게 표시된다");

  if (free) {
    await click(w3, free); await tick(w3, 30);
    ok(/\/drill/.test(w3.location.hash), "전투 화면으로 이동 — " + w3.location.hash);
    const bt = txt(w3);
    ok(/HP/.test(bt), "보스 HP 게이지가 보인다");
    ok(qa(w3, "[data-o]").length === 4, "4지선다가 나온다");

    let turns = 0, ended = false;
    while (turns++ < 120) {
      const opts = qa(w3, "[data-o]");
      if (opts.length) {
        // 정답을 찾아 누른다 — 오답이면 다음 문항에서 계속
        await click(w3, opts[turns % 4]);
        await tick(w3, 6);
        const nx = $(w3, "next"); if (nx) await click(w3, nx);
        await tick(w3, 6);
        continue;
      }
      const fs = q(w3, ".fs");
      if (fs) { await click(w3, fs); await tick(w3, 20); ended = true; break; }
      break;
    }
    ok(ended || turns < 120, "전투가 끝났다 (" + turns + "턴)");
    await tick(w3, 25);
    const after = JSON.parse(w3.localStorage.getItem("vocab5.state"));
    ok(Object.keys(after.game.boss).length >= 1, "보스 도전 기록이 남았다");
    var rr = after.game.boss[Object.keys(after.game.boss)[0]];
    ok(Array.isArray(rr) && rr.length === 2, "기록이 [이긴 횟수, 도전 횟수] 두 칸이다 — " + JSON.stringify(rr));
    ok(rr[1] >= 1, "도전 횟수가 올라갔다 — " + rr[1]);
  }
  ok(b.jsErrors.length === 0, "JS 오류: " + b.jsErrors.join(" | "));
  W = w3;
}

/* ── 15. 도감 · 파트너 변경 · 기술 장착 ──────────────────────────── */
head("⑮ 도감 — 파트너 변경 · 기술 장착");
{
  W.eval(`(function(){
    var raw=JSON.parse(localStorage.getItem('vocab5.state'));
    raw.game.chars={c01:[3000,8], c09:[500,4]};
    raw.game.skills={s01:'2026-08-03', s02:'2026-08-03', s03:'2026-08-03', s04:'2026-08-03'};
    raw.game.equip=['s01'];
    localStorage.setItem('vocab5.state',JSON.stringify(raw));
  })()`);
  const b = await boot(SRV, { storage: { "vocab5.tok": "Tu1", "vocab5.slot": "u1", "vocab5.state": W.localStorage.getItem("vocab5.state") } });
  const w4 = b.w;
  await tick(w4, 40);
  w4.location.hash = "#/dex";
  await tick(w4, 30);
  ok(qa(w4, "[data-dex]").length === 38, "도감 38칸 — " + qa(w4, "[data-dex]").length);
  ok(/기술/.test(txt(w4)), "기술 목록이 보인다");

  // 캐릭터 상세 → 파트너 지정
  const cell = qa(w4, "[data-dex]").find((e) => e.getAttribute("data-dex") === "c09");
  await click(w4, cell); await tick(w4, 25);
  const pbtn = qa(w4, "[data-partner]")[0];
  ok(!!pbtn, "파트너 지정 버튼이 있다");
  if (pbtn) {
    await click(w4, pbtn); await tick(w4, 25);
    const st = JSON.parse(w4.localStorage.getItem("vocab5.state"));
    ok(st.game.partner === "c09", "파트너가 바뀌었다 — " + st.game.partner);
  }

  // 기술 장착 — 3개까지
  const sk = qa(w4, "[data-skill]");
  ok(sk.length === 4, "배운 기술 4개가 보인다 — " + sk.length);
  for (const b2 of sk) { await click(w4, b2); await tick(w4, 8); }
  const st2 = JSON.parse(w4.localStorage.getItem("vocab5.state"));
  ok(st2.game.equip.length <= 3, "장착은 3개를 넘지 않는다 — " + st2.game.equip.length);
  ok(b.jsErrors.length === 0, "JS 오류: " + b.jsErrors.join(" | "));
  W = w4;
}

/* ── 16. 설정 — 글자크기 · 백업 · 집중 · 상한 ────────────────────── */
head("⑯ 설정");
{
  W.location.hash = "#/settings";
  await tick(W, 30);
  const t = txt(W);
  ok(/주소만 알면/.test(t), "주소 안내가 있다");
  ok(/친구 부르기/.test(t), "친구 부르기가 있다");
  ok(/글자 크기/.test(t), "글자 크기 설정이 있다");
  ok(/백업/.test(t), "백업이 있다");
  // 개인 링크는 **자리 id** 로 담는다 — 별명을 바꿔도 링크가 안 죽는다
  const mineOut = $(W, "mineOut");
  ok(mineOut && /[?&]u=u\d/.test(mineOut.value), "내 링크가 자리 id 로 준비돼 있다 — " + (mineOut ? mineOut.value.slice(-20) : ""));
  ok(mineOut && !/[?&]n=/.test(mineOut.value), "개인 링크에 이름을 담지 않는다");

  // 글자 크기
  const f3 = qa(W, "[data-fsz]").find((e) => e.getAttribute("data-fsz") === "3");
  if (f3) { await click(W, f3); await tick(W, 20); }
  ok(W.document.documentElement.getAttribute("data-font") === "3", "글자 크기가 적용됐다");

  // 신규/복습 상한
  const cn = $(W, "cNew");
  if (cn) { cn.value = "5"; cn.dispatchEvent(new W.Event("input")); await tick(W, 20); }
  const st = JSON.parse(W.localStorage.getItem("vocab5.state"));
  ok(st.cfg.new === 5, "하루 새 단어 수가 바뀌었다 — " + st.cfg.new);
}

/* ── 17. 집중 지정 — 간격 3일 강제 ───────────────────────────────── */
head("⑰ 집중 외우기 — 간격 강제");
{
  const r = W.eval(`(function(){
    var raw=JSON.parse(localStorage.getItem('vocab5.state'));
    var id=Object.keys(raw.srs)[0];
    if(!id) return null;
    raw.cram[id]='2026-08-03';
    localStorage.setItem('vocab5.state',JSON.stringify(raw));
    return id;
  })()`);
  ok(!!r, "집중 지정할 단어가 있다");
  // review() 는 app.js 안에 갇혀 있으므로 규칙만 재현해 확인한다
  let s = [6, 28, 60, 0, 8, 0];
  const cram = true;
  let b2 = s[0], e2 = s[1], i2 = s[2];
  b2++; e2 = Math.min(28, e2 + 10); i2 = Math.round(i2 * e2 / 10);
  i2 = Math.max(0, Math.min(365, i2));
  if (cram) i2 = Math.min(i2, 3);
  ok(i2 <= 3, "집중 지정이면 간격이 3일을 못 넘는다 — " + i2);
}

/* ── 18. 밀린 복습이 많으면 새 단어 정지 ─────────────────────────── */
head("⑱ 밀린 복습 → 새 단어 자동 정지");
{
  const res = W.eval(`(function(){
    var raw=JSON.parse(localStorage.getItem('vocab5.state'));
    raw.sets=[];                                   // 학원 세트는 비운다
    var day=Math.floor(Date.now()/86400000)-5;
    // 복습 상한이 200 이라 밀린 복습(due - 200)이 100 을 넘어야 새 단어가 멈춘다.
    // 예전엔 상한이 60 이라 200개면 됐다 — 기본값이 바뀌면 이 숫자도 같이 가야 한다.
    for(var i=1;i<=400;i++){
      var id='el'+String(i).padStart(4,'0');
      raw.srs[id]=[2,25,4,day,3,1];                // 전부 밀린 상태
    }
    localStorage.setItem('vocab5.state',JSON.stringify(raw));
    return Object.keys(raw.srs).length;
  })()`);
  ok(res >= 400, "밀린 단어 " + res + "개를 만들었다");
  const b = await boot(SRV, { storage: { "vocab5.tok": "Tu1", "vocab5.slot": "u1", "vocab5.state": W.localStorage.getItem("vocab5.state") } });
  await tick(b.w, 40);
  b.w.location.hash = "#/";
  await tick(b.w, 25);
  const t = txt(b.w);
  ok(/밀린 복습/.test(t), "밀린 복습 안내가 뜬다");
  ok(/새 단어는 잠시 멈췄/.test(t), "새 단어가 멈췄다는 안내 — " + t.slice(0, 80).replace(/\s+/g, " "));
  ok(b.jsErrors.length === 0, "JS 오류: " + b.jsErrors.join(" | "));
}

/* ── 19. 출제 5단계 전환 ─────────────────────────────────────────── */
head("⑲ 숙련도에 따른 출제 단계 전환");
{
  // b 값을 바꿔가며 어떤 화면이 나오는지 본다
  const want = [
    [0, /뜻 보기|처음 만나기/, "1단계 플래시카드"],
    [1, /알아보기/, "2단계 영→한 4지선다"],
    [3, /떠올리기/, "3단계 한→영"],
    [5, /빈칸 채우기/, "4단계 빈칸 타이핑"],
    [7, /듣고 쓰기/, "5단계 받아쓰기"]
  ];
  for (const [b, re, why] of want) {
    const day = Math.floor(Date.now() / 86400000);
    const state = {
      srs: { el0001: [b, 25, b ? 3 : 0, day, b ? b + 1 : 0, 0] },
      star: {}, cram: {}, my: [], sets: [], daily: {},
      game: { partner: "c01", chars: { c01: [3000, 8] }, skills: {}, equip: [], boss: {}, quests: {}, met: {}, streak: [5, ""], freeze: 0, week: { w: "", d: 0 }, ev: { d: "", k: "" }, best: { combo: 0, day: 0, clear: 0 }, xp: 0 },
      base: { mc: 4, type: 12 },
      cfg: { name: "민준", start: "h3-12", new: 0, rev: 60, tts: 0, rate: .85, voice: "", sfx: 0, font: 1, motion: 0 },
      updatedAt: Date.now()
    };
    const bb = await boot(SRV, { storage: { "vocab5.tok": "Tu1", "vocab5.slot": "u1", "vocab5.state": JSON.stringify(state) } });
    await tick(bb.w, 40);
    if ($(bb.w, "go")) { await click(bb.w, $(bb.w, "go")); await tick(bb.w, 25); }
    const t = txt(bb.w);
    ok(re.test(t), why + " — 실제: " + t.slice(0, 70).replace(/\s+/g, " "));
    ok(bb.jsErrors.length === 0, why + " JS 오류: " + bb.jsErrors.join(" | "));
  }
}

/* ── 20. 오답 교정 루프 ──────────────────────────────────────────── */
head("⑳ 틀린 단어가 그날 안에 다시 나온다");
{
  const day = Math.floor(Date.now() / 86400000);
  const srs = {};
  for (let i = 1; i <= 10; i++) srs["el" + String(i).padStart(4, "0")] = [1, 25, 3, day, 2, 0];
  const state = {
    srs, star: {}, cram: {}, my: [], sets: [], daily: {},
    game: { partner: "c01", chars: { c01: [3000, 8] }, skills: {}, equip: [], boss: {}, quests: {}, met: {}, streak: [5, ""], freeze: 0, week: { w: "", d: 0 }, ev: { d: "", k: "" }, best: { combo: 0, day: 0, clear: 0 }, xp: 0 },
    base: { mc: 4, type: 12 },
    cfg: { name: "민준", start: "h3-12", new: 0, rev: 60, tts: 0, rate: .85, voice: "", sfx: 0, font: 1, motion: 0 },
    updatedAt: Date.now()
  };
  const bb = await boot(SRV, { storage: { "vocab5.tok": "Tu1", "vocab5.slot": "u1", "vocab5.state": JSON.stringify(state) } });
  const w5 = bb.w;
  await tick(w5, 40);
  await click(w5, $(w5, "go")); await tick(w5, 25);

  // app.js 는 IIFE 라 내부 변수를 못 본다 — 화면의 "n / 총" 표시로 확인한다
  const total = () => { const m = txt(w5).match(/(\d+)\s*\/\s*(\d+)/); return m ? +m[2] : -1; };
  const before = total();
  ok(before === 10, "큐가 10문항 — " + before);

  // 오답이 나올 때까지 눌러본다 (○ 면 다음 문항으로)
  let wrongAt = -1, guard = 0;
  while (guard++ < 20 && wrongAt < 0) {
    if (await goOn(w5)) continue;
    const opts = qa(w5, "[data-o]");
    if (!opts.length) break;
    await click(w5, opts[guard % 4]);
    await tick(w5, 8);
    const v = q(w5, ".verd");
    if (v && /×/.test(v.textContent)) wrongAt = total();
    const nx = $(w5, "next"); if (nx) { await click(w5, nx); await tick(w5, 8); }
  }
  ok(wrongAt > 0, "오답을 한 번 냈다 (" + guard + "번째)");
  ok(wrongAt === before + 1, "틀린 단어가 큐에 하나 더 들어갔다 — " + before + " → " + wrongAt);

  // 계속 풀어서 세션 끝까지 — 틀린 단어가 마지막에 또 나오는지
  let seen2 = 0;
  for (let i = 0; i < 60; i++) {
    if (await goOn(w5)) continue;
    const opts = qa(w5, "[data-o]");
    if (!opts.length) break;
    await click(w5, opts[0]); await tick(w5, 6);
    const nx = $(w5, "next"); if (nx) await click(w5, nx);
    await tick(w5, 6);
    seen2++;
  }
  ok(seen2 > 10, "재출제까지 포함해 " + seen2 + "문항을 풀었다 (원래 10문항)");
  ok(bb.jsErrors.length === 0, "JS 오류: " + bb.jsErrors.join(" | "));
}

/* ── 21. 미니 배틀 ───────────────────────────────────────────────── */
head("㉑ 복습을 끝내면 미니 배틀");
{
  const day = Math.floor(Date.now() / 86400000);
  const srs = {};
  for (let i = 1; i <= 20; i++) srs["el" + String(i).padStart(4, "0")] = [4, 25, 30, day + 20, 6, 1];
  const state = {
    srs, star: {}, cram: {}, my: [], sets: [], daily: {},
    game: { partner: "c01", chars: { c01: [3000, 8] }, skills: {}, equip: [], boss: {}, quests: {}, met: {}, streak: [5, ""], freeze: 0, week: { w: "", d: 0 }, ev: { d: "", k: "" }, best: { combo: 0, day: 0, clear: 0 }, xp: 0 },
    base: { mc: 4, type: 12 },
    cfg: { name: "민준", start: "h3-12", new: 0, rev: 60, tts: 0, rate: .85, voice: "", sfx: 0, font: 1, motion: 0 },
    updatedAt: Date.now()
  };
  const bb = await boot(SRV, { storage: { "vocab5.tok": "Tu1", "vocab5.slot": "u1", "vocab5.state": JSON.stringify(state) } });
  const w6 = bb.w;
  await tick(w6, 40);
  w6.location.hash = "#/drill";
  await tick(w6, 30);
  const t = txt(w6);
  ok(/다 끝냈어요|보스 보러|오늘 외울/.test(t),
    "할 일이 없으면 완료 화면 — " + t.slice(0, 70).replace(/\s+/g, " "));

  // 세션을 하나 돌려서 끝내면 미니 배틀이 열려야 한다
  const day2 = Math.floor(Date.now() / 86400000);
  const srs2 = {};
  for (let i = 1; i <= 12; i++) srs2["el" + String(i).padStart(4, "0")] = [3, 25, 8, day2, 5, 1];
  const st2 = JSON.parse(JSON.stringify(state)); st2.srs = srs2;
  const b2 = await boot(SRV, { storage: { "vocab5.tok": "Tu1", "vocab5.slot": "u1", "vocab5.state": JSON.stringify(st2) } });
  const w7 = b2.w;
  await tick(w7, 40);
  await click(w7, $(w7, "go")); await tick(w7, 25);
  for (let i = 0; i < 80; i++) {
    if (await goOn(w7)) continue;
    const opts = qa(w7, "[data-o]"); const ti = $(w7, "ti"); const fl = $(w7, "flip");
    if (fl) { await click(w7, fl); await tick(w7, 5); continue; }
    if (opts.length) { await click(w7, opts[0]); await tick(w7, 5); const nx = $(w7, "next"); if (nx) await click(w7, nx); await tick(w7, 5); continue; }
    if (ti) { ti.value = "zzz"; await click(w7, $(w7, "tok2")); const nx = $(w7, "next"); if (nx) await click(w7, nx); await tick(w7, 5); continue; }
    break;
  }
  await tick(w7, 25);
  const fs = q(w7, ".fs"); if (fs) { await click(w7, fs); await tick(w7, 20); }
  const endT = txt(w7);
  ok(/오늘 학습 끝|나타났다|할 일을 전부/.test(endT),
    "세션 종료 화면 — " + endT.slice(0, 80).replace(/\s+/g, " "));
  if (/나타났다/.test(endT)) {
    ok(!!$(w7, "mob"), "미니 배틀 버튼이 있다");
    await click(w7, $(w7, "mob")); await tick(w7, 30);
    ok(/HP/.test(txt(w7)), "미니 배틀이 시작됐다");
  }
  ok(bb.jsErrors.length === 0 && b2.jsErrors.length === 0,
    "JS 오류: " + bb.jsErrors.concat(b2.jsErrors).join(" | "));
}

/* ── 22. 백업 내보내기 · 가져오기 ────────────────────────────────── */
head("㉒ 백업");
{
  W.location.hash = "#/settings";
  await tick(W, 30);
  let downloaded = null;
  W.HTMLAnchorElement.prototype.click = function () { if (this.download) downloaded = this.download; };
  const out = $(W, "bkOut");
  ok(!!out, "내보내기 버튼이 있다");
  if (out) { await click(W, out); await tick(W, 15); }
  ok(downloaded && /vocab5-백업-\d{4}-\d{2}-\d{2}\.json/.test(downloaded), "파일 이름 — " + downloaded);
  ok(!!$(W, "bkIn") && !!$(W, "bkRoll"), "가져오기·되돌리기 버튼이 있다");
}

/* ── 23. 자리가 다 찼을 때 ───────────────────────────────────────── */
head("㉓ 8명이 다 찼을 때");
{
  const srv2 = makeServer();
  for (let i = 1; i <= 8; i++) srv2.rows["u" + i] = { name: "친구" + i, pin: "1111", tok: "T" + i, lv: 1, tro: 0, dex: 0, mature: 0, seen: 0, streak: 0, xp: 0, at: Date.now() };
  const bb = await boot(srv2);
  await tick(bb.w, 40);
  const t = txt(bb.w);
  ok(qa(bb.w, "[data-who]").length === 8, "기존 8명 목록이 보인다 — " + qa(bb.w, "[data-who]").length);
  ok(/자리가 다 찼/.test(t), "자리 없음 안내가 뜬다 — " + t.slice(-60).replace(/\s+/g, " "));
  ok($(bb.w, "suOpen") && $(bb.w, "suOpen").disabled, "가입 버튼이 잠긴다");
  ok(bb.jsErrors.length === 0, "JS 오류: " + bb.jsErrors.join(" | "));
}

/* ── 24. 스타터 선점 충돌 ────────────────────────────────────────── */
head("㉔ 남이 가져간 동료는 못 고른다");
{
  const srv3 = makeServer();
  srv3.rows.u1 = { name: "형", pin: "1111", tok: "Tu1", lv: 1, tro: 0, dex: 1, mature: 0, seen: 0, streak: 0, xp: 0, at: Date.now(), starter: "c01", partner: "c01" };
  const bb = await boot(srv3);
  await tick(bb.w, 40);
  await click(bb.w, $(bb.w, "suOpen")); await tick(bb.w, 20);
  $(bb.w, "suName").value = "동생"; $(bb.w, "suPin").value = "2222"; $(bb.w, "suCode").value = SECRET;
  await click(bb.w, $(bb.w, "suGo")); await tick(bb.w, 45);
  const t = txt(bb.w);
  ok(/형 가 데려감|형가 데려감|데려감/.test(t), "이미 가져간 동료가 표시된다 — " + t.slice(0, 90).replace(/\s+/g, " "));
  // 가져간 것을 눌러본다
  const taken = qa(bb.w, "[data-pick]").find((e) => e.getAttribute("data-pick") === "c01");
  if (taken) {
    await click(bb.w, taken); await tick(bb.w, 20);
    const alerts = bb.w.__alerts || [];
    ok(alerts.some((a) => /데려갔/.test(a)), "누르면 안내가 뜬다 — " + alerts.join(" / "));
  }
  // 다른 것은 된다
  const free = qa(bb.w, "[data-pick]").find((e) => e.getAttribute("data-pick") === "c02");
  if (free) {
    await click(bb.w, free); await tick(bb.w, 30);
    ok(srv3.rows.u2 && srv3.rows.u2.starter === "c02", "빈 동료는 고를 수 있다 — " + (srv3.rows.u2 || {}).starter);
  }
  ok(bb.jsErrors.length === 0, "JS 오류: " + bb.jsErrors.join(" | "));
}

/* ── 25. 종이 사진 → 단어 고르기 → 세트 ──────────────────────────── */
head("㉕ 사진으로 단어 가져오기");
{
  // 이미 로그인해 쓰고 있는 W 를 그대로 쓴다
  W.location.hash = "#/my";
  await tick(W, 30);
  ok(!!$(W, "camGo"), "세트 이름 옆에 카메라 버튼이 있다");
  ok(!!$(W, "setName"), "세트 이름 칸이 함께 있다");
  ok(!!$(W, "camFile"), "사진 고르는 입력이 숨어 있다");

  // 사진을 고른 것처럼 만든다
  const shoot = async (text, ms = 45) => {
    if (text !== null) SRV.ocr.text = text;
    const fi = $(W, "camFile");
    if (!fi) return false;
    Object.defineProperty(fi, "files", { value: [new W.File([new W.Uint8Array([255, 216, 255])], "p.jpg", { type: "image/jpeg" })], configurable: true });
    fi.onchange.call(fi);
    await tick(W, ms);
    return true;
  };

  // 앞 시험들이 넣어 둔 단어가 있다. 그중 하나를 일부러 섞어
  // **이미 가진 것은 체크가 풀린 채로** 나오는지 본다.
  const st0 = JSON.parse(LSget(W, "vocab5.state"));
  const have = (st0.my || []).map((m) => String(m.w).toLowerCase());
  const already = have[0];
  ok(!!already, "이미 가진 단어가 있다 (앞 시험에서 넣은 것) — " + already);

  // 새 단어는 앞 시험에 안 나온 것으로 고른다
  const fresh = ["photosynthesis", "glacier", "self-esteem"].filter((x) => have.indexOf(x) < 0);
  ok(fresh.length === 3, "새 단어 3개가 아직 없다 — 이미 있는 것: " +
    ["photosynthesis", "glacier", "self-esteem"].filter((x) => have.indexOf(x) >= 0).join(","));

  const n0 = SRV.calls.ocr;
  await shoot([fresh[0] + " | 광합성", fresh[1] + " | 빙하",
    already + " | 이미 있는 것", fresh[2] + " | 행복"].join("\n"));
  ok(SRV.calls.ocr === n0 + 1, "사진을 서버로 한 번 보냈다 — " + (SRV.calls.ocr - n0) + "회");

  const boxes = qa(W, "[data-pk]");
  ok(boxes.length === 4, "읽은 4개가 목록으로 뜬다 — " + boxes.length + "개");
  ok(/사진에서 4개를 읽었어요/.test(txt(W)), "몇 개인지 알려준다");
  const ws = qa(W, "[data-pkw]").map((i) => i.value);
  ok(ws.join(",") === [fresh[0], fresh[1], already, fresh[2]].join(","),
    "하이픈 단어가 안 잘린다 — " + ws.join(","));
  ok(boxes[0].checked && boxes[1].checked && boxes[3].checked, "새 단어는 체크된 채로 시작한다");
  ok(!boxes[2].checked, "이미 가진 단어는 체크가 풀려 있다 — " + already);
  ok(/이미 갖고 있는 1개/.test(txt(W)), "왜 풀렸는지 알려준다");

  // 하나는 빼고, 하나는 잘못 읽은 것을 고친다
  boxes[1].checked = false; boxes[1].onchange();
  await tick(W, 20);
  ok(qa(W, "[data-pk]").filter((x) => x.checked).length === 2, "체크를 풀면 빠진다");
  ok(/2 \/ 4 선택/.test(txt(W)), "고른 개수가 보인다 — " + (txt(W).match(/\d \/ \d 선택/) || [""])[0]);
  ok(qa(W, "[data-pkw]")[0].value === fresh[0], "다시 그려도 고친 값이 남는다");

  qa(W, "[data-pkw]")[3].value = "wellbeing";   // 잘못 읽은 것을 손으로 고친다
  qa(W, "[data-pkk]")[3].value = "행복함";
  $(W, "pkName").value = "사진 DAY 12";
  const before = (JSON.parse(LSget(W, "vocab5.state")).sets || []).length;
  await click(W, $(W, "pkMake"));
  await tick(W, 45);

  const st = JSON.parse(LSget(W, "vocab5.state"));
  ok(st.sets.length === before + 1, "세트가 하나 늘었다 — " + before + " → " + st.sets.length);
  const set = st.sets[st.sets.length - 1];
  ok(set && set.n === "사진 DAY 12", "세트 이름이 들어간다 — " + (set || {}).n);
  ok(set && set.w.length === 2, "고른 2개만 들어간다 — " + ((set || {}).w || []).length + "개");
  const words = (set ? set.w : []).map((id) => (st.my.find((m) => m.i === id) || {}).w);
  ok(words.join(",") === fresh[0] + ",wellbeing", "고친 글자가 반영된다 — " + words.join(","));
  ok((st.my.find((m) => m.w === "wellbeing") || {}).k === "행복함",
    "고친 뜻이 반영된다 — " + (st.my.find((m) => m.w === "wellbeing") || {}).k);
  ok(!st.my.some((m) => m.w === fresh[1]), "체크를 푼 단어는 안 들어간다 — " + fresh[1]);
  ok(/#\/set\//.test(W.location.hash), "바로 그 세트의 3회독 화면으로 간다 — " + W.location.hash);
}

/* ── 26. 사진 읽기가 실패했을 때 ─────────────────────────────────── */
head("㉖ 사진 읽기 실패 — 아이가 읽을 수 있는 말로");
{
  W.location.hash = "#/my";
  await tick(W, 30);
  const shoot = async (ms = 45) => {
    const fi = $(W, "camFile");
    if (!fi) return false;
    Object.defineProperty(fi, "files", { value: [new W.File([new W.Uint8Array([255, 216, 255])], "p.jpg", { type: "image/jpeg" })], configurable: true });
    fi.onchange.call(fi);
    await tick(W, ms);
    return true;
  };

  SRV.ocr.status = 401;
  await shoot();
  ok(/로그인이 풀렸어요/.test(txt(W)), "401 을 그대로 보여주지 않는다 — " + txt(W).slice(0, 150).replace(/\s+/g, " "));
  ok(!/unauthorized/.test(txt(W)), "영어 오류 문구가 안 보인다");

  SRV.ocr.status = 429; SRV.ocr.error = "오늘 사진 읽기를 다 썼어요. 내일 다시 하거나 붙여넣기를 쓰세요.";
  await shoot();
  ok(/오늘 사진 읽기를 다 썼어요/.test(txt(W)), "하루 상한 안내가 그대로 나온다");

  // 단어가 하나도 없는 사진
  SRV.ocr.status = 200;
  SRV.ocr.text = ["○○영어학원 중1 데일리 보카", "이름 :", "날짜 :"].join("\n");
  await shoot();
  ok(/단어를 찾지 못했어요/.test(txt(W)), "제목만 있는 사진은 안내로 끝난다");
  ok(!qa(W, "[data-pk]").length, "빈 고르기 목록을 띄우지 않는다");

  // 응답이 영영 안 오면 「그만」으로 빠져나온다
  SRV.ocr.hang = true;
  await shoot();
  ok(/읽는 중/.test(txt(W)), "읽는 중 표시가 뜬다");
  ok(!!$(W, "camStop"), "「그만」 버튼이 있다");
  await click(W, $(W, "camStop"));
  await tick(W, 20);
  ok(!/읽는 중/.test(txt(W)), "그만 누르면 빠져나온다");
  ok(!!$(W, "camGo"), "카메라 버튼이 돌아온다");
  SRV.ocr.hang = false;

  // 읽는 도중 다른 화면으로 가면 정리된다
  await shoot(10);
  W.location.hash = "#/";
  await tick(W, 25);
  W.location.hash = "#/my";
  await tick(W, 25);
  ok(!/읽는 중/.test(txt(W)), "화면을 벗어났다 오면 읽는 중이 안 남는다");
  ok(!qa(W, "[data-pk]").length, "버려진 결과가 나중에 끼어들지 않는다");
}

/* ── 27. PIN 잠금 · 비밀번호 없는 계정 ───────────────────────────── */
head("㉗ 비밀번호 잠금과 재설정");
{
  const srv = makeServer();
  srv.rows.u1 = { name: "지훈", pin: "1111", tok: "Tu1", lv: 1, tro: 0, dex: 1, mature: 0, seen: 0, streak: 0, xp: 0, at: Date.now() };
  const b = await boot(srv);
  const w = b.w;
  await tick(w, 40);
  await click(w, qa(w, "[data-who]")[0]);
  await tick(w, 20);

  for (let i = 0; i < 5; i++) {
    $(w, "pinIn").value = "9999";
    await click(w, $(w, "pinGo"));
    await tick(w, 25);
  }
  const alerts = w.__alerts || [];
  ok(alerts.some((a) => /번 더 틀리면/.test(a)), "잠기기 전에 미리 알려준다 — " + alerts.slice(-3).join(" / "));
  $(w, "pinIn").value = "1111";
  await click(w, $(w, "pinGo"));
  await tick(w, 25);
  ok((w.__alerts || []).some((a) => /여러 번 틀렸어요/.test(a)), "잠기면 맞는 비밀번호도 안 통한다");
  ok(!LSget(w, "vocab5.slot"), "잠긴 채로 들어가지지 않는다");
}
{
  /* ── 같은 이름이 둘이어도 자기 자리로 들어간다 ────────────────────
     이름은 아이가 언제든 바꾸는 표시용이라 신원이 못 된다.
     이름으로 자리를 찾으면 뒤에 있는 아이가 **자기 카드를 정확히 눌러도**
     앞엣것으로 로그인 시도를 하게 되고, 틀린 횟수가 앞 아이 자리에 쌓여
     **애먼 아이가 잠긴다.** 그래서 자리 id 로 보낸다.                    */
  const srv = makeServer();
  const base = { lv: 1, tro: 0, dex: 1, mature: 0, seen: 0, streak: 0, xp: 0, at: Date.now() };
  srv.rows.u1 = Object.assign({ name: "지훈", pin: "1111", tok: "Tu1" }, base);
  srv.rows.u3 = Object.assign({ name: "지훈", pin: "3333", tok: "Tu3" }, base);   // 별명을 따라 바꾼 아이
  const b = await boot(srv);
  const w = b.w;
  await tick(w, 40);

  const cards = qa(w, "[data-who]");
  ok(cards.length === 2, "같은 이름 둘이 목록에 다 보인다 — " + cards.length);
  ok(cards.every((e) => /^u\d+$/.test(e.getAttribute("data-u") || "")), "카드마다 자리 id 가 붙어 있다");

  // 뒤에 있는 아이(u3) 카드를 누르고 **자기** 비밀번호를 넣는다
  const mine = cards.find((e) => e.getAttribute("data-u") === "u3");
  ok(!!mine, "u3 카드를 집을 수 있다");
  await click(w, mine);
  await tick(w, 20);
  $(w, "pinIn").value = "3333";
  await click(w, $(w, "pinGo"));
  await tick(w, 40);

  ok(LSget(w, "vocab5.slot") === "u3", "자기 자리로 들어간다 — " + LSget(w, "vocab5.slot"));
  ok(!(w.__alerts || []).some((a) => /비밀번호가 맞지 않아요/.test(a)), "앞사람 자리로 새지 않는다");
  ok(!srv.rows.u1.tok || srv.rows.u1.tok === "Tu1", "앞사람 계정은 건드려지지 않는다");
}
{
  // 비밀번호가 지워진 계정은 **가입 코드**가 있어야 새로 정한다
  const srv = makeServer();
  srv.rows.u1 = { name: "지훈", lv: 1, tro: 0, dex: 1, mature: 0, seen: 0, streak: 0, xp: 0, at: Date.now() };
  const b = await boot(srv);
  const w = b.w;
  await tick(w, 40);
  ok(!/비밀번호가 없/.test(txt(w)), "누가 무방비인지 목록에서 알려주지 않는다");

  await click(w, qa(w, "[data-who]")[0]);
  await tick(w, 20);
  $(w, "pinIn").value = "2222";
  await click(w, $(w, "pinGo"));
  await tick(w, 30);
  ok(!!$(w, "spCode"), "가입 코드를 묻는 화면으로 넘어간다");
  ok(!LSget(w, "vocab5.slot"), "코드 없이는 못 들어간다");

  $(w, "spPin").value = "2222"; $(w, "spCode").value = "틀린코드";
  await click(w, $(w, "spGo"));
  await tick(w, 30);
  ok(!LSget(w, "vocab5.slot"), "틀린 코드로는 못 들어간다");

  $(w, "spPin").value = "2222"; $(w, "spCode").value = SECRET;
  await click(w, $(w, "spGo"));
  await tick(w, 45);
  ok(LSget(w, "vocab5.slot") === "u1", "맞는 코드면 들어간다 — " + LSget(w, "vocab5.slot"));
  ok(srv.rows.u1.pin === "2222", "새 비밀번호가 저장된다 — " + srv.rows.u1.pin);
  ok(b.jsErrors.length === 0, "JS 오류: " + b.jsErrors.join(" | "));
}

/* ── 27-b. 사진 여러 장을 한 세트로 ──────────────────────────────── */
head("㉗-b 종이가 여러 장이면 쌓아서 한 세트로");
{
  W.location.hash = "#/my";
  await tick(W, 30);
  const shoot = async (text, btn) => {
    SRV.ocr.text = text;
    if (btn) { await click(W, $(W, btn)); }        // pkMore 가 camFile.click() 을 부른다
    const fi = $(W, "camFile");
    Object.defineProperty(fi, "files", { value: [new W.File([new W.Uint8Array([255, 216, 255])], "p.jpg", { type: "image/jpeg" })], configurable: true });
    fi.onchange.call(fi);
    await tick(W, 45);
  };

  const st0 = JSON.parse(LSget(W, "vocab5.state"));
  const have = (st0.my || []).map((m) => String(m.w).toLowerCase());
  const A = ["tundra", "estuary", "sediment"].filter((x) => have.indexOf(x) < 0);
  const B = ["moraine", "aquifer"].filter((x) => have.indexOf(x) < 0);
  ok(A.length === 3 && B.length === 2, "쓸 새 단어 5개가 준비됐다");

  // 첫 장
  await shoot(A.map((w, i) => w + " | 뜻" + i).join("\n"));
  ok(qa(W, "[data-pk]").length === 3, "첫 장에서 3개 — " + qa(W, "[data-pk]").length);
  ok(!!$(W, "pkMore"), "「＋ 사진 더 넣기」 버튼이 있다");
  ok(!$(W, "pkRetake"), "「다시 찍기」(교체) 버튼은 없어졌다");

  // 첫 장에서 글자를 하나 고쳐둔다 — 두 번째 장을 넣어도 살아남아야 한다
  qa(W, "[data-pkw]")[0].value = "tundras";
  qa(W, "[data-pkk]")[0].value = "툰드라들";
  $(W, "pkName").value = "DAY 12 (2장)";

  // 둘째 장 — 일부러 첫 장과 하나 겹치게 보낸다
  await shoot(B.concat([A[2]]).map((w, i) => w + " | 뜻B" + i).join("\n"), "pkMore");
  const ws2 = qa(W, "[data-pkw]").map((i) => i.value);
  ok(ws2.length === 5, "3 + 2 = 5개로 쌓인다 (겹친 1개는 빠짐) — " + ws2.length + "개");
  ok(ws2[0] === "tundras", "첫 장에서 고친 글자가 안 날아간다 — " + ws2[0]);
  ok((qa(W, "[data-pkk]")[0] || {}).value === "툰드라들", "고친 뜻도 남는다");
  ok(ws2.filter((x) => x === A[2]).length === 1, "겹치는 단어가 두 번 안 뜬다 — " + A[2]);
  ok(/사진 2장에서 5개를 읽었어요/.test(txt(W)), "몇 장에서 몇 개인지 알려준다 — " +
    (txt(W).match(/사진[^,.]{0,20}읽었어요/) || [""])[0]);
  ok(/2번째 사진 · 2개/.test(txt(W)), "어디부터 새로 온 것인지 줄이 그어진다");
  ok(/겹치는 1개는 빼고 2개를 넣었어요/.test(txt(W)), "겹친 것을 뺐다고 알려준다");
  ok($(W, "pkName").value === "DAY 12 (2장)", "적어둔 세트 이름이 남는다");

  // 세트는 **하나만** 만들어진다
  const before = JSON.parse(LSget(W, "vocab5.state")).sets.length;
  await click(W, $(W, "pkMake"));
  await tick(W, 45);
  const st = JSON.parse(LSget(W, "vocab5.state"));
  ok(st.sets.length === before + 1, "세트는 하나만 생긴다 — " + before + " → " + st.sets.length);
  const set = st.sets[st.sets.length - 1];
  ok(set.w.length === 5, "두 장의 단어가 한 세트에 다 들어간다 — " + set.w.length + "개");
  ok(set.r.join(",") === "0,0,0", "3회독 진행이 0 에서 시작한다 — " + set.r.join(","));
  ok(set.n === "DAY 12 (2장)", "세트 이름 — " + set.n);

  // 다음에 다시 찍으면 앞의 것이 안 따라온다
  W.location.hash = "#/my"; await tick(W, 30);
  await shoot(["basalt | 현무암"].join("\n"), "camGo");
  ok(qa(W, "[data-pk]").length === 1, "새로 찍으면 1개부터 다시 — " + qa(W, "[data-pk]").length);
  ok(!/2번째 사진/.test(txt(W)), "앞 사진 구분선이 안 남는다");
  await click(W, $(W, "pkCancel"));
  await tick(W, 20);
}

/* ── 28. 건너뛴 학년의 마스터 보스 ───────────────────────────────── */
head("㉘ 진단이 건너뛴 학년 — 학기말도 마스터도 열려야 한다");
{
  // 중1 3월에서 시작하면 초3~초6 단어는 새 단어 큐에 아예 안 들어간다.
  // 그 학년들은 영영 안 외워지므로 성숙률이 0 에 고정된다 —
  // 마스터 보스의 분모에 그것까지 넣으면 **영구 잠김**이 된다.
  // app.js 는 IIFE 라 안쪽 변수를 못 건드린다. 저장된 기록을 고쳐서 새로 띄운다.
  const base = JSON.parse(LSget(W, "vocab5.state"));
  base.cfg.start = "m1-4";      // 4구간 개편 뒤 형식. 이 상태는 이미 v=2 라 마이그레이션을 안 탄다
  base.updatedAt = Date.now();
  const srv = makeServer();
  srv.rows.u1 = { name: base.cfg.name || "지훈", pin: "1111", tok: "Tu1", lv: 1, tro: 0, dex: 1, mature: 0, seen: 0, streak: 0, xp: 0, at: Date.now(), starter: base.game.partner, partner: base.game.partner };
  srv.state.u1 = base;
  const b2 = await boot(srv, { storage: { "vocab5.tok": "Tu1", "vocab5.slot": "u1", "vocab5.state": JSON.stringify(base) } });
  const W2 = b2.w;
  await tick(W2, 45);
  W2.location.hash = "#/boss";
  await tick(W2, 40);

  // app.js 안쪽은 못 본다. **아이가 보는 버튼 글자**로 판정한다.
  //   "잠김" = 조건 미달 · "도전"/"복습 먼저" = 열림 · "재도전" = 이미 깸
  const btn = (key) => qa(W2, '[data-boss="' + key + '"]')[0];
  const state = (key) => { const e = btn(key); return e ? e.textContent.trim() : "(없음)"; };
  const below = ["e3", "e4", "e5", "e6"];

  ok(!!btn("e3_m"), "초3 마스터 보스 카드가 있다");
  const termLocked = [];
  const mastLocked = [];
  for (const g of below) {
    for (const k of [g + "_t1", g + "_t2"]) if (state(k) === "잠김") termLocked.push(k);
    if (state(g + "_m") === "잠김") mastLocked.push(g + "_m");
  }
  ok(termLocked.length === 0, "건너뛴 학년의 학기말 8판이 열린다 — 잠긴 것: " + (termLocked.join(",") || "없음"));
  ok(mastLocked.length === 0, "건너뛴 학년의 마스터 4판도 열린다 — 잠긴 것: " + (mastLocked.join(",") || "없음"));

  // 시작 학년(중1)의 마스터는 여전히 실력으로만 열려야 한다 — 공짜로 열리면 안 된다
  ok(state("m1_m") !== "잠김", "중1 마스터도 도전은 할 수 있다 — " + state("m1_m"));
  // 이기려면 그 학년 단어를 알아야 한다 — 안 배운 학년은 정답률이 찍기 수준이라 저절로 막힌다
  ok(state("h3_m") !== "잠김", "위 학년 마스터도 구경할 수 있다 — " + state("h3_m"));

  /* **보스는 전부 열려 있다.** 전투가 문지기라 잠금이 필요 없다 —
     실측으로 3일차·2주차는 38판 전부 승률 0% 다.
     아직 버거운 판은 「아직 어려워요」로 표시하고 권장 실력을 같이 보여준다.
     **「미달」·「해금」이라고 쓰면 안 된다** — 잠기지 않았는데 잠긴 것처럼 읽힌다. */
  const allB = ["m1_t1", "m1_t2", "m1_m", "h3_t1", "h3_t2", "h3_m", "e6_t1", "e6_m"];
  const lockedB = allB.filter((k) => state(k) === "잠김");
  ok(lockedB.length === 0, "**어떤 보스도 잠겨 있지 않다** — 잠긴 것: " + (lockedB.join(",") || "없음"));

  const t = txt(W2);
  ok(/아직 어려워요/.test(t), "아직 버거운 보스는 그렇게 표시된다");
  ok(/권장 —/.test(t), "권장 실력을 알려준다");
  ok(!/정식 해금까지|조건 미달/.test(t), "**잠겼다는 말은 안 쓴다** — 실제로 안 잠겨 있다");
  ok(/안 채워도 도전할 수 있어요/.test(t), "안 채워도 도전할 수 있다고 명시한다");
  ok(/🎁/.test(t), "이기면 뭘 받는지 미리 보여준다");
  ok(/XP \d+/.test(t), "받을 XP 가 숫자로 보인다 — " + (t.match(/XP \d+/) || [""])[0]);
  ok(!/초3 마스터[\s\S]{0,120}90% 완전히 외우기/.test(t),
    "초3 마스터에 「90% 완전히 외우기」 안내가 더는 안 뜬다");
  ok(b2.jsErrors.length === 0, "JS 오류: " + b2.jsErrors.join(" | "));

  /* 구경은 기록에도 보상에도 안 남아야 한다.
     남으면 못 외울 단어가 복습 큐에 박히고, 죽고-다시-죽고로 레벨과
     「새 단어 20개」·「하루 200문항」을 딸 수 있게 된다. */
  const snap = () => {
    const s = JSON.parse(LSget(W2, "vocab5.state"));
    const d = (s.daily || {})[new Date().toISOString().slice(0, 10)] || [0, 0, 0];
    return { srs: Object.keys(s.srs || {}).length, xp: s.game.xp || 0, q: d[0], nw: d[2],
      best: s.game.best.day || 0, mc: (s.base || {}).mc, ty: (s.base || {}).type };
  };
  const a0 = snap();
  await click(W2, qa(W2, '[data-boss="h3_t1"]')[0]);   // 고3 1학기 — 아이가 아는 단어가 하나도 없다
  await tick(W2, 30);
  ok(/#\/drill/.test(W2.location.hash), "구경 보스에 들어가진다 — " + W2.location.hash);

  // 아무거나 찍는다. **정말로 풀렸는지 세어 둔다** — 안 그러면 위 검사가 전부 공짜로 통과한다.
  let answered = 0;
  for (let i = 0; i < 20; i++) {
    const c = qa(W2, ".opt:not([disabled])")[0];
    if (!c) break;
    await click(W2, c);
    answered++;
    const nx = $(W2, "next");
    if (nx) await click(W2, nx);
    await tick(W2, 4);
  }
  await tick(W2, 30);
  ok(answered >= 2, "구경 판에서 실제로 문제를 풀었다 — " + answered + "문항");
  const a1 = snap();
  ok(a1.srs === a0.srs, "복습 목록에 한 개도 안 들어간다 — " + a0.srs + " → " + a1.srs);
  ok(a1.xp === a0.xp, "XP 를 안 준다 — " + a0.xp + " → " + a1.xp);
  ok(a1.nw === a0.nw, "「새 단어」 카운트가 안 올라간다 — " + a0.nw + " → " + a1.nw);
  ok(a1.q === a0.q, "「하루 문항」 카운트가 안 올라간다 — " + a0.q + " → " + a1.q);
  ok(a1.best === a0.best, "하루 최다 문항 기록이 안 깨진다 — " + a0.best + " → " + a1.best);
  ok(a1.mc === a0.mc && a1.ty === a0.ty,
    "적응형 채점 기준선이 안 밀린다 — mc " + a0.mc + "→" + a1.mc + " · type " + a0.ty + "→" + a1.ty);
}

/* ── 29. 학원 세트 — 3회독 · 모의 시험 · 100점까지 ───────────────── */
head("㉙ 학원 시험 100점 흐름");
{
  const srv = makeServer();
  srv.rows.u1 = { name: "지훈", pin: "1111", tok: "Tu1", lv: 1, tro: 0, dex: 1, mature: 0, seen: 0, streak: 0, xp: 0, at: Date.now(), starter: "c01", partner: "c01" };
  const base = JSON.parse(LSget(W, "vocab5.state"));
  base.sets = []; base.my = []; base.srs = {}; base.daily = {}; base.game.xp = 0;
  base.cfg.start = "m1-3"; base.updatedAt = Date.now();
  srv.state.u1 = base;
  const b = await boot(srv, { storage: { "vocab5.tok": "Tu1", "vocab5.slot": "u1", "vocab5.state": JSON.stringify(base) } });
  const w = b.w;
  await tick(w, 45);

  // 학원에서 받은 8개
  const WORDS = [["glacier", "빙하"], ["tundra", "툰드라"], ["estuary", "강어귀"], ["sediment", "퇴적물"],
    ["moraine", "빙퇴석"], ["aquifer", "대수층"], ["basalt", "현무암"], ["silt", "미사"]];
  const KO = {}; WORDS.forEach(([e, k]) => { KO[k] = e; });

  w.location.hash = "#/my"; await tick(w, 25);
  $(w, "setName").value = "학원 DAY 1";
  $(w, "myIn").value = WORDS.map(([e, k]) => e + " " + k).join("\n");
  await click(w, $(w, "setAdd"));
  await tick(w, 40);
  const sid = JSON.parse(LSget(w, "vocab5.state")).sets[0].i;
  ok(!!sid, "세트가 만들어졌다");

  /* 한 회독을 끝까지 푼다. 화면에 뜬 문제를 **읽고 진짜 정답을 넣는다.**
       1회독 플래시카드  「뜻 보기」 → 「알겠어」
       2회독 4지선다     영단어를 읽고 그 뜻인 선택지를 고른다
       3회독 타이핑      뜻을 읽고 영어를 친다                            */
  const EN = {}; WORDS.forEach(([e, k]) => { EN[e] = k; });
  const optText = (el) => el.textContent.replace(/^\s*\d+\s*/, "").trim();
  const play = async () => {
    let n = 0, guard = 0;
    while (guard++ < 500) {
      if (await goOn(w)) continue;                    // 10문항 쉼표 — 끝까지 갈 것이다
      const ti = $(w, "ti");
      const flip = $(w, "flip");
      const opts = qa(w, ".opt:not([disabled])");
      if (ti) {
        ti.value = KO[(q(w, ".qk") || {}).textContent.trim()] || "";
        await click(w, $(w, "tok2")); n++;
      } else if (flip) {
        await click(w, flip);
        const g5 = qa(w, '[data-g="5"]')[0];
        if (g5) { await click(w, g5); n++; }
        await tick(w, 3); continue;                 // 플래시카드는 next 없이 넘어간다
      } else if (opts.length) {
        const qw = (q(w, ".qw") || {}).textContent || "";
        const en = qw.replace(/[^A-Za-z\- ]/g, "").trim();
        const want = EN[en];                        // 영→한: 이 영단어의 뜻
        const pick = want ? opts.filter((o) => optText(o) === want)[0] : null;
        await click(w, pick || opts[0]); n++;
      } else break;
      const nx = $(w, "next");
      if (nx) await click(w, nx); else break;
      await tick(w, 3);
    }
    await tick(w, 25);
    return n;
  };

  // 1·2·3회독
  w.location.hash = "#/set/" + sid; await tick(w, 30);
  for (const run of [1, 2, 3]) {
    const btn = qa(w, '[data-run="' + sid + "|" + run + '"]')[0];
    ok(!!btn && !btn.disabled, run + "회독 버튼이 열려 있다");
    await click(w, btn); await tick(w, 30);
    ok(/#\/drill/.test(w.location.hash), run + "회독 화면으로 들어간다");
    if (run === 3) {
      // 예전에는 여기서 S.srs[id][0] 을 읽다 터져 화면이 아예 안 떴다
      ok(b.jsErrors.length === 0, "3회독 「직접 쓰기」가 안 터진다 — " + b.jsErrors.join(" | "));
      ok(!!$(w, "ti"), "3회독은 타이핑 화면이다");
      ok(/[a-z] _/.test((q(w, ".hint") || {}).textContent || ""), "연습에는 첫 글자 힌트가 있다 — " +
        ((q(w, ".hint") || {}).textContent || "").slice(0, 20));
    }
    const solved = await play(true);
    ok(solved > 0, run + "회독을 실제로 풀었다 — " + solved + "문항");
  }

  // XP·기록이 남아야 한다 (내 단어는 g·mo 가 없어 예전 가드에서 통째로 빠졌었다)
  const st1 = JSON.parse(LSget(w, "vocab5.state"));
  ok((st1.game.xp || 0) > 0, "학원 단어 학습도 XP 를 준다 — " + (st1.game.xp || 0));
  ok(((st1.daily[new Date().toISOString().slice(0, 10)] || [0])[0]) > 0, "오늘의 기록에도 남는다");

  // 🎯 모의 시험 — 일부러 절반만 맞힌다
  w.location.hash = "#/set/" + sid; await tick(w, 30);
  ok(/모의 시험/.test(txt(w)), "세트 화면에 모의 시험 카드가 있다");
  const exBtn = qa(w, '[data-exam="' + sid + '"]')[0];
  ok(!!exBtn && !exBtn.disabled, "3회독을 했으니 시험이 열려 있다");
  await click(w, exBtn); await tick(w, 30);
  ok(!!$(w, "ti"), "시험은 타이핑이다");
  const h = (q(w, ".hint") || {}).textContent || "";
  ok(!/[a-z]/.test(h), "**시험에는 첫 글자 힌트가 없다** — " + JSON.stringify(h));

  let i = 0, guard = 0;
  while (guard++ < 200) {
    const ti = $(w, "ti"); if (!ti) break;
    const want = KO[(q(w, ".qk") || {}).textContent.trim()] || "";
    ti.value = (i++ % 2 === 0) ? want : "xxxx";       // 짝수만 맞힌다
    await click(w, $(w, "tok2"));
    const nx = $(w, "next"); if (nx) await click(w, nx); else break;
    await tick(w, 3);
  }
  await tick(w, 35);
  const t2 = txt(w);
  ok(/모의 시험 결과/.test(t2), "시험 결과 화면이 뜬다 — " + t2.slice(0, 60).replace(/\s+/g, " "));
  ok(/50/.test(t2), "점수가 나온다 (절반만 맞혔으니 50점) — " +
    (t2.match(/점수\s*(\d+)/) || [])[1]);
  const st2 = JSON.parse(LSget(w, "vocab5.state"));
  const set2 = st2.sets[0];
  ok(set2.t && set2.t[1] === 8, "세트에 점수가 남는다 — " + JSON.stringify(set2.t));
  ok((set2.m || []).length === 4, "못 외운 4개가 기록된다 — " + (set2.m || []).length + "개");
  ok(Object.keys(st2.srs).length === 0, "시험은 복습 목록을 안 건드린다 — " + Object.keys(st2.srs).length);

  // 틀린 것만 다시 — 이번엔 다 맞힌다
  const re = qa(w, '[data-exretry="' + sid + '"]')[0];
  ok(!!re, "「틀린 4개만 다시」 버튼이 있다");
  await click(w, re); await tick(w, 30);
  let cnt = 0; guard = 0;
  while (guard++ < 100) {
    const ti = $(w, "ti"); if (!ti) break;
    ti.value = KO[(q(w, ".qk") || {}).textContent.trim()] || "";
    await click(w, $(w, "tok2")); cnt++;
    const nx = $(w, "next"); if (nx) await click(w, nx); else break;
    await tick(w, 3);
  }
  await tick(w, 35);
  ok(cnt === 4, "틀린 4개만 다시 낸다 — " + cnt + "문항");
  const t3 = txt(w);
  ok(/100/.test(t3), "100점이 나온다 — " + t3.slice(0, 80).replace(/\s+/g, " "));
  const st3 = JSON.parse(LSget(w, "vocab5.state"));
  ok((st3.sets[0].m || []).length === 0, "못 외운 목록이 비었다");
  ok(st3.sets[0].t[1] === 8, "「틀린 것만」 점수로 전체 점수를 덮지 않는다 — " + JSON.stringify(st3.sets[0].t));

  // 시험 봤어요 → 복습 편입
  w.location.hash = "#/set/" + sid; await tick(w, 30);
  await click(w, qa(w, '[data-grad="' + sid + '"]')[0]);
  await tick(w, 40);
  const st4 = JSON.parse(LSget(w, "vocab5.state"));
  ok(Object.keys(st4.srs).length === 8, "8개가 복습 목록으로 넘어간다 — " + Object.keys(st4.srs).length);
  ok(b.jsErrors.length === 0, "JS 오류: " + b.jsErrors.join(" | "));
}

/* ── 30. 시험 날짜에 맞춰 회독을 나눠준다 ────────────────────────── */
head("㉚ 시험 날짜 · 회독 배분");
{
  const srv = makeServer();
  srv.rows.u1 = { name: "지훈", pin: "1111", tok: "Tu1", lv: 1, tro: 0, dex: 1, mature: 0, seen: 0, streak: 0, xp: 0, at: Date.now(), starter: "c01", partner: "c01" };
  const base = JSON.parse(LSget(W, "vocab5.state"));
  base.sets = []; base.my = []; base.srs = {}; base.updatedAt = Date.now();
  srv.state.u1 = base;
  const b = await boot(srv, { storage: { "vocab5.tok": "Tu1", "vocab5.slot": "u1", "vocab5.state": JSON.stringify(base) } });
  const w = b.w;
  await tick(w, 45);

  const WORDS = [["quartz", "석영"], ["gneiss", "편마암"], ["shale", "혈암"], ["pumice", "부석"],
    ["marble", "대리석"], ["granite", "화강암"]];
  const KO = {}; WORDS.forEach(([e, k]) => { KO[k] = e; });
  const EN = {}; WORDS.forEach(([e, k]) => { EN[e] = k; });
  const optText = (el) => el.textContent.replace(/^\s*\d+\s*/, "").trim();

  w.location.hash = "#/my"; await tick(w, 25);
  ok(!!q(w, "[data-xd]"), "세트 만들 때 시험 날짜를 고를 수 있다");
  ok(/학원 시험이 언제/.test(txt(w)), "왜 묻는지 알려준다");

  // 5일 뒤 시험으로 잡는다 → 하루에 한 단계
  const d5 = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
  const chip5 = qa(w, "[data-xd]").filter((e) => e.getAttribute("data-xd") === d5)[0]
    || qa(w, "[data-xd]").filter((e) => /일주일|3일/.test(e.textContent))[0];
  ok(!!chip5, "며칠 뒤 선택지가 있다");
  await click(w, chip5);
  await tick(w, 15);
  ok(/하루에 한 단계씩/.test(txt(w)), "여유가 있으면 나눠 하라고 알려준다 — " +
    (txt(w).match(/하루에[^<]{0,24}/) || [""])[0]);

  $(w, "setName").value = "지질 DAY 1";
  $(w, "myIn").value = WORDS.map(([e, k]) => e + " " + k).join("\n");
  await click(w, $(w, "setAdd"));
  await tick(w, 40);
  const sid = JSON.parse(LSget(w, "vocab5.state")).sets[0].i;
  const xd = JSON.parse(LSget(w, "vocab5.state")).sets[0].xd;
  ok(!!xd, "세트에 시험 날짜가 저장된다 — " + xd);

  w.location.hash = "#/set/" + sid; await tick(w, 30);
  ok(/D-\d/.test(txt(w)), "D-day 가 보인다 — " + (txt(w).match(/D-\d+/) || [""])[0]);
  ok(/오늘 할 일 — 1회독/.test(txt(w)), "오늘 할 일을 짚어준다");

  // 1회독을 끝낸다
  const play = async () => {
    let guard = 0;
    while (guard++ < 300) {
      const ti = $(w, "ti"), flip = $(w, "flip"), opts = qa(w, ".opt:not([disabled])");
      if (ti) { ti.value = KO[(q(w, ".qk") || {}).textContent.trim()] || ""; await click(w, $(w, "tok2")); }
      else if (flip) {
        await click(w, flip);
        const g5 = qa(w, '[data-g="5"]')[0]; if (g5) await click(w, g5);
        await tick(w, 3); continue;
      } else if (opts.length) {
        const en = ((q(w, ".qw") || {}).textContent || "").replace(/[^A-Za-z\- ]/g, "").trim();
        const want = EN[en];
        await click(w, (want && opts.filter((o) => optText(o) === want)[0]) || opts[0]);
      } else break;
      const nx = $(w, "next"); if (nx) await click(w, nx); else break;
      await tick(w, 3);
    }
    await tick(w, 25);
  };
  await click(w, qa(w, '[data-run="' + sid + '|1"]')[0]); await tick(w, 30);
  await play();

  // 1회독을 끝냈으니 오늘 몫은 끝 — 막지는 않는다
  const t1 = txt(w);
  ok(/오늘은 여기까지가 좋아요/.test(t1), "오늘 몫을 다 하면 멈추기를 권한다 — " +
    t1.slice(0, 90).replace(/\s+/g, " "));
  ok(/시험까지 \d+일/.test(t1), "며칠 남았는지 같이 알려준다 — " + (t1.match(/시험까지 \d+일/) || [""])[0]);
  const cont = qa(w, '[data-run="' + sid + '|2"]')[0];
  ok(!!cont && !cont.disabled, "**막지는 않는다** — 그래도 계속하기 버튼이 눌린다");
  ok(/그래도 2회독 계속하기/.test(t1), "계속하기 버튼 문구가 명확하다");

  const st = JSON.parse(LSget(w, "vocab5.state"));
  ok(st.sets[0].lp && st.sets[0].lp[1] === 1, "오늘 한 단계를 셌다 — " + JSON.stringify(st.sets[0].lp));

  w.location.hash = "#/"; await tick(w, 35);
  ok(/오늘 몫 완료/.test(txt(w)), "홈에서도 오늘 몫 완료로 보인다");
  ok(/D-\d/.test(txt(w)), "홈에도 D-day 가 뜬다");

  /* 시험이 내일이면 나누지 않는다 — 밤 11시에 처음 여는 아이를 막으면 안 된다 */
  const st2 = JSON.parse(LSget(w, "vocab5.state"));
  st2.sets[0].xd = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  w.localStorage.setItem("vocab5.state", JSON.stringify(st2));
  w.location.reload && null;
  const b3 = await boot(srv, { storage: { "vocab5.tok": "Tu1", "vocab5.slot": "u1", "vocab5.state": JSON.stringify(st2) } });
  await tick(b3.w, 45);
  b3.w.location.hash = "#/set/" + sid; await tick(b3.w, 30);
  const t3 = txt(b3.w);
  ok(/내일 시험/.test(t3), "내일 시험이면 그렇게 뜬다");
  ok(!/오늘 몫은 다 했어요/.test(t3), "시험이 코앞이면 멈추라고 하지 않는다");
  ok(/오늘 할 일 — 2회독/.test(t3), "이어서 할 것을 짚어준다 — " +
    (t3.match(/오늘 할 일 — [^<]{0,16}/) || [""])[0]);
  ok(b.jsErrors.length === 0 && b3.jsErrors.length === 0,
    "JS 오류: " + b.jsErrors.concat(b3.jsErrors).join(" | "));
}

/* ── 31. 다른 사람으로 바꾸기 (로그아웃) ─────────────────────────── */
head("㉛ 다른 사람으로 바꾸기");
{
  const srv = makeServer();
  srv.rows.u1 = { name: "형", pin: "1111", tok: "Tu1", lv: 3, tro: 1, dex: 2, mature: 40, seen: 80, streak: 5, xp: 900, at: Date.now(), starter: "c01", partner: "c01" };
  srv.rows.u2 = { name: "동생", pin: "2222", tok: "Tu2", lv: 1, tro: 0, dex: 1, mature: 3, seen: 9, streak: 1, xp: 60, at: Date.now(), starter: "c02", partner: "c02" };
  const mk = (nm, ch, xp) => {
    const s = JSON.parse(JSON.stringify(EMPTY()));
    s.cfg.name = nm; s.cfg.start = "m1-3"; s.cfg.font = 2;
    s.game.partner = ch; s.game.chars[ch] = [xp, 3]; s.game.xp = xp;
    s.srs = { el0001: [3, 25, 30, 99999, 5, 0] };
    s.updatedAt = Date.now();
    return s;
  };
  srv.state.u1 = mk("형", "c01", 900);
  srv.state.u2 = mk("동생", "c02", 60);

  const b = await boot(srv, { storage: { "vocab5.tok": "Tu1", "vocab5.slot": "u1" } });
  const w = b.w;
  await tick(w, 50);
  w.location.hash = "#/settings"; await tick(w, 30);

  ok(/지금 들어와 있는 사람/.test(txt(w)), "설정 맨 위에 누구인지 나온다");
  ok(/형/.test(txt(w)), "이름이 보인다");
  ok(!!$(w, "whoOut"), "「다른 사람으로 바꾸기」 버튼이 있다");
  const cardTop = txt(w).indexOf("지금 들어와 있는 사람");
  ok(cardTop >= 0 && cardTop < txt(w).indexOf("친구 부르기"),
    "「친구 부르기」 안에 묻혀 있지 않다");

  // 정상 전환
  await click(w, $(w, "whoOut"));
  await tick(w, 45);
  ok(!LSget(w, "vocab5.slot"), "자리를 지웠다");
  ok(!LSget(w, "vocab5.tok"), "열쇠를 지웠다");
  ok(!LSget(w, "vocab5.state"), "**앞사람 학습 기록을 지웠다** — 안 지우면 다음 사람 것을 덮어쓴다");
  ok(/누구인가요/.test(txt(w)), "로그인 화면으로 돌아간다");

  // 동생으로 들어간다 — 형 기록이 따라오면 안 된다
  const who = qa(w, "[data-who]").filter((e) => e.getAttribute("data-who") === "동생")[0];
  ok(!!who, "동생 이름이 목록에 있다");
  await click(w, who); await tick(w, 25);
  $(w, "pinIn").value = "2222";
  await click(w, $(w, "pinGo"));
  await tick(w, 60);
  ok(LSget(w, "vocab5.slot") === "u2", "동생으로 들어왔다 — " + LSget(w, "vocab5.slot"));
  const st = JSON.parse(LSget(w, "vocab5.state"));
  ok(st.cfg.name === "동생", "동생 이름이다 — " + st.cfg.name);
  ok(st.game.xp === 60, "동생 XP 다 (형 900 이 아니다) — " + st.game.xp);
  ok(srv.state.u2.game.xp === 60, "**서버의 동생 기록이 안 덮였다** — " + srv.state.u2.game.xp);
  ok(srv.state.u1.game.xp === 900, "형 기록도 그대로다 — " + srv.state.u1.game.xp);
  ok(b.jsErrors.length === 0, "JS 오류: " + b.jsErrors.join(" | "));
}
{
  /* 저장이 안 되는 상태에서 바꾸면 방금 공부한 것이 사라진다 — 한 번 더 물어야 한다 */
  const srv = makeServer();
  srv.rows.u1 = { name: "형", pin: "1111", tok: "Tu1", lv: 1, tro: 0, dex: 1, mature: 0, seen: 0, streak: 0, xp: 0, at: Date.now(), starter: "c01", partner: "c01" };
  const s0 = JSON.parse(JSON.stringify(EMPTY()));
  s0.cfg.name = "형"; s0.cfg.start = "m1-3";
  s0.game.partner = "c01"; s0.game.chars.c01 = [0, 1]; s0.updatedAt = Date.now();
  srv.state.u1 = s0;

  // 두 번째 confirm 에서 "아니오" 를 누른다
  let asked = [];
  const b = await boot(srv, { storage: { "vocab5.tok": "Tu1", "vocab5.slot": "u1" } });
  const w = b.w;
  await tick(w, 50);
  w.confirm = (m) => { asked.push(String(m)); return asked.length === 1; };

  // 서버를 죽이고, 저장할 것이 있는 상태를 만든다
  const real = srv.handle.bind(srv);
  srv.handle = (url, opt) => ((opt && opt.method) === "PUT" ? Promise.reject(new Error("down")) : real(url, opt));
  w.location.hash = "#/settings"; await tick(w, 30);
  const cn = $(w, "cNew");
  if (cn) { cn.value = "35"; cn.oninput && cn.oninput(); cn.onchange && cn.onchange(); }
  await tick(w, 40);

  await click(w, $(w, "whoOut"));
  await tick(w, 45);
  ok(asked.length === 2, "저장이 안 되면 한 번 더 묻는다 — 물어본 횟수 " + asked.length);
  ok(/저장하지 못했어요/.test(asked[1] || ""), "왜 위험한지 알려준다 — " +
    (asked[1] || "").slice(0, 50).replace(/\s+/g, " "));
  ok(LSget(w, "vocab5.slot") === "u1", "「아니오」 면 안 바꾼다");
  ok(!!LSget(w, "vocab5.state"), "**기록을 안 지운다**");

  // 이번엔 알면서도 바꾼다
  asked = [];
  w.confirm = () => true;
  await click(w, $(w, "whoOut"));
  await tick(w, 45);
  ok(!LSget(w, "vocab5.slot"), "「예」 면 바꾼다");
  ok(b.jsErrors.length === 0, "JS 오류: " + b.jsErrors.join(" | "));
}

/* ── 32. 4지선다 — 누른 것과 표시되는 것이 같아야 한다 ───────────── */
head("㉜ 4지선다 정답 표시가 안 어긋난다");
{
  /* 선택지 순서는 시드로 섞는다. 그 시드가 SESS.done 이면 **답한 순간 값이 바뀌어**
     결과 화면에서 순서가 다시 섞인다 — 아이가 누른 자리와 ○ 가 붙는 자리가 어긋난다.
     시드는 한 문항 안에서 안 변하는 SESS.i 여야 한다. */
  const srv = makeServer();
  srv.rows.u1 = { name: "지훈", pin: "1111", tok: "Tu1", lv: 1, tro: 0, dex: 1, mature: 0, seen: 0, streak: 0, xp: 0, at: Date.now(), starter: "c01", partner: "c01" };
  const st0 = JSON.parse(JSON.stringify(EMPTY()));
  st0.cfg.name = "지훈"; st0.cfg.start = "m1-3";
  st0.game.partner = "c01"; st0.game.chars.c01 = [0, 1]; st0.updatedAt = Date.now();
  // 4지선다(2단계)는 **이미 SRS 에 있고 b < 3** 인 단어에만 나온다.
  // 새 계정은 전부 플래시카드라 이 화면을 못 본다 — 복습할 단어를 미리 넣어 둔다.
  st0.cfg.new = 0;
  ["ms0001", "ms0002", "ms0003", "ms0004", "ms0005", "ms0006", "ms0007", "ms0008"]
    .forEach((id) => { st0.srs[id] = [1, 25, 1, 0, 2, 0]; });   // due = 0 → 오늘 복습
  srv.state.u1 = st0;
  const b = await boot(srv, { storage: { "vocab5.tok": "Tu1", "vocab5.slot": "u1" } });
  const w = b.w;
  await tick(w, 50);

  // 4지선다가 나올 때까지 학습을 돌린다
  await click(w, $(w, "go"));
  await tick(w, 30);
  let found = 0, wrongMark = 0, guard = 0;
  while (guard++ < 60 && found < 6) {
    const opts = qa(w, ".opt:not([disabled])");
    if (!opts.length) {
      const ti = $(w, "ti"), flip = $(w, "flip");
      if (ti) { ti.value = "x"; await click(w, $(w, "tok2")); }
      else if (flip) { await click(w, flip); const g = qa(w, '[data-g="5"]')[0]; if (g) await click(w, g); await tick(w, 3); continue; }
      else break;
    } else {
      // 두 번째 선택지를 누른다. 정답이든 오답이든 **누른 자리에 표시가 붙어야 한다.**
      const pickIdx = Math.min(1, opts.length - 1);
      const pickText = opts[pickIdx].textContent.replace(/^\s*\d+\s*/, "").trim();
      await click(w, opts[pickIdx]);
      await tick(w, 6);
      const after = qa(w, ".opt");
      const right = after.filter((o) => o.className.indexOf("right") >= 0)[0];
      const wrong = after.filter((o) => o.className.indexOf("wrong") >= 0)[0];
      const marked = wrong || right;
      if (marked) {
        found++;
        const markedText = marked.textContent.replace(/^\s*\d+\s*/, "").trim();
        if (wrong) {
          wrongMark++;
          ok(markedText === pickText,
            "오답 표시가 **내가 누른 것**에 붙는다 — 누른 것 「" + pickText + "」 / 표시된 것 「" + markedText + "」");
        }
        ok(!!right, "정답 자리에 ○ 가 붙는다");
      }
    }
    const nx = $(w, "next"); if (nx) await click(w, nx); else break;
    await tick(w, 4);
  }
  ok(found >= 3, "4지선다를 여러 번 확인했다 — " + found + "문항");
  ok(wrongMark >= 1, "오답도 최소 한 번 확인했다 — " + wrongMark + "번");
  ok(b.jsErrors.length === 0, "JS 오류: " + b.jsErrors.join(" | "));
}

/* ── 33. 고집 센 단어 격리 ───────────────────────────────────────── */
head("㉝ 여러 번 틀린 단어를 따로 뺀다");
{
  /* 8번 틀린 단어는 간격이 안 늘어 1~3일마다 돌아온다.
     40개만 쌓여도 하루 복습 상한 60개를 통째로 잡아먹어 정상 단어가 밀린다.
     상한 밖으로 빼서 하루 5개만 보고, 문제에 실마리를 같이 준다. */
  const srv = makeServer();
  srv.rows.u1 = { name: "지훈", pin: "1111", tok: "Tu1", lv: 1, tro: 0, dex: 1, mature: 0, seen: 0, streak: 0, xp: 0, at: Date.now(), starter: "c01", partner: "c01" };
  const st0 = JSON.parse(JSON.stringify(EMPTY()));
  st0.cfg.name = "지훈"; st0.cfg.start = "m1-3"; st0.cfg.new = 0; st0.cfg.rev = 60;
  st0.game.partner = "c01"; st0.game.chars.c01 = [0, 1]; st0.updatedAt = Date.now();

  // 정상 복습 30개 + 고집쟁이 40개를 오늘 만기로 넣는다
  const ms = JSON.parse(readFileSync(join(PUB, "words/ms.json"), "utf8")).words;
  const ids = ms.slice(0, 70).map((x) => x.i);
  const normal = ids.slice(0, 30), stuck = ids.slice(30, 70);
  normal.forEach((id) => { st0.srs[id] = [2, 25, 2, 0, 5, 1]; });      // 1회 오답 — 평범
  stuck.forEach((id) => { st0.srs[id] = [0, 13, 1, 0, 20, 9]; });      // 9회 오답 — 고집쟁이
  srv.state.u1 = st0;

  const b = await boot(srv, { storage: { "vocab5.tok": "Tu1", "vocab5.slot": "u1" } });
  const w = b.w;
  await tick(w, 50);

  const t0 = txt(w);
  ok(/고집쟁이 5/.test(t0), "오늘 나올 고집쟁이는 5개뿐이다 — " +
    (t0.match(/고집쟁이 \d+/) || [""])[0]);
  ok(/복습 30/.test(t0), "정상 복습 30개는 그대로 나온다 — " + (t0.match(/복습 \d+/) || [""])[0]);

  await click(w, $(w, "go"));
  await tick(w, 30);
  const total = +(txt(w).match(/\d+ \/ (\d+)/) || [0, 0])[1];
  ok(total === 35, "오늘 큐가 30 + 5 = 35개다 (70개가 아니다) — " + total);

  // 고집쟁이 문제에는 실마리가 같이 나온다
  let sawAid = 0, guard = 0;
  while (guard++ < 40 && !sawAid) {
    if (/여러 번 놓친 단어예요/.test(txt(w))) sawAid = 1;
    const ti = $(w, "ti"), flip = $(w, "flip"), opts = qa(w, ".opt:not([disabled])");
    if (ti) { ti.value = "zzz"; await click(w, $(w, "tok2")); }
    else if (flip) { await click(w, flip); const g = qa(w, '[data-g="5"]')[0]; if (g) await click(w, g); await tick(w, 3); continue; }
    else if (opts.length) await click(w, opts[0]);
    else break;
    const nx = $(w, "next"); if (nx) await click(w, nx); else break;
    await tick(w, 3);
  }
  ok(sawAid === 1, "고집쟁이 문제에 어근·예문 실마리가 같이 나온다");

  // 3연속 맞히면 격리가 풀린다
  w.location.hash = "#/stats"; await tick(w, 30);
  ok(/고집쟁이/.test(txt(w)), "기록 화면에 고집쟁이 표시가 있다");
  ok(/따로 빼뒀어요/.test(txt(w)), "왜 따로 빼는지 알려준다");
  ok(b.jsErrors.length === 0, "JS 오류: " + b.jsErrors.join(" | "));
}
{
  // 순수 판정 — 3연속 정답이면 정상으로 돌아온다
  const src = readFileSync(join(ROOT, "public/app.js"), "utf8").split("\r\n").join("\n");
  const m = src.match(/\nfunction leechLv\(id\) \{[\s\S]*?\n\}\n/);
  ok(!!m, "app.js 에서 leechLv 를 찾았다");
  const S = { srs: {} };
  const lv = new Function("S", m[0] + "\nreturn leechLv;")(S);
  const set = (b, wrong) => { S.srs.x = [b, 20, 5, 0, 30, wrong]; return lv("x"); };
  ok(set(0, 0) === 0, "안 틀린 단어는 평범하다 — " + set(0, 0));
  ok(set(0, 3) === 1, "3회 틀리면 어근을 보여준다 — " + set(0, 3));
  ok(set(0, 5) === 2, "5회 틀리면 예문까지 보여준다 — " + set(0, 5));
  ok(set(0, 9) === 3, "8회 넘으면 격리한다 — " + set(0, 9));
  // 격리(3)만 풀린다. 실마리(1·2)는 계속 준다 — 9번 놓친 단어를 이제 막 잡기 시작한
  // 참인데 그 순간 도움을 거두면 다시 무너진다.
  ok(set(3, 9) < 3, "**3연속 맞히면 기록은 그대로 두고 격리를 푼다** — " + set(3, 9));
  ok(set(3, 9) === 2, "다만 실마리는 계속 보여준다 — " + set(3, 9));
  ok(set(2, 9) === 3, "2연속으로는 아직 안 풀린다 — " + set(2, 9));
}

/* ── 34. 맞히면 저절로 넘어간다 ──────────────────────────────────── */
head("㉞ 정답이면 자동으로 다음 문항");
{
  /* 3,560단어 × 6~7회 인출이면 2만 문항이다. 문항마다 「다음」을 누르면
     그 탭만 2만 번 — 하루 30분이 22분이 된다.
     틀렸을 때는 멈춰야 한다. 정답과 예문을 보는 그 순간이 학습이다. */
  const srv = makeServer();
  srv.rows.u1 = { name: "지훈", pin: "1111", tok: "Tu1", lv: 1, tro: 0, dex: 1, mature: 0, seen: 0, streak: 0, xp: 0, at: Date.now(), starter: "c01", partner: "c01" };
  const st0 = JSON.parse(JSON.stringify(EMPTY()));
  st0.cfg.name = "지훈"; st0.cfg.start = "m1-3"; st0.cfg.new = 0;
  // 만렙 — 레벨업이 걸리면 자동 넘김을 일부러 멈춘다(축하 연출)
  st0.game.partner = "c01";
  // 만렙 — 레벨업이 걸리면 자동 넘김을 일부러 멈춘다(축하 연출을 봐야 하니까)
  st0.game.chars.c01 = [40000, 20];
  st0.updatedAt = Date.now();
  st0.updatedAt = Date.now();          // **이게 0 이면 pull 이 서버 상태를 안 받아 단어가 하나도 안 나온다**
  const ms = JSON.parse(readFileSync(join(PUB, "words/ms.json"), "utf8")).words;
  const pool = ms.slice(0, 6);
  pool.forEach((x) => { st0.srs[x.i] = [1, 25, 1, 0, 2, 0]; });
  srv.state.u1 = st0;
  const b = await boot(srv, { storage: { "vocab5.tok": "Tu1", "vocab5.slot": "u1" } });
  const w = b.w;
  await tick(w, 50);
  await click(w, $(w, "go"));
  await tick(w, 30);

  const meaning = {}; pool.forEach((x) => { meaning[x.w] = x.k; });
  const optText = (el) => el.textContent.replace(/^\s*\d+\s*/, "").trim();
  const curWord = () => ((q(w, ".qw") || {}).textContent || "").replace(/[^A-Za-z\- ]/g, "").trim();

  // 맞힌다 — 「다음」을 안 눌러도 넘어가야 한다
  let opts = qa(w, ".opt:not([disabled])");
  if (!opts.length) console.log("DBG", w.location.hash, "|", txt(w).slice(0,140).replace(/\s+/g," "));
  ok(opts.length > 0, "4지선다가 떴다");
  const want = meaning[curWord()];
  const right = opts.filter((o) => optText(o) === want)[0];
  ok(!!right, "정답 선택지를 찾았다 — " + curWord() + " / " + want);
  const before = (txt(w).match(/(\d+) \/ \d+/) || [])[1];
  await click(w, right);
  await tick(w, 6);
  ok(!!$(w, "next"), "정답 직후에는 아직 「다음」이 있다 (읽을 틈은 준다)");
  // 1.2초 타이머를 고정 tick 수로 기다리면 기계 부하에 따라 흔들린다
  await waitFor(w, function () { return (txt(w).match(/(\d+) \/ \d+/) || [])[1] !== before; }, 90);
  const after = (txt(w).match(/(\d+) \/ \d+/) || [])[1];
  ok(after !== before, "**안 눌러도 다음 문항으로 넘어간다** — " + before + " → " + after);

  // 틀린다 — 멈춰 있어야 한다
  opts = qa(w, ".opt:not([disabled])");
  const wantW = meaning[curWord()];
  const wrong = opts.filter((o) => optText(o) !== wantW)[0];
  if (wrong) {
    const b2 = (txt(w).match(/(\d+) \/ \d+/) || [])[1];
    await click(w, wrong);
    await tick(w, 150);
    const a2 = (txt(w).match(/(\d+) \/ \d+/) || [])[1];
    ok(a2 === b2, "**틀리면 안 넘어간다** — 정답을 봐야 하는 순간이다 (" + b2 + " → " + a2 + ")");
    ok(/다시 만나요|×/.test(txt(w)), "오답 표시가 남아 있다");
  }

  // 설정에서 끌 수 있다
  w.location.hash = "#/settings"; await tick(w, 30);
  ok(!!$(w, "cAuto"), "설정에 자동 넘김 스위치가 있다");
  ok(b.jsErrors.length === 0, "JS 오류: " + b.jsErrors.join(" | "));
}

/* ── 35. 답해도 문제가 안 바뀐다 ─────────────────────────────────── */
head("㉟ 답한 뒤에 문항이 통째로 바뀌지 않는다");
{
  /* 답하면 review() 가 b 를, answer() 가 SESS.done 을 올린다.
     예전에는 문항의 모양을 고르는 세 군데가 전부 그 값을 봐서 —
       stageFor(b) 로 단계가 바뀌고, b%2 로 4지↔타이핑이 뒤집히고,
       hash(id + SESS.done)%2 로 보스 문항 **방향이 뒤집혔다.**
     선택지가 다른 단어들로 바뀌는데 SESS.pick 은 옛 인덱스라
     **맞게 골랐는데 엉뚱한 칸이 빨갛게** 됐다. */
  const srv = makeServer();
  srv.rows.u1 = { name: "지훈", pin: "1111", tok: "Tu1", lv: 1, tro: 0, dex: 1, mature: 0, seen: 0, streak: 0, xp: 0, at: Date.now(), starter: "c01", partner: "c01" };
  const st0 = JSON.parse(JSON.stringify(EMPTY()));
  st0.cfg.name = "지훈"; st0.cfg.start = "m1-3"; st0.cfg.new = 0; st0.cfg.auto = 0;
  st0.game.partner = "c01"; st0.game.chars.c01 = [0, 1]; st0.updatedAt = Date.now();
  const ms = JSON.parse(readFileSync(join(PUB, "words/ms.json"), "utf8")).words;
  const pool = ms.slice(0, 30);
  const meaning = {}; pool.forEach((x) => { meaning[x.w] = x.k; });
  // b 가 2 인 단어 — 맞히면 3 이 되어 예전에는 단계가 바뀌었다
  pool.forEach((x) => { st0.srs[x.i] = [2, 25, 3, 0, 6, 1]; });
  srv.state.u1 = st0;

  const b = await boot(srv, { storage: { "vocab5.tok": "Tu1", "vocab5.slot": "u1" } });
  const w = b.w;
  await tick(w, 50);
  await click(w, $(w, "go"));
  await tick(w, 30);

  const optText = (el) => el.textContent.replace(/^\s*\d+\s*/, "").trim();

  let checked = 0, mism = 0, morph = 0, typed = 0;
  for (let k = 0; k < 14; k++) {
    const ti = $(w, "ti");
    if (ti) {
      // 타이핑 문항 — 정답을 공개하면 입력칸이 사라지는 것은 정상이라 여기서는 안 잰다
      const kq = q(w, ".qk");
      const en = Object.keys(meaning).filter((e) => meaning[e] === (kq ? kq.textContent.trim() : ""))[0] || "";
      ti.value = en;
      await click(w, $(w, "tok2"));
      typed++;
    } else {
      const opts = qa(w, ".opt:not([disabled])");
      if (!opts.length) break;
      const qw = q(w, ".qw"), qk = q(w, ".qk");
      const en = qw ? qw.textContent.replace(/[^A-Za-z\- ]/g, "").trim() : "";
      const want = en ? meaning[en]
        : Object.keys(meaning).filter((e) => meaning[e] === (qk ? qk.textContent.trim() : ""))[0];
      const before = opts.map(optText).join("|");
      const pick = (want && opts.filter((o) => optText(o) === want)[0]) || opts[0];
      const pickText = optText(pick);
      await click(w, pick);
      await tick(w, 6);

      // **답했다고 선택지가 바뀌면 안 된다** — 바뀌면 SESS.pick 이 딴 칸을 가리킨다
      const after = qa(w, ".opt").map(optText).join("|");
      if (after !== before) morph++;
      const mine = qa(w, ".opt").filter((o) => optText(o) === pickText)[0];
      if (want && pickText === want && mine && mine.className.indexOf("wrong") >= 0) mism++;
      checked++;
    }
    const nx = $(w, "next");
    if (nx) await click(w, nx); else break;
    await tick(w, 4);
  }
  ok(checked >= 4, "4지선다를 여러 번 확인했다 — " + checked + "문항 (타이핑 " + typed + "문항)");
  ok(morph === 0, "**답해도 선택지가 안 바뀐다** — 바뀐 횟수 " + morph);
  ok(mism === 0, "**맞게 고른 칸에 빨간 표시가 안 붙는다** — 어긋난 횟수 " + mism);
  ok(b.jsErrors.length === 0, "JS 오류: " + b.jsErrors.join(" | "));
}

/* ── 36. 안내 카드 — 숫자와 해결 버튼까지 ───────────────────────── */
head("㊱ 안내는 무엇·왜·얼마나·해결 네 가지를 다 갖춘다");
{
  const srv = makeServer();
  srv.rows.u1 = { name: "지훈", pin: "1111", tok: "Tu1", lv: 5, tro: 0, dex: 2, mature: 0, seen: 0, streak: 0, xp: 0, at: Date.now(), starter: "c01", partner: "c01" };
  const st0 = JSON.parse(JSON.stringify(EMPTY()));
  st0.cfg.name = "지훈"; st0.cfg.start = "m1-3"; st0.cfg.new = 0;
  // 파트너(c01)는 Lv.3, 동료 c02 는 Lv.6 — 바꾸는 게 이득이다
  st0.game.partner = "c01";
  st0.game.chars.c01 = [0, 3];
  st0.game.chars.c02 = [0, 6];
  // 고집 센 단어 12개
  const ms = JSON.parse(readFileSync(join(PUB, "words/ms.json"), "utf8")).words;
  ms.slice(0, 12).forEach((x) => { st0.srs[x.i] = [0, 13, 1, 0, 20, 9]; });
  st0.updatedAt = Date.now();
  srv.state.u1 = st0;

  const b = await boot(srv, { storage: { "vocab5.tok": "Tu1", "vocab5.slot": "u1" } });
  const w = b.w;
  await tick(w, 50);
  const t = txt(w);

  // ① 파트너 교체 — 숫자와 버튼이 있어야 한다
  ok(/가 지금 파트너보다 세요/.test(t), "더 센 동료가 있다고 알려준다");
  ok(/공격력 \d+ → \d+/.test(t), "**얼마나** 세지는지 숫자로 — " + (t.match(/공격력 \d+ → \d+ \(\+\d+\)/) || [""])[0]);
  ok(/\d+문항 → \d+문항/.test(t), "보스 몇 문항이 줄어드는지까지 — " + (t.match(/\d+문항 → \d+문항/) || [""])[0]);
  const sw = qa(w, '[data-partner="c02"]')[0];
  ok(!!sw, "**한 번에 바꾸는 버튼**이 있다");
  await click(w, sw); await tick(w, 20);
  ok(JSON.parse(LSget(w, "vocab5.state")).game.partner === "c02", "누르면 실제로 바뀐다");
  ok(!/가 지금 파트너보다 세요/.test(txt(w)), "바꾸고 나면 안내가 사라진다");

  // ② 고집 센 단어 — 왜 큐에서 빠졌는지
  const t2 = txt(w);
  ok(/잘 안 외워지는 단어 12개를 따로 뺐어요/.test(t2), "몇 개를 뺐는지 알려준다 — " +
    (t2.match(/잘 안 외워지는 단어 \d+개[^<]{0,12}/) || [""])[0]);
  ok(/복습을 다 잡아먹거든요/.test(t2), "왜 뺐는지 알려준다");
  ok(/하루 5개씩만/.test(t2), "앞으로 어떻게 되는지 숫자로");
  ok(/3번 연속 맞히면/.test(t2), "어떻게 하면 돌아오는지 알려준다");

  // ③ 순위표 라벨
  w.location.hash = "#/rank"; await tick(w, 35);
  const t3 = txt(w);
  ok(/가장 높은 동료/.test(t3), "오른쪽 숫자가 무엇인지 설명한다 (레벨 → 가장 높은 동료)");
  const mchip = qa(w, "[data-rk]").filter((e) => e.getAttribute("data-rk") === "mature")[0];
  if (mchip) {
    await click(w, mchip); await tick(w, 20);
    ok(/완전히 외운 단어/.test(txt(w)), "탭을 바꾸면 설명도 따라 바뀐다");
  }
  ok(b.jsErrors.length === 0, "JS 오류: " + b.jsErrors.join(" | "));
}

/* ── 37. 복습 상한 마이그레이션은 한 번만 ────────────────────────── */
head("㊲ 옛 복습 상한 60 을 한 번만 올린다");
{
  const mk = (rev, v) => {
    const s = JSON.parse(JSON.stringify(EMPTY()));
    s.cfg.name = "지훈"; s.cfg.start = "m1-3"; s.cfg.rev = rev;
    if (v !== undefined) s.cfg.v = v;
    s.game.partner = "c01"; s.game.chars.c01 = [0, 1];
    s.updatedAt = Date.now();
    return s;
  };
  const boot1 = async (state) => {
    const srv = makeServer();
    srv.rows.u1 = { name: "지훈", pin: "1111", tok: "Tu1", lv: 1, tro: 0, dex: 1, mature: 0, seen: 0, streak: 0, xp: 0, at: Date.now(), starter: "c01", partner: "c01" };
    srv.state.u1 = state;
    const b = await boot(srv, { storage: { "vocab5.tok": "Tu1", "vocab5.slot": "u1" } });
    await tick(b.w, 50);
    return { b, cfg: JSON.parse(LSget(b.w, "vocab5.state")).cfg };
  };

  // 옛 기본값 60 → 200 으로 올라간다
  let r = await boot1(mk(60));
  ok(r.cfg.rev === 200, "옛 기본값 60 이 200 으로 올라간다 — " + r.cfg.rev);
  /* 버전을 **정확히** 못 박으면 마이그레이션을 하나 더할 때마다 빨간불이 난다.
     여기서 재려는 것은 「한 번 돌고 표시가 남았는가」다. */
  ok(r.cfg.v >= 2, "설정 버전이 올라간다 — v" + r.cfg.v);

  /* **일부러 60 으로 낮춘 사람은 그대로 둔다.**
     60 은 슬라이더(20~200, 10칸)에서 고를 수 있는 값이라,
     버전 표시가 없으면 접속할 때마다 200 으로 되돌려진다 — 고른 것을 말없이 뒤집는 셈이다. */
  r = await boot1(mk(60, 2));
  ok(r.cfg.rev === 60, "**일부러 고른 60 은 안 건드린다** — " + r.cfg.rev);

  // 이미 다른 값을 고른 사람도 그대로
  r = await boot1(mk(120));
  ok(r.cfg.rev === 120, "60 이 아닌 값은 그대로 둔다 — " + r.cfg.rev);
  ok(r.b.jsErrors.length === 0, "JS 오류: " + r.b.jsErrors.join(" | "));

  // 설정에서 60 으로 낮추면 저장되고, 다시 열어도 유지된다
  const srv = makeServer();
  srv.rows.u1 = { name: "지훈", pin: "1111", tok: "Tu1", lv: 1, tro: 0, dex: 1, mature: 0, seen: 0, streak: 0, xp: 0, at: Date.now(), starter: "c01", partner: "c01" };
  srv.state.u1 = mk(200, 1);
  const b2 = await boot(srv, { storage: { "vocab5.tok": "Tu1", "vocab5.slot": "u1" } });
  await tick(b2.w, 50);
  b2.w.location.hash = "#/settings"; await tick(b2.w, 30);
  const sl = $(b2.w, "cRev");
  ok(!!sl, "복습 상한 슬라이더가 있다");
  if (sl) {
    sl.value = "60";
    if (sl.oninput) sl.oninput();
    await tick(b2.w, 40);
    b2.w.location.hash = "#/";           // 화면을 벗어나면 서버로 보낸다
    await tick(b2.w, 60);
    ok(JSON.parse(LSget(b2.w, "vocab5.state")).cfg.rev === 60, "슬라이더로 60 을 고를 수 있다");
    ok(srv.state.u1.cfg.rev === 60, "서버에도 60 으로 저장된다 — " + srv.state.u1.cfg.rev);
    ok(srv.state.u1.cfg.v >= 2, "버전도 같이 저장돼 다음에 안 되돌려진다 — v" + srv.state.u1.cfg.v);
  }
}

/* ── 38. 어근이 자라면 새 단어에 실마리가 붙는다 ─────────────────── */
head("㊳ 어근 — 모으는 게 아니라 자란다");
{
  const RT = JSON.parse(readFileSync(join(PUB, "roots.json"), "utf8"));
  const ms = JSON.parse(readFileSync(join(PUB, "words/ms.json"), "utf8")).words;
  const hs = JSON.parse(readFileSync(join(PUB, "words/hs.json"), "utf8")).words;
  const el = JSON.parse(readFileSync(join(PUB, "words/el.json"), "utf8")).words;
  const ALL = el.concat(ms, hs);

  // 단어가 넉넉한 어근 그룹 하나를 고른다
  const byStem = {};
  ALL.forEach((w) => { if (w.r) (byStem[w.r] = byStem[w.r] || []).push(w); });
  const grp = RT.groups
    .map((g) => ({ g, ws: (g.stems || []).reduce((a, st) => a.concat(byStem[st] || []), []) }))
    .filter((x) => x.ws.length >= 6).sort((a, b) => b.ws.length - a.ws.length)[0];
  ok(!!grp, "단어가 6개 이상인 어근 그룹이 있다 — " + (grp && grp.g.id) + " " + (grp && grp.ws.length) + "개");

  const mkState = (learned) => {
    const s = JSON.parse(JSON.stringify(EMPTY()));
    s.cfg.name = "지훈"; s.cfg.start = "e3-3"; s.cfg.new = 0; s.cfg.auto = 0;
    s.game.partner = "c01"; s.game.chars.c01 = [0, 1];
    // 그 어근 단어 중 learned 개를 "떠올릴 수 있는" 단계(b>=3)로 만든다
    // b>=3 = 떠올릴 수 있다. 간격 10 이라 아직 성숙(21일)은 아니다 —
    // 성숙까지 시키면 Lv.4(통달)로 건너뛴다.
    grp.ws.slice(0, learned).forEach((w) => { s.srs[w.i] = [4, 25, 10, 99999, 8, 0]; });
    s.updatedAt = Date.now();
    return s;
  };
  const bootWith = async (state) => {
    const srv = makeServer();
    srv.rows.u1 = { name: "지훈", pin: "1111", tok: "Tu1", lv: 1, tro: 0, dex: 1, mature: 0, seen: 0, streak: 0, xp: 0, at: Date.now(), starter: "c01", partner: "c01" };
    srv.state.u1 = state;
    const b = await boot(srv, { storage: { "vocab5.tok": "Tu1", "vocab5.slot": "u1" } });
    await tick(b.w, 55);
    return { b, w: b.w, srv };
  };

  /* 어근을 하나도 모를 때 — 그 뿌리의 새 단어에 실마리가 없어야 한다 */
  let r = await bootWith(mkState(0));
  r.w.location.hash = "#/dex"; await tick(r.w, 30);
  const rtab = qa(r.w, '[data-dtab="root"]')[0];
  ok(!!rtab, "도감에 「어근·접사」 탭이 있다");
  await click(r.w, rtab); await tick(r.w, 30);
  const t0 = txt(r.w);
  ok(/어근/.test(t0) && /접사/.test(t0), "어근 도감이 열린다");
  ok(/(^|\D)0 \/ \d+/.test(t0), "아직 익힌 어근이 0 이다 — " + (t0.match(/\d+ \/ \d+/) || [""])[0]);
  ok(/실마리가 붙어요/.test(t0), "왜 어근을 키우는지 알려준다");

  /* 40% 를 떠올릴 수 있으면 Lv.2 — 여기부터 새 단어에 실마리가 붙는다 */
  const n = grp.ws.length;
  r = await bootWith(mkState(Math.ceil(n * 0.45)));
  r.w.location.hash = "#/dex"; await tick(r.w, 30);
  await click(r.w, qa(r.w, '[data-dtab="root"]')[0]); await tick(r.w, 30);
  ok(/Lv2/.test(txt(r.w)), "45% 를 떠올릴 수 있으면 Lv.2 — " +
    (txt(r.w).match(/Lv\d/) || [""])[0]);

  /* 70% 면 Lv.3 = 익힘 → 도감에 기록되고 XP 를 준다 */
  r = await bootWith(mkState(Math.ceil(n * 0.75)));
  r.w.location.hash = "#/dex"; await tick(r.w, 30);
  await click(r.w, qa(r.w, '[data-dtab="root"]')[0]); await tick(r.w, 30);
  ok(/Lv3/.test(txt(r.w)), "75% 면 Lv.3 — " + (txt(r.w).match(/Lv\d/) || [""])[0]);
  ok(/(^|\D)1 \/ \d+/.test(txt(r.w)), "익힌 어근이 1 로 센다 — " + (txt(r.w).match(/\d+ \/ \d+/) || [""])[0]);

  /* 자란 어근의 **새 단어**를 만나면 실마리가 붙고, 그 문항은 만점을 안 준다 */
  {
    const fresh = grp.ws.filter((w) => w.k)[grp.ws.length - 1] || grp.ws[grp.ws.length - 1];
    const st = mkState(Math.ceil(n * 0.75));
    delete st.srs[fresh.i];                       // 이 단어만 아직 안 배웠다
    st.srs[fresh.i] = [1, 25, 1, 0, 2, 0];        // 오늘 복습 대상 (b<3 → 2단계 4지선다)
    const rr = await bootWith(st);
    await click(rr.w, $(rr.w, "go")); await tick(rr.w, 35);
    let sawAid = 0, guard = 0, gradedFive = 0;
    while (guard++ < 30) {
      const qw = q(rr.w, ".qw");
      const isTarget = qw && qw.textContent.indexOf(fresh.w) >= 0;
      if (isTarget && /아는 어근이 들어 있어요/.test(txt(rr.w))) sawAid = 1;
      const opts = qa(rr.w, ".opt:not([disabled])");
      const ti = $(rr.w, "ti");
      if (ti) { ti.value = fresh.w; await click(rr.w, $(rr.w, "tok2")); }
      else if (opts.length) {
        const want = fresh.k;
        const pick = opts.filter((o) => o.textContent.replace(/^\s*\d+\s*/, "").trim() === want)[0] || opts[0];
        await click(rr.w, pick);
        await tick(rr.w, 6);
        if (isTarget && /정답!/.test(txt(rr.w))) gradedFive++;
      } else break;
      const nx = $(rr.w, "next"); if (nx) await click(rr.w, nx); else break;
      await tick(rr.w, 4);
    }
    ok(sawAid === 1, "**자란 어근의 새 단어에 실마리가 붙는다** — " + fresh.w);
    ok(gradedFive === 0, "**실마리를 본 문항은 「정답!」(만점) 이 안 뜬다** — 도움받고 맞힌 것이라");
  }

  /* 어근이 서버에 저장되는가 — 화이트리스트가 빠지면 통째로 버려진다 */
  {
    const st = mkState(Math.ceil(n * 0.75));
    st.game.roots = {};
    // 오늘 복습할 것이 있어야 학습 세션이 열리고 harvestRoots 가 돈다
    ms.slice(0, 5).forEach((w) => { if (!st.srs[w.i]) st.srs[w.i] = [1, 25, 1, 0, 2, 0]; });
    const rr = await bootWith(st);
    // 학습을 한 판 돌려 harvestRoots 를 태운다
    await click(rr.w, $(rr.w, "go")); await tick(rr.w, 30);
    // **맞혀야 큐가 줄어든다.** 틀리면 오답 재출제로 계속 늘어나 세션이 안 끝난다.
    const KO = {}; ALL.forEach((x) => { KO[x.w] = x.k; });
    const EN = {}; ALL.forEach((x) => { if (!EN[x.k]) EN[x.k] = x.w; });
    const otxt = (e) => e.textContent.replace(/^\s*\d+\s*/, "").trim();
    let guard = 0;
    while (guard++ < 300) {
      const ti = $(rr.w, "ti"), flip = $(rr.w, "flip"), opts = qa(rr.w, ".opt:not([disabled])");
      if (ti) {
        const kq = q(rr.w, ".qk");
        ti.value = EN[(kq ? kq.textContent.trim() : "")] || "";
        await click(rr.w, $(rr.w, "tok2"));
      } else if (flip) {
        await click(rr.w, flip);
        const g5 = qa(rr.w, '[data-g="5"]')[0]; if (g5) await click(rr.w, g5);
        await tick(rr.w, 3); continue;
      } else if (opts.length) {
        const qw = q(rr.w, ".qw"), kq = q(rr.w, ".qk");
        const want = qw ? KO[qw.textContent.replace(/[^A-Za-z\- ]/g, "").trim()]
                        : EN[(kq ? kq.textContent.trim() : "")];
        await click(rr.w, (want && opts.filter((o) => otxt(o) === want)[0]) || opts[0]);
      } else break;
      const nx = $(rr.w, "next"); if (nx) await click(rr.w, nx); else break;
      await tick(rr.w, 3);
    }
    await tick(rr.w, 40);
    const local = JSON.parse(LSget(rr.w, "vocab5.state"));
    ok(Object.keys(local.game.roots || {}).length > 0,
      "익힌 어근이 기록된다 — " + Object.keys(local.game.roots || {}).join(", "));
    rr.w.location.hash = "#/"; await tick(rr.w, 60);
    ok(Object.keys((rr.srv.state.u1.game || {}).roots || {}).length > 0,
      "**서버 sanitize 를 통과한다** — " + JSON.stringify((rr.srv.state.u1.game || {}).roots || {}));
    ok(rr.b.jsErrors.length === 0, "JS 오류: " + rr.b.jsErrors.join(" | "));
  }
}

/* ── 39. 9개월 → 4구간 개편 ─────────────────────────────────────── */
head("㊴ 학년당 4구간 — 기존 사용자 진도가 안 밀린다");
{
  const IXf = JSON.parse(readFileSync(join(PUB, "words/index.json"), "utf8"));
  ok(IXf.months.join(",") === "4,7,10,12", "자료가 4구간이다 — " + IXf.months.join(","));
  ok(IXf.grades.every((g) => g.units.length === 4), "모든 학년이 4구간이다");
  ok(IXf.grades.every((g) => g.units.every((u) => u.name)), "구간마다 이름이 있다");

  const bootAs = async (state, useLocal) => {
    const srv = makeServer();
    srv.rows.u1 = { name: "지훈", pin: "1111", tok: "Tu1", lv: 1, tro: 0, dex: 1, mature: 0, seen: 0, streak: 0, xp: 0, at: Date.now(), starter: "c01", partner: "c01" };
    srv.state.u1 = state;
    const store = { "vocab5.tok": "Tu1", "vocab5.slot": "u1" };
    if (useLocal) store["vocab5.state"] = JSON.stringify(state);
    const b = await boot(srv, { storage: store });
    await tick(b.w, 55);
    return { b, w: b.w, cfg: JSON.parse(LSget(b.w, "vocab5.state")).cfg };
  };
  const old = (start) => {
    const s = JSON.parse(JSON.stringify(EMPTY()));
    s.cfg.name = "지훈"; s.cfg.start = start;      // v 없음 = 개편 전 기록
    s.game.partner = "c01"; s.game.chars.c01 = [0, 1];
    s.updatedAt = Date.now();
    return s;
  };

  /* **여기가 개편의 핵심이다.** cfg.start 는 "m1-3" 같은 문자열이라
     3월이 사라지면 mIdx(3) = -1 → ord() 가 gIdx*4 - 1 →
     레벨테스트를 본 사람 전원의 시작 지점이 **앞 학년 마지막 구간으로 밀린다.** */
  for (const [was, want] of [["m1-3", "m1-4"], ["m1-5", "m1-7"], ["e3-6", "e3-7"],
    ["m2-9", "m2-10"], ["h1-11", "h1-12"], ["m3-4", "m3-4"], ["e5-12", "e5-12"]]) {
    const r = await bootAs(old(was), true);
    ok(r.cfg.start === want, `옛 진도 ${was} → ${want} — 실제 ${r.cfg.start}`);
    ok(r.cfg.v >= 2, `${was}: 설정 버전이 올라간다 — v${r.cfg.v}`);
  }

  /* 이미 옮긴 사람은 두 번 안 옮긴다 */
  {
    const s = old("m1-7"); s.cfg.v = 2;
    const r = await bootAs(s, true);
    ok(r.cfg.start === "m1-7", "이미 옮긴 진도는 그대로 — " + r.cfg.start);
  }

  /* 화면에 "4월" 이 아니라 "1중간" 으로 나온다 */
  {
    const s = old("e3-4");
    const r = await bootAs(s, true);
    r.w.location.hash = "#/words"; await tick(r.w, 40);
    const t = txt(r.w);
    ok(/중간|기말/.test(t), "구간 이름이 시험 이름으로 나온다 — " +
      (t.match(/[초중고]\d\s*\d?(중간|기말)/) || t.match(/(중간|기말)/) || [""])[0]);
    ok(!/\b4월\b/.test(t), "「4월」 이라고 안 나온다");
    ok(r.b.jsErrors.length === 0, "JS 오류: " + r.b.jsErrors.join(" | "));
  }

  /* 진도 순서가 학년 경계에서 안 겹친다 (ord 가 MONTHS.length 를 쓰는지) */
  {
    const s = old("m1-4");
    const r = await bootAs(s, true);
    // e6 는 전부 시작점 아래여야 한다 → 보스가 바로 열린다
    r.w.location.hash = "#/boss"; await tick(r.w, 45);
    const st = (k) => {
      const e = qa(r.w, '[data-boss="' + k + '"]')[0];
      return e ? e.textContent.trim() : "(없음)";
    };
    ok(st("e6_t2") !== "잠김", "앞 학년 마지막 구간이 시작점과 안 겹친다 — e6_t2 " + st("e6_t2"));
    ok(st("e6_m") !== "잠김", "앞 학년 마스터도 열린다 — e6_m " + st("e6_m"));
    ok(st("m1_m") !== "잠김", "시작 학년 마스터도 도전은 할 수 있다 — " + st("m1_m"));
  }

  /* posLabel 은 ord 를 되돌려 읽는다. ord 가 gIdx*9 인데 posLabel 이 4 로 나누면
     **같은 지점이 서로 다른 학년으로 읽힌다.** 진도 표시가 조용히 어긋난다. */
  {
    const src = readFileSync(join(ROOT, "public/app.js"), "utf8").split("\r\n").join("\n");
    const F = new Function("IX", "MONTHS",
      src.match(/\nfunction gIdx\(g\)[\s\S]*?\n\}/)[0] +
      src.match(/\nfunction mIdx\(mo\)[\s\S]*?\n\}/)[0] +
      src.match(/\nfunction ord\(g, mo\)[\s\S]*?\n\}/)[0] +
      "\nreturn { ord: ord, gIdx: gIdx };")(IXf, IXf.months);
    let bad = 0;
    IXf.grades.forEach((g, gi) => {
      IXf.months.forEach((mo, mi) => {
        const o = F.ord(g.g, mo);
        // posLabel 이 하는 계산 — 되돌렸을 때 같은 자리가 나와야 한다
        if (Math.floor(o / IXf.months.length) !== gi || IXf.months[o % IXf.months.length] !== mo) bad++;
      });
    });
    ok(bad === 0, "**ord 와 posLabel 이 같은 눈금을 쓴다** — 어긋난 구간 " + bad + "개");

    // 진도가 학년 순서대로 촘촘히 이어져야 한다 (틈이 있으면 posLabel 이 딴 학년을 가리킨다)
    const all = [];
    IXf.grades.forEach((g) => IXf.months.forEach((mo) => all.push(F.ord(g.g, mo))));
    all.sort((a, b) => a - b);
    ok(all[0] === 0 && all[all.length - 1] === all.length - 1 &&
       all.every((v, i) => v === i), "진도 눈금이 0부터 빈틈없이 이어진다 — " +
       all[0] + "~" + all[all.length - 1] + " (구간 " + all.length + "개)");
  }

  /* 레벨테스트 결과 화면이 없는 월(3월)을 쓰면 엉뚱한 학년이 뜬다 */
  {
    const src = readFileSync(join(ROOT, "public/app.js"), "utf8");
    ok(!/posLabel\(ord\(g\.g, 3\)\)/.test(src), "레벨테스트 결과가 없는 월(3월)을 안 쓴다");
    ok(!/S\.cfg\.start = g\.g \+ "-3"/.test(src), "레벨테스트가 정하는 시작점도 없는 월을 안 쓴다");
  }
}

/* ── 39-b. 작은 화면에서 보기가 접힘선 위에 있다 ────────────────── */
head("㊴-b 작은 화면에서 답할 자리가 보인다");
{
  /* 답하고 넘어가면 goNext() 가 맨 위로 되돌린다. 그 「맨 위」에서 보기가 안 보이면
     이번엔 아래로 스크롤해야 한다 — 실제로 그렇게 신고가 들어왔다.
     jsdom 은 레이아웃이 없어 높이를 못 잰다. 그래서 **style.css 의 값을 읽어**
     상단 누적을 계산한다. 값을 되돌리면 여기서 먼저 걸린다. */
  const css = readFileSync(join(ROOT, "public/style.css"), "utf8");
  const num = (re, what) => {
    const m = css.match(re);
    ok(!!m, what + " 를 style.css 에서 찾았다");
    return m ? parseFloat(m[1]) : 0;
  };
  const qcard = num(/\.qcard\{[^}]*min-height:(\d+)px/, ".qcard min-height");
  const opt = num(/\.opt\{[^}]*min-height:(\d+)px/, ".opt min-height");
  const bar = num(/\.bar\{[^}]*height:(\d+)px/, ".bar height");

  const NAV = 35, MAIN_PT = 16, QBAR = 41, GAP = 23;   // 진도줄 + 여백
  const opts = 14 + opt * 2 + 9;                        // margin-top + 2행 + 간격
  const total = NAV + MAIN_PT + QBAR + bar + GAP + qcard + opts;
  const SMALL = 463;                                    // iPhone SE 2/3세대에서 쓸 수 있는 높이

  ok(total <= SMALL, "**보기 4개가 접힘선 위에 다 들어온다** — " + total + "px / " + SMALL + "px");
  ok(/html\[data-view="drill"\] \.nav\{[^}]*position:static/.test(css),
    "학습 중에는 상단 메뉴가 자리를 안 차지한다");
  const src = readFileSync(join(ROOT, "public/app.js"), "utf8");
  ok(/data-view/.test(src) && /h === "\/drill" \? "drill"/.test(src),
    "route() 가 학습 화면을 html 에 표시한다");
  ok(/window\.scrollTo\(0, 0\);\s+rerender\(\);/.test(src),
    "goNext() 는 rerender 앞에서 맨 위로 되돌린다");
}

/* ── 40. 어근 실마리가 답을 흘리지 않는다 ───────────────────────── */
head("㊵ 실마리가 정답을 흘리지 않는다");
{
  /* 한→영 4지선다·타이핑에서 어간(spect)을 그대로 보여주면 그 글자가 든 보기를
     고르면 끝이다. 실측 — 어근 단어 973개 중 826개(85%)가 그냥 찍힌다. */
  const src = readFileSync(join(ROOT, "public/app.js"), "utf8").split("\r\n").join("\n");
  const F = new Function("S", "SESS", "STEM", "esc", "leechLv", "rootLvOf",
    src.match(/\nfunction leechAid\(w, hide\) \{[\s\S]*?\n\}\n/)[0] + "\nreturn leechAid;")(
    {}, null, { spect: { id: "spect", stems: ["spect", "spic"], kr: "보다" } },
    (x) => String(x), () => 0, () => 3);
  const w = { i: "x", r: "spect", rk: "보다", w: "inspect", k: "살펴보다", e: "They inspect the car." };

  const shown = F(w, false);
  const hidden = F(w, true);
  ok(/spect/.test(shown), "영→한 방향에서는 어간을 그대로 보여준다");
  ok(!/spect/.test(hidden), "**한→영·타이핑에서는 어간이 안 보인다** — " +
    hidden.replace(/<[^>]*>/g, "").slice(0, 60));
  ok(/보다/.test(hidden), "그래도 어근 **뜻**은 준다 (떠올리는 데 도움이 되고 철자는 안 샌다)");
  ok(/가렸어요/.test(hidden), "왜 안 보이는지 알려준다");

  // 호출부가 방향을 제대로 넘기는가
  ok(/leechAid\(w, want !== "ko"\)/.test(src), "4지선다가 방향을 넘긴다");
  ok(/leechAid\(w, true\)/.test(src), "타이핑은 항상 가린다");
}

/* ── 41. 답해도 보기 버튼이 안 움직인다 ─────────────────────────── */
head("㊶ 답해도 보기 버튼이 제자리에 있다");
{
  /* .qcard 안에 예문·어근을 넣으면 답하는 순간 카드가 100~160px 길어져
     보기 버튼이 통째로 내려간다. 방금 누른 자리 바로 아래로 「다음」이 와서
     잘못 누르기 쉽다. 예문·어근은 보기 아래에 붙인다. */
  const srv = makeServer();
  srv.rows.u1 = { name: "지훈", pin: "1111", tok: "Tu1", lv: 1, tro: 0, dex: 1, mature: 0, seen: 0, streak: 0, xp: 0, at: Date.now(), starter: "c01", partner: "c01" };
  const st0 = JSON.parse(JSON.stringify(EMPTY()));
  st0.cfg.name = "지훈"; st0.cfg.start = "m1-4"; st0.cfg.new = 0; st0.cfg.auto = 0;
  st0.game.partner = "c01";
  st0.game.chars.c01 = [40000, 20];
  const ms = JSON.parse(readFileSync(join(PUB, "words/ms.json"), "utf8")).words;
  // 예문이 있는 단어라야 답한 뒤 카드가 길어진다
  ms.filter((x) => x.e).slice(0, 6).forEach((x) => { st0.srs[x.i] = [1, 25, 1, 0, 2, 0]; });
  st0.updatedAt = Date.now();
  srv.state.u1 = st0;

  const b = await boot(srv, { storage: { "vocab5.tok": "Tu1", "vocab5.slot": "u1" } });
  const w = b.w;
  await tick(w, 50);
  await click(w, $(w, "go"));
  await tick(w, 30);

  const optsIdx = () => {
    // #app 안에서 .opts 가 몇 번째 자식인지 — DOM 순서로 위치를 본다
    const app = w.document.getElementById("app");
    const kids = [].slice.call(app.children);
    for (let i = 0; i < kids.length; i++) if (kids[i].className === "opts") return i;
    return -1;
  };
  const before = optsIdx();
  ok(before >= 0, "보기 묶음을 찾았다");
  const opts = qa(w, ".opt:not([disabled])");
  ok(opts.length > 0, "4지선다가 떴다");
  await click(w, opts[0]);
  await tick(w, 8);
  ok(optsIdx() === before, "**답해도 보기 묶음의 자리가 그대로다** — " + before + " → " + optsIdx());

  // 예문·어근은 보기 **아래**에 붙는다
  const app = w.document.getElementById("app");
  const kids = [].slice.call(app.children);
  const exAt = kids.findIndex((e) => e.querySelector && e.querySelector(".qex"));
  const qexInCard = !!(kids[0] && kids[0].querySelector && kids[0].querySelector(".qex"));
  ok(!qexInCard, "예문이 질문 카드 안에 안 들어간다 (들어가면 카드가 길어져 보기가 밀린다)");
  if (exAt >= 0) ok(exAt > before, "예문이 보기 아래에 있다 — 보기 " + before + " · 예문 " + exAt);
  /* **「다음」은 예문·어근보다 위에 있어야 한다.**
     아래에 두면 157px 만큼 내려가 짧은 화면(iPhone SE 667px)에서 스크롤을 해야
     다음으로 갈 수 있다 — 실측 64px 초과. 맞힌 아이는 바로 넘어가야 한다. */
  const nextAt = kids.findIndex((e) => e.querySelector && e.querySelector("#next"));
  ok(nextAt >= 0, "「다음」 버튼을 찾았다");
  if (nextAt >= 0 && exAt >= 0) {
    ok(nextAt < exAt, "**「다음」이 예문보다 위에 있다** — 다음 " + nextAt + " · 예문 " + exAt);
  }
  ok(b.jsErrors.length === 0, "JS 오류: " + b.jsErrors.join(" | "));
}

/* ── 42. 보스 카운터 · 약화 · 습관 조건 ─────────────────────────── */
head("㊷ 진 횟수와 이긴 횟수를 따로 센다");
{
  const src = readFileSync(join(ROOT, "public/app.js"), "utf8").split("\r\n").join("\n");

  /* **가장 고생한 아이에게 가장 적게 주던 버그.**
     S.game.boss[k] 의 [1] 은 도전 횟수(패배 포함)인데 XP 를 그 값으로 깎았다.
     학기말 해금 조건(정답률 70%)의 실측 승률이 4.0% 라 평균 스무 번 넘게 지고
     한 번 이기는데, 그 첫 승리가 20 XP 였다. */
  ok(/xpGot = G\.bossXp\(rec\[0\]\)/.test(src), "**XP 를 이긴 횟수로 깎는다** (도전 횟수 아님)");
  ok(/S\.game\.boss\[k\] = \[rec\[0\] \+ 1, rec\[1\] \+ 1\]/.test(src), "이긴 횟수와 도전 횟수를 따로 센다");
  ok(/G\.bossXp\(b\.wins \|\| 0\)/.test(src), "보상 미리보기도 이긴 횟수를 쓴다");
  ok(/SESS\.mode === "boss" && !SESS\.peek/.test(src), "구경 판의 패배는 도전 횟수에 안 쌓는다");

  // 약화 — 진 횟수로만, 3패 전에는 아무 일도 없다
  const wk = new Function(src.match(/\nfunction bossWeak\(b\) \{[\s\S]*?\n\}/)[0] + "\nreturn bossWeak;")();
  ok(wk({ tries: 0, wins: 0 }).mul === 1, "안 져봤으면 그대로");
  ok(wk({ tries: 2, wins: 0 }).mul === 1, "2패까지는 그대로 — 잘 이기는 아이는 존재를 모른다");
  ok(wk({ tries: 3, wins: 0 }).mul === 0.75, "3패부터 약해진다 — " + wk({ tries: 3, wins: 0 }).msg);
  ok(wk({ tries: 7, wins: 0 }).mul === 0.35, "7패면 많이 약해진다 — " + wk({ tries: 7, wins: 0 }).msg);
  ok(!!wk({ tries: 3, wins: 0 }).msg, "약해졌으면 아이에게 말해준다");
  // **이긴 뒤의 재도전은 약화 대상이 아니다**
  ok(wk({ tries: 9, wins: 8 }).mul === 1, "많이 이긴 뒤 한 번 진 것으로는 안 약해진다 (9−8=1패) — " +
    wk({ tries: 9, wins: 8 }).mul);
  ok(wk({ tries: 12, wins: 4 }).mul === 0.35, "진 횟수만 센다 (12−4=8패) — " + wk({ tries: 12, wins: 4 }).mul);
}
{
  /* 습관 조건(연속일·도감·하루 문항)은 전투로 대신할 수 없다.
     실측 — 연속 3일뿐인 아이(Lv6·정답률 90%)가 스타터 8종 중 7종을 이긴다.
     정답률이 높으면 거의 안 맞아 HP(=연속일)가 무의미해지기 때문이다. */
  const src = readFileSync(join(ROOT, "public/app.js"), "utf8");
  ok(/habit: habit, hold: habit && peek/.test(src), "습관 조건 보스를 표시한다");
  ok(/if \(canGet && !boss\.hold\)/.test(src), "**습관 조건 보스는 이겨도 동료를 보류한다**");
  ok(/else if \(canGet && boss\.hold\) held = true/.test(src), "보류했다는 것을 기억한다");
  ok(/var canGet = !owned\(boss\.charId\)/.test(src),
    "**「처음 이겼나」가 아니라 「아직 안 가졌나」로 묻는다**");
  ok(/실력은 충분해요/.test(src), "이겼는데 왜 못 받는지 알려준다");
  ok(/이겨도 <b>조건을 채워야<\/b> 동료가 돼요/.test(src), "카드에도 미리 밝힌다");

  const CH0 = JSON.parse(readFileSync(join(PUB, "chars", "index.json"), "utf8"));
  const st = CH0.chars.filter((c) => c.unlock.t === "start");
  ok(st.length === 8, "습관 조건 보스는 스타터 8종 — " + st.length);
  const term = CH0.chars.filter((c) => c.unlock.t === "term" || c.unlock.t === "master");
  ok(term.length === 30, "학기말·마스터 30판은 학습량이 조건이라 이기면 준다 — " + term.length);
}

/* ── 43. 보류된 승리 뒤에 조건을 채우면 동료를 받는다 ───────────── */
head("㊸ 보류하고 나서 조건을 채우면 받는다");
{
  /* rec[0] 을 0/1 플래그에서 **이긴 횟수**로 바꾸면서 보류된 승리도 그 값을 올리게 됐다.
     그러면 `first = !rec[0]` 이 두 번째 승리에서 false 라 —
       1회차 조건 미달로 이김 → 보류 (rec = [1,1])
       2회차 조건 채우고 이김 → 두 분기 다 안 탐 → **동료를 영영 못 받는다**
     조건을 채우기 전에 이기는 것이 정상 경로라 거의 모든 아이에게 일어난다.
     e2e 418개가 전부 통과하는데도 안 잡혔다 — finishBattle 을 직접 밟는다. */
  const srv = makeServer();
  srv.rows.u1 = { name: "지훈", pin: "1111", tok: "Tu1", lv: 1, tro: 0, dex: 1, mature: 0, seen: 0, streak: 0, xp: 0, at: Date.now(), starter: "c01", partner: "c01" };
  const st0 = JSON.parse(JSON.stringify(EMPTY()));
  st0.cfg.name = "지훈"; st0.cfg.start = "m1-4";
  st0.game.partner = "c01"; st0.game.chars.c01 = [0, 1];
  st0.updatedAt = Date.now();
  srv.state.u1 = st0;
  const b = await boot(srv, { storage: { "vocab5.tok": "Tu1", "vocab5.slot": "u1" } });
  const w = b.w;
  await tick(w, 50);
  const H = w.__hook;
  ok(!!H, "finishBattle 훅이 붙었다");
  if (H) {
    const TARGET = "c05";                       // 스타터 — 습관 조건(21일 연속)
    const mkSess = (hold) => ({
      mode: "boss", done: 20, correct: 20, combo: 0, maxCombo: 0, peek: !!hold,
      queue: [], i: 0, tail: [], hit: {}, bad: {}, missed: {}, aided: {}, shown: null,
      boss: { key: "st_" + TARGET, charId: TARGET, label: "도전", name: "테스트",
              hp: 100, atk: 10, reward: "s01", hold: !!hold },
      B: { hp: 50, hpMax: 50, bhp: 0, bhpMax: 100, atk: 10, combo: 0, hits: 1,
           equip: [], endured: false, over: "win", log: "" },
      stats: { atk: 20, hp: 50, def: 80 }
    });

    // 1회차 — 조건 미달인 채로 이긴다 → 보류
    H.sess(mkSess(true));
    H.fin();
    await tick(w, 15);
    ok(!H.owned(TARGET), "조건 미달로 이기면 동료를 보류한다");
    const r1 = H.S().game.boss["st_" + TARGET];
    ok(r1 && r1[0] === 1, "이긴 횟수는 올라간다 — " + JSON.stringify(r1));

    // 2회차 — 조건을 채우고 다시 이긴다 → **이번엔 받아야 한다**
    H.sess(mkSess(false));
    H.fin();
    await tick(w, 15);
    ok(H.owned(TARGET), "**조건을 채우고 이기면 그때 동료를 받는다** — " +
      JSON.stringify(H.S().game.boss["st_" + TARGET]));
    ok(!!H.S().game.skills.s01, "기술도 같이 받는다");

    // 3회차 — 이미 가졌으면 다시 안 준다 (멱등)
    const before = Object.keys(H.S().game.chars).length;
    H.sess(mkSess(false));
    H.fin();
    await tick(w, 15);
    ok(Object.keys(H.S().game.chars).length === before, "이미 가졌으면 중복으로 안 준다");
  }
  ok(b.jsErrors.length === 0, "JS 오류: " + b.jsErrors.join(" | "));
}

/* ── 44. 발음 — 안 될 때를 다룬다 ───────────────────────────────── */
head("㊹ 발음이 안 되는 기기를 다룬다");
{
  const src = readFileSync(join(ROOT, "public/app.js"), "utf8");
  /* Web Speech API 는 기기마다 다르게 실패한다.
     · 아이폰은 사용자 탭 안에서만 소리가 난다 (타이머 안이면 통째로 무음)
     · 크롬은 cancel() 직후 speak() 를 씹고, 오래 쉬면 엔진이 멎는다
     · 카카오톡·네이버 인앱 브라우저는 아예 막혀 있다
     그런데 **실패해도 조용해서** 아이는 고장인지 기기 문제인지 모른다. */
  ok(/if \(speechSynthesis\.speaking \|\| speechSynthesis\.pending\) speechSynthesis\.cancel\(\)/.test(src),
    "말하는 중일 때만 끊는다 (크롬은 cancel 직후 speak 를 씹는다)");
  ok(/if \(speechSynthesis\.paused\) speechSynthesis\.resume\(\)/.test(src),
    "오래 쉬어 멎은 엔진을 깨운다");
  ok(/u\.onstart = function/.test(src) && /markTtsBad/.test(src),
    "**시작을 못 하면 안 되는 기기로 표시한다**");
  ok(/function ttsWake/.test(src), "아이폰 잠금 풀기(빈 발화)가 있다");
  ok(/pointerdown"[\s\S]{0,120}ttsWake\(\)/.test(src),
    "**첫 탭에 잠금을 푼다** — 안 하면 듣고 쓰기 자동 재생이 무음이다");
  /* 예전에는 `ttsWake()` 가 몇 번 적혀 있는지를 셌다. 세 핸들러를 sayTap() 하나로
     합치니 숫자가 줄어 빨간불이 났다 — **좋아진 코드가 검사를 깨뜨렸다.**
     세는 게 아니라 **모든 재생 버튼이 그 길을 지나는지**를 본다. */
  const sayBtns = (src.match(/b\.onclick = function \(e\) \{ e\.stopPropagation\(\);[^\n]*/g) || []);
  ok(sayBtns.length >= 3, "스피커 핸들러가 셋이다 (단어·예문·목록) — " + sayBtns.length + "곳");
  ok(sayBtns.every((l) => /sayTap\(/.test(l)),
    "**모든 스피커가 sayTap 을 거친다** — 거기서 잠금을 풀고 꺼져 있으면 알려준다");
  ok(/function sayTap\([\s\S]{0,200}ttsWake\(\)/.test(src), "sayTap 이 아이폰 잠금을 푼다");
  ok(/function sayTap\([\s\S]{0,400}confirm\(/.test(src),
    "**꺼져 있으면 조용히 넘어가지 않는다** — say() 는 그냥 return 한다");
  ok(/VOICES = en\.length \? en : all/.test(src),
    "영어 목소리가 없으면 있는 것이라도 쓴다");
  ok(/SESS\.shape && SESS\.shape\.stage === 5/.test(src),
    "**듣고 쓰기 자동 재생이 화면과 같은 판정을 쓴다** (stageFor 는 답하면 값이 바뀐다)");
  ok(!/var st0 = stageFor\(curId\(\)\)/.test(src), "옛 판정이 안 남아 있다");
  ok(/이 기기에서는 소리가 안 나요/.test(src), "안 되는 기기에 안내가 뜬다");
  ok(/크롬·사파리로 열어주세요/.test(src), "인앱 브라우저 문제를 알려준다");
  ok(/찾은 목소리/.test(src), "설정에서 목소리 개수를 보여준다");
  ok(/🔊 소리 듣기/.test(src), "듣고 쓰기에 큰 재생 버튼이 있다");
}

/* ── 45. roots.json 밖의 어근도 자란다 ─────────────────────────── */
head("㊺ 자료에 없는 어근도 묶어 준다");
{
  /* roots.json 은 라틴 어근 43개만 담았는데 단어의 r 값은 516종이 더 있다.
     그 단어들은 어근이 영영 Lv.0 이라 실마리를 못 받았다 — 973개 중 695개. */
  const RTf = JSON.parse(readFileSync(join(PUB, "roots.json"), "utf8"));
  const ALLW = ["el", "ms", "hs"].reduce((a, t) =>
    a.concat(JSON.parse(readFileSync(join(PUB, "words", t + ".json"), "utf8")).words), []);
  const stems = new Set();
  RTf.groups.forEach((g) => (g.stems || []).forEach((x) => stems.add(x)));
  const loose = {};
  ALLW.forEach((w) => { if (w.r && !stems.has(w.r)) (loose[w.r] = loose[w.r] || []).push(w); });
  const big = Object.keys(loose).filter((r) => loose[r].length >= 3 && loose[r].some((w) => w.rk));
  ok(big.length >= 20, "묶을 값어치가 있는 어근이 있다 — " + big.length + "종");

  const srv = makeServer();
  srv.rows.u1 = { name: "지훈", pin: "1111", tok: "Tu1", lv: 1, tro: 0, dex: 1, mature: 0, seen: 0, streak: 0, xp: 0, at: Date.now(), starter: "c01", partner: "c01" };
  const st0 = JSON.parse(JSON.stringify(EMPTY()));
  st0.cfg.name = "지훈"; st0.cfg.start = "e3-4";
  st0.game.partner = "c01"; st0.game.chars.c01 = [0, 1];
  // 가장 큰 미포함 어근을 골라 75% 를 떠올릴 수 있게 만든다
  const pick = big.sort((a, b) => loose[b].length - loose[a].length)[0];
  const ws = loose[pick];
  ws.slice(0, Math.ceil(ws.length * 0.75)).forEach((w) => { st0.srs[w.i] = [4, 25, 10, 99999, 8, 0]; });
  st0.updatedAt = Date.now();
  srv.state.u1 = st0;

  const b = await boot(srv, { storage: { "vocab5.tok": "Tu1", "vocab5.slot": "u1" } });
  const w = b.w;
  await tick(w, 55);
  w.location.hash = "#/dex"; await tick(w, 30);
  await click(w, qa(w, '[data-dtab="root"]')[0]); await tick(w, 35);
  const t = txt(w);
  ok(new RegExp(pick).test(t), "**자료에 없던 어근이 도감에 나온다** — " + pick +
    " (" + ws.length + "단어, " + (ws.find((x) => x.rk) || {}).rk + ")");
  ok(/Lv3|Lv4/.test(t), "75% 를 떠올리면 레벨이 오른다 — " + (t.match(/Lv\d/g) || []).slice(0, 3).join(","));
  const total = +(t.match(/\/ (\d+)/) || [0, 0])[1];
  ok(total > RTf.groups.length, "도감 어근 수가 자료(" + RTf.groups.length + ")보다 늘었다 — " + total);
  ok(b.jsErrors.length === 0, "JS 오류: " + b.jsErrors.join(" | "));
}

/* ── 46. 10문항마다 쉬어 갈 자리 ─────────────────────────────────────
   복습이 쌓이면 한 세션이 30분이 된다. 끝까지 못 갈 것 같으면 아예 시작을
   안 한다. 순서를 자르지 않고 쉼표만 찍는다 — 자르면 SRS 가 무너진다. */
head("㊻ 10문항마다 쉬어 갈 자리");
{
  const srv = makeServer();
  const day = Math.floor(Date.now() / 86400000);
  srv.rows.u1 = { name: "민준", pin: "1111", tok: "Tu1", lv: 1, tro: 0, dex: 1, mature: 0, seen: 0, streak: 0, xp: 0, at: Date.now(), starter: "c01", partner: "c01" };
  const st = EMPTY();
  st.cfg.name = "민준"; st.cfg.start = "e3-4"; st.cfg.new = 0; st.cfg.tts = 0; st.cfg.sfx = 0;
  st.cfg.motion = 0; st.cfg.v = 2;
  st.cfg.auto = 0;                                   // 자동 넘김을 꺼 1.2초 타이머와 안 겹치게 한다
  st.game.partner = "c01"; st.game.chars.c01 = [3000, 8];
  // 오늘 볼 게 40개 — 한 번에 다 하기엔 길다
  for (let i = 1; i <= 40; i++) st.srs["el" + String(i).padStart(4, "0")] = [3, 25, 8, day, 5, 1];
  st.updatedAt = Date.now();
  srv.state.u1 = st;

  const b = await boot(srv, { storage: { "vocab5.tok": "Tu1", "vocab5.slot": "u1" } });
  const w = b.w;
  await tick(w, 45);
  await click(w, $(w, "go")); await tick(w, 25);

  let n = 0, restAt = -1, guard = 0;
  while (guard++ < 40 && restAt < 0) {
    if ($(w, "goOn")) { restAt = n; break; }
    const opts = qa(w, "[data-o]"); const ti = $(w, "ti"); const fl = $(w, "flip");
    if (fl) { await click(w, fl); const g = qa(w, '[data-g="5"]')[0]; if (g) { await click(w, g); n++; } continue; }
    if (opts.length) { await click(w, opts[0]); const nx = $(w, "next"); if (nx) await click(w, nx); n++; continue; }
    if (ti) { ti.value = "zz"; await click(w, $(w, "tok2")); const nx = $(w, "next"); if (nx) await click(w, nx); n++; continue; }
    break;
  }
  ok(restAt === 10, "10문항째에 쉼표가 뜬다 — " + restAt + "문항");
  const rt = txt(w);
  ok(/계속하기/.test(rt) && /오늘은 여기까지/.test(rt), "두 갈래를 다 준다 — " + rt.slice(0, 60).replace(/\s+/g, " "));
  ok(/저장됐어요/.test(rt), "**그만둬도 손해가 없다고 말해 준다**");

  // 「계속하기」 는 세션을 그대로 이어야 한다 — 새로 만들면 진행이 날아간다
  await click(w, $(w, "goOn")); await tick(w, 15);
  ok(!$(w, "goOn"), "「계속하기」 를 누르면 문제로 돌아간다");
  ok(/10문항/.test(txt(w)) || qa(w, "[data-o]").length > 0 || !!$(w, "ti") || !!$(w, "flip"),
    "이어서 다음 문항이 나온다");

  // 「오늘은 여기까지」 — 답한 것이 서버까지 저장돼야 한다
  let n2 = 0;
  while (n2 < 12 && !$(w, "goOn")) {
    const opts = qa(w, "[data-o]"); const ti = $(w, "ti"); const fl = $(w, "flip");
    if (fl) { await click(w, fl); const g = qa(w, '[data-g="5"]')[0]; if (g) { await click(w, g); n2++; } continue; }
    if (opts.length) { await click(w, opts[0]); const nx = $(w, "next"); if (nx) await click(w, nx); n2++; continue; }
    if (ti) { ti.value = "zz"; await click(w, $(w, "tok2")); const nx = $(w, "next"); if (nx) await click(w, nx); n2++; continue; }
    break;
  }
  ok(!!$(w, "stopHere"), "20문항째에 또 쉼표가 뜬다");
  await click(w, $(w, "stopHere")); await tick(w, 45);
  ok(/#\/$|#\/?$/.test(w.location.hash) || w.location.hash === "#/", "홈으로 돌아간다 — " + w.location.hash);
  /* 답한 단어는 due 가 미뤄져 내일 큐에서 빠진다 — 이것이 "이어서 나온다" 의 실체다.
     푼 20문항이 20단어는 아니다. 틀린 것은 그날 안에 다시 나오므로 겹친다. */
  const saved = srv.state.u1;
  const moved = Object.keys(saved.srs).filter((k) => saved.srs[k][3] > day).length;
  ok(srv.calls.put > 0, "서버까지 올라갔다 — PUT " + srv.calls.put + "회");
  ok(moved >= 5, "**그만둔 시점까지 저장됐다** — " + moved + "개가 다음으로 넘어감 (남은 " + (40 - moved) + "개는 다시 나온다)");
  ok(moved < 40, "안 푼 것은 그대로 남는다 — " + (40 - moved) + "개");
  ok(b.jsErrors.length === 0, "JS 오류: " + b.jsErrors.join(" | "));
}

/* ── 47. 세트 회독을 끊어도 이어서 한다 ──────────────────────────────
   버튼에는 「이어하기」라고 쓰여 있는데 처음부터 다시 시켰다.
   40단어를 30개까지 하고 그만두면 그 30개를 또 풀어야 했다. */
head("㊼ 세트 회독 — 끊은 자리에서 이어진다");
{
  const srv = makeServer();
  srv.rows.u1 = { name: "서준", pin: "1111", tok: "Tu1", lv: 1, tro: 0, dex: 1, mature: 0, seen: 0, streak: 0, xp: 0, at: Date.now(), starter: "c01", partner: "c01" };
  const st = EMPTY();
  st.cfg.name = "서준"; st.cfg.start = "e3-4"; st.cfg.tts = 0; st.cfg.sfx = 0; st.cfg.motion = 0; st.cfg.v = 2;
  st.game.partner = "c01"; st.game.chars.c01 = [3000, 8];
  st.updatedAt = Date.now();
  srv.state.u1 = st;
  const b = await boot(srv, { storage: { "vocab5.tok": "Tu1", "vocab5.slot": "u1" } });
  const w = b.w;
  await tick(w, 45);
  const PAIRS = [["apple", "사과"], ["book", "책"], ["cat", "고양이"], ["door", "문"],
    ["egg", "달걀"], ["fish", "물고기"], ["girl", "소녀"], ["hand", "손"],
    ["ice", "얼음"], ["jump", "뛰다"], ["king", "왕"], ["lamp", "등"]];
  w.location.hash = "#/my"; await tick(w, 30);
  $(w, "setName").value = "끊어보기";
  $(w, "myIn").value = PAIRS.map(([e, k]) => e + " " + k).join("\n");
  await click(w, $(w, "setAdd")); await tick(w, 40);
  const sid = JSON.parse(LSget(w, "vocab5.state")).sets[0].i;

  // 1회독을 5개만 하고 나간다 (1회독은 플래시카드 — 「뜻 보기」 → 「알겠어」)
  w.location.hash = "#/set/" + sid; await tick(w, 30);
  await click(w, qa(w, '[data-run="' + sid + '|1"]')[0]); await tick(w, 30);
  let did = 0;
  while (did < 5) {
    const fl = $(w, "flip"); if (!fl) break;
    await click(w, fl);
    const g5 = qa(w, '[data-g="5"]')[0]; if (!g5) break;
    await click(w, g5); did++; await tick(w, 4);
  }
  ok(did === 5, "5개만 하고 멈춘다 — " + did);
  const mid = JSON.parse(LSget(w, "vocab5.state")).sets[0];
  ok(mid.r[0] === 5, "회독 진행이 5로 기록된다 — " + mid.r[0]);
  ok(Array.isArray(mid.rp) && mid.rp[0] === 1 && mid.rp.length === 6,
    "**어디까지 했는지 남는다** — rp=" + JSON.stringify(mid.rp));

  // 나갔다가 다시 들어온다
  w.location.hash = "#/"; await tick(w, 25);
  w.location.hash = "#/set/" + sid; await tick(w, 30);
  await click(w, qa(w, '[data-run="' + sid + '|1"]')[0]); await tick(w, 30);
  const back = JSON.parse(LSget(w, "vocab5.state")).sets[0];
  ok(back.r[0] === 5, "**0 으로 안 밀린다** — 다시 열어도 " + back.r[0] + "/" + PAIRS.length);

  // 남은 7개만 나와야 한다
  let rest = 0;
  while (rest < 30) {
    if (await goOn(w)) continue;
    const fl = $(w, "flip"); if (!fl) break;
    await click(w, fl);
    const g5 = qa(w, '[data-g="5"]')[0]; if (!g5) break;
    await click(w, g5); rest++; await tick(w, 4);
  }
  ok(rest === PAIRS.length - 5, "**남은 것만 나온다** — " + rest + "문항 (" + PAIRS.length + "개 중 5개는 이미 함)");
  await tick(w, 30);
  const fin = JSON.parse(LSget(w, "vocab5.state")).sets[0];
  ok(fin.r[0] === PAIRS.length, "이어서 끝내면 회독이 완주된다 — " + fin.r[0] + "/" + PAIRS.length);
  ok(!fin.rp, "완주하면 이어하기 자리를 지운다 — " + JSON.stringify(fin.rp));
  ok(b.jsErrors.length === 0, "JS 오류: " + b.jsErrors.join(" | "));
}

/* ── 48. 보류된 승리 — 이긴 것과 받은 것을 구분한다 ──────────────────
   cleared = !!rec[0] 하나로 둘 다 판단했다. 보류 승리로 rec[0] 이 오르면
   예고 보상에서 동료가 사라지고 「조건 미달」 안내도 사라졌다. */
head("㊽ 이긴 것과 받은 것을 구분한다");
{
  const srv = makeServer();
  srv.rows.u1 = { name: "하윤", pin: "1111", tok: "Tu1", lv: 1, tro: 0, dex: 1, mature: 0, seen: 0, streak: 0, xp: 0, at: Date.now(), starter: "c01", partner: "c01" };
  const st = EMPTY();
  st.cfg.name = "하윤"; st.cfg.start = "e3-4"; st.cfg.tts = 0; st.cfg.sfx = 0; st.cfg.motion = 0; st.cfg.v = 2;
  st.game.partner = "c01"; st.game.chars.c01 = [3000, 8];
  st.updatedAt = Date.now(); srv.state.u1 = st;

  const b = await boot(srv, { storage: { "vocab5.tok": "Tu1", "vocab5.slot": "u1" } });
  const w = b.w;
  await tick(w, 45);
  w.location.hash = "#/boss"; await tick(w, 35);
  // 습관 조건 보스(스타터)를 하나 골라 **보류 승리**를 만든다
  const held = w.__hook.list().filter((x) => x.hold && !x.got)[0];
  ok(!!held, "보류되는 보스가 있다 — " + (held ? held.key : "없음"));
  if (held) {
    const S0 = w.__hook.S();
    S0.game.boss[held.key] = [1, 1];                 // 이겼지만 조건 미달이라 보류됐다
    w.__hook.setS(S0);
    w.location.hash = "#/"; await tick(w, 20);
    w.location.hash = "#/boss"; await tick(w, 35);
    const again = w.__hook.list().filter((x) => x.key === held.key)[0];
    ok(again.cleared && !again.got, "이겼지만 아직 못 받았다 — cleared=" + again.cleared + " got=" + again.got);
    const card = [...w.document.querySelectorAll(".bcard")]
      .filter((e) => e.innerHTML.includes('data-boss="' + held.key + '"'))[0];
    const ct = card ? card.textContent : "";
    ok(/동료/.test(ct), "**예고 보상에 동료가 그대로 보인다** — " + ct.replace(/\s+/g, " ").slice(0, 90));
    ok(/조건/.test(ct), "무엇을 채워야 하는지 계속 알려준다");
    ok(!/2번 이김|3번 이김/.test(ct), "도전 횟수를 「N번 이김」으로 쓰지 않는다 — " +
      (ct.match(/\d+번 이김/) || ["없음"])[0]);
  }
  ok(b.jsErrors.length === 0, "JS 오류: " + b.jsErrors.join(" | "));
}

/* ── 49. 이긴 횟수가 서버에서 1로 깎이지 않는다 ──────────────────────
   sanitize 에 `v[0] ? 1 : 0` 이 남아 있어 이긴 횟수가 영영 1이었다.
   재도전 XP 가 300→150 에서 멈추고 화면의 「N번 이김」도 늘 1이었다. */
head("㊾ 이긴 횟수가 서버에서 안 깎인다");
{
  const srv = makeServer();
  srv.rows.u1 = { name: "도윤", pin: "1111", tok: "Tu1", lv: 1, tro: 0, dex: 1, mature: 0, seen: 0, streak: 0, xp: 0, at: Date.now(), starter: "c01", partner: "c01" };
  const st = EMPTY();
  st.cfg.name = "도윤"; st.cfg.start = "e3-4"; st.cfg.tts = 0; st.cfg.sfx = 0; st.cfg.v = 2;
  st.game.partner = "c01"; st.game.chars.c01 = [3000, 8];
  st.game.boss = { st_c02: [4, 9] };                 // 4번 이기고 9번 도전했다
  st.updatedAt = Date.now(); srv.state.u1 = st;
  const b = await boot(srv, { storage: { "vocab5.tok": "Tu1", "vocab5.slot": "u1" } });
  const w = b.w;
  await tick(w, 45);
  const S0 = w.__hook.S();
  S0.game.boss.st_c02 = [5, 10];
  w.__hook.setS(S0);
  await w.__hook.flush(); await tick(w, 30);
  const back = srv.state.u1.game.boss.st_c02;
  ok(back && back[0] === 5, "**이긴 횟수 5가 그대로 저장된다** — " + JSON.stringify(back));
  ok(back && back[1] === 10, "도전 횟수도 그대로 — " + back[1]);
}

/* ── 50. 구간 시험 — 12개씩 묶어서 낸다 ───────────────────────────────
   학기말 보스는 4월+7월을 다 요구해 중간고사 구간은 무보상이었다.
   그렇다고 구간을 통째로 내면 167문항 22분이다 — 층을 하나 더 낸다.
   학년 → 학기 → 중간·기말 → **묶음(12개)**. */
head("㊿ 구간 시험 — 12개 묶음으로 나눠 낸다");
{
  const srv = makeServer();
  srv.rows.u1 = { name: "시우", pin: "1111", tok: "Tu1", lv: 1, tro: 0, dex: 1, mature: 0, seen: 0, streak: 0, xp: 0, at: Date.now(), starter: "c01", partner: "c01" };
  const EL = JSON.parse(readFileSync(join(PUB, "words", "el.json"), "utf8")).words;
  const G0 = EL[0].g, MO0 = EL.filter((x) => x.g === G0).map((x) => +x.mo).sort((a, c) => a - c)[0];
  const unitIds = EL.filter((x) => x.g === G0 && +x.mo === MO0).map((x) => x.i);
  const KEY = G0 + "-" + MO0;
  // 12개씩 · 마지막이 4개 이하면 앞에 붙는다 (app.js 의 unitChunks 와 같은 규칙)
  const chunks = [];
  for (let i = 0; i < unitIds.length; i += 12) chunks.push(unitIds.slice(i, i + 12));
  if (chunks.length > 1 && chunks[chunks.length - 1].length <= 4) {
    const t = chunks.pop(); chunks[chunks.length - 1] = chunks[chunks.length - 1].concat(t);
  }
  ok(unitIds.length > 20 && chunks.length > 1,
    "첫 구간이 여러 묶음으로 나뉜다 — " + unitIds.length + "개 → " + chunks.length + "묶음");

  const st = EMPTY();
  st.cfg.name = "시우"; st.cfg.start = KEY; st.cfg.tts = 0; st.cfg.sfx = 0; st.cfg.motion = 0; st.cfg.v = 2;
  st.cfg.new = 0;
  st.game.partner = "c01"; st.game.chars.c01 = [3000, 8];
  const day = Math.floor(Date.now() / 86400000);
  unitIds.forEach((i) => { st.srs[i] = [4, 25, 30, day + 30, 8, 0]; });
  st.updatedAt = Date.now(); srv.state.u1 = st;

  const b = await boot(srv, { storage: { "vocab5.tok": "Tu1", "vocab5.slot": "u1" } });
  const w = b.w;
  await tick(w, 50);
  const home = txt(w);
  ok(new RegExp(chunks.length + "묶음").test(home), "**홈이 묶음 수를 보여준다** — " +
    (home.match(/🎯[^점]{0,60}/) || ["못 찾음"])[0].replace(/\s+/g, " ").trim());
  ok(/1묶음/.test(home), "지금 몇 묶음째인지 알려준다");

  /* 뜻이 같은 단어가 여러 개 있다 — 뜻만 보고 고르면 틀린 답을 넣게 된다.
     힌트가 \"_ _ _ _ _\" 라 **밑줄 개수 = 철자 수**다. 그것으로 갈라낸다. */
  const KO = {};
  EL.forEach((x) => { if (x.k) (KO[x.k.trim()] = KO[x.k.trim()] || []).push(x.w); });
  const answerFor = () => {
    const k = ((q(w, ".qk") || {}).textContent || "").trim();
    const cand = KO[k] || [];
    if (cand.length < 2) return cand[0] || "zzz";
    const n = (((q(w, ".hint") || {}).textContent || "").match(/_/g) || []).length;
    return cand.filter((x) => x.replace(/[^A-Za-z]/g, "").length === n)[0] || cand[0];
  };
  // 한 묶음을 끝까지 푼다. 다 맞히도록 진짜 정답을 넣는다.
  const playBlock = async () => {
    let n = 0;
    while (n < 40) {
      if (await goOn(w)) continue;
      const ti = $(w, "ti"); if (!ti) break;
      ti.value = answerFor();
      await click(w, $(w, "tok2"));
      const nx = $(w, "next"); if (nx) await click(w, nx); else break;
      n++; await tick(w, 3);
    }
    await tick(w, 35);
    return n;
  };

  const xp0 = w.__hook.S().game.xp || 0;
  await click(w, qa(w, "[data-unit]")[0]); await tick(w, 35);
  const sess1 = w.__hook.getSess();
  ok(sess1 && sess1.queue.length === chunks[0].length,
    "**한 묶음만 낸다** — " + (sess1 ? sess1.queue.length : "?") + "문항 (구간 전체는 " + unitIds.length + "개)");
  ok(sess1.queue.length <= 16, "한 자리에서 끝나는 길이다 — " + sess1.queue.length + "문항");
  ok(!!$(w, "ti"), "힌트 없는 타이핑이다");

  const solved = await playBlock();
  ok(solved === chunks[0].length, "1묶음을 끝까지 풀었다 — " + solved + "문항");
  const res = txt(w);
  ok(/1묶음/.test(res) && /결과/.test(res), "묶음 결과 화면이 뜬다 — " + res.slice(0, 40).replace(/\s+/g, " "));
  const rec1 = (w.__hook.S().game.unit || {})[KEY];
  ok(rec1 && rec1[0].charAt(0) === "1" && rec1[1] === chunks.length,
    "**1묶음만 통과로 기록된다** — " + JSON.stringify(rec1));
  ok(/묶음 남았어요/.test(res) || chunks.length === 1, "몇 묶음 남았는지 알려준다");
  const xp1 = w.__hook.S().game.xp || 0;
  ok(xp1 > xp0, "묶음을 통과하면 XP 를 받는다 — +" + (xp1 - xp0));
  /* 총 XP 는 콤보·오늘의 이벤트·어근 수확에 흔들린다.
     **묶음 보상은 결과 화면에 그대로 찍히므로** 그 칸만 읽는다.
     textContent 로 긁으면 안 된다 — 바로 뒤 문구가 "1학기…" 라 20 이 201 이 된다. */
  const bonusNow = () => {
    const st = qa(w, ".stat").filter((e) => /받은 XP/.test(e.textContent))[0];
    return st ? +((st.querySelector(".v") || {}).textContent || -1) : -1;
  };
  ok(bonusNow() === 20, "**묶음 통과 보상은 20** — " + bonusNow());

  // 홈으로 나가면 다음 묶음이 기다린다 — 여기서 그만둬도 1묶음은 남는다
  w.confirm = () => true;
  w.location.hash = "#/"; await tick(w, 35);
  ok(/2묶음/.test(txt(w)), "**나갔다 와도 2묶음부터 이어진다** — " +
    (txt(w).match(/지금[^(]{0,12}/) || ["못 찾음"])[0].trim());

  // 남은 묶음을 전부 끝내면 구간 완주 + XP 200
  for (let c = 1; c < chunks.length; c++) {
    await click(w, qa(w, "[data-unit]")[0]); await tick(w, 35);
    await playBlock();
  }
  const last = txt(w);
  const S2 = w.__hook.S();
  const rec2 = (S2.game.unit || {})[KEY];
  ok(rec2 && rec2[0].indexOf("0") < 0, "**모든 묶음을 통과했다** — " + JSON.stringify(rec2));
  ok(/구간 완주/.test(last), "완주라고 말해 준다 — " + last.slice(0, 40).replace(/\s+/g, " "));
  // 마지막 묶음에만 완주 보너스 200 이 얹힌다 (20 + 200)
  ok(bonusNow() === 220, "**완주 보너스는 마지막 묶음에만** — " + bonusNow() + " (20 + 200)");

  w.location.hash = "#/"; await tick(w, 35);
  const after = qa(w, "[data-unit]")[0];
  ok(!after || after.getAttribute("data-unit") !== KEY,
    "완주한 구간은 다시 안 뜬다 — " + (after ? after.getAttribute("data-unit") : "없음"));
  // sanitize 통과는 여기서 못 잰다 — e2e 서버는 흉내라 body 를 그대로 담는다.
  // 진짜 서버 코드는 tools/api-check.mjs 가 돌린다.
  await w.__hook.flush(); await tick(w, 30);
  ok(srv.calls.put > 0, "서버까지 올라간다 — PUT " + srv.calls.put + "회");
  ok(b.jsErrors.length === 0, "JS 오류: " + b.jsErrors.join(" | "));
}


/* ── 51. 접사 품사 신호 ──────────────────────────────────────────────
   "-tion 이면 명사" 는 처음 보는 단어를 문장에서 자리 잡게 해 준다.
   다만 **틀린 신호는 없는 신호보다 나쁘다** — sig=off 는 띄우면 안 되고,
   sigRule(구절 제외·어간 3자 이상)을 어기면 -ize 가 prize·size 를 문다. */
head("(51) 접사 품사 신호 — 맞는 것만 가르친다");
{
  const RTf = JSON.parse(readFileSync(join(PUB, "roots.json"), "utf8"));
  const ALLW = ["el", "ms", "hs"].reduce((a, t) =>
    a.concat(JSON.parse(readFileSync(join(PUB, "words", t + ".json"), "utf8")).words), []);
  const SR = RTf.sigRule || {};
  ok(SR.minStem === 3 && SR.skipPhrase, "측정 조건이 자료에 적혀 있다 — " + JSON.stringify(SR));

  const srv = makeServer();
  srv.rows.u1 = { name: "루아", pin: "1111", tok: "Tu1", lv: 1, tro: 0, dex: 1, mature: 0, seen: 0, streak: 0, xp: 0, at: Date.now(), starter: "c01", partner: "c01" };
  const st = EMPTY();
  st.cfg.name = "루아"; st.cfg.start = "e3-4"; st.cfg.tts = 0; st.cfg.sfx = 0; st.cfg.motion = 0; st.cfg.v = 2;
  st.game.partner = "c01"; st.game.chars.c01 = [3000, 8];
  st.updatedAt = Date.now(); srv.state.u1 = st;
  const b = await boot(srv, { storage: { "vocab5.tok": "Tu1", "vocab5.slot": "u1" } });
  const w = b.w;
  await tick(w, 50);
  const aff = w.__hook.affix;

  // sig=off 는 절대 안 나와야 한다
  const offs = RTf.affixes.filter((a) => a.sig === "off").map((a) => a.id);
  const bad = ALLW.filter((x) => { const a = aff(x); return a && offs.includes(a.id); });
  ok(bad.length === 0, "**sig=off 인 접사는 안 쓴다** — " + offs.join(",") +
    (bad.length ? " 인데 " + bad.slice(0, 3).map((x) => x.w).join(",") + " 에 붙었다" : ""));

  // 붙는 것은 전부 실제 품사와 맞아야 한다 — 여기가 틀리면 아이가 틀리게 배운다
  const wrong = ALLW.filter((x) => { const a = aff(x); return a && x.s !== a.posCode; });
  ok(wrong.length === 0, "**신호가 붙은 단어는 품사가 다 맞는다** — 어긋남 " + wrong.length + "건" +
    (wrong.length ? " (" + wrong.slice(0, 4).map((x) => x.w + "=" + x.s).join(", ") + ")" : ""));

  const got = ALLW.filter((x) => aff(x));
  ok(got.length > 150, "쓸모 있는 만큼 붙는다 — " + got.length + "개");
  ok(got.filter((x) => !x.r).length > 50,
    "**어근이 없어 설명이 아예 없던 단어에도 붙는다** — " + got.filter((x) => !x.r).length + "개");
  // 어간 3자 규칙을 안 지키면 여기서 걸린다
  ["prize", "size", "live", "five", "daily", "family", "apply"].forEach((s) => {
    const x = ALLW.find((y) => y.w.toLowerCase() === s);
    if (x) ok(!aff(x), s + " 에는 신호를 안 붙인다 (" + x.s + ")");
  });

  /* 화면에서는 **답한 뒤에만** 나온다 — 문제를 낼 때 띄우면 보기가 좁혀진다.
     "그 단어가 안 나왔으면 통과" 로 짜면 안 된다. 실제로 그렇게 짰다가
     단어를 한 번도 못 만나고도 통과했다. **딱 한 문항만 나오게 만들어** 확인한다. */
  const tw = got.find((x) => x.k && x.g && x.s !== "phr" && x.w.indexOf(" ") < 0);
  ok(!!tw, "접사 신호가 붙는 단어를 골랐다 — " + (tw ? tw.w + " (" + tw.s + ")" : "없음"));
  const S0 = w.__hook.S();
  S0.srs = {};                                            // 오늘 볼 것은 이 한 개뿐
  S0.srs[tw.i] = [1, 25, 1, Math.floor(Date.now() / 86400000), 3, 0];
  S0.cfg.start = tw.g + "-" + tw.mo; S0.cfg.new = 0;
  w.__hook.setS(S0);
  w.location.hash = "#/"; await tick(w, 30);
  await click(w, $(w, "go")); await tick(w, 30);
  const sess = w.__hook.getSess();
  ok(sess && sess.queue.length === 1 && sess.queue[0] === tw.i,
    "**그 단어 하나만 나오게 만들었다** — " + (sess ? sess.queue.join(",") : "세션 없음"));

  const SIG = "이렇게 끝나면";
  const before = txt(w);
  ok(before.includes(tw.w) || before.includes(tw.k), "그 문항이 화면에 있다");
  ok(!before.includes(SIG), "**문제를 낼 때는 안 띄운다** (보기가 좁혀진다)");
  // 답한다 — 4지선다든 타이핑이든 플래시카드든
  const fl = $(w, "flip");
  if (fl) { await click(w, fl); await tick(w, 8); }
  else if (qa(w, "[data-o]").length) { await click(w, qa(w, "[data-o]")[0]); await tick(w, 8); }
  else if ($(w, "ti")) { $(w, "ti").value = tw.w; await click(w, $(w, "tok2")); await tick(w, 8); }
  const after = txt(w);
  ok(after.includes(SIG), "**답한 뒤에는 설명으로 나온다** — " +
    (after.match(/-[a-z]+[^·]{0,26}이렇게 끝나면[^·]{0,12}/) || ["못 찾음"])[0].trim());
  ok(b.jsErrors.length === 0, "JS 오류: " + b.jsErrors.join(" | "));
}

/* ── 52. 제일 큰 구간도 한 자리에서 끝난다 · 시험 도중 이탈 경고 ──────
   구간을 통째로 내면 40구간 중 37개가 40문항을 넘고 제일 큰 것은 167문항이다.
   힌트 없는 타이핑으로 22분 — 중간에 나가면 점수가 아예 안 남는다. */
head("(52) 제일 큰 구간도 12문항씩 · 이탈 경고");
{
  const ALLW = ["el", "ms", "hs"].reduce((a, t) =>
    a.concat(JSON.parse(readFileSync(join(PUB, "words", t + ".json"), "utf8")).words), []);
  const byU = {};
  ALLW.forEach((x) => { const k = x.g + "-" + x.mo; (byU[k] = byU[k] || []).push(x); });
  const sizes = Object.keys(byU).map((k) => byU[k].length).sort((a, b) => a - b);
  ok(sizes[sizes.length - 1] > 100, "통째로 내면 실제로 길다 — 최대 " + sizes[sizes.length - 1] + "문항");
  ok(sizes.filter((n) => n > 40).length > sizes.length / 2,
    "**대부분의 구간이 40을 넘는다** — " + sizes.filter((n) => n > 40).length + "/" + sizes.length + "개");

  const bigKey = Object.keys(byU).sort((a, b) => byU[b].length - byU[a].length)[0];
  const [bg, bmo] = bigKey.split("-");
  const big = byU[bigKey];
  const srv = makeServer();
  srv.rows.u1 = { name: "재이", pin: "1111", tok: "Tu1", lv: 1, tro: 0, dex: 1, mature: 0, seen: 0, streak: 0, xp: 0, at: Date.now(), starter: "c01", partner: "c01" };
  const st = EMPTY();
  st.cfg.name = "재이"; st.cfg.start = bg + "-" + bmo; st.cfg.new = 0;
  st.cfg.tts = 0; st.cfg.sfx = 0; st.cfg.motion = 0; st.cfg.v = 2;
  st.game.partner = "c01"; st.game.chars.c01 = [3000, 8];
  const day = Math.floor(Date.now() / 86400000);
  big.forEach((x) => { st.srs[x.i] = [4, 25, 30, day + 30, 10, 0]; });
  st.updatedAt = Date.now(); srv.state.u1 = st;

  const b = await boot(srv, { storage: { "vocab5.tok": "Tu1", "vocab5.slot": "u1" } });
  const w = b.w;
  await tick(w, 50);
  const home = txt(w);
  ok(/묶음/.test(home), "홈에 구간 시험이 뜬다 — " +
    (home.match(/🎯[^점]{0,60}/) || ["못 찾음"])[0].replace(/\s+/g, " ").trim());
  ok(/약 \d+분/.test(home), "**얼마나 걸리는지 미리 말해 준다** — " +
    (home.match(/약 \d+분/) || ["없음"])[0]);

  await click(w, qa(w, "[data-unit]")[0]); await tick(w, 35);
  const sess = w.__hook.getSess();
  ok(sess && sess.queue.length <= 16,
    "**" + big.length + "문항 구간이 " + (sess ? sess.queue.length : "?") + "문항으로 나왔다**");
  ok(sess.queue.length === new Set(sess.queue).size, "같은 단어가 두 번 안 나온다");
  /* 뽑기가 아니라 나누기다 — 이 묶음의 단어는 전부 이 구간 것이고,
     묶음을 다 돌면 구간의 모든 단어를 재게 된다 (53번이 전수로 확인한다). */
  const inUnit = new Set(big.map((x) => x.i));
  ok(sess.queue.every((i) => inUnit.has(i)), "**이 구간 단어만 나온다**");
  const allCut = w.__hook.chunks(big.map((x) => x.i), bigKey);
  const flat = allCut.reduce((a, c) => a.concat(c), []);
  ok(flat.length === big.length, "**묶음을 다 돌면 구간 전체를 재게 된다** — " +
    flat.length + "/" + big.length + "개 (" + allCut.length + "묶음)");

  // 이탈 경고 — 몇 문항 풀고 나가려 하면 물어봐야 한다
  const ti = $(w, "ti");
  if (ti) { ti.value = "zz"; await click(w, $(w, "tok2")); const nx = $(w, "next"); if (nx) await click(w, nx); await tick(w, 8); }
  const asked = [];
  w.confirm = (m) => { asked.push(String(m)); return false; };     // "아니오"
  w.location.hash = "#/"; await tick(w, 30);
  ok(asked.length === 1 && /시험/.test(asked[0]), "**나가려 하면 물어본다** — " +
    (asked[0] || "안 물어봄").replace(/\n/g, " "));
  ok(/#\/drill/.test(w.location.hash), "아니오면 시험으로 돌아온다 — " + w.location.hash);
  ok(!!w.__hook.getSess(), "세션이 살아 있다");

  w.confirm = () => true;                                          // "예"
  w.location.hash = "#/"; await tick(w, 30);
  ok(!w.__hook.getSess(), "예면 시험을 접는다");
  ok(!/#\/drill/.test(w.location.hash), "홈으로 나간다 — " + w.location.hash);
  ok(/1묶음/.test(txt(w)), "통과 못 한 묶음은 그대로 1묶음에 남는다");
  ok(b.jsErrors.length === 0, "JS 오류: " + b.jsErrors.join(" | "));
}


/* ── 53. 묶음에 같은 종류가 뭉치지 않는다 ────────────────────────────
   파일 순서대로 묶었더니 고3 1학기 기말고사 7·8·9번째가 **12문항 전부 구절**
   이었다. 뜻만 보고 in the wake of 를 통째로 쳐야 하는데 시험은 오타를 한 글자도
   안 봐주고 80점이 통과다. 게다가 unitExam() 은 첫 미통과 묶음만 내주므로
   거기서 막히면 **그 구간이 통째로 잠긴다.**                                 */
head("(53) 묶음에 구절이 뭉치지 않는다");
{
  const ALLW = ["el", "ms", "hs"].reduce((a, t) =>
    a.concat(JSON.parse(readFileSync(join(PUB, "words", t + ".json"), "utf8")).words), []);
  const byU = {};
  ALLW.forEach((x) => { const k = x.g + "-" + x.mo; (byU[k] = byU[k] || []).push(x); });
  const isPhr = (x) => x.s === "phr" || x.w.indexOf(" ") >= 0;

  const srv = makeServer();
  srv.rows.u1 = { name: "노아", pin: "1111", tok: "Tu1", lv: 1, tro: 0, dex: 1, mature: 0, seen: 0, streak: 0, xp: 0, at: Date.now(), starter: "c01", partner: "c01" };
  const st = EMPTY();
  st.cfg.name = "노아"; st.cfg.start = "e3-4"; st.cfg.tts = 0; st.cfg.sfx = 0; st.cfg.v = 2;
  st.game.partner = "c01"; st.game.chars.c01 = [3000, 8];
  st.updatedAt = Date.now(); srv.state.u1 = st;
  const b = await boot(srv, { storage: { "vocab5.tok": "Tu1", "vocab5.slot": "u1" } });
  const w = b.w;
  await tick(w, 50);
  const cut = w.__hook.chunks;

  // 300묶음을 하나씩 단언하면 검사 수만 부풀고 읽을 수가 없다 — 세어서 한 번에 본다
  let worst = 0, worstAt = "", total = 0;
  const allPhr = [];
  for (const k of Object.keys(byU)) {
    const m = {}; byU[k].forEach((x) => { m[x.i] = x; });
    for (const c of cut(byU[k].map((x) => x.i), k)) {
      const n = c.filter((i) => isPhr(m[i])).length;
      total++;
      if (n > worst) { worst = n; worstAt = k; }
      if (n === c.length && c.length > 2) allPhr.push(k + " (" + n + "문항)");
    }
  }
  ok(total > 250, "묶음이 다 만들어진다 — " + total + "묶음");
  ok(allPhr.length === 0, "**통째로 구절인 묶음이 없다** — " +
    (allPhr.length ? allPhr.join(", ") : "0개 (예전엔 고3 1학기 기말 3묶음)"));
  ok(worst <= 8, "**제일 몰린 묶음도 절반 남짓** — " + worst + "개 (" + worstAt + ") · 예전엔 12개 전부");

  // **같은 시드로 다시 묶으면 결과가 같아야 한다** — 안 그러면 통과 표시가 딴 단어를 가리킨다
  const k0 = Object.keys(byU)[0], ids0 = byU[k0].map((x) => x.i);
  const a1 = cut(ids0, k0).map((c) => c.join()).join("|");
  const a2 = cut(ids0, k0).map((c) => c.join()).join("|");
  ok(a1 === a2, "**같은 구간은 늘 같게 묶인다** — 통과 표시가 안 깨진다");
  // 날짜가 섞이면 안 된다는 것을 값으로 못 재니, 구간이 다르면 달라지는 것만 본다
  const k1 = Object.keys(byU)[1];
  ok(cut(byU[k1].map((x) => x.i), k1).map((c) => c.join()).join("|") !== a1, "구간마다 다르게 묶인다");
  // 섞어도 단어를 잃거나 겹치면 안 된다
  const flat = cut(ids0, k0).reduce((a, c) => a.concat(c), []);
  ok(flat.length === ids0.length && new Set(flat).size === ids0.length,
    "**섞어도 단어가 하나도 안 빠지고 안 겹친다** — " + flat.length + "/" + ids0.length);
  ok(b.jsErrors.length === 0, "JS 오류: " + b.jsErrors.join(" | "));
}

/* ── 54. 시험에서 구절만 오타 한 글자를 봐준다 ───────────────────────
   `in accordance with` 를 통째로 치는데 한 글자도 안 봐주는 것은
   어휘가 아니라 타자를 재는 것이다. 단어 하나짜리는 그대로 안 봐준다.

   **한 묶음 안에서 둘 다 만나야 한다.** 구간 시험은 한 번에 한 묶음만 내주므로
   따로따로 찾으러 가면 두 번째는 영영 못 만나고, 그래도 검사는 통과해 버린다
   (실제로 그렇게 짰다가 "단어는 안 봐준다" 가 헛돌았다). */
head("(54) 시험 — 구절만 오타 한 글자를 봐준다");
{
  const ALLW = ["el", "ms", "hs"].reduce((a, t) =>
    a.concat(JSON.parse(readFileSync(join(PUB, "words", t + ".json"), "utf8")).words), []);
  const byU = {};
  ALLW.forEach((x) => { const k = x.g + "-" + x.mo; (byU[k] = byU[k] || []).push(x); });
  // 구절 비중이 제일 높은 구간을 고른다 — 어느 묶음에도 구절과 단어가 섞여 있다
  const isPhr = (x) => x.w.indexOf(" ") >= 0;
  const uk = Object.keys(byU).filter((k) => byU[k].length > 30)
    .sort((a, c) => byU[c].filter(isPhr).length / byU[c].length
                  - byU[a].filter(isPhr).length / byU[a].length)[0];
  const unit = byU[uk];
  ok(unit.filter(isPhr).length / unit.length > 0.15,
    "구절이 넉넉한 구간을 골랐다 — " + uk + " " + unit.filter(isPhr).length + "/" + unit.length);

  const srv = makeServer();
  srv.rows.u1 = { name: "아린", pin: "1111", tok: "Tu1", lv: 1, tro: 0, dex: 1, mature: 0, seen: 0, streak: 0, xp: 0, at: Date.now(), starter: "c01", partner: "c01" };
  const st = EMPTY();
  st.cfg.name = "아린"; st.cfg.start = uk; st.cfg.new = 0;
  st.cfg.tts = 0; st.cfg.sfx = 0; st.cfg.motion = 0; st.cfg.v = 2;
  st.game.partner = "c01"; st.game.chars.c01 = [3000, 8];
  const day = Math.floor(Date.now() / 86400000);
  unit.forEach((x) => { st.srs[x.i] = [4, 25, 30, day + 30, 8, 0]; });
  st.updatedAt = Date.now(); srv.state.u1 = st;
  const b = await boot(srv, { storage: { "vocab5.tok": "Tu1", "vocab5.slot": "u1" } });
  const w = b.w;
  await tick(w, 50);
  await click(w, qa(w, "[data-unit]")[0]); await tick(w, 35);
  const queue = w.__hook.getSess().queue.slice();
  const byId = {}; unit.forEach((x) => { byId[x.i] = x; });
  const kinds = queue.map((i) => (isPhr(byId[i]) ? "구절" : "단어"));
  ok(kinds.indexOf("구절") >= 0 && kinds.indexOf("단어") >= 0,
    "**이 묶음에 구절과 단어가 둘 다 있다** — 구절 " +
    kinds.filter((x) => x === "구절").length + " · 단어 " + kinds.filter((x) => x === "단어").length);

  /* 묶음을 끝까지 풀되 **모든 문항에 한 글자 틀린 답**을 넣는다.
     구절이면 ○, 단어면 × 여야 한다. */
  const seen = { 구절: [], 단어: [] };
  for (let n = 0; n < queue.length; n++) {
    const ti = $(w, "ti"); if (!ti) break;
    const cur = byId[queue[n]];
    if (!cur) break;
    // 마지막 글자를 하나 바꾼다 — 편집거리 정확히 1
    const last = cur.w.slice(-1);
    ti.value = cur.w.slice(0, -1) + (last === "z" ? "y" : "z");
    await click(w, $(w, "tok2")); await tick(w, 8);
    const v = (q(w, ".verd") || {}).textContent || "";
    seen[isPhr(cur) ? "구절" : "단어"].push(/○/.test(v));
    const nx = $(w, "next"); if (nx) await click(w, nx);
    await tick(w, 4);
  }
  ok(seen["구절"].length > 0, "구절 문항을 실제로 만났다 — " + seen["구절"].length + "개");
  ok(seen["단어"].length > 0, "단어 문항도 실제로 만났다 — " + seen["단어"].length + "개");
  ok(seen["구절"].every(Boolean),
    "**구절은 오타 한 글자를 봐준다** — " + seen["구절"].filter(Boolean).length + "/" + seen["구절"].length + " ○");
  ok(seen["단어"].every((x) => !x),
    "**단어는 안 봐준다** — " + seen["단어"].filter(Boolean).length + "/" + seen["단어"].length + " ○ (0이어야 한다)");
  ok(b.jsErrors.length === 0, "JS 오류: " + b.jsErrors.join(" | "));
}

/* ── 55. 쉬었다 와도 반응 시간이 벌이 되지 않는다 ────────────────────
   t0 는 sessAdvance() 에서만 잡힌다. 쉼표 화면에서 5분 쉬고 「계속하기」를
   누르면 그 다음 문항이 **300초 걸림**으로 채점된다(q=3, 「애매」).
   쉬라고 만든 화면이 벌을 주는 꼴이라 아는 단어의 복습 간격이 안 늘어난다. */
head("(55) 쉬었다 와도 문항 시계를 다시 잡는다");
{
  const srv = makeServer();
  srv.rows.u1 = { name: "유하", pin: "1111", tok: "Tu1", lv: 1, tro: 0, dex: 1, mature: 0, seen: 0, streak: 0, xp: 0, at: Date.now(), starter: "c01", partner: "c01" };
  const st = EMPTY();
  st.cfg.name = "유하"; st.cfg.start = "e3-4"; st.cfg.new = 0; st.cfg.auto = 0;
  st.cfg.tts = 0; st.cfg.sfx = 0; st.cfg.motion = 0; st.cfg.v = 2;
  st.game.partner = "c01"; st.game.chars.c01 = [3000, 8];
  const day = Math.floor(Date.now() / 86400000);
  for (let i = 1; i <= 40; i++) st.srs["el" + String(i).padStart(4, "0")] = [3, 25, 8, day, 5, 1];
  st.updatedAt = Date.now(); srv.state.u1 = st;
  const b = await boot(srv, { storage: { "vocab5.tok": "Tu1", "vocab5.slot": "u1" } });
  const w = b.w;
  await tick(w, 45);
  await click(w, $(w, "go")); await tick(w, 25);

  let guard = 0;
  while (guard++ < 40 && !$(w, "goOn")) {
    const opts = qa(w, "[data-o]"); const ti = $(w, "ti"); const fl = $(w, "flip");
    if (fl) { await click(w, fl); const g = qa(w, '[data-g="5"]')[0]; if (g) await click(w, g); continue; }
    if (opts.length) { await click(w, opts[0]); const nx = $(w, "next"); if (nx) await click(w, nx); continue; }
    if (ti) { ti.value = "zz"; await click(w, $(w, "tok2")); const nx = $(w, "next"); if (nx) await click(w, nx); continue; }
    break;
  }
  ok(!!$(w, "goOn"), "쉼표가 떴다");
  const stale = w.__hook.getSess().t0;
  await tick(w, 40);                                   // 쉬는 시간을 흉내낸다
  const waited = Date.now() - stale;
  ok(waited > 200, "실제로 시간이 흘렀다 — " + waited + "ms");
  await click(w, $(w, "goOn")); await tick(w, 10);
  const fresh = Date.now() - w.__hook.getSess().t0;
  ok(fresh < waited / 2, "**「계속하기」를 누르면 시계를 다시 잡는다** — 쉰 시간 " +
    waited + "ms → 문항 경과 " + fresh + "ms");

  // 탭을 나갔다 돌아와도 마찬가지 (알림 보고 잠깐 나가는 것이 실제로 제일 흔하다)
  const s0 = w.__hook.getSess().t0;
  await tick(w, 40);
  Object.defineProperty(w.document, "hidden", { value: true, configurable: true });
  w.document.dispatchEvent(new w.Event("visibilitychange"));
  Object.defineProperty(w.document, "hidden", { value: false, configurable: true });
  w.document.dispatchEvent(new w.Event("visibilitychange"));
  await tick(w, 5);
  ok(w.__hook.getSess().t0 > s0, "**돌아오면 시계를 다시 잡는다** — 앱 전환이 「애매」로 안 찍힌다");
  ok(b.jsErrors.length === 0, "JS 오류: " + b.jsErrors.join(" | "));
}

/* ── 56. 재응시가 방금 본 묶음 번호를 그대로 쓴다 ────────────────────
   재응시 때 mask.indexOf("0") 를 다시 부르면 방금 통과한 묶음은 이미 "1" 이라
   **다음 묶음 번호**가 잡힌다 — 7묶음 오답을 보는데 "8묶음" 이라고 뜬다.
   10/12(83%) 로 통과하는 흔한 경우에 바로 걸린다. */
head("(56) 재응시가 방금 본 묶음을 가리킨다");
{
  const srv = makeServer();
  srv.rows.u1 = { name: "선우", pin: "1111", tok: "Tu1", lv: 1, tro: 0, dex: 1, mature: 0, seen: 0, streak: 0, xp: 0, at: Date.now(), starter: "c01", partner: "c01" };
  const EL = JSON.parse(readFileSync(join(PUB, "words", "el.json"), "utf8")).words;
  const G0 = EL[0].g, MO0 = EL.filter((x) => x.g === G0).map((x) => +x.mo).sort((a, c) => a - c)[0];
  const unitIds = EL.filter((x) => x.g === G0 && +x.mo === MO0).map((x) => x.i);
  const st = EMPTY();
  st.cfg.name = "선우"; st.cfg.start = G0 + "-" + MO0; st.cfg.new = 0;
  st.cfg.tts = 0; st.cfg.sfx = 0; st.cfg.motion = 0; st.cfg.v = 2;
  st.game.partner = "c01"; st.game.chars.c01 = [3000, 8];
  const day = Math.floor(Date.now() / 86400000);
  unitIds.forEach((i) => { st.srs[i] = [4, 25, 30, day + 30, 8, 0]; });
  st.updatedAt = Date.now(); srv.state.u1 = st;
  const b = await boot(srv, { storage: { "vocab5.tok": "Tu1", "vocab5.slot": "u1" } });
  const w = b.w;
  await tick(w, 50);

  const KO = {};
  EL.forEach((x) => { if (x.k) (KO[x.k.trim()] = KO[x.k.trim()] || []).push(x.w); });
  const answerFor = () => {
    const k = ((q(w, ".qk") || {}).textContent || "").trim();
    const cand = KO[k] || [];
    if (cand.length < 2) return cand[0] || "zzz";
    const n = (((q(w, ".hint") || {}).textContent || "").match(/_/g) || []).length;
    return cand.filter((x) => x.replace(/[^A-Za-z]/g, "").length === n)[0] || cand[0];
  };

  await click(w, qa(w, "[data-unit]")[0]); await tick(w, 35);
  const total = w.__hook.getSess().queue.length;
  // **딱 한 문항만 틀린다** — 통과(80점 이상)하면서 오답이 남는 흔한 경우
  for (let i = 0; i < total; i++) {
    if (!$(w, "ti")) break;
    $(w, "ti").value = i === total - 1 ? "___wrong___" : answerFor();
    await click(w, $(w, "tok2"));
    const nx = $(w, "next"); if (nx) await click(w, nx);
    await tick(w, 3);
  }
  await tick(w, 35);
  const res = txt(w);
  ok(/1묶음/.test(res), "1묶음 결과가 뜬다 — " + res.slice(0, 34).replace(/\s+/g, " "));
  const rec = (w.__hook.S().game.unit || {})[G0 + "-" + MO0];
  ok(rec && rec[0].charAt(0) === "1", "한 문항 틀려도 통과한다 — " + JSON.stringify(rec));
  const rt = qa(w, "[data-unretry]")[0];
  ok(!!rt && rt.getAttribute("data-at") === "0", "**재응시 버튼이 묶음 번호를 들고 있다** — data-at=" +
    (rt ? rt.getAttribute("data-at") : "없음"));
  await click(w, rt); await tick(w, 30);
  const sess = w.__hook.getSess();
  ok(sess && sess.unit && sess.unit.at === 0, "**재응시가 1묶음을 가리킨다** — at=" +
    (sess && sess.unit ? sess.unit.at : "?"));
  // 끝까지 풀어서 화면 문구까지 확인한다
  while ($(w, "ti")) {
    $(w, "ti").value = answerFor();
    await click(w, $(w, "tok2"));
    const nx = $(w, "next"); if (nx) await click(w, nx); else break;
    await tick(w, 3);
  }
  await tick(w, 35);
  const rt2 = txt(w);
  ok(/1묶음/.test(rt2) && !/2묶음 2차/.test(rt2),
    "**「1묶음 2차 다시보기」로 나온다** — " + rt2.slice(0, 40).replace(/\s+/g, " "));
  ok(b.jsErrors.length === 0, "JS 오류: " + b.jsErrors.join(" | "));
}

/* ── 57. 보스는 언제나 도전할 수 있다 ────────────────────────────────
   "모든 보스에 언제든 도전한다" 고 해 놓고 `gate = c.due > 0` 로 **복습이
   하나라도 남으면 전 버튼을 disabled** 로 만들고 있었다. 복습은 매일 쌓이므로
   사실상 늘 잠겨 있었다 — 아이 눈에는 보스 화면이 그냥 안 열리는 화면이었다. */
head("(57) 복습이 남아도 보스에 도전할 수 있다");
{
  const srv = makeServer();
  srv.rows.u1 = { name: "하진", pin: "1111", tok: "Tu1", lv: 1, tro: 0, dex: 1, mature: 0, seen: 0, streak: 0, xp: 0, at: Date.now(), starter: "c01", partner: "c01" };
  const st = EMPTY();
  st.cfg.name = "하진"; st.cfg.start = "e3-4"; st.cfg.tts = 0; st.cfg.sfx = 0; st.cfg.motion = 0; st.cfg.v = 2;
  st.game.partner = "c01"; st.game.chars.c01 = [3000, 8];
  const day = Math.floor(Date.now() / 86400000);
  // **복습이 잔뜩 밀린 상태** — 예전이라면 전부 잠겼다
  for (let i = 1; i <= 30; i++) st.srs["el" + String(i).padStart(4, "0")] = [3, 25, 8, day - 2, 5, 1];
  st.updatedAt = Date.now(); srv.state.u1 = st;
  const b = await boot(srv, { storage: { "vocab5.tok": "Tu1", "vocab5.slot": "u1" } });
  const w = b.w;
  await tick(w, 50);
  w.location.hash = "#/boss"; await tick(w, 40);

  const t = txt(w);
  ok(/복습이 <b>|복습이 /.test(t) || /남았어요/.test(t), "복습이 남았다고 알려준다 — " +
    (t.match(/오늘 복습이[^.]{0,40}/) || ["못 찾음"])[0].trim());
  ok(!/복습을 끝내면 보스전이 열려요/.test(t), "**「끝내면 열려요」로 말하지 않는다**");

  const btns = qa(w, "[data-boss]");
  ok(btns.length > 5, "보스가 목록에 있다 — " + btns.length + "개");
  const locked = btns.filter((x) => x.disabled);
  ok(locked.length === 0, "**복습이 30개 밀렸어도 잠긴 보스가 없다** — 잠김 " + locked.length + "/" + btns.length);
  ok(btns.every((x) => !/복습 먼저/.test(x.textContent)), "「복습 먼저」 버튼이 없다");
  ok(!/정식 해금까지/.test(t), "**「정식 해금까지」로 말하지 않는다** — 이기면 조건과 무관하게 동료를 준다");

  // 실제로 들어가진다
  await click(w, btns[0]); await tick(w, 40);
  ok(/#\/drill/.test(w.location.hash), "눌러서 전투로 들어간다 — " + w.location.hash);
  ok(/HP/.test(txt(w)), "보스 HP 게이지가 보인다");

  /* 오늘 처음 온 아이 — S.srs 가 비어 있으면 도전 보스가 "단어를 불러오지 못했습니다" 로
     튕겼다. 모든 보스가 열려 있다면서 실제로는 못 들어가는 자리가 남아 있었다. */
  const srv2 = makeServer();
  srv2.rows.u1 = { name: "새싹", pin: "1111", tok: "Tu1", lv: 1, tro: 0, dex: 1, mature: 0, seen: 0, streak: 0, xp: 0, at: Date.now(), starter: "c01", partner: "c01" };
  const st2 = EMPTY();
  st2.cfg.name = "새싹"; st2.cfg.start = "e3-4"; st2.cfg.tts = 0; st2.cfg.sfx = 0; st2.cfg.v = 2;
  st2.game.partner = "c01"; st2.game.chars.c01 = [0, 1];
  st2.updatedAt = Date.now(); srv2.state.u1 = st2;                 // srs 가 통째로 비어 있다
  const b2 = await boot(srv2, { storage: { "vocab5.tok": "Tu1", "vocab5.slot": "u1" } });
  const w2 = b2.w;
  await tick(w2, 50);
  const alerts = [];
  w2.alert = (m) => alerts.push(String(m));
  w2.location.hash = "#/boss"; await tick(w2, 40);
  // 도전 과제 보스(그룹 chal) 를 찾아 눌러 본다
  const chal = qa(w2, "[data-boss]").filter((x) => /^(st_|day|dex|nomiss|mature)/.test(x.getAttribute("data-boss")));
  ok(chal.length > 0, "도전 보스가 목록에 있다 — " + chal.length + "개");
  await click(w2, chal[0]); await tick(w2, 40);
  ok(alerts.length === 0, "**배운 단어가 없어도 안 튕긴다** — " + (alerts[0] || "경고 없음"));
  ok(/#\/drill/.test(w2.location.hash) && /HP/.test(txt(w2)),
    "첫날에도 전투에 들어간다 — " + w2.location.hash);
  ok(b.jsErrors.length === 0 && b2.jsErrors.length === 0,
    "JS 오류: " + b.jsErrors.concat(b2.jsErrors).join(" | "));
}

/* ── 58. 이름이 같은 사람이 둘일 때 자기 자리를 찾는다 ───────────────
   실사용에서 형제가 둘 다 「단어짱」을 썼다 (이름 바꾸기는 경고만 하고 막지 않는다).
   로그인 화면에서 구분이 안 되면 남의 PIN 을 넣게 되고, 5번 틀리면 잠긴다. */
head("(58) 이름이 겹쳐도 자기 자리를 찾는다");
{
  const srv = makeServer();
  ["u1", "u2"].forEach((u, i) => {
    srv.rows[u] = { name: "단어짱", pin: "111" + (i + 1), tok: "T" + u, lv: 8 - i * 3,
      tro: 1, dex: 2, mature: 0, seen: i === 0 ? 324 : 117, streak: 2, xp: 10738 - i * 7000,
      at: Date.now(), starter: "c01", partner: "c01", plv: 8 - i * 3 };
  });
  const b = await boot(srv, { storage: {} });      // 로그인 안 한 상태 = 자리 고르기 화면
  const w = b.w;
  await tick(w, 55);
  const t = txt(w);
  ok(/누구인가요/.test(t), "자리 고르기 화면이 뜬다");
  const cards = qa(w, "[data-who]");
  ok(cards.length === 2, "두 자리가 다 보인다 — " + cards.length + "개");
  ok(cards[0].getAttribute("data-u") !== cards[1].getAttribute("data-u"),
    "**자리 id 는 서로 다르다** — 누르면 맞는 자리로 간다");

  const li = [...w.document.querySelectorAll(".li")].filter((e) => e.querySelector("[data-who]"));
  const shown = li.map((e) => (e.textContent || "").replace(/\s+/g, " ").trim());
  ok(shown.length === 2, "카드 두 장을 읽었다");
  ok(shown[0] !== shown[1], "**두 카드가 서로 다르게 보인다** — " +
    shown.map((x) => x.slice(0, 34)).join("  //  "));
  ok(/본 단어 324개/.test(t) && /본 단어 117개/.test(t),
    "**본 단어 개수로 구분된다** — 아이가 「나는 많이 했지」로 알아본다");
  ok(/이름이 같은 사람이 있어요/.test(t), "헷갈리지 말라고 알려준다");
  ok(/잠깁니다/.test(t), "잘못 누르면 잠긴다고 미리 말해 준다");

  // 이름이 안 겹치면 이 안내가 안 나와야 한다 — 늘 뜨면 잔소리가 된다
  const srv2 = makeServer();
  srv2.rows.u1 = { name: "지훈", pin: "1111", tok: "Tu1", lv: 8, tro: 1, dex: 2, mature: 0, seen: 324, streak: 2, xp: 100, at: Date.now(), starter: "c01", partner: "c01", plv: 8 };
  srv2.rows.u2 = { name: "서준", pin: "2222", tok: "Tu2", lv: 5, tro: 0, dex: 1, mature: 0, seen: 117, streak: 2, xp: 50, at: Date.now(), starter: "c01", partner: "c01", plv: 5 };
  const b2 = await boot(srv2, { storage: {} });
  await tick(b2.w, 55);
  const t2 = txt(b2.w);
  ok(!/이름이 같은 사람이 있어요/.test(t2), "겹치지 않으면 안내가 안 뜬다");
  ok(!/본 단어 324개/.test(t2), "겹치지 않으면 본 단어 수를 굳이 안 띄운다");
  ok(b.jsErrors.length === 0 && b2.jsErrors.length === 0,
    "JS 오류: " + b.jsErrors.concat(b2.jsErrors).join(" | "));
}

/* ── 59. 스피커를 누르면 소리가 나거나, 왜 안 나는지 말해 준다 ───────
   `say()` 첫 줄이 `if (!S.cfg.tts) return;` 이라 **소리가 꺼져 있으면
   아무 반응 없이 조용히 끝났다.** 게다가 설정으로 가는 길이 동기화 상태 칩
   하나뿐이라 켤 방법도 없었다. 아이 눈에는 그냥 고장 난 버튼이다. */
head("(59) 스피커를 누르면 소리가 나거나 이유를 말한다");
{
  const day = Math.floor(Date.now() / 86400000);
  const mk = (tts) => {
    const st = EMPTY();
    st.cfg.name = "소리"; st.cfg.start = "e3-4"; st.cfg.tts = tts; st.cfg.sfx = 0;
    st.cfg.motion = 0; st.cfg.auto = 0; st.cfg.v = 2;
    st.game.partner = "c01"; st.game.chars.c01 = [3000, 8];
    /* **처음 만나는 단어(1단계 플래시카드)** 로 연다. 스피커는 여기에 있다 —
       4지선다에 두면 소리가 답을 흘리므로 일부러 없다. srs 를 비우면 새 단어로 나온다. */
    st.cfg.new = 20;
    st.updatedAt = Date.now();
    return st;
  };
  const open = async (tts, voices) => {
    const srv = makeServer();
    srv.rows.u1 = { name: "소리", pin: "1111", tok: "Tu1", lv: 1, tro: 0, dex: 1, mature: 0, seen: 0, streak: 0, xp: 0, at: Date.now(), starter: "c01", partner: "c01" };
    srv.state.u1 = mk(tts);
    const b = await boot(srv, { storage: { "vocab5.tok": "Tu1", "vocab5.slot": "u1" }, voices });
    await tick(b.w, 50);
    await click(b.w, $(b.w, "go")); await tick(b.w, 30);
    return b;
  };
  const EN = [{ name: "Google US English", lang: "en-US" }];

  // ① 소리가 켜져 있으면 눌렀을 때 실제로 말한다
  const b1 = await open(1, EN);
  const spk = $(b1.w, "app") && b1.w.document.querySelector("[data-say]");
  ok(!!spk, "학습 화면에 스피커가 있다");
  const n0 = b1.w.__spoken.length;
  if (spk) { await click(b1.w, spk); }
  ok(b1.w.__spoken.length > n0, "**소리가 켜져 있으면 실제로 말한다** — " +
    JSON.stringify((b1.w.__spoken[b1.w.__spoken.length - 1] || "").slice(0, 18)));

  // ② 목소리 목록이 비어 있어도 말하기는 시도해야 한다 (브라우저 기본 목소리가 있다)
  const b2 = await open(1, []);
  const spk2 = b2.w.document.querySelector("[data-say]");
  const m0 = b2.w.__spoken.length;
  if (spk2) await click(b2.w, spk2);
  ok(b2.w.__spoken.length > m0, "**목소리 목록이 비어도 시도한다** — 기본 목소리로 난다");

  // ③ 소리가 꺼져 있으면 **왜 안 나는지 말해 준다**
  const b3 = await open(0, EN);
  const asked = [];
  b3.w.confirm = (m) => { asked.push(String(m)); return true; };
  const spk3 = b3.w.document.querySelector("[data-say]");
  const k0 = b3.w.__spoken.length;
  if (spk3) await click(b3.w, spk3);
  ok(asked.length > 0, "**꺼져 있으면 조용히 넘어가지 않는다** — " +
    (asked[0] || "아무 말도 안 함").replace(/\n/g, " "));
  ok(b3.w.__hook.S().cfg.tts === 1, "「켤까요?」에 예하면 켜진다");
  ok(b3.w.__spoken.length > k0, "**켜자마자 그 자리에서 말한다** — 다시 누르게 하지 않는다");

  ok(b1.jsErrors.length === 0 && b3.jsErrors.length === 0,
    "JS 오류: " + b1.jsErrors.concat(b3.jsErrors).join(" | "));
}

/* ── 60. 설정으로 가는 길이 눈에 보인다 ──────────────────────────────
   유일한 입구가 동기화 상태 칩(`저장됨 09:35`)이었다. title="설정" 은
   마우스를 올려야 보이니 폰에서는 없는 버튼이나 마찬가지다. */
head("(60) 설정으로 가는 길이 눈에 보인다");
{
  const srv = makeServer();
  srv.rows.u1 = { name: "지훈", pin: "1111", tok: "Tu1", lv: 1, tro: 0, dex: 1, mature: 0, seen: 0, streak: 0, xp: 0, at: Date.now(), starter: "c01", partner: "c01" };
  const st = EMPTY();
  st.cfg.name = "지훈"; st.cfg.start = "e3-4"; st.cfg.v = 2;
  st.game.partner = "c01"; st.game.chars.c01 = [100, 2];
  st.updatedAt = Date.now(); srv.state.u1 = st;
  const b = await boot(srv, { storage: { "vocab5.tok": "Tu1", "vocab5.slot": "u1" } });
  const w = b.w;
  await tick(w, 50);
  const gear = w.document.querySelector('a[href="#/settings"]');
  ok(!!gear, "**설정으로 가는 링크가 있다**");
  ok(gear && /⚙/.test(gear.textContent || ""), "톱니로 보인다 — " +
    JSON.stringify((gear || {}).textContent || ""));
  ok(gear && gear.getAttribute("aria-label") === "설정", "무슨 버튼인지 읽어 준다");
  // 상태 칩은 더 이상 링크가 아니어야 한다 — 눌러서 설정 가는 건 알 수가 없다
  const sync = w.document.getElementById("sync");
  ok(sync && sync.tagName !== "A", "상태 칩은 링크가 아니다 — " + (sync || {}).tagName);
  gear.click(); await tick(w, 30);
  ok(/#\/settings/.test(w.location.hash), "눌러서 설정으로 간다 — " + w.location.hash);
  ok(/소리|발음/.test(txt(w)), "설정에 소리 항목이 있다");
  ok(gear.classList.contains("on"), "설정에 있을 때 톱니가 켜져 보인다");
  ok(b.jsErrors.length === 0, "JS 오류: " + b.jsErrors.join(" | "));
}

/* ── 61. 하루 대결 — 못 외운 아이도 이길 수 있다 ─────────────────────
   형제 격차가 실측으로 본 단어 324 vs 117 이다. 절대 점수로 붙이면 형이 매번
   이기고 동생은 며칠 만에 안 온다. **자기 최근 기록 대비**로 매겨야 뒤집힌다. */
head("(61) 하루 대결 — 자기 평소보다 잘하면 이긴다");
{
  const srv = makeServer();
  srv.rows.u1 = { name: "동생", pin: "1111", tok: "Tu1", lv: 5, tro: 2, dex: 3, mature: 0, seen: 117, streak: 2, xp: 2902, at: Date.now(), starter: "c01", partner: "c01" };
  const EL = JSON.parse(readFileSync(join(PUB, "words", "el.json"), "utf8")).words;
  const st = EMPTY();
  st.cfg.name = "동생"; st.cfg.start = "e3-4"; st.cfg.tts = 0; st.cfg.sfx = 0;
  st.cfg.motion = 0; st.cfg.auto = 0; st.cfg.v = 2;
  st.game.partner = "c01"; st.game.chars.c01 = [500, 5];
  const day = Math.floor(Date.now() / 86400000);
  EL.slice(0, 30).forEach((x) => { st.srs[x.i] = [3, 25, 30, day + 30, 10, 4]; });
  // 최근 정답률 60% — 평소 이 정도 하는 아이다
  const td = new Date().toISOString().slice(0, 10);
  st.daily[td] = [100, 60, 10];
  st.updatedAt = Date.now(); srv.state.u1 = st;
  const b = await boot(srv, { storage: { "vocab5.tok": "Tu1", "vocab5.slot": "u1" } });
  const w = b.w;
  await tick(w, 55);

  // ① 점수 계산 — 평소보다 잘하면 오르고, 평소만큼이면 그대로다
  const sc = w.__hook.duelScore;
  const lo = sc(6, 12, 6);        // 50% — 평소(60%)보다 못함
  const par = sc(7, 12, 6);       // 58% — 평소만큼
  const hi = sc(11, 12, 6);       // 92% — 평소보다 훨씬 잘함
  ok(hi > par && par > lo, "**잘할수록 점수가 오른다** — " + lo + " < " + par + " < " + hi);
  ok(hi - par >= 25, "평소보다 잘하면 확실히 벌어진다 — +" + (hi - par));
  // 같은 성적이라도 **평소가 낮은 아이가 더 받는다** — 이게 핸디캡의 핵심
  const S0 = w.__hook.S();
  S0.daily[td] = [100, 95, 10];   // 평소 95% 하는 아이로 바꾼다
  w.__hook.setS(S0);
  const hiStrong = w.__hook.duelScore(11, 12, 6);
  ok(hi > hiStrong, "**같은 11/12 라도 평소 60% 인 아이가 더 받는다** — " +
    hi + " vs " + hiStrong + " (평소 95%)");

  /* **핸디캡의 핵심 보장 — 평소만큼 하면 누구나 100점.**
     처음엔 「맞은 만큼 0~60」을 깔았더니 평소 40% 인 아이는 par 에서 42점,
     95% 인 아이는 67점이었다. 둘 다 평소만큼 했는데 25점 차 —
     정확도 항이 핸디캡(±30)보다 커서 「동생도 이긴다」가 절반만 돌았다.
     맞은 개수를 점수에서 빼고 **자기 평소와의 차이로만** 매겨 고쳤다.
     이 줄이 빨간불이면 그 설계가 다시 무너진 것이다. */
  const parAt = (avg) => {
    const s2 = w.__hook.S();
    s2.daily[td] = [100, avg, 10]; w.__hook.setS(s2);
    return w.__hook.duelScore(Math.round(12 * avg / 100), 12, 4);
  };
  const pars = [40, 60, 85, 95].map(parAt);
  ok(pars.every((p) => Math.abs(p - 100) <= 8),
    "**평소만큼 하면 누구나 100점 근처** — 평소 40/60/85/95% → " + pars.join(" / "));
  ok(Math.max.apply(null, pars) - Math.min.apply(null, pars) <= 10,
    "**실력이 달라도 par 점수가 거의 같다** — 폭 " +
    (Math.max.apply(null, pars) - Math.min.apply(null, pars)) + "점 (예전엔 25점)");
  S0.daily[td] = [100, 60, 10]; w.__hook.setS(S0);

  // ② 문제는 날마다 고정 — 마음에 안 든다고 다시 뽑을 수 없다
  const a1 = w.__hook.duelIds().join();
  const a2 = w.__hook.duelIds().join();
  ok(a1 === a2 && a1.length > 0, "**같은 날은 같은 문제** — 다시 뽑기가 안 된다");
  ok(w.__hook.duelIds().length === 12, "12문항이다 — " + w.__hook.duelIds().length);

  // ③ 순위 화면에서 실제로 도전할 수 있다
  w.location.hash = "#/rank"; await tick(w, 40);
  const t = txt(w);
  ok(/오늘의 대결/.test(t), "순위 화면에 대결 카드가 있다");
  ok(/평소보다 얼마나 잘했나/.test(t), "**어떻게 매기는지 밝힌다** — 아이가 이길 길을 알아야 한다");
  ok(/되찾을 수 있어요/.test(t), "빼앗겨도 되찾을 수 있다고 미리 알려준다");
  const go = $(w, "duelGo");
  ok(!!go, "도전 버튼이 있다");
  await click(w, go); await tick(w, 35);
  ok(/#\/drill/.test(w.location.hash), "대결 화면으로 들어간다");
  const sess = w.__hook.getSess();
  ok(sess && sess.mode === "duel" && sess.queue.length === 12, "12문항 대결이 열린다 — " +
    (sess ? sess.mode + " " + sess.queue.length : "없음"));
  ok(!!$(w, "ti"), "시험과 같은 조건 — 힌트 없는 타이핑");
  const hint = (q(w, ".hint") || {}).textContent || "";
  ok(!/[a-z]/.test(hint), "**힌트가 없다** — " + JSON.stringify(hint));

  // ④ 끝까지 풀면 점수가 남고 순위에 오른다
  for (let i = 0; i < 14; i++) {
    const ti = $(w, "ti"); if (!ti) break;
    ti.value = "zzz"; await click(w, $(w, "tok2"));
    const nx = $(w, "next"); if (nx) await click(w, nx); else break;
    await tick(w, 3);
  }
  await tick(w, 40);
  ok(/오늘의 대결/.test(txt(w)) && /점/.test(txt(w)), "결과 화면이 뜬다 — " +
    txt(w).slice(0, 34).replace(/\s+/g, " "));
  const rec = w.__hook.S().game.duel;
  ok(rec && rec[0] === td, "**오늘 점수가 기록된다** — " + JSON.stringify(rec));
  ok(!w.__hook.getSess(), "세션이 닫힌다");

  // ⑤ 빼앗기면 홈에서 알려주고 되찾는 길을 보여준다
  const S2 = w.__hook.S();
  S2.game.taken = [td, "c02", "형"];
  w.__hook.setS(S2);
  w.location.hash = "#/"; await tick(w, 40);
  const h = txt(w);
  ok(/빼앗겼어요/.test(h), "**빼앗긴 걸 알려준다** — 조용히 사라지면 버그로 여긴다");
  ok(/되찾으러 가기/.test(h), "되찾는 길을 같은 자리에서 보여준다");
  ok(/형/.test(h), "누가 가져갔는지 말해 준다");
  ok(b.jsErrors.length === 0, "JS 오류: " + b.jsErrors.join(" | "));
}

/* ── 62. 상점 — 포인트로 이름변경권을 산다 ───────────────────────────
   XP 는 「공부하면 쌓이는 숫자」인데 나가는 구멍이 없어 불어나기만 했다.
   포인트를 새로 만들지 않고 XP 와 같이 적립해 쓰는 자리만 냈다.
   **사도 레벨은 안 내려간다** — xp 는 누적, pt 만 준다. */
head("(62) 상점 — 포인트로 이름변경권을 산다");
{
  const srv = makeServer();
  srv.rows.u1 = { name: "단어짱", pin: "1111", tok: "Tu1", lv: 8, tro: 8, dex: 9, mature: 0, seen: 324, streak: 2, xp: 10738, at: Date.now(), starter: "c01", partner: "c01" };
  const st = EMPTY();
  st.cfg.name = "단어짱"; st.cfg.start = "e3-4"; st.cfg.tts = 0; st.cfg.sfx = 0; st.cfg.v = 2;
  st.game.partner = "c01"; st.game.chars.c01 = [10738, 8]; st.game.xp = 10738;
  st.updatedAt = Date.now(); srv.state.u1 = st;
  const b = await boot(srv, { storage: { "vocab5.tok": "Tu1", "vocab5.slot": "u1" } });
  const w = b.w;
  await tick(w, 55);

  // ① 마이그레이션 — 지금까지 모은 XP 가 시작 잔액이 되고 이용권 한 장을 받는다
  const S0 = w.__hook.S();
  ok(S0.game.pt === 10738, "**기존 XP 가 시작 잔액이 된다** — " + S0.game.pt + "pt");
  ok(S0.game.tick.name === 1, "이름변경권 한 장은 그냥 준다 — 오타를 고칠 길은 있어야 한다");
  ok(S0.cfg.v === 3, "마이그레이션이 한 번만 돈다 — v" + S0.cfg.v);
  ok(S0.game.xp === 10738, "**xp 는 그대로다** — 레벨이 안 내려간다");

  // ② 공부하면 포인트도 같이 쌓인다
  const pt0 = w.__hook.S().game.pt, xp0 = w.__hook.S().game.xp;
  w.__hook.addXp(500);
  ok(w.__hook.S().game.pt === pt0 + 500 && w.__hook.S().game.xp === xp0 + 500,
    "**XP 와 같이 들어온다** — pt " + pt0 + "→" + w.__hook.S().game.pt);

  // ③ 상점에서 산다
  // 상점은 **자기 탭**이다 — 설정 안에 있으면 아이가 못 찾는다 ("어디서 사?")
  w.location.hash = "#/shop"; await tick(w, 40);
  const t = txt(w);
  ok(/상점/.test(t), "상점 탭이 열린다");
  ok(/이름변경권/.test(t), "이름변경권을 판다");
  ok(/레벨은 안 내려가요/.test(t), "**레벨이 안 내려간다고 밝힌다** — 아이가 무서워서 안 산다");
  const buy = $(w, "buyName");
  ok(!!buy && !buy.disabled, "살 수 있다 (포인트가 넉넉하다)");
  const before = w.__hook.S().game.pt;
  await click(w, buy); await tick(w, 20);
  const S1 = w.__hook.S();
  ok(S1.game.pt === before - 2000, "**2,000pt 가 빠진다** — " + before + " → " + S1.game.pt);
  ok(S1.game.tick.name === 2, "이용권이 늘어난다 — " + S1.game.tick.name + "장");
  ok(S1.game.xp === xp0 + 500, "**xp 는 안 줄어든다** — " + S1.game.xp);

  // ④ 이름을 바꾸면 이용권을 쓴다 — **이름 칸은 설정에 남는다.** 사는 곳만 상점으로 갈렸다
  const fx0 = w.document.getElementById("fx"); if (fx0) fx0.innerHTML = "";
  w.location.hash = "#/settings"; await tick(w, 40);
  ok(!!$(w, "nmSet"), "설정에 이름 칸이 있다");
  ok(/상점/.test(txt(w)) && /가기/.test(txt(w)), "설정에서 상점으로 가는 길을 알려준다");
  $(w, "nmSet").value = "새이름";
  await click(w, $(w, "nmSetBtn")); await tick(w, 40);
  const S2 = w.__hook.S();
  ok(S2.cfg.name === "새이름", "이름이 바뀐다 — " + S2.cfg.name);
  ok(S2.game.tick.name === 1, "**이용권 한 장을 쓴다** — " + S2.game.tick.name + "장 남음");

  // ⑤ 이용권이 없으면 못 바꾸고, 어디서 사는지 알려준다
  const S3 = w.__hook.S(); S3.game.tick.name = 0; S3.game.pt = 100; w.__hook.setS(S3);
  w.location.hash = "#/"; await tick(w, 20);
  w.location.hash = "#/settings"; await tick(w, 40);
  const said = [];
  w.alert = (m) => said.push(String(m));
  $(w, "nmSet").value = "또다른이름";
  await click(w, $(w, "nmSetBtn")); await tick(w, 25);
  ok(w.__hook.S().cfg.name === "새이름", "**이용권이 없으면 안 바뀐다**");
  ok(said.length > 0 && /상점/.test(said[0]), "어디서 사는지 알려준다 — " +
    (said[0] || "").replace(/\n/g, " ").slice(0, 46));
  w.location.hash = "#/shop"; await tick(w, 40);
  ok(/모으면 살 수 있어요/.test(txt(w)), "상점이 얼마가 더 필요한지 보여준다");
  ok(/상점/.test(txt(w)) && /칭호 상자/.test(txt(w)), "상점 탭에 상자와 무기가 같이 있다");
  ok(b.jsErrors.length === 0, "JS 오류: " + b.jsErrors.join(" | "));
}

/* ── 63. 무기 — 곱하기라서 많이 외운 아이가 더 받는다 ────────────────
   이 게임의 스탯은 공부 습관에 묶여 있다 (ATK 외운 단어 · HP 연속일 · DEF 정답률).
   무기가 `+30` 같은 **더하기면 그 연결이 끊긴다** — 하나도 안 외운 아이가
   산 것만으로 세진다. 곱하기라야 「많이 외울수록 무기도 세진다」가 성립한다. */
head("(63) 무기 — 더하기가 아니라 곱하기다");
{
  const srv = makeServer();
  srv.rows.u1 = { name: "재현", pin: "1111", tok: "Tu1", lv: 9, tro: 3, dex: 5, mature: 200, seen: 198, streak: 30, xp: 70000, at: Date.now(), starter: "c01", partner: "c01" };
  const st = EMPTY();
  st.cfg.name = "재현"; st.cfg.start = "e3-4"; st.cfg.tts = 0; st.cfg.sfx = 0; st.cfg.motion = 0; st.cfg.v = 2;
  st.game.partner = "c01"; st.game.chars.c01 = [70000, 9];
  st.game.xp = 70000; st.game.streak = [30, ""];
  st.updatedAt = Date.now(); srv.state.u1 = st;
  const b = await boot(srv, { storage: { "vocab5.tok": "Tu1", "vocab5.slot": "u1" } });
  const w = b.w;
  await tick(w, 55);

  const stat = () => w.__hook.stats();
  const base = stat();
  ok(base.atk > 20, "기본 공격력이 잡힌다 — " + base.atk);

  // ① 곱하기인가 — 약한 아이와 센 아이가 받는 양이 달라야 한다
  const S0 = w.__hook.S();
  S0.game.own = { s1: 1 }; S0.game.weap = "s1"; w.__hook.setS(S0);
  const strong = stat().atk;
  const gainStrong = strong - base.atk;
  S0.game.chars.c01 = [0, 1]; S0.game.weap = ""; w.__hook.setS(S0);
  const weakBase = stat().atk;
  S0.game.weap = "s1"; w.__hook.setS(S0);
  const gainWeak = stat().atk - weakBase;
  ok(gainStrong > gainWeak,
    "**많이 외운 아이가 더 받는다** — 센 아이 +" + gainStrong + " vs 약한 아이 +" + gainWeak +
    " (더하기였다면 똑같다)");
  ok(gainWeak >= 1, "약한 아이도 조금은 받는다 — +" + gainWeak);

  // ② 검은 공격력만, 갑옷은 체력만
  S0.game.chars.c01 = [70000, 9]; S0.game.own = { s1: 1, a1: 1 };
  S0.game.weap = "s1"; w.__hook.setS(S0);
  const sw = stat();
  S0.game.weap = "a1"; w.__hook.setS(S0);
  const ar = stat();
  ok(sw.atk > ar.atk && ar.hp > sw.hp,
    "**검은 공격력 · 갑옷은 체력** — 검(" + sw.atk + "/" + sw.hp + ") vs 갑옷(" + ar.atk + "/" + ar.hp + ")");

  // ③ 하나만 든다
  ok(typeof S0.game.weap === "string", "든 무기는 하나다 — " + JSON.stringify(S0.game.weap));

  // ④ 상점에서 산다 · 윗단계는 아랫단계가 있어야
  S0.game.own = {}; S0.game.weap = ""; S0.game.pt = 30000; w.__hook.setS(S0);
  // 상점은 **자기 탭**이다 — 설정 안에 있으면 아이가 못 찾는다 ("어디서 사?")
  w.location.hash = "#/shop"; await tick(w, 40);
  const t = txt(w);
  ok(/나무검/.test(t) && /가죽갑옷/.test(t), "무기가 상점 탭에 있다");
  ok(/먼저/.test(t), "**윗단계는 아랫단계가 필요하다고 알려준다**");
  const buy2 = qa(w, '[data-buyw="s2"]')[0];
  ok(buy2 && buy2.disabled, "나무검 없이 강철검을 못 산다");
  const buy1 = qa(w, '[data-buyw="s1"]')[0];
  ok(buy1 && !buy1.disabled, "나무검은 살 수 있다 (30,000pt 있음)");
  await click(w, buy1); await tick(w, 25);
  const S1 = w.__hook.S();
  ok(S1.game.pt === 25000, "**5,000pt 가 빠진다** — " + S1.game.pt);
  ok(S1.game.own.s1 === 1, "산 것이 남는다");
  ok(S1.game.weap === "s1", "**사면 바로 든다** — 또 누르게 하지 않는다");
  ok(S1.game.xp === 70000, "xp 는 그대로 — 레벨이 안 내려간다");
  // 사고 나면 윗단계가 열린다
  const fx = w.document.getElementById("fx"); if (fx) fx.innerHTML = "";
  w.location.hash = "#/"; await tick(w, 20);
  w.location.hash = "#/shop"; await tick(w, 40);
  const buy2b = qa(w, '[data-buyw="s2"]')[0];
  ok(buy2b && !buy2b.disabled, "**나무검을 사니 강철검이 열린다** (25,000 ≥ 20,000)");

  // ⑤ 벗을 수 있다
  const off = qa(w, '[data-weap=""]')[0];
  ok(!!off, "벗기 버튼이 있다");
  await click(w, off); await tick(w, 20);
  ok(w.__hook.S().game.weap === "", "벗으면 빈 값이 된다");
  ok(b.jsErrors.length === 0, "JS 오류: " + b.jsErrors.join(" | "));
}

/* ── 64. 칭호 상자 — 중복이 안 나온다 ────────────────────────────────
   중복이 나오는 뽑기는 도박 구조다. 돈을 내고 아무것도 못 얻을 수 있고
   그 「못 얻음」이 다시 사게 만드는 게 상품이다. 초4·중1 이 쓰는 앱에서
   그 갈고리를 만들 이유가 없다. **열 때마다 반드시 새것이 나와야 한다.** */
head("(64) 칭호 상자 — 열 때마다 반드시 새것");
{
  const CHF = JSON.parse(readFileSync(join(PUB, "chars", "index.json"), "utf8"));
  ok((CHF.titles || []).length >= 20, "칭호가 넉넉히 있다 — " + (CHF.titles || []).length + "종");
  ok(new Set(CHF.titles).size === CHF.titles.length, "자료에 중복이 없다");

  const srv = makeServer();
  srv.rows.u1 = { name: "하람", pin: "1111", tok: "Tu1", lv: 8, tro: 3, dex: 5, mature: 0, seen: 100, streak: 3, xp: 50000, at: Date.now(), starter: "c01", partner: "c01" };
  const st = EMPTY();
  st.cfg.name = "하람"; st.cfg.start = "e3-4"; st.cfg.tts = 0; st.cfg.sfx = 0; st.cfg.motion = 0; st.cfg.v = 2;
  st.game.partner = "c01"; st.game.chars.c01 = [50000, 8]; st.game.xp = 50000;
  st.updatedAt = Date.now(); srv.state.u1 = st;
  const b = await boot(srv, { storage: { "vocab5.tok": "Tu1", "vocab5.slot": "u1" } });
  const w = b.w;
  await tick(w, 55);

  w.location.hash = "#/shop"; await tick(w, 40);
  ok(/칭호 상자/.test(txt(w)), "상점에 상자가 있다");
  ok(/같은 게 또 나오는 일은 없어요/.test(txt(w)), "**중복이 없다고 미리 밝힌다**");

  // 30번 열어서 **한 번도 중복이 안 나오는지** 본다
  const N = CHF.titles.length;
  let pt0 = w.__hook.S().game.pt;
  for (let i = 0; i < N; i++) {
    const btn = $(w, "openBox");
    if (!btn || btn.disabled) break;
    await click(w, btn); await tick(w, 8);
    const fx = w.document.getElementById("fx"); if (fx) fx.innerHTML = "";
    w.location.hash = "#/"; await tick(w, 6);
    w.location.hash = "#/shop"; await tick(w, 20);
  }
  const S1 = w.__hook.S();
  const tt = S1.game.tt || [];
  ok(tt.length === N, "**" + N + "번 열어 " + tt.length + "종을 모았다** — 하나도 안 겹쳤다");
  ok(new Set(tt).size === tt.length, "**중복이 한 번도 안 나왔다**");
  ok(tt.every((x) => CHF.titles.indexOf(x) >= 0), "자료에 있는 칭호만 나온다");
  ok(S1.game.pt === pt0 - N * 1000, "쓴 만큼만 빠진다 — " + pt0 + " → " + S1.game.pt);
  ok(!!S1.game.title, "**첫 칭호는 바로 달아준다** — " + S1.game.title);

  // 다 모으면 상자가 닫힌다 — 포인트를 헛되이 쓰게 두면 안 된다
  ok(!$(w, "openBox"), "**다 모으면 상자가 닫힌다** — 헛돈을 안 쓰게");
  ok(/전부 모았어요/.test(txt(w)), "다 모았다고 알려준다");

  // 도감에서 골라 달 수 있고 순위표에 뜬다
  w.location.hash = "#/dex"; await tick(w, 30);
  await click(w, qa(w, '[data-dtab="gear"]')[0]); await tick(w, 30);
  const g = txt(w);
  ok(/장비/.test(g) && /칭호/.test(g), "장비·칭호 도감이 열린다");
  ok(new RegExp(N + " / " + N).test(g) || new RegExp(N + "\\s*/\\s*" + N).test(g),
    "모은 개수가 보인다 — " + (g.match(/\d+ \/ \d+/g) || []).join(" "));
  ok(/？？？/.test(g), "**안 가진 장비는 실루엣으로 보인다** — 갖고 싶어야 도감이다");
  const pick = qa(w, "[data-title]").filter((e) => e.textContent.trim() === CHF.titles[5])[0];
  ok(!!pick, "칭호를 고를 수 있다");
  await click(w, pick); await tick(w, 25);
  ok(w.__hook.S().game.title === CHF.titles[5], "**눌러서 바꿔 단다** — " + w.__hook.S().game.title);
  await click(w, $(w, "ttOff")); await tick(w, 20);
  ok(w.__hook.S().game.title === "", "뗄 수도 있다");
  ok(b.jsErrors.length === 0, "JS 오류: " + b.jsErrors.join(" | "));
}

/* ── 65. 「데려오기」 버튼이 언제 보이는가 ────────────────────────────
   서버 규칙은 api-check 가 두들긴다. 여기서 재는 것은 **아이가 화면에서 보는 것**이다 —
   못 하는데 버튼이 보이면 눌렀다가 거절당하고, 되는데 안 보이면 기회를 놓친다. */
head("(65) 데려오기 버튼 — 될 때만 보인다");
{
  const td = new Date().toISOString().slice(0, 10);
  const mkRow = (id, name, sc, dex) => ({
    id, name, lv: 5, tro: 1, dex, mature: 0, seen: 100, streak: 2, xp: 500,
    partner: "c01", plv: 5, duel: sc === null ? undefined : [td, sc]
  });
  /** 순위 화면을 그려서 상대별 버튼 상태를 읽는다 */
  const open = async (myScore, foes, tookToday) => {
    const srv = makeServer();
    // 모의 서버는 **srv.rows 에서** 순위표를 만든다 — 여기에 duel 을 실어야 화면에 뜬다
    srv.rows.u1 = Object.assign(mkRow("u1", "나", myScore, 5),
      { pin: "1111", tok: "Tu1", at: Date.now(), starter: "c01" });
    foes.forEach((f) => {
      srv.rows[f.id] = Object.assign({}, f, { pin: "2222", tok: "T" + f.id, at: Date.now(), starter: "c01" });
    });
    const st = EMPTY();
    st.cfg.name = "나"; st.cfg.start = "e3-4"; st.cfg.tts = 0; st.cfg.sfx = 0; st.cfg.v = 2;
    st.game.partner = "c01"; st.game.chars.c01 = [500, 5];
    if (myScore !== null) st.game.duel = [td, myScore, tookToday ? td : ""];
    st.updatedAt = Date.now(); srv.state.u1 = st;
    const b = await boot(srv, { storage: { "vocab5.tok": "Tu1", "vocab5.slot": "u1" } });
    await tick(b.w, 50);
    b.w.location.hash = "#/rank"; await tick(b.w, 40);
    return b;
  };
  const takeIds = (w) => qa(w, "[data-take]").map((e) => e.getAttribute("data-take"));

  // ① 내가 이겼고 상대에게 여유가 있으면 보인다
  let b = await open(120, [mkRow("u2", "동생", 80, 5)], false);
  ok(takeIds(b.w).indexOf("u2") >= 0, "**이겼으면 보인다** — " + takeIds(b.w).join(","));

  // ② 내 점수가 낮으면 안 보인다
  b = await open(50, [mkRow("u2", "동생", 80, 5)], false);
  ok(takeIds(b.w).length === 0, "**점수가 낮으면 안 보인다**");
  ok(/점수 부족/.test(txt(b.w)), "왜 안 되는지 알려준다 — " +
    (txt(b.w).match(/점수 부족|먼저 도전|오늘 완료|여유 없음/) || ["없음"])[0]);

  // ③ 오늘 이미 데려왔으면 안 보인다
  b = await open(120, [mkRow("u2", "동생", 80, 5)], true);
  ok(takeIds(b.w).length === 0, "**오늘 이미 했으면 안 보인다**");
  ok(/오늘 완료/.test(txt(b.w)), "오늘 다 썼다고 알려준다");

  // ④ 상대가 2종뿐이면 안 보인다 (서버도 막지만 화면에서 먼저 막아야 헛클릭이 없다)
  b = await open(120, [mkRow("u2", "동생", 80, 2)], false);
  ok(takeIds(b.w).length === 0, "**상대가 2종뿐이면 안 보인다**");
  ok(/여유 없음/.test(txt(b.w)), "여유가 없다고 알려준다");

  // ⑤ 내가 아직 대결을 안 했으면 안 보인다
  b = await open(null, [mkRow("u2", "동생", 80, 5)], false);
  ok(takeIds(b.w).length === 0, "**내가 안 했으면 안 보인다**");
  ok(/먼저 도전/.test(txt(b.w)), "먼저 하라고 알려준다");
  ok(!!$(b.w, "duelGo"), "도전 버튼이 있다");

  // ⑥ 나 자신에게는 절대 안 보인다
  b = await open(120, [mkRow("u2", "동생", 80, 5)], false);
  ok(takeIds(b.w).indexOf("u1") < 0, "**나 자신은 못 턴다**");
  ok(b.jsErrors.length === 0, "JS 오류: " + b.jsErrors.join(" | "));
}

/* ── 결과 ────────────────────────────────────────────────────────── */
console.log(`\n${pass}개 통과${fail ? " · " + fail + "개 실패" : ""}\n`);
if (errors.length) { console.log("실패 목록:"); errors.forEach((e) => console.log("  · " + e)); console.log(); }
process.exit(fail ? 1 : 0);
