/**
 * **진짜 서버 코드**(`functions/api/progress.js`)를 그대로 돌려 본다.
 *
 *   node tools/api-check.mjs
 *
 * 왜 따로 필요한가 — e2e 의 서버는 **흉내**다. PUT 을 받으면 body 를 그대로 담아 둔다.
 * 그래서 sanitize 화이트리스트도, 급감 가드도, 백업도 e2e 로는 한 줄도 안 밟힌다.
 * 실제로 두 번 당했다 —
 *   · game.boss 의 v[0] 을 `? 1 : 0` 으로 깎아 **이긴 횟수가 영영 1** 이었다
 *   · 새 필드를 넣고 화이트리스트를 안 고쳐 다른 기기에서 열면 없었다
 *
 * KV 는 Map 으로 흉내 내고, onRequest 를 직접 부른다.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const { onRequest } = await import(pathToFileURL(join(ROOT, "functions", "api", "progress.js")).href);

let pass = 0, fail = 0;
const errors = [];
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("  ✗ " + m); errors.push(m); } };
const head = (t) => console.log("\n" + t);

/* ── KV 흉내 ─────────────────────────────────────────────────────── */
function kv() {
  const m = new Map();
  return {
    m,
    get: async (k) => (m.has(k) ? m.get(k) : null),
    put: async (k, v) => { m.set(k, v); },
    delete: async (k) => { m.delete(k); },
    list: async ({ prefix } = {}) => ({
      keys: [...m.keys()].filter((k) => !prefix || k.startsWith(prefix)).map((name) => ({ name }))
    })
  };
}
const CODE = "1016";
const call = (env, url, init) =>
  onRequest({ request: new Request("https://x.test" + url, init), env });
const put = (env, u, tok, body, extra = "") =>
  call(env, `/api/progress?u=${u}&t=${tok}&mature=0${extra}`,
    { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

const STATE = () => ({
  srs: {}, star: {}, cram: {}, my: [], sets: [], daily: {},
  game: {
    partner: "c01", chars: {}, skills: {}, equip: [], boss: {}, quests: {}, met: {}, roots: {}, unit: {},
    streak: [3, "2026-08-05"], freeze: 0, week: { w: "", d: 0 }, ev: { d: "", k: "" },
    best: { combo: 0, day: 0, clear: 0 }, xp: 0
  },
  base: { mc: 4, type: 12 },
  cfg: { name: "하람", start: "e3-4", new: 20, rev: 200, tts: 1, rate: .85, voice: "", sfx: 1, font: 1, motion: 1, auto: 1, v: 2 },
  updatedAt: Date.now()
});

/** 가입해서 자리 하나를 만든다 */
async function signup(env, name = "하람", pin = "1111") {
  const r = await call(env, `/api/progress?signup=${encodeURIComponent(name)}&pin=${pin}&code=${CODE}`,
    { method: "POST" });
  const d = await r.json();
  return { status: r.status, u: d.u, tok: d.t, d };
}

/* ── 1. 가입 · 저장 · 되읽기 ─────────────────────────────────────── */
head("① 가입하고 저장하면 그대로 돌아온다");
{
  const env = { VOCAB: kv(), APP_TOKEN: CODE };
  const a = await signup(env);
  ok(a.status === 200 && a.u && a.tok, "가입된다 — " + a.u + " / " + JSON.stringify(a.d).slice(0, 60));

  const st = STATE();
  st.srs.el0001 = [3, 25, 8, 20000, 5, 1];
  const r = await put(env, a.u, a.tok, st);
  ok(r.status === 200, "저장된다 — " + r.status);

  const g = await call(env, `/api/progress?u=${a.u}&t=${a.tok}`);
  const back = await g.json();
  ok(back.srs && back.srs.el0001, "학습 기록이 돌아온다");
  ok(back.cfg.rev === 200, "cfg 가 살아 있다 — rev " + back.cfg.rev);

  // 가입 코드가 틀리면 못 만든다
  const bad = await call(env, `/api/progress?signup=침입자&pin=9999&code=0000`, { method: "POST" });
  ok(bad.status >= 400, "가입 코드가 틀리면 거절한다 — " + bad.status);
}

/* ── 2. 보스 기록 — 이긴 횟수가 안 깎인다 ────────────────────────── */
head("② 이긴 횟수가 1로 안 깎인다");
{
  const env = { VOCAB: kv(), APP_TOKEN: CODE };
  const a = await signup(env);
  const st = STATE();
  /* [이긴 횟수, 도전 횟수]. 예전 [클리어여부, 도전횟수] 시절의 `v[0] ? 1 : 0` 이
     남아 있어서 재도전 XP 가 300→150 에서 영영 멈췄다. */
  st.game.boss = { st_c02: [5, 12], e3_t1: [0, 3] };
  await put(env, a.u, a.tok, st);
  const back = await (await call(env, `/api/progress?u=${a.u}&t=${a.tok}`)).json();
  ok(back.game.boss.st_c02[0] === 5, "**이긴 횟수 5가 그대로** — " + JSON.stringify(back.game.boss.st_c02));
  ok(back.game.boss.st_c02[1] === 12, "도전 횟수 12도 그대로");
  ok(back.game.boss.e3_t1[0] === 0, "0승도 0으로 남는다");
}

/* ── 3. 새 필드가 조용히 버려지지 않는다 ─────────────────────────── */
head("③ 새 필드가 sanitize 를 통과한다");
{
  const env = { VOCAB: kv(), APP_TOKEN: CODE };
  const a = await signup(env);
  const st = STATE();
  st.game.unit = { "e3-4": ["1101", 4, "2026-08-05"] };        // 묶음별 통과 표시
  st.my = [{ i: "m0", w: "photosynthesis", k: "광합성" }];
  st.sets = [{
    i: "s0", n: "학원 DAY 1", d: "2026-08-01", w: ["m0"], r: [1, 0, 0], done: 0,
    rp: [1, 0]                                                // 끊은 회독을 이어갈 자리
  }];
  await put(env, a.u, a.tok, st);
  const back = await (await call(env, `/api/progress?u=${a.u}&t=${a.tok}`)).json();
  ok(back.game.unit && back.game.unit["e3-4"] && back.game.unit["e3-4"][0] === "1101",
    "**묶음 통과 표시가 남는다** — " + JSON.stringify(back.game.unit));
  // 묶음이 생기기 전 모양도 버리면 안 된다 — 버리면 통과한 구간이 되살아난다
  const st2 = STATE(); st2.game.unit = { "e3-7": [18, 20, "2026-08-01"] };
  st2.updatedAt = Date.now() + 1000;
  await put(env, a.u, a.tok, st2);
  const b2 = await (await call(env, `/api/progress?u=${a.u}&t=${a.tok}`)).json();
  ok(b2.game.unit["e3-7"] && b2.game.unit["e3-7"][0] === 18,
    "**옛 모양도 그대로 통과시킨다** — " + JSON.stringify(b2.game.unit["e3-7"]));
  ok(back.sets[0] && Array.isArray(back.sets[0].rp) && back.sets[0].rp[0] === 1,
    "**세트 이어하기 자리가 남는다** — " + JSON.stringify(back.sets[0].rp));
  ok(back.my.length === 1, "내 단어가 남는다");
}

/* ── 4. 급감 가드 — srs 밖도 본다 ────────────────────────────────── */
head("④ 급감 가드 — 세트·내 단어가 날아가도 막는다");
{
  const env = { VOCAB: kv(), APP_TOKEN: CODE };
  const a = await signup(env);
  const st = STATE();
  for (let i = 1; i <= 6; i++) st.srs["el" + String(i).padStart(4, "0")] = [3, 25, 8, 20000, 5, 1];
  for (let i = 0; i < 20; i++) st.my.push({ i: "m" + i, w: "w" + i, k: "뜻" + i });
  for (let i = 0; i < 4; i++) st.sets.push({ i: "s" + i, n: "세트" + i, d: "2026-08-01", w: ["m0"], r: [0, 0, 0], done: 0 });
  for (let i = 1; i <= 5; i++) st.game.chars["c0" + i] = [100, 2];
  await put(env, a.u, a.tok, st);        // 크기 = srs 6 + my 20 + 세트 4 + 동료 5 = 35

  // srs 는 그대로 두고 나머지만 날린다 — 예전 가드는 이걸 그냥 통과시켰다
  const gone = JSON.parse(JSON.stringify(st));
  gone.my = []; gone.sets = []; gone.game.chars = {};
  gone.updatedAt = Date.now() + 1000;
  const r = await put(env, a.u, a.tok, gone);
  ok(r.status === 409, "**srs 가 그대로여도 막는다** — " + r.status);
  const body = await r.json();
  ok(/세트|내 단어/.test(body.message || ""), "무엇이 줄었는지 알려준다 — " +
    String(body.message || "").replace(/\n/g, " ").slice(0, 120));

  const still = await (await call(env, `/api/progress?u=${a.u}&t=${a.tok}`)).json();
  ok(still.my.length === 20, "저장이 실제로 안 됐다 — 내 단어 " + still.my.length + "개 그대로");

  // 일부러 지우는 것은 통과해야 한다 — 클라이언트가 「그래도 저장할까요?」로 다시 보낸다
  const r2 = await put(env, a.u, a.tok, gone, "&force=1");
  ok(r2.status === 200, "force=1 이면 통과한다 — " + r2.status);
  const now = await (await call(env, `/api/progress?u=${a.u}&t=${a.tok}`)).json();
  ok(now.my.length === 0, "force 면 실제로 저장된다");

  // 줄기 직전 상태가 백업으로 남아야 한다
  const keep = JSON.parse(env.VOCAB.m.get("vocab:keep:" + a.u) || "null");
  ok(keep && keep.my.length === 20, "**줄기 직전 상태가 백업에 남는다** — 내 단어 " +
    (keep ? keep.my.length : "없음") + "개");
}

/* ── 5. 남의 자리는 못 건드린다 ──────────────────────────────────── */
head("⑤ 남의 자리는 읽지도 쓰지도 못한다");
{
  const env = { VOCAB: kv(), APP_TOKEN: CODE };
  const a = await signup(env, "형", "1111");
  const b = await signup(env, "동생", "2222");
  ok(a.u !== b.u, "자리가 따로 잡힌다 — " + a.u + " / " + b.u);

  const mine = STATE(); mine.cfg.name = "형"; mine.srs.el0001 = [3, 25, 8, 20000, 5, 1];
  await put(env, a.u, a.tok, mine);

  const steal = await call(env, `/api/progress?u=${a.u}&t=${b.tok}`);
  ok(steal.status === 401, "남의 토큰으로 읽으면 401 — " + steal.status);
  const wr = await put(env, a.u, b.tok, STATE());
  ok(wr.status === 401, "남의 토큰으로 쓰면 401 — " + wr.status);
  const none = await call(env, `/api/progress?u=${a.u}`);
  ok(none.status === 401, "토큰 없이 읽으면 401 — " + none.status);

  // 순위표는 로그인 전에도 보이지만 **비밀은 절대 안 나간다**
  const bd = await (await call(env, "/api/progress?board=1")).json();
  const raw = JSON.stringify(bd);
  ok(bd.rows.length === 2, "순위표에 두 명이 보인다");
  ok(!/"pin"|"salt"|"tok"|hasPin/.test(raw), "**비밀번호·토큰이 안 나간다**");
}

/* ── 6. 로그인 실패를 세어 잠근다 ────────────────────────────────── */
head("⑥ 비밀번호를 계속 틀리면 잠긴다");
{
  const env = { VOCAB: kv(), APP_TOKEN: CODE };
  const a = await signup(env, "하람", "1111");
  let locked = 0, last = null;
  for (let i = 0; i < 7; i++) {
    const r = await call(env, `/api/progress?login=하람&u=${a.u}&pin=9999`, { method: "POST" });
    last = await r.json();
    if (r.status === 429 || /기다/.test(last.message || last.error || "")) locked++;
  }
  ok(locked > 0, "여러 번 틀리면 잠긴다 — " + locked + "회 차단 · " +
    JSON.stringify(last).slice(0, 80));
  // 맞는 PIN 은 잠금이 풀린 뒤 통과해야 한다 (여기서는 잠금 상태 확인까지만)
  ok(env.VOCAB.m.has("vocab:fail:" + a.u), "실패 횟수가 기록된다");
}

/* ── 7. 빼앗기 — 서버가 심판을 본다 ─────────────────────────────────
   이 파일에서 **유일하게 남의 자리를 건드리는 곳**이다. 규칙이 하나라도 새면
   센 아이가 하루 만에 동생 도감을 비운다. 규칙마다 하나씩 두들긴다. */
head("⑦ 빼앗기 — 규칙이 하나도 안 샌다");
{
  const env = { VOCAB: kv(), APP_TOKEN: CODE };
  const A = await signup(env, "형", "1111");
  const B = await signup(env, "동생", "2222");
  const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);

  const mk = (chars, partner, duelScore) => {
    const st = STATE();
    st.game.chars = chars; st.game.partner = partner;
    st.game.duel = [today, duelScore, ""];
    return st;
  };
  // 형 90점 · 동생 40점. 동생은 동료 4종(파트너 c01 + c02·c03·c04)
  const setUp = async (foeScore = 40, foeChars = { c01: [0, 1], c02: [500, 5], c03: [100, 2], c04: [0, 1] }) => {
    await put(env, A.u, A.tok, mk({ c01: [999, 9] }, "c01", 90));
    const st = mk(foeChars, "c01", foeScore);
    st.updatedAt = Date.now() + 10;
    await put(env, B.u, B.tok, st);
  };
  const take = (u, tok, foe) => call(env, `/api/progress?u=${u}&t=${tok}&steal=${foe}`, { method: "POST" });

  await setUp();
  // ① 남의 토큰으로는 못 부른다
  const bad1 = await take(A.u, B.tok, B.u);
  ok(bad1.status === 401, "남의 토큰으로는 못 한다 — " + bad1.status);
  // ② 자기 자신은 못 턴다
  const bad2 = await take(A.u, A.tok, A.u);
  ok(bad2.status === 400, "자기 자신은 못 턴다 — " + bad2.status);

  // ③ 이겼으면 데려온다
  const r1 = await take(A.u, A.tok, B.u);
  const d1 = await r1.json();
  ok(r1.status === 200, "이겼으면 데려온다 — " + r1.status + " " + JSON.stringify(d1));
  ok(d1.char === "c04" || d1.char === "c03", "**제일 레벨 낮은 동료가 온다** — " + d1.char +
    " (아끼는 걸 뽑으면 그 아이가 앱을 닫는다)");
  const aSt = await (await call(env, `/api/progress?u=${A.u}&t=${A.tok}`)).json();
  const bSt = await (await call(env, `/api/progress?u=${B.u}&t=${B.tok}`)).json();
  ok(aSt.game.chars[d1.char], "내 도감에 들어왔다");
  ok(!bSt.game.chars[d1.char], "상대 도감에서 빠졌다");
  ok(aSt.game.chars[d1.char][1] === 1, "**레벨은 안 따라온다** — Lv." + aSt.game.chars[d1.char][1]);
  ok(bSt.game.taken && bSt.game.taken[1] === d1.char,
    "**빼앗긴 쪽이 무슨 일인지 안다** — " + JSON.stringify(bSt.game.taken));

  // ④ 하루 한 번
  const r2 = await take(A.u, A.tok, B.u);
  ok(r2.status === 409, "하루 두 번은 안 된다 — " + r2.status);
  ok(/오늘은 이미/.test((await r2.json()).message || ""), "왜 안 되는지 말해 준다");

  // ⑤ 점수가 낮으면 못 턴다
  const env2 = { VOCAB: kv(), APP_TOKEN: CODE };
  const C = await signup(env2, "형", "1111");
  const D = await signup(env2, "동생", "2222");
  await put(env2, C.u, C.tok, mk({ c01: [0, 1] }, "c01", 30));
  const dSt = mk({ c01: [0, 1], c02: [0, 1], c03: [0, 1] }, "c01", 80);
  dSt.updatedAt = Date.now() + 10;
  await put(env2, D.u, D.tok, dSt);
  const r3 = await call(env2, `/api/progress?u=${C.u}&t=${C.tok}&steal=${D.u}`, { method: "POST" });
  ok(r3.status === 409, "**점수가 낮으면 못 턴다** — " + r3.status);
  ok(/점수가 더 높아요/.test((await r3.json()).message || ""), "이유를 말해 준다");

  // ⑥ 상대를 2종 아래로 못 떨어뜨린다
  const env3 = { VOCAB: kv(), APP_TOKEN: CODE };
  const E = await signup(env3, "형", "1111");
  const F = await signup(env3, "동생", "2222");
  await put(env3, E.u, E.tok, mk({ c01: [0, 1] }, "c01", 90));
  const fSt = mk({ c01: [0, 1], c02: [0, 1] }, "c01", 10);
  fSt.updatedAt = Date.now() + 10;
  await put(env3, F.u, F.tok, fSt);
  const r4 = await call(env3, `/api/progress?u=${E.u}&t=${E.tok}&steal=${F.u}`, { method: "POST" });
  ok(r4.status === 409, "**2종만 남은 상대는 못 턴다** — " + r4.status);
  ok(/2종밖에/.test((await r4.json()).message || ""), "이유를 말해 준다");

  // ⑦ 함께 다니는 동료는 안 나간다
  const env4 = { VOCAB: kv(), APP_TOKEN: CODE };
  const G2 = await signup(env4, "형", "1111");
  const H = await signup(env4, "동생", "2222");
  await put(env4, G2.u, G2.tok, mk({ c01: [0, 1] }, "c01", 90));
  const hSt = mk({ c05: [999, 9], c02: [0, 1], c03: [0, 1] }, "c05", 10);
  hSt.updatedAt = Date.now() + 10;
  await put(env4, H.u, H.tok, hSt);
  const r5 = await call(env4, `/api/progress?u=${G2.u}&t=${G2.tok}&steal=${H.u}`, { method: "POST" });
  const d5 = await r5.json();
  ok(r5.status === 200 && d5.char !== "c05",
    "**함께 다니는 동료(c05)는 안 나간다** — 나온 것: " + d5.char);
  const hAfter = await (await call(env4, `/api/progress?u=${H.u}&t=${H.tok}`)).json();
  ok(hAfter.game.chars.c05, "파트너는 그대로 남아 있다");

  // ⑧ 오늘 대결을 안 했으면 못 턴다
  const env5 = { VOCAB: kv(), APP_TOKEN: CODE };
  const I = await signup(env5, "형", "1111");
  const J = await signup(env5, "동생", "2222");
  const iSt = STATE(); iSt.game.chars = { c01: [0, 1] }; iSt.game.partner = "c01";
  await put(env5, I.u, I.tok, iSt);                    // duel 기록 없음
  const jSt = mk({ c01: [0, 1], c02: [0, 1], c03: [0, 1] }, "c01", 10);
  jSt.updatedAt = Date.now() + 10;
  await put(env5, J.u, J.tok, jSt);
  const r6 = await call(env5, `/api/progress?u=${I.u}&t=${I.tok}&steal=${J.u}`, { method: "POST" });
  ok(r6.status === 409, "**내가 오늘 대결을 안 했으면 못 턴다** — " + r6.status);
  ok(/먼저 해야/.test((await r6.json()).message || ""), "먼저 하라고 말해 준다");
}

/* ── 8. 상점·무기·칭호가 서버를 무사히 왕복하는가 ────────────────────
   무기는 **스탯을 곱한다.** 값이 이상하게 들어가면 전투가 통째로 어긋난다.
   포인트는 돈이고 칭호는 남에게 보이는 글자다 — 셋 다 서버가 걸러야 한다. */
head("⑧ 상점·무기·칭호 — 왕복하고, 이상한 값은 걸린다");
{
  const env = { VOCAB: kv(), APP_TOKEN: CODE };
  const a = await signup(env);

  // ① 정상 값은 그대로 돌아온다
  const st = STATE();
  st.game.pt = 12345;
  st.game.tick = { name: 3 };
  st.game.own = { s1: 1, s2: 1 };
  st.game.weap = "s2";
  st.game.tt = ["새벽의 사냥꾼", "콤보 장인"];
  st.game.title = "콤보 장인";
  await put(env, a.u, a.tok, st);
  let back = await (await call(env, `/api/progress?u=${a.u}&t=${a.tok}`)).json();
  ok(back.game.pt === 12345, "**포인트가 남는다** — " + back.game.pt);
  ok(back.game.tick.name === 3, "이용권이 남는다 — " + back.game.tick.name);
  ok(back.game.own.s1 && back.game.own.s2, "산 무기가 남는다 — " + JSON.stringify(back.game.own));
  ok(back.game.weap === "s2", "든 무기가 남는다 — " + back.game.weap);
  ok(back.game.tt.length === 2 && back.game.title === "콤보 장인",
    "**칭호가 남는다** — " + JSON.stringify(back.game.tt) + " / " + back.game.title);

  // ② 안 산 무기를 들고 오면 벗긴다 — 안 그러면 공짜로 스탯이 곱해진다
  const cheat = STATE();
  cheat.game.own = {}; cheat.game.weap = "s3";
  cheat.updatedAt = Date.now() + 1000;
  await put(env, a.u, a.tok, cheat);
  back = await (await call(env, `/api/progress?u=${a.u}&t=${a.tok}`)).json();
  ok(back.game.weap === "", "**안 산 무기는 못 든다** — " + JSON.stringify(back.game.weap) +
    " (스탯을 곱하는 값이라 공짜로 세지면 안 된다)");

  // ③ 안 가진 칭호를 달고 오면 뗀다 — 순위표에 남에게 보이는 글자다
  const cheat2 = STATE();
  cheat2.game.tt = []; cheat2.game.title = "아무거나";
  cheat2.updatedAt = Date.now() + 2000;
  await put(env, a.u, a.tok, cheat2);
  back = await (await call(env, `/api/progress?u=${a.u}&t=${a.tok}`)).json();
  ok(back.game.title === "", "**안 가진 칭호는 못 단다** — " + JSON.stringify(back.game.title));

  // ④ 말도 안 되는 값은 숫자로 눌린다
  const junk = STATE();
  junk.game.pt = "많음"; junk.game.tick = { name: 9999, "아주긴키이름입니다": 5 };
  junk.game.own = { "긴무기이름": 1, s1: 1 };
  junk.updatedAt = Date.now() + 3000;
  await put(env, a.u, a.tok, junk);
  back = await (await call(env, `/api/progress?u=${a.u}&t=${a.tok}`)).json();
  ok(back.game.pt === 0, "숫자가 아닌 포인트는 0 — " + back.game.pt);
  ok(back.game.tick.name <= 99, "이용권은 상한이 있다 — " + back.game.tick.name);
  ok(!back.game.own["긴무기이름"], "긴 id 는 안 받는다");

  // ⑤ 칭호는 순위표에 실려 나간다 — 남이 봐야 모은다
  const ok5 = STATE();
  ok5.game.tt = ["콤보 장인"]; ok5.game.title = "콤보 장인";
  ok5.updatedAt = Date.now() + 4000;
  await put(env, a.u, a.tok, ok5);
  const bd = await (await call(env, "/api/progress?board=1")).json();
  const me = bd.rows.filter((r) => r.id === a.u)[0] || {};
  ok(me.title === "콤보 장인", "**순위표에 칭호가 실린다** — " + JSON.stringify(me.title));
  ok(!/"pt"|"tick"|"own"/.test(JSON.stringify(bd)), "포인트·이용권은 순위표에 안 나간다");
}

/* ── 9. 빼앗기의 두 구멍 ─────────────────────────────────────────────
   ① 점수를 클라이언트가 정하는데 서버 상한이 999 였다 (실제 최댓값은 120).
   ② 상대를 읽고 되쓰는 사이에 그 아이가 저장하면 그 저장이 사라졌다. */
head("⑨ 빼앗기 — 우겨도 못 이기고, 공부 중이면 물러난다");
{
  const env = { VOCAB: kv(), APP_TOKEN: CODE };
  const A = await signup(env, "형", "1111");
  const B = await signup(env, "동생", "2222");
  const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  const mk = (chars, partner, sc) => {
    const st = STATE();
    st.game.chars = chars; st.game.partner = partner; st.game.duel = [today, sc, ""];
    return st;
  };

  /* ① 서버 상한이 **duelScore 의 실제 최댓값과 같은가.**
     숫자를 손으로 적어 두면 공식을 고칠 때 어긋난다 — 실제로 한 번 그랬다
     (999 는 근거 없는 숫자였고, 그 뒤 공식을 바꾸니 120 도 낡았다).
     여기서 app.js 의 duelScore 를 직접 뽑아 전수로 최댓값을 찾아 대조한다. */
  const APP = readFileSync(join(ROOT, "public", "app.js"), "utf8").split("\r\n").join("\n");
  const grab = (n) => {
    const i = APP.indexOf("function " + n + "(");
    let d = 0, j = APP.indexOf("{", i);
    for (let k = j; k < APP.length; k++) {
      if (APP[k] === "{") d++;
      else if (APP[k] === "}") { d--; if (!d) return APP.slice(i, k + 1); }
    }
    return "";
  };
  let RA = 70;
  const S = { base: { mc: 4 } };
  const recentAcc = () => RA;
  const duelScore = new Function("recentAcc", "S", grab("duelScore") + "; return duelScore;")(recentAcc, S);
  let realMax = 0;
  for (let r = 0; r <= 12; r++) {
    for (RA = 0; RA <= 100; RA += 1) {
      for (let sp = 0.5; sp <= 30; sp += 0.5) realMax = Math.max(realMax, duelScore(r, 12, sp));
    }
  }
  const SRV = readFileSync(join(ROOT, "functions", "api", "progress.js"), "utf8");
  const cap = +((SRV.match(/num\(g\.duel\[1\], 0, (\d+), 0\)/) || [])[1] || 0);
  console.log("    (duelScore 실측 최댓값 " + realMax + " · 서버 상한 " + cap + ")");
  ok(cap === realMax,
    "**서버 상한이 duelScore 의 진짜 최댓값과 같다** — 상한 " + cap + " · 실측 " + realMax +
    (cap === realMax ? "" : " ★ 공식을 고쳤으면 상한도 고쳐야 한다"));

  await put(env, A.u, A.tok, mk({ c01: [0, 1] }, "c01", 999));
  const back = await (await call(env, `/api/progress?u=${A.u}&t=${A.tok}`)).json();
  ok(back.game.duel[1] === realMax, "**999 를 넣어도 " + realMax + " 로 눌린다** — " + back.game.duel[1]);

  const honest = mk({ c01: [0, 1], c02: [0, 1], c03: [0, 1] }, "c01", realMax);
  honest.updatedAt = Date.now() + 10;
  await put(env, B.u, B.tok, honest);
  const r = await call(env, `/api/progress?u=${A.u}&t=${A.tok}&steal=${B.u}`, { method: "POST" });
  ok(r.status === 409, "**정직한 만점은 아무도 못 빼앗는다** — " + r.status);
  ok(/점수가 더 높아요/.test((await r.json()).message || ""),
    "동점이면 지키는 쪽이 이긴다 (md[1] <= fd[1])");

  /* ② 읽고 쓰는 사이에 상대가 저장하면 물러난다.
     KV 흉내의 get 을 가로채 **딱 한 번** 상대가 저장한 것처럼 만든다. */
  const env2 = { VOCAB: kv(), APP_TOKEN: CODE };
  const C = await signup(env2, "형", "1111");
  const D = await signup(env2, "동생", "2222");
  await put(env2, C.u, C.tok, mk({ c01: [0, 1] }, "c01", 100));
  const dSt = mk({ c01: [0, 1], c02: [0, 1], c03: [0, 1] }, "c01", 10);
  dSt.updatedAt = Date.now() + 10;
  await put(env2, D.u, D.tok, dSt);

  const dKey = "vocab:v1:" + D.u;
  const before = JSON.parse(env2.VOCAB.m.get(dKey));
  let reads = 0;
  const realGet = env2.VOCAB.get;
  env2.VOCAB.get = async (k) => {
    const v = await realGet(k);
    // 두 번째로 상대를 읽을 때(= 쓰기 직전 확인) 그 사이에 저장이 있었던 것처럼 만든다
    if (k === dKey && ++reads === 2) {
      const j = JSON.parse(v); j.updatedAt = (j.updatedAt || 0) + 5000;
      return JSON.stringify(j);
    }
    return v;
  };
  const r2 = await call(env2, `/api/progress?u=${C.u}&t=${C.tok}&steal=${D.u}`, { method: "POST" });
  env2.VOCAB.get = realGet;
  ok(r2.status === 409, "**상대가 공부 중이면 물러난다** — " + r2.status);
  ok(/공부 중/.test((await r2.json()).message || ""), "왜 안 됐는지 알려준다");

  /* **물러날 때는 아무것도 안 써야 한다.** 실패가 「아무 일 없었음」이라야 안전하다 —
     쓴 뒤에 확인하고 되돌리는 방식이면 상대에게선 지워지고 나한테도 안 들어와
     동료가 증발한다 (KV 읽기는 최종 일관성이라 방금 쓴 값이 안 보일 수 있다). */
  const after = JSON.parse(env2.VOCAB.m.get(dKey));
  ok(JSON.stringify(after.game.chars) === JSON.stringify(before.game.chars),
    "**물러날 때 상대 도감이 그대로다** — " + JSON.stringify(Object.keys(after.game.chars)));
  const meAfter = JSON.parse(env2.VOCAB.m.get("vocab:v1:" + C.u));
  ok(Object.keys(meAfter.game.chars).length === 1,
    "**내 도감에도 안 들어왔다** — 동료가 증발하지 않는다");

  // 물러난 뒤 다시 하면 정상으로 된다
  const r3 = await call(env2, `/api/progress?u=${C.u}&t=${C.tok}&steal=${D.u}`, { method: "POST" });
  ok(r3.status === 200, "잠시 뒤 다시 하면 된다 — " + r3.status);
}

console.log(`\n${pass}개 통과${fail ? " · " + fail + "개 실패" : ""}\n`);
if (errors.length) { console.log("실패 목록:"); errors.forEach((e) => console.log("  · " + e)); console.log(); }
process.exit(fail ? 1 : 0);
