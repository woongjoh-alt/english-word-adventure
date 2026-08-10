/**
 * 브라우저 없이 핵심 로직을 실제로 돌려본다.
 *
 *   node tools/smoke.mjs
 *
 * game.js 는 그대로 로드하고, app.js 는 순수 계산 부분만 옮겨와 검증한다.
 * 화면을 띄우지 않고도 "설계대로 도는가"를 확인하는 것이 목적이다.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import vm from "node:vm";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const P = (...a) => join(ROOT, ...a);

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; } else { fail++; console.log("  ✗ " + m); } };
const eq = (a, b, m) => ok(a === b, `${m} — 기대 ${b}, 실제 ${a}`);
const near = (a, b, d, m) => ok(Math.abs(a - b) <= d, `${m} — 기대 ${b}±${d}, 실제 ${a}`);
const head = (t) => console.log("\n" + t);

/* ── game.js 로드 ────────────────────────────────────────────────── */
const sandbox = { window: {}, AudioContext: null, webkitAudioContext: null, setTimeout, console };
sandbox.window.AudioContext = null;
vm.createContext(sandbox);
vm.runInContext(readFileSync(P("public", "game.js"), "utf8"), sandbox);
const G = sandbox.window.GAME;
ok(!!G, "game.js 가 GAME 을 노출한다");

/* ── 레벨 곡선 ───────────────────────────────────────────────────── */
head("레벨·진화");
eq(G.levelFromXp(0), 1, "0 XP 는 Lv.1");
eq(G.stageOf(1), 0, "Lv.1 은 1단계");
eq(G.stageOf(5), 1, "Lv.5 에서 2단계로 진화");
eq(G.stageOf(10), 2, "Lv.10 에서 3단계로 진화");
eq(G.stageOf(20), 2, "만렙도 3단계");

// 하루 630 XP(파트너 몫) 기준 — 첫 진화 3일, 두 번째 18일, 만렙 90일이어야 한다
const daysTo = (lv) => {
  let xp = 0, d = 0;
  while (G.levelFromXp(xp) < lv && d < 999) { xp += 630; d++; }
  return d;
};
near(daysTo(5), 3, 1, "Lv.5 (첫 진화) 까지 약 3일");
near(daysTo(10), 18, 4, "Lv.10 (두 번째 진화) 까지 약 18일");
near(daysTo(20), 107, 12, "만렙까지 약 107일");

/* ── XP 분배 — 파트너 70% / 나머지 30% 균등 ───────────────────────── */
head("XP 분배");
{
  const S = { game: { partner: "c01", chars: { c01: [0, 1], c02: [0, 1], c03: [0, 1] }, xp: 0 } };
  G.addXp(S, 1000);
  eq(S.game.chars.c01[0], 700, "파트너가 70%");
  eq(S.game.chars.c02[0], 150, "나머지는 30% 를 균등하게");
  eq(S.game.chars.c03[0], 150, "나머지는 30% 를 균등하게");
  ok(S.game.xp === 1000, "누적 XP 는 전액");
}
{
  const S = { game: { partner: "c01", chars: { c01: [0, 1] }, xp: 0 } };
  const ups = G.addXp(S, 3000);
  ok(ups.length > 0, "레벨업이 보고된다");
  ok(ups.some((u) => u.evolved), "Lv.5 를 넘으면 진화로 표시된다");
}

/* ── 스탯 — 각 스탯이 다른 습관에 걸려 있다 ─────────────────────── */
head("스탯");
{
  const mk = (lv, streak, equip) => ({
    game: { partner: "p", chars: { p: [0, lv] }, streak: [streak, ""], equip: equip || [] }
  });
  const a = G.stats(mk(7, 12), { mature: 400, acc: 80 });
  eq(a.atk, 10 + 14 + 10, "공격력 = 10 + Lv×2 + 완전암기÷40");
  eq(a.hp, 50 + 36, "체력 = 50 + 연속일×3");
  eq(a.def, 80, "방어력 = 최근 정답률");
  const b = G.stats(mk(7, 60), { mature: 400, acc: 80 });
  eq(b.hp, 140, "연속 30일에서 체력이 멈춘다");
  const c = G.stats(mk(7, 12, ["s11"]), { mature: 400, acc: 80 });
  eq(c.def, 100, "「방벽」이 방어력 +20");
}

/* ── 전투 밸런스 — 한 판이 복습 세션 하나 분량이어야 한다 ─────────── */
head("전투 밸런스");
{
  const st = { atk: 34, hp: 98, def: 80, lv: 7 };
  const B = { hp: 98, hpMax: 98, bhp: 800, bhpMax: 800, atk: 14, combo: 0, hits: 0, equip: [], endured: false };
  let turns = 0, acc = 0.8;
  while (B.bhp > 0 && B.hp > 0 && turns < 200) {
    turns++;
    const correct = (turns % 5) !== 0;                 // 정답률 80%
    if (correct) {
      B.combo++;
      const r = G.strike(st, B, { q: 5, t: 3, mature: false, fresh: false, missedHere: false });
      B.bhp -= r.dmg + r.extra; B.hits++;
    } else {
      B.combo = 0;
      B.hp -= G.counter(st, B).dmg;
    }
  }
  ok(B.bhp <= 0, "정답률 80% 면 이긴다");
  near(turns, 19, 8, "초등 학기말 보스가 약 19문항");
  ok(B.hp > 0, "4~5번 틀려도 살아남는다");
}
{
  // 방어력이 낮으면 훨씬 아파야 한다
  const lo = G.counter({ atk: 20, hp: 60, def: 0 }, { atk: 20, equip: [] }).dmg;
  const hi = G.counter({ atk: 20, hp: 60, def: 100 }, { atk: 20, equip: [] }).dmg;
  ok(lo > hi, "방어력이 높으면 덜 아프다");
  eq(hi, 10, "방어력 100 이면 반격이 절반");
}
{
  const eq3 = ["s01"];
  const B = { hp: 90, hpMax: 90, bhp: 500, bhpMax: 500, atk: 15, combo: 3, hits: 5, equip: eq3 };
  const r = G.strike({ atk: 30, hp: 90, def: 70 }, B, { q: 5, t: 3 });
  ok(r.extra > 0, "「연타」가 3연속에서 추가타를 낸다");
  const B2 = Object.assign({}, B, { equip: [] });
  eq(G.strike({ atk: 30, hp: 90, def: 70 }, B2, { q: 5, t: 3 }).extra, 0, "미장착이면 추가타 없음");
}

/* ── 콤보 ────────────────────────────────────────────────────────── */
head("콤보");
eq(G.comboMult(0, []), 1, "콤보 0 은 1배");
near(G.comboMult(10, []), 2, 0.01, "콤보 10 이 상한 2배");
near(G.comboMult(20, []), 2, 0.01, "상한을 넘지 않는다");
near(G.comboMult(15, ["s09"]), 2.5, 0.01, "「연쇄」가 상한을 15로 늘린다");

/* ── 연속일 · 쉬는 날 티켓 ───────────────────────────────────────── */
head("연속일 보호");
{
  const S = { game: { streak: [0, ""], freeze: 0, week: { w: "", d: 0 } } };
  for (let d = 1; d <= 7; d++) G.tickStreak(S, "2026-08-" + String(d).padStart(2, "0"));
  eq(S.game.streak[0], 7, "7일 연속");
  eq(S.game.freeze, 1, "7일마다 쉬는 날 티켓 1장");

  // 하루 건너뛰기 — 티켓이 있으면 지켜진다
  G.tickStreak(S, "2026-08-09");
  eq(S.game.freeze, 0, "티켓을 썼다");
  eq(S.game.streak[0], 8, "연속이 유지된다");

  // 티켓 없이 건너뛰면 0 이 아니라 절반
  const S2 = { game: { streak: [12, "2026-08-01"], freeze: 0, week: { w: "", d: 0 } } };
  G.tickStreak(S2, "2026-08-03");
  eq(S2.game.streak[0], 6, "티켓이 없으면 절반으로만 깎인다 (0 아님)");
  ok(S2.game.streak[0] > 0, "완전히 초기화되지 않는다");
}

/* ── 일일 이벤트 — 같은 날은 항상 같아야 한다 ─────────────────────── */
head("일일 이벤트");
{
  const S = { game: { ev: { d: "", k: "" } } };
  const a = G.rollEvent(S, "2026-08-03");
  const b = G.rollEvent(S, "2026-08-03");
  eq(a.k, b.k, "새로고침해도 안 바뀐다");
  const days = new Set();
  for (let d = 1; d <= 28; d++) {
    const S2 = { game: { ev: { d: "", k: "" } } };
    days.add(G.rollEvent(S2, "2026-08-" + String(d).padStart(2, "0")).k);
  }
  ok(days.size >= 3, "한 달 안에 여러 종류가 나온다 (" + [...days].join(",") + ")");
}

/* ── 보스 해금 조건 ──────────────────────────────────────────────── */
head("보스 해금");
ok(G.canUnlock({ t: "term" }, { seen: 1, acc: 0.75 }), "학기말 — 전량 학습 + 정답률 70% 면 열린다");
ok(!G.canUnlock({ t: "term" }, { seen: 1, acc: 0.65 }), "정답률이 모자라면 안 열린다");
ok(!G.canUnlock({ t: "term" }, { seen: 0, acc: 0.9 }), "안 본 단어가 있으면 안 열린다");
ok(G.canUnlock({ t: "master" }, { matureRate: 0.75 }), "마스터 — 75% 완전 암기");
ok(!G.canUnlock({ t: "master" }, { matureRate: 0.70 }), "70% 로는 안 열린다");
// 90% 였을 때는 정답률 92% 이상인 아이만 딸 수 있었다.
// 성숙 비율 상한 측정값 — 정답률 75%→32% · 85%→76% · 92%→93%.
ok(G.canUnlock({ t: "master" }, { matureRate: 0.76 }), "보통 아이(정답률 85%)가 닿는 76% 에서 열린다");

/* 보스 재도전 보상은 회차마다 줄어든다.
   같은 보스를 반복해 XP 를 버는 것이 새 단어를 외우는 것보다 이득이면
   아이는 공부 대신 반복을 한다. */
{
  const xs = [0, 1, 2, 3, 4, 5, 8].map((n) => G.bossXp(n));
  eq(xs[0], 300, "첫 승리는 300");
  ok(xs.every((v, i) => i === 0 || v <= xs[i - 1]), "회차가 갈수록 안 늘어난다 — " + xs.join(" → "));
  ok(xs[1] < xs[0] / 1.5, "두 번째는 눈에 띄게 준다 — " + xs[1]);
  ok(xs[6] >= 10, "그래도 0 은 아니다 (복습 삼아 다시 하는 것까지 막을 필요는 없다) — " + xs[6]);
  eq(G.bossXp(99), G.bossXp(9), "하한이 있다");
}

/* 스타터로 못 고른 동료는 **도전 과제를 깨야** 만난다.
   예전에는 canUnlock({t:"start"}) 가 그냥 true 라 8종이 첫날부터 열려 있었고,
   며칠이면 전부 딸 수 있어 "먼저 고른 사람이 가져간다"가 무의미했다. */
ok(!G.canUnlock({ t: "start" }, {}), "스타터 종류만으로는 안 열린다");
{
  const CH0 = JSON.parse(readFileSync(P("public", "chars", "index.json"), "utf8"));
  const st = CH0.chars.filter((c) => c.unlock.t === "start");
  eq(st.length, 8, "스타터 8종");
  ok(st.every((c) => c.win && c.win.t), "8종 모두 도전 조건(win)이 있다");
  const zero = { streak: 0, bestDay: 0, bestCombo: 0, owned: 1, mature: 0 };
  eq(st.filter((c) => G.canUnlock(c.win, zero)).length, 0, "첫날에는 한 종도 안 열린다");
  const kinds = new Set(st.map((c) => (c.win.t === "streak" ? "streak" : String(c.win.k).replace(/\d+/, ""))));
  ok(kinds.size >= 4, "조건이 서로 다른 습관에 걸려 있다 — " + [...kinds].join(", "));
  // 한 달 열심히 한 아이면 대부분 열린다
  const hot = { streak: 30, bestDay: 150, bestCombo: 20, owned: 12, mature: 200 };
  const open = st.filter((c) => G.canUnlock(c.win, hot)).length;
  ok(open >= 6 && open < 8, "한 달 열심히 하면 대부분 열리되 전부는 아니다 — " + open + "종");
}

/* ── SRS (app.js 와 같은 식) ─────────────────────────────────────── */
head("SRS 간격");
/* **app.js 의 review() 를 그대로 떼어 쓴다.**
   예전에는 여기에 복사해 뒀는데, app.js 가 바뀌어도 이 사본은 그대로라
   `간격이 3일에서 영원히 멈추는` 버그를 몇 주 동안 통과시켰다.
   parseWords 와 같은 방식으로 원본을 읽어 온다. */
const REVIEW = (() => {
  const NL = String.fromCharCode(10);
  const src = readFileSync(P("public", "app.js"), "utf8").split("\r\n").join(NL);
  const m = src.match(/\nfunction review\(id, q\) \{[\s\S]*?\n\}\n/);
  ok(!!m, "app.js 에서 review() 를 찾았다");
  const st = { srs: {}, cram: {} };
  const fn = new Function("S", "eday", m[0] + NL + "return review;")(st, () => 20000);
  return {
    st,
    /** 한 단어를 q 로 채점하고 [b,e,i,due,n,w] 를 돌려준다 */
    one(id, q) { fn(id, q); return st.srs[id]; },
    reset() { st.srs = {}; st.cram = {}; }
  };
})();
/** 같은 점수를 n 번 준 뒤의 간격 목록 */
function seqOf(q, n, cram) {
  REVIEW.reset();
  if (cram) REVIEW.st.cram.x = "2026-01-01";
  const out = [];
  for (let k = 0; k < n; k++) out.push(REVIEW.one("x", q)[2]);
  return out;
}

{
  const seq = seqOf(5, 6);
  eq(seq[0], 1, "1회차 간격 1일");
  eq(seq[1], 4, "2회차 간격 4일");
  ok(seq[2] >= 9 && seq[2] <= 12, "3회차 약 10일 (실제 " + seq[2] + ")");
  ok(seq[3] >= 21, "4회차에 완전 암기(21일↑) 도달 — 실제 " + seq[3]);
  ok(seq[4] > seq[3] && seq[5] > seq[4], "계속 벌어진다");
}
{
  /* **여기가 몇 주 동안 비어 있던 자리다.**
     e 하한 13 에서 3점 배수가 1.3 × 0.8 = 1.04 라 Math.round(3 × 1.04) = 3 —
     간격이 3일에서 영원히 멈췄다. gradeBy 는 중앙값보다 20% 빠를 때만 5점을 주므로
     정답의 2/3 가 3점이다. 즉 대부분의 단어가 3일마다 돌아와 복습이 안 줄고,
     밀린 복습 100개를 넘겨 새 단어가 영구 정지된다 — 완주 경로가 막힌다. */
  const seq = seqOf(3, 9);
  ok(seq.every((v, k) => k === 0 || v > seq[k - 1]),
    "「보통(3점)」만 받아도 간격이 계속 늘어난다 — " + seq.join(" → "));
  ok(seq[8] >= 21, "3점만으로도 완전 암기(21일)에 도달한다 — 실제 " + seq[8] + "일");
}
{
  // ease 폭 — 한 번 틀렸다고 바닥까지 떨어지면 안 된다
  REVIEW.reset();
  let s = null;
  for (let k = 0; k < 5; k++) s = REVIEW.one("x", 5);
  const top = s[1];
  const back = REVIEW.one("x", 0);
  eq(back[0], 0, "「모름」이면 연속 정답이 0 으로");
  eq(back[2], 0, "간격도 0 으로");
  ok(back[1] < top, "ease 가 깎인다");
  ok(top - back[1] <= 3,
    "**한 번 틀렸다고 ease 가 바닥까지 떨어지지 않는다** — " + top + " → " + back[1] +
    " (SM-2 는 −0.2, 즉 이 눈금으로 −2)");
  ok(back[1] > 13, "하한에 붙어버리지 않는다 — " + back[1]);
}
{
  const s = seqOf(5, 8, true);
  ok(s[7] <= 3, "집중 지정 단어는 간격이 3일 이하 (실제 " + s[7] + ")");
}
{
  // 완전 암기까지 걸리는 날짜 — 학기말 보스가 이걸 요구하면 3주가 걸려서 안 된다
  REVIEW.reset();
  let s = null, day = 0, steps = 0;
  while ((s ? s[2] : 0) < 21 && steps < 20) { s = REVIEW.one("x", 5); day += s[2]; steps++; }
  ok(day >= 14, "완전 암기까지 최소 2주 — 그래서 학기말 보스는 이걸 요구하지 않는다 (" + day + "일)");
}

/* ── 적응형 채점 — 고정 3초였다면 저학년이 전부 「애매」가 된다 ────── */
head("적응형 채점");
{
  // **여기도 복사본을 두지 않는다.** gradeBy·updBase 를 app.js 에서 그대로 떼어 쓴다.
  const NL2 = String.fromCharCode(10);
  const asrc = readFileSync(P("public", "app.js"), "utf8").split("\r\n").join(NL2);
  const gm = asrc.match(/\nfunction gradeBy\(correct, t, kind\) \{[\s\S]*?\n\}\n/);
  const um = asrc.match(/\nfunction updBase\(kind, t\) \{[\s\S]*?\n\}\n/);
  ok(!!gm && !!um, "app.js 에서 gradeBy·updBase 를 찾았다");
  const St = { base: { mc: 4.0, type: 12.0 } };
  const F = new Function("S", gm[0] + um[0] + NL2 + "return { gradeBy: gradeBy, updBase: updBase };")(St);
  const grade = (t) => F.gradeBy(true, t, "mc");
  const upd = (t) => F.updBase("mc", t);

  eq(grade(2.0), 5, "빠르면 「알아」");
  eq(grade(9.0), 3, "느리면 「애매」");
  eq(F.gradeBy(false, 1.0, "mc"), 0, "틀리면 「모름」");

  // 느린 사용자가 계속 4.5초로 답하면 기준선이 따라 올라가야 한다
  for (let k = 0; k < 60; k++) upd(4.5);
  ok(St.base.mc > 4.2, "기준선이 사용자 속도를 따라 올라간다 (" + St.base.mc.toFixed(2) + "초)");
  eq(grade(4.5), 5, "따라온 뒤에는 4.5초도 「알아」로 처리된다");

  /* **5점이 정답의 절반쯤 나와야 한다.**
     예전 기준(중앙값 × 0.8)은 3분의 1만 5점이라 ease 가 하한 13 에 눌렸고,
     e = 13 에서 3점 배수가 1.04 라 리셋을 못 따라잡아 완주가 막혔다.
     (실측 — 정답률 82%: 630일 → 217일) */
  let five = 0;
  const n = 400;
  let rr = 3;
  const rnd = () => (rr = (rr * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let k = 0; k < n; k++) {
    const t = 1.5 + 5 * Math.pow(rnd(), 1.6);
    upd(t);
    if (grade(t) === 5) five++;
  }
  const pctFive = Math.round(five / n * 100);
  ok(pctFive >= 40 && pctFive <= 62,
    "정답의 40~62% 가 「알아」로 나온다 — 실제 " + pctFive + "% (ease 가 하한에 눌리지 않는다)");
}


/* ── 캐릭터 데이터 ───────────────────────────────────────────────── */
head("캐릭터 38종");
{
  const CH = JSON.parse(readFileSync(P("public", "chars", "index.json"), "utf8"));
  eq(CH.chars.length, 38, "캐릭터 38종");
  eq(CH.skills.length, 16, "기술 16종");
  eq(CH.chars.filter((c) => c.unlock.t === "start").length, 8, "스타터 8종 — 4명이 골라도 4종이 남는다");
  eq(CH.chars.filter((c) => c.unlock.t === "term").length, 20, "학기말 보스 20종");
  eq(CH.chars.filter((c) => c.unlock.t === "master").length, 10, "학년 마스터 10종");
  ok(CH.chars.every((c) => c.stages && c.stages.length === 3), "전부 3단계 진화");
  ok(CH.chars.every((c) => c.boss && c.boss.name && c.boss.hp > 0), "전부 보스 정보가 있다");
  ok(CH.chars.filter((c) => c.unlock.t === "start").every((c) => c.alt && c.alt.k),
    "스타터는 나중에 만날 조건(alt)이 있다 — 남에게 뺏겨도 포기하지 않는다");
  const names = CH.chars.flatMap((c) => c.stages.map((s) => s.name));
  eq(new Set(names).size, names.length, "진화 이름이 전부 다르다");
  const rewards = CH.chars.map((c) => c.boss.reward).filter(Boolean);
  eq(new Set(rewards).size, 16, "기술 16종이 각각 한 번씩 배정됐다");
}

/* ── 붙여넣기 파싱 — 학원 목록은 형식이 제각각이다 ──────────────────
   app.js 의 parseWords 를 파일에서 그대로 뽑아 쓴다. 복붙해두면 둘이 어긋난다. */
head("학원 목록 붙여넣기");
{
  // git 이 CRLF 로 바꿔놓으므로 정규화한 뒤 찾는다
  const appsrc = readFileSync(P("public", "app.js"), "utf8").split("\r\n").join("\n");
  // parseWords 는 splitColumns·splitOne 을 쓴다 — 세 함수를 통째로 떼어온다
  const m = appsrc.match(/var HAN = [\s\S]*?\nfunction parseWords\(text\)[\s\S]*?\n\}\n/);
  ok(!!m, "app.js 에서 parseWords 를 찾았다");
  const parseWords = new Function(m[0] + "; return parseWords;")();

  const cases = [
    ["1. abandon - 버리다", "abandon", "버리다", "번호 + 하이픈"],
    ["2) brave : 용감한", "brave", "용감한", "괄호번호 + 콜론"],
    ["3. photosynthesis\t광합성", "photosynthesis", "광합성", "탭 구분"],
    ["diligent   부지런한", "diligent", "부지런한", "공백 2개"],
    ["make up for = 보충하다", "make up for", "보충하다", "구동사 + 등호"],
    ["resilient 회복력 있는", "resilient", "회복력 있는", "공백 1개 + 한글"],
    ["well-being : 행복", "well-being", "행복", "하이픈 든 단어가 안 잘린다"],
    ["state-of-the-art 최신의", "state-of-the-art", "최신의", "하이픈 여러 개"],
    ["12. accomplish – 성취하다", "accomplish", "성취하다", "en dash"],
    ["apple 사과", "apple", "사과", "가장 단순한 형식"],
    ["abandon", "abandon", "", "뜻 없이 단어만"],
    ["look forward to ~을 기대하다", "look forward to", "을 기대하다", "물결 구분"],
    ["  4.   trivial| 사소한  ", "trivial", "사소한", "파이프 + 잡공백"],
  ];
  for (const [line, w, k, why] of cases) {
    const r = parseWords(line);
    ok(r.length === 1 && r[0].w === w && r[0].k === k,
      why + " — 입력 " + JSON.stringify(line) + " → " + JSON.stringify(r[0] || null));
  }

  // 여러 줄 · 중복 · 쓰레기 줄
  const bulk = ["1. abandon - 버리다", "2. brave - 용감한", "", "   ", "3. abandon - 중복", "한글만 있는 줄", "---"].join("\n");
  eq(parseWords(bulk).length, 2, "중복·빈 줄·영어 없는 줄을 걸러낸다");

  // ── 사진에서 읽어온 글자 ──
  // 폰 기본 OCR 은 줄을 갈라놓거나 2단 인쇄물을 한 줄로 붙여놓는다
  {
    const r = parseWords("1. abandon\n버리다, 포기하다\n2. abolish\n폐지하다\n3. diligent\n부지런한");
    ok(r.length === 3, "사진: 영어와 뜻이 줄로 갈린 것 — " + r.length + "개");
    ok(r[0].w === "abandon" && r[0].k === "버리다, 포기하다", "다음 줄을 뜻으로 붙인다 — " + JSON.stringify(r[0]));
    ok(r[2].w === "diligent" && r[2].k === "부지런한", "끝까지 짝이 맞는다 — " + JSON.stringify(r[2]));
  }
  {
    const r = parseWords("1 abandon 버리다  41 negotiate 협상하다\n2 abolish 폐지하다  42 nominate 지명하다");
    ok(r.length === 4, "사진: 2단 인쇄물을 쪼개다 — " + r.length + "개");
    ok(r.map((x) => x.w).join(",") === "abandon,negotiate,abolish,nominate", "네 단어를 다 잡는다 — " + r.map((x) => x.w).join(","));
    ok(r[1].k === "협상하다", "오른쪽 칸의 뜻도 맞다 — " + r[1].k);
  }
  {
    const r = parseWords("영단어 시험지\n2026학년도 8월\n1. abandon 버리다\n---\n2. brave 용감한\n8/4");
    ok(r.length === 2, "사진: 제목·날짜 같은 잡음을 버린다 — " + r.length + "개");
  }
  {
    const r = parseWords("1. resilient 회복력 있는\n2. well-being\n행복\n3. state-of-the-art  최신의");
    ok(r.length === 3 && r[1].w === "well-being" && r[1].k === "행복", "형식이 섞여 있어도 된다");
  }

  // 학원에서 주는 80개짜리 목록을 흉내
  const big = Array.from({ length: 80 }, (_, i) => (i + 1) + ". " + "abcdefgh".slice(0, 3 + (i % 5)) + String.fromCharCode(97 + i % 26) + " - 뜻" + i).join("\n");
  const bigR = parseWords(big);
  ok(bigR.length >= 70, "80줄짜리 목록에서 " + bigR.length + "개 인식");
  ok(bigR.every((x) => x.k), "전부 뜻이 붙어 있다");
}

/* ── 결과 ────────────────────────────────────────────────────────── */
console.log(`\n${pass}개 통과${fail ? " · " + fail + "개 실패" : ""}\n`);
process.exit(fail ? 1 : 0);
