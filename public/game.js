/* vocab5 — 게임 엔진
 *
 *   XP·레벨·진화 / 스탯 / 연속일·휴식권 / 콤보 / 전투 / 기술 / 일일 이벤트 / 효과음
 *
 * 여기 있는 것은 전부 순수 계산이거나 S(상태) 를 직접 고치는 함수다.
 * 화면은 건드리지 않는다 — 렌더링은 app.js 담당.
 *
 * 설계 원칙: 스탯을 올리려는 행동이 곧 잘하는 공부여야 한다.
 *   공격력 = 많이 외워라 · 체력 = 매일 와라 · 방어력 = 정확하게 해라
 */
(function (root) {
  "use strict";

  var MAXLV = 20;
  var EVO = [5, 10];        // 이 레벨에서 진화한다 (Lv.12 는 계산상 28일이라 10으로 당겼다)
  var COMBO_CAP = 10;       // 기술 「연쇄」가 15로 늘린다
  var MATURE = 21;          // 간격 21일 이상이면 '완전히 외움'

  /* 무기 — id 첫 글자가 종류다 (s 검 = 공격력 · a 갑옷 = 체력).
     윗단계는 아랫단계를 가져야 살 수 있어 s1 → s2 → s3 순으로만 오른다. */
  var WEAP = [
    { id: "s1", kind: "s", name: "나무검",   mul: 1.15, cost: 5000,  need: "" },
    { id: "s2", kind: "s", name: "강철검",   mul: 1.30, cost: 20000, need: "s1" },
    { id: "s3", kind: "s", name: "빛의검",   mul: 1.50, cost: 60000, need: "s2" },
    { id: "a1", kind: "a", name: "가죽갑옷", mul: 1.15, cost: 5000,  need: "" },
    { id: "a2", kind: "a", name: "사슬갑옷", mul: 1.30, cost: 20000, need: "a1" },
    { id: "a3", kind: "a", name: "용린갑옷", mul: 1.50, cost: 60000, need: "a2" }
  ];
  var WEAP_MUL = (function () {
    var m = {};
    for (var i = 0; i < WEAP.length; i++) m[WEAP[i].id] = WEAP[i].mul;
    return m;
  })();

  /* ── 레벨 ────────────────────────────────────────────────────────── */
  // 필요 XP = 100 × lv^1.5.
  // 하루 630XP(파트너 몫) 기준 — 첫 진화 3일, 두 번째 진화 18일, 만렙 107일. (tools/smoke.mjs 로 실측)
  function need(lv) { return Math.round(100 * Math.pow(lv, 1.5)); }

  var CUM = (function () {
    var a = [0, 0], s = 0;               // CUM[lv] = lv 에 도달하기까지 누적 XP
    for (var i = 1; i < MAXLV; i++) { s += need(i); a[i + 1] = s; }
    return a;
  })();

  function levelFromXp(xp) {
    var lv = 1;
    while (lv < MAXLV && xp >= CUM[lv + 1]) lv++;
    return lv;
  }
  /** 현재 레벨 안에서의 진행도 0~1 */
  function levelProgress(xp) {
    var lv = levelFromXp(xp);
    if (lv >= MAXLV) return { lv: lv, cur: 0, need: 0, pct: 100 };
    var base = CUM[lv], next = CUM[lv + 1];
    return { lv: lv, cur: xp - base, need: next - base, pct: Math.round((xp - base) / (next - base) * 100) };
  }
  /** 진화 단계 0·1·2 — 스프라이트 레이어를 고르는 데 쓴다 */
  function stageOf(lv) { return lv >= EVO[1] ? 2 : (lv >= EVO[0] ? 1 : 0); }
  /** 다음 진화까지 남은 XP (없으면 null) */
  function toNextEvo(xp) {
    var lv = levelFromXp(xp);
    for (var i = 0; i < EVO.length; i++) {
      if (lv < EVO[i]) return { lv: EVO[i], xp: CUM[EVO[i]] - xp };
    }
    return null;
  }

  /* ── XP 지급 ─────────────────────────────────────────────────────
     파트너 70% / 보유한 나머지에 30% 균등.
     안 그러면 도감을 채워도 34마리가 Lv.1 로 방치된다. */
  function addXp(S, amount) {
    var g = S.game, ups = [];
    amount = Math.max(0, Math.round(amount));
    if (!amount) return ups;
    g.xp = (g.xp || 0) + amount;
    /* **포인트는 XP 와 같이 들어오고 쓰면 줄어든다.**
       숫자를 하나 더 만들지 않은 이유 — XP 는 이미 「공부하면 쌓이는 것」인데
       나가는 구멍이 없어 불어나기만 했다. xp 는 누적(레벨용)으로 그대로 두고
       pt 만 소비한다. 그래서 **무엇을 사도 레벨은 안 내려간다.** */
    g.pt = (g.pt || 0) + amount;

    var owned = Object.keys(g.chars);
    if (!owned.length) return ups;

    var give = {};
    if (g.partner && g.chars[g.partner]) {
      give[g.partner] = Math.round(amount * 0.7);
      var others = owned.filter(function (id) { return id !== g.partner; });
      if (others.length) {
        var each = Math.max(1, Math.round(amount * 0.3 / others.length));
        others.forEach(function (id) { give[id] = each; });
      } else {
        give[g.partner] = amount;
      }
    } else {
      owned.forEach(function (id) { give[id] = Math.round(amount / owned.length); });
    }

    Object.keys(give).forEach(function (id) {
      var c = g.chars[id]; if (!c) return;
      var before = c[1];
      c[0] += give[id];
      var after = levelFromXp(c[0]);
      if (after > before) {
        c[1] = after;
        ups.push({ id: id, from: before, to: after, evolved: stageOf(after) > stageOf(before) });
      }
    });
    return ups;
  }

  /* ── 스탯 ────────────────────────────────────────────────────────
     각 스탯이 서로 다른 공부 습관에 걸려 있다. 이것이 스탯을 넣는 유일한 정당성이다. */
  function stats(S, ctx) {
    var g = S.game;
    var pc = g.chars[g.partner];
    var lv = pc ? pc[1] : 1;
    var eq = g.equip || [];
    var has = function (s) { return eq.indexOf(s) >= 0; };

    var atk = 10 + lv * 2 + Math.floor((ctx.mature || 0) / 40);   // 많이 외워라
    var hp = 50 + Math.min(g.streak[0] || 0, 30) * 3;             // 매일 와라
    var def = Math.round(ctx.acc == null ? 0 : ctx.acc);          // 정확하게 해라

    /* ── 무기 ──────────────────────────────────────────────────────
       **더하기가 아니라 곱하기다.** 이 게임의 스탯은 공부 습관에 묶여 있다 —
       ATK 는 외운 단어, HP 는 연속일, DEF 는 정답률. 무기가 `+30` 같은 더하기면
       하나도 안 외운 아이가 산 것만으로 세져서 그 연결이 끊긴다.

       곱하기면 반대다. ×1.3 이 주는 것은
         ATK 21(2주차) → +6      ATK 55(석 달) → +17
       **많이 외운 아이가 더 많이 받는다.** 사도 공부를 안 하면 여전히 약하다.

       실측(학기말 보스 HP 1200) — 2주차는 ×1.5 를 줘도 0% 다. 벽은 안 뚫린다.
       먹히는 곳은 「한 달」 구간(60%→85%)과, 그 뒤로는 승률이 아니라
       **판 길이**다 (34문항 → 24문항).                                     */
    var wm = WEAP_MUL[g.weap] || 1;
    if (g.weap && g.weap.charAt(0) === "s") atk = Math.round(atk * wm);   // 검
    if (g.weap && g.weap.charAt(0) === "a") hp = Math.round(hp * wm);     // 갑옷

    if (has("s11")) def += 20;                                     // 방벽
    if (has("s16")) { atk = Math.round(atk * 1.15); hp = Math.round(hp * 1.15); def = Math.round(def * 1.15); }
    return { atk: atk, hp: hp, def: Math.max(0, Math.min(100, def)), lv: lv };
  }

  function comboCap(eq) { return (eq || []).indexOf("s09") >= 0 ? 15 : COMBO_CAP; }
  function comboMult(combo, eq) {
    var m = 1 + Math.min(combo, comboCap(eq)) * 0.1;
    if ((eq || []).indexOf("s12") >= 0) m = m * m;                 // 폭주 — 배수가 제곱으로
    return m;
  }

  /* ── 전투 ────────────────────────────────────────────────────────
     문제를 맞히면 때리고 틀리면 맞는다. 보스전은 복습 세션에 연출을 입힌 것이다. */

  /** 내 공격 — q(0/3/5), 반응시간, 단어 상태를 받아 데미지를 낸다 */
  function strike(st, B, o) {
    var eq = B.equip || [], has = function (s) { return eq.indexOf(s) >= 0; };
    if (o.q < 3) return { dmg: 0, crit: false, extra: 0 };

    var d = st.atk * comboMult(B.combo, eq);
    var crit = false;

    if (o.q === 3) d *= 0.5;                                       // 애매하면 절반
    if (has("s02") && o.mature) { d *= 2; crit = true; }           // 집중
    if (has("s03") && o.t <= 2) d *= 1.5;                          // 속독
    if (has("s10") && o.fresh) { d *= 2; crit = true; }            // 일격
    if (has("s06") && B.hits === 0) { d *= 3; crit = true; }       // 간파 — 첫 공격
    if (has("s13") && o.missedHere) { d *= 3; crit = true; }       // 각인 — 이 판에서 틀렸던 단어
    if (has("s08") && B.hp <= B.hpMax * 0.3) d *= 1.5;             // 각성

    var extra = 0;
    if (has("s01") && B.combo > 0 && B.combo % 3 === 0) extra = Math.round(st.atk); // 연타
    return { dmg: Math.round(d), crit: crit, extra: extra };
  }

  /** 보스 반격 — 방어력이 최대 절반까지 깎는다 */
  function counter(st, B) {
    var eq = B.equip || [];
    var raw = Math.round(B.atk * (1 - st.def / 200));
    var back = eq.indexOf("s07") >= 0 ? Math.round(raw * 0.3) : 0;  // 반격
    return { dmg: Math.max(1, raw), back: back };
  }

  /** 콤보 갱신 — 10연속마다 「회복」, 5마다 「질주」 */
  function onCombo(B) {
    var eq = B.equip || [], heal = 0;
    if (eq.indexOf("s05") >= 0 && B.combo > 0 && B.combo % 10 === 0) heal += 20;
    if (eq.indexOf("s14") >= 0 && B.combo > 0 && B.combo % 5 === 0) heal += 5;
    return heal;
  }

  /** 「불굴」— HP 가 0이 될 때 한 번만 1로 버틴다 */
  function endure(B) {
    if ((B.equip || []).indexOf("s04") >= 0 && !B.endured) { B.endured = true; return true; }
    return false;
  }

  /* ── 연속일 · 휴식권 ─────────────────────────────────────────────
     하루 빠졌다고 HP 140 → 50 이 되면 다음 보스전에서 지고 그대로 안 온다.
     벌이 너무 크면 습관이 아니라 공포가 된다. */
  function dayDiff(a, b) {
    if (!a || !b) return 0;
    var pa = a.split("-"), pb = b.split("-");
    var da = Date.UTC(+pa[0], +pa[1] - 1, +pa[2]), db = Date.UTC(+pb[0], +pb[1] - 1, +pb[2]);
    return Math.round((db - da) / 86400000);
  }

  function tickStreak(S, today) {
    var g = S.game, n = g.streak[0] || 0, last = g.streak[1] || "";
    if (last === today) return { changed: false, streak: n };

    var res = { changed: true, broke: false, used: 0 };
    if (!last) { n = 1; }
    else {
      var gap = dayDiff(last, today);
      if (gap <= 0) return { changed: false, streak: n };
      if (gap === 1) { n = n + 1; }
      else {
        var missed = gap - 1;
        if ((g.freeze || 0) >= missed) { g.freeze -= missed; res.used = missed; n = n + 1; }
        else { res.broke = true; n = Math.max(1, Math.floor(n / 2)); }   // 0 이 아니라 절반
      }
    }
    g.streak = [n, today];

    // 7일마다 쉬는 날 티켓 1장 (최대 2장)
    if (n > 0 && n % 7 === 0 && (g.freeze || 0) < 2) { g.freeze = (g.freeze || 0) + 1; res.gotFreeze = true; }

    // 주간 목표 — 하루 단위 말고 주 단위 리듬
    var wk = isoWeek(today);
    if (!g.week || g.week.w !== wk) g.week = { w: wk, d: 1 };
    else g.week.d = Math.min(7, (g.week.d || 0) + 1);

    res.streak = n;
    return res;
  }

  function isoWeek(ymd) {
    var p = ymd.split("-"), d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2]));
    var dn = d.getUTCDay() || 7;
    d.setUTCDate(d.getUTCDate() + 4 - dn);
    var y0 = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
    var wk = Math.ceil(((d - y0) / 86400000 + 1) / 7);
    return d.getUTCFullYear() + "-W" + (wk < 10 ? "0" : "") + wk;
  }

  /* ── 일일 랜덤 이벤트 ────────────────────────────────────────────
     날짜에서 결정적으로 뽑는다. 새로고침해도 안 바뀐다. */
  var EVENTS = [
    { k: "xp2",  ic: "✨", t: "XP 2배!",        d: "오늘 얻는 XP 가 두 배입니다.",            w: 3 },
    { k: "gold", ic: "🌟", t: "황금 단어 출현",  d: "가끔 나오는 황금 단어를 맞히면 XP ×10.",   w: 3 },
    { k: "mob2", ic: "👾", t: "잡몹 두 마리",    d: "오늘 미니 배틀에 두 마리가 나옵니다.",      w: 2 },
    { k: "heal", ic: "💙", t: "쉬는 날 티켓",    d: "오늘 복습을 끝내면 티켓을 한 장 줍니다.",   w: 2 },
    { k: "none", ic: "🍀", t: "평범한 날",       d: "오늘은 특별한 일이 없습니다.",             w: 4 }
  ];
  function hash(s) {
    var h = 2166136261;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = (h * 16777619) >>> 0; }
    return h >>> 0;
  }
  function rollEvent(S, today) {
    var g = S.game;
    if (g.ev && g.ev.d === today) return eventOf(g.ev.k);
    var tot = EVENTS.reduce(function (a, e) { return a + e.w; }, 0);
    var r = hash("ev" + today) % tot, acc = 0, pick = EVENTS[EVENTS.length - 1];
    for (var i = 0; i < EVENTS.length; i++) { acc += EVENTS[i].w; if (r < acc) { pick = EVENTS[i]; break; } }
    g.ev = { d: today, k: pick.k };
    return pick;
  }
  function eventOf(k) {
    for (var i = 0; i < EVENTS.length; i++) if (EVENTS[i].k === k) return EVENTS[i];
    return EVENTS[EVENTS.length - 1];
  }
  /** 황금 단어인가 — 단어 id 와 날짜로 결정. 이벤트가 gold 일 때 약 12분의 1. */
  function isGolden(S, today, id) {
    return S.game.ev && S.game.ev.k === "gold" && (hash(today + "|" + id) % 12 === 0);
  }

  /* ── 해금 판정 ───────────────────────────────────────────────────
     학기말은 진도(1회 학습 + 정답률 70%), 학년 마스터는 장기기억(90% 완전암기).
     초안은 학기말에도 성숙을 요구해 첫 보스가 3주 뒤에 열렸다. */
  /* 보스를 이겼을 때 주는 XP. **회차가 갈수록 줄어든다.**
     같은 보스를 반복해서 XP 를 버는 것이 새 단어를 외우는 것보다 이득이면
     아이는 공부 대신 반복을 한다. 첫 승리는 크게, 그 뒤는 절반씩 깎아
     "다시 해도 되지만 그게 지름길은 아니다" 로 만든다.
       1회 300 · 2회 150 · 3회 75 · 4회 38 · 5회 20 · 그 뒤 20 (하한)
     하한을 0 으로 두지 않는 이유 — 복습 삼아 다시 하는 것까지 막을 필요는 없다. */
  var BOSS_XP = 300, BOSS_XP_MIN = 20;
  function bossXp(wins) {
    var n = Math.max(0, Math.round(wins) || 0);
    return Math.max(BOSS_XP_MIN, Math.round(BOSS_XP / Math.pow(2, n)));
  }

  function canUnlock(u, p) {
    if (!u) return false;
    // 스타터로 고르지 않은 동료는 **도전 과제를 깨야** 만난다.
    // 예전에는 여기서 그냥 true 를 돌려줘 8종이 첫날부터 열려 있었고,
    // 며칠이면 전부 딸 수 있어 "먼저 고른 사람이 가져간다"가 무의미했다.
    // 이제 조건은 chars/index.json 의 win 에 있고 bossList 가 그걸 넘긴다.
    if (u.t === "start") return false;
    if (u.t === "term")   return p.seen >= 1 && p.acc >= 0.70;
    // 90% 는 정답률 92% 이상인 아이만 도달한다 — 측정한 성숙 상한이
    //   정답률 75% → 32% · 85% → 76% · 92% → 93% 다.
    // 보통 아이(85%)에게는 **영원히 안 열리는 관문**이 10판 있는 셈이었다.
    // 75% 도 한 학년에 넉 달쯤 걸리는 진짜 목표다.
    if (u.t === "master") return p.matureRate >= 0.75;
    if (u.t === "streak") return p.streak >= (u.days || 30);
    if (u.t === "chal") {
      // 각 조건이 **서로 다른 습관**에 걸려 있다 — 하나만 잘해서는 다 못 모은다.
      if (u.k === "dex10")     return p.owned >= 10;
      if (u.k === "dex20")     return p.owned >= 20;
      if (u.k === "dex25")     return p.owned >= 25;
      if (u.k === "nomiss15")  return p.bestCombo >= 15;
      if (u.k === "nomiss20")  return p.bestCombo >= 20;
      if (u.k === "day120")    return p.bestDay >= 120;
      if (u.k === "day200")    return p.bestDay >= 200;
      if (u.k === "mature150") return p.mature >= 150;
    }
    return false;
  }

  /* ── 효과음 — WebAudio 합성. 파일 0개. ───────────────────────────── */
  var actx = null;
  function tone(f0, f1, dur, type, vol) {
    if (!actx) return;
    var t = actx.currentTime;
    var o = actx.createOscillator(), g = actx.createGain();
    o.type = type || "sine";
    o.frequency.setValueAtTime(f0, t);
    if (f1 && f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol || 0.14, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(actx.destination);
    o.start(t); o.stop(t + dur + 0.02);
  }
  var SFX = {
    ok:    function () { tone(880, 1320, 0.11, "triangle", 0.12); },
    no:    function () { tone(300, 150, 0.20, "sawtooth", 0.10); },
    hit:   function () { tone(220, 90, 0.13, "square", 0.09); },
    crit:  function () { tone(660, 1760, 0.20, "square", 0.13); },
    hurt:  function () { tone(180, 70, 0.24, "sawtooth", 0.12); },
    up:    function () { [523, 659, 784, 1047].forEach(function (f, i) { setTimeout(function () { tone(f, f, 0.15, "triangle", 0.13); }, i * 90); }); },
    win:   function () { [523, 659, 784, 1047, 1319].forEach(function (f, i) { setTimeout(function () { tone(f, f, 0.19, "triangle", 0.14); }, i * 110); }); },
    lose:  function () { [392, 330, 262].forEach(function (f, i) { setTimeout(function () { tone(f, f * 0.9, 0.28, "sine", 0.11); }, i * 160); }); },
    get:   function () { [784, 988, 1319].forEach(function (f, i) { setTimeout(function () { tone(f, f, 0.16, "sine", 0.13); }, i * 100); }); }
  };
  /** iOS 는 사용자 제스처 안에서만 오디오가 열린다 */
  function initAudio() {
    if (actx) { if (actx.state === "suspended") actx.resume(); return; }
    var C = root.AudioContext || root.webkitAudioContext;
    if (C) { try { actx = new C(); } catch (e) { actx = null; } }
  }

  root.GAME = {
    MAXLV: MAXLV, EVO: EVO, MATURE: MATURE,
    need: need, levelFromXp: levelFromXp, levelProgress: levelProgress,
    stageOf: stageOf, toNextEvo: toNextEvo, addXp: addXp,
    stats: stats, comboMult: comboMult, comboCap: comboCap,
    strike: strike, counter: counter, onCombo: onCombo, endure: endure,
    tickStreak: tickStreak, dayDiff: dayDiff, isoWeek: isoWeek,
    rollEvent: rollEvent, eventOf: eventOf, isGolden: isGolden, EVENTS: EVENTS,
    canUnlock: canUnlock, hash: hash, bossXp: bossXp, BOSS_XP: BOSS_XP,
    WEAP: WEAP, WEAP_MUL: WEAP_MUL,
    sfx: SFX, initAudio: initAudio
  };
})(window);
