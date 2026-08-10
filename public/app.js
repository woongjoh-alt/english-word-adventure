/* vocab5 — 앱
 *
 *   상태·동기화 / 데이터 로딩 / SRS / 출제 5단계 / 오답 교정 루프 / 발음 / 9개 화면 / 라우터
 *
 * 화면에 뜨는 말은 전부 아이 말로 쓴다.
 *   성숙→완전히 외움, 인출→떠올리기, 장악률→외운 비율, 휴식권→쉬는 날 티켓
 */
(function () {
"use strict";

/* 지금 브라우저에 떠 있는 코드가 **언제 배포된 것인지.**
   이게 없으면 "고쳤는데 화면이 그대로"일 때 배포가 안 나간 건지 캐시인지 알 수가 없다.
   실제로 --branch main 을 빠뜨려 미리보기로만 나간 적이 두 번 있었다.
   tools/stamp.mjs 가 배포 직전에 이 줄을 갈아 끼운다. */
var BUILD = "260806.1905";
var API = "/api/progress", LS_S = "vocab5.state", LS_T = "vocab5.tok", LS_B = "vocab5.snap", LS_U = "vocab5.slot";
/* localStorage 는 시크릿 모드나 저장소가 막힌 브라우저에서 예외를 던진다.
   보호 없이 쓰면 버튼을 눌러도 아무 일이 안 일어나 "터치가 안 되는" 것처럼 보인다.
   저장은 못 해도 그 세션 동안은 정상 동작해야 하므로 메모리에 대신 담는다. */
var MEM = {};
var LS = {
  // MEM[k] || null 로 쓰면 **빈 문자열을 저장했을 때 null 로 읽힌다.** == null 로 가른다.
  get: function (k) {
    try { var v = localStorage.getItem(k); if (v != null) return v; } catch (e) {}
    return MEM[k] == null ? null : MEM[k];
  },
  set: function (k, v) { MEM[k] = v; try { localStorage.setItem(k, v); return true; } catch (e) { return false; } },
  del: function (k) { delete MEM[k]; try { localStorage.removeItem(k); } catch (e) {} }
};
/* 로그인은 **이름 + PIN 4자리** 다. 링크에 암호를 담지 않으므로 주소만 쳐도 들어온다.
   가입할 때만 어른이 알려주는 **가입 코드**가 필요하다. */
var slot = LS.get(LS_U) || "";
var Q = function (extra) {
  return API + "?u=" + encodeURIComponent(slot) + "&t=" + encodeURIComponent(token) + (extra || "");
};
var G = window.GAME;

var IX = null;                 // words/index.json
var CH = null;                 // chars/index.json
var W = {};                    // 트랙별 단어 배열 (lazy)
var MAP = {};                  // id → 단어 (내 단어 포함)
var ROOTS = {};                // 어근 → [id]
/* roots.json — 어근 43그룹과 접사 24종.
   **어간이 둘인 그룹을 하나로 묶는 것**이 핵심이다 — pos/pon, sent/sens, mit/miss 는
   같은 라틴어에서 온 한 뿌리인데 w.r 만 보면 따로 보였다.
   접사는 단어 데이터에 아예 없던 것이다 — 수능은 처음 보는 단어를 쪼개 읽어야 한다.
   파일이 없어도 앱은 그대로 돈다 (없으면 예전처럼 w.r 끼리만 묶인다). */
var RT = null;                 // roots.json 원본
var STEM = {};                 // 어간 → 그룹
var WSET = {};                 // 소문자 표제어 → 1. 접사의 stem 규칙이 이걸 묻는다
/* 어근 레벨 캐시 — 그룹id → {n, k, m, lv}.
   매 렌더마다 3,560단어를 훑으면 안 되므로 한 번 만들어 두고 학습이 끝날 때만 다시 만든다. */
var ROOTLV = {};
var loading = {};

var S = blank();
var token = LS.get(LS_T) || "", EDIT = !!(token && slot);
var saveTimer = null, SESS = null, FX = null;

function blank() {
  return {
    srs: {}, star: {}, cram: {}, my: [], sets: [], daily: {},
    game: {
      partner: "", chars: {}, skills: {}, equip: [], boss: {}, quests: {}, met: {},
      roots: {},                     // 어근id → 익힌 날
      unit: {},                      // 구간 시험 점수 — "m1-4": [맞은 수, 문항 수, 날짜]
      pt: 0,                         // 쓸 수 있는 포인트 잔액 (xp 는 누적·레벨용)
      tick: {},                      // 가진 이용권 — { name: 이름변경권 개수 }
      own: {},                       // 산 무기 — { s1: 1 }
      weap: "",                      // 지금 든 무기 (하나만)
      tt: [],                        // 모은 칭호
      title: "",                     // 지금 단 칭호
      duel: [],                      // 오늘의 대결 [날짜, 점수, 마지막으로 빼앗은 날]
      taken: [],                     // 빼앗긴 기록 [날짜, 동료, 누가]
      streak: [0, ""], freeze: 0, week: { w: "", d: 0 }, ev: { d: "", k: "" },
      best: { combo: 0, day: 0, clear: 0 }, xp: 0
    },
    base: { mc: 4.0, type: 12.0 },
    // 복습 상한 60 은 3,560단어를 **구조적으로 못 끝내게** 만든다 —
    // 밀린 복습이 100 을 넘으면 새 단어가 멈추는데, 60 으로는 1,360개쯤에서 영구 정지한다.
    // 200 이면 268일에 전부 만난다 (하루 평균 32분). 이건 목표가 아니라 **천장**이라
    // 초반에는 어차피 그만큼 안 나온다 — 올려도 손해가 없고 나중에 숨통이 트인다.
    cfg: { name: "", start: "", new: 20, rev: 200, tts: 1, rate: 0.85, voice: "", sfx: 1, font: 1, motion: 1, auto: 1,
      // v = 설정 마이그레이션 버전. **0 으로 시작해야** 옛 기록이 adopt 에서 한 번 올라간다
      v: 0 },
    updatedAt: 0
  };
}

/* ── 유틸 ────────────────────────────────────────────────────────── */
var $ = function (i) { return document.getElementById(i); };
function esc(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
function ymd(d) { return d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2); }
function today() { return ymd(new Date()); }
function eday(s) { var p = (s || today()).split("-"); return Math.floor(Date.UTC(+p[0], +p[1] - 1, +p[2]) / 86400000); }
function dayStr(n) { var d = new Date(n * 86400000); return ymd(new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())); }
function pct(a, b) { return b ? Math.round(a / b * 100) : 0; }
function chip(cls, txt) { var e = $("sync"); if (e) { e.className = "chip " + cls; e.textContent = txt; } }
function live(msg) { var e = $("live"); if (e) e.textContent = msg; }
function shuffle(a, seed) {           // 결정적 셔플 — 같은 문항은 항상 같은 배치
  var r = seed || 1;
  for (var i = a.length - 1; i > 0; i--) {
    r = (r * 1103515245 + 12345) & 0x7fffffff;
    var j = r % (i + 1); var t = a[i]; a[i] = a[j]; a[j] = t;
  }
  return a;
}

/* ── 진도 좌표 ───────────────────────────────────────────────────── */
/* 학년당 4구간 — 학교 시험과 그대로 맞춘다.
   3·4월 → 4(1학기 중간) · 5·6·7월 → 7(1학기 기말)
   9·10월 → 10(2학기 중간) · 11·12월 → 12(2학기 기말)
   예전엔 9구간이라 10학년 × 9 = 90구간이었고 "언제 끝나지" 감이 안 잡혔다. */
var MONTHS = [4, 7, 10, 12];
function gIdx(g) { for (var i = 0; i < IX.grades.length; i++) if (IX.grades[i].g === g) return i; return -1; }
function mIdx(mo) { return MONTHS.indexOf(+mo); }
// 9 를 박지 않는다 — 구간 수가 또 바뀌면 여기만 안 고쳐서 조용히 깨진다
function ord(g, mo) { return gIdx(g) * MONTHS.length + mIdx(mo); }
function gradeOf(g) { for (var i = 0; i < IX.grades.length; i++) if (IX.grades[i].g === g) return IX.grades[i]; return null; }
/* 구간 이름 — index.json 의 units[].name.
   "4월" 이라고 쓰면 아이가 못 알아본다. "1학기 중간고사" 여야 자기 시험과 연결된다.
   자료에 이름이 없으면 예전처럼 월로 떨어진다. */
function unitName(g, mo) {
  var gr = gradeOf(g);
  if (gr && gr.units) {
    for (var i = 0; i < gr.units.length; i++) if (gr.units[i].mo === +mo) return gr.units[i].name;
  }
  return mo + "월";
}
/** 좁은 자리용 — "1학기 중간고사" → "1중간" */
function unitShort(g, mo) {
  return unitName(g, mo).replace("학기 ", "").replace("고사", "");
}

function termOf(mo) { return +mo <= 7 ? 1 : 2; }
function startOrd() {
  if (!S.cfg.start) return 0;
  var p = S.cfg.start.split("-");
  var o = ord(p[0], +p[1]);
  return o < 0 ? 0 : o;
}
function posLabel(o) {
  if (o == null) o = startOrd();
  var g = IX.grades[Math.floor(o / MONTHS.length)], mo = MONTHS[o % MONTHS.length];
  return g ? g.short + " " + unitShort(g.g, mo) : "—";
}
/** 이 구간이 진단으로 건너뛴 하위 구간인가 — 보스는 바로 도전할 수 있다 */
function belowStart(g, mo) { return ord(g, mo) < startOrd(); }

/* ── 데이터 로딩 ─────────────────────────────────────────────────── */
function loadJSON(u) { return fetch(u, { cache: "no-cache" }).then(function (r) { if (!r.ok) throw 0; return r.json(); }); }

function loadTrack(t) {
  if (W[t]) return Promise.resolve(W[t]);
  if (loading[t]) return loading[t];
  var meta = IX.tracks.filter(function (x) { return x.id === t; })[0];
  if (!meta || !meta.n) { W[t] = []; return Promise.resolve([]); }
  loading[t] = loadJSON("./words/" + meta.file).then(function (d) {
    W[t] = d.words || [];
    W[t].forEach(function (w) {
      MAP[w.i] = w;
      if (w.r) { (ROOTS[w.r] = ROOTS[w.r] || []).push(w.i); }
    });
    delete loading[t];
    return W[t];
  }).catch(function () { W[t] = []; delete loading[t]; return []; });
  return loading[t];
}
function loadAllTracks() {
  return Promise.all(IX.tracks.filter(function (t) { return t.n; }).map(function (t) { return loadTrack(t.id); }));
}
function allWords() {
  var out = [];
  IX.tracks.forEach(function (t) { if (W[t.id]) out = out.concat(W[t.id]); });
  return out;
}
function myWords() { return S.my || []; }
function wordOf(id) {
  if (MAP[id]) return MAP[id];
  var m = (S.my || []).filter(function (x) { return x.i === id; })[0];
  if (m) { MAP[id] = m; return m; }
  return null;
}

/* ── 동기화 ──────────────────────────────────────────────────────── */
function saveLocal() { LS.set(LS_S, JSON.stringify(S)); }

/* 무료 KV 는 하루 쓰기 1,000회다. 문항마다 서버에 보내면 두 명만 써도 한도를 태운다.
   그래서 **학습 중에는 이 기기에만 저장하고**, 세션이 끝나거나 화면을 벗어날 때 한 번 보낸다.
   기기가 꺼져도 localStorage 에 남아 있으므로 잃는 것은 없다. */
var dirty = false;
/* 이 기기의 기록을 **한 번이라도 제대로 읽었는가.**
   저장소가 비었거나 깨졌는데 자리·열쇠만 남아 있으면 S 는 빈 상태다.
   그대로 올리면 그 아이의 서버 기록이 통째로 지워진다. 한 번 읽기 전에는 안 올린다. */
var loaded = false;
/* 정답일 때 저절로 넘기는 타이머. 화면이 바뀌면 반드시 끈다 —
   안 끄면 다른 화면으로 간 뒤에 늦게 터져서 엉뚱한 문항을 넘긴다. */
var autoT = 0;
function touch() {
  if (!EDIT) return;
  S.updatedAt = Date.now(); saveLocal(); snapshot();
  // 요약 화면(SESS.over)에서는 더 이상 학습 중이 아니다 — 평소처럼 저장한다
  if (SESS && !SESS.over) { dirty = true; chip("warn", "학습 중"); return; }
  dirty = true; chip("warn", "저장 중…");
  clearTimeout(saveTimer); saveTimer = setTimeout(function () { flush(); }, 3000);
}
function flush(force) {
  // 보낼 게 없으면 **성공으로 친다** — 부른 쪽이 "저장 실패" 로 오해하면 안 된다
  if (!EDIT || (!dirty && !force)) return Promise.resolve(true);
  dirty = false; clearTimeout(saveTimer);
  return push();
}
function push(force) {
  if (!loaded) { chip("bad", "아직 불러오는 중이에요"); dirty = true; return Promise.resolve(); }
  return fetch(Q("&mature=" + matureCount() + (force ? "&force=1" : "")), {
    method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(S)
  }).then(function (r) {
    if (r.status === 401) { dirty = true; chip("bad", "토큰이 안 맞아요"); return; }
    if (r.status === 409) {
      return r.json().then(function (d) {
        chip("bad", "저장 막힘");
        // 다시 보내는 결과를 그대로 물려준다 — 안 그러면 실제로 저장됐는데 실패로 보고된다
        if (confirm((d.message || "기록이 크게 줄었습니다.") + "\n\n그래도 저장할까요?")) return push(true);
        return false;
      });
    }
    dirty = false;
    if (!r.ok) throw 0;
    // 서버가 시계 왜곡을 바로잡아 돌려준 값을 채택한다. 안 그러면 시계가 빠른 기기는
    // 매번 자기 것이 더 최신이라고 판단해 저장을 되풀이한다.
    return r.json().then(function (d) {
      if (d && d.updatedAt) { S.updatedAt = d.updatedAt; saveLocal(); }
    }).catch(function () {}).then(function () {
      chip("ok", "저장됨 " + new Date().toTimeString().slice(0, 5));
      return true;                       // **성공했는지 부른 쪽이 알아야 한다**
    });
  }).catch(function () { dirty = true; chip("bad", "저장 실패 (이 기기에 보관)"); return false; });
}
/* 화면을 벗어나거나 탭을 닫을 때 마지막으로 한 번 보낸다 */
document.addEventListener("visibilitychange", function () {
  if (document.hidden) { flush(); return; }
  /* 돌아왔으면 **문항 시계를 다시 잡는다.** 알림을 보고 잠깐 나갔다 온 것을
     "이 단어를 3분이나 고민했다" 로 읽으면 안 된다 — 아는 단어가 「애매」로
     기록되어 복습 간격이 안 늘어난다. 아직 답을 안 한 문항에만 적용한다. */
  if (SESS && !SESS.shown && !SESS.rest) SESS.t0 = Date.now();
});
window.addEventListener("pagehide", function () {
  if (!EDIT || !dirty) return;
  try {
    fetch(Q("&mature=" + matureCount()), {
      method: "PUT", keepalive: true,
      headers: { "content-type": "application/json" }, body: JSON.stringify(S)
    });
    dirty = false;
  } catch (e) {}
});
/* 긴 세션에서 기기가 죽는 경우를 대비한 안전망.
   2분이었는데 30분 세션이 15회 PUT 이 되어 "세션마다 한 번" 이라는 설명과 어긋났다.
   **10분으로 늘린다** — 30분 세션이 3회다. 폰이 갑자기 죽어도 잃는 것은 10분치이고,
   자리는 8개뿐이라 하루 1,000회 한도에는 한참 못 미친다 (최악 8명×2세션×4회 ≈ 64회).
   안전망 자체를 없애지는 않는다. 아이 폰은 정말로 배터리가 나가서 꺼진다. */
setInterval(function () { if (dirty && EDIT) flush(); }, 600000);
function pull() {
  if (!token) { chip("", "잠김"); return Promise.resolve(); }
  return fetch(Q(), { cache: "no-store" })
    .then(function (r) {
      // 옛 링크가 저장돼 있으면 여기서 걸린다 — 조용히 실패하지 말고 안내 화면을 띄운다
      if (r.status === 401) { chip("bad", "암호가 안 맞아요"); boardErr = "auth"; BOARD = null; EDIT = false; route(); return null; }
      return r.ok ? r.json() : null;
    })
    .then(function (d) {
      if (!d) throw 0;
      loaded = true;                    // 서버를 제대로 읽었다 — 이제 올려도 안전하다
      if ((d.updatedAt || 0) > (S.updatedAt || 0)) { adopt(d); saveLocal(); route(); }
      else if ((S.updatedAt || 0) > (d.updatedAt || 0)) push();
      chip("ok", "열림");
      return true;
    }).catch(function () { chip("bad", "서버 연결 안 됨 (이 기기 기록 사용)"); return false; });
}
/* srs 한 칸이 이상하면 **화면이 통째로 하얘진다.** `S.srs[id][3]` 을 읽는 곳이
   서른세 군데인데 어디서 터져도 route() 가 죽는다.
   서버 sanitize 는 6칸 숫자를 보장하지만 그 앞이 있다 — 백업 가져오기,
   손상된 localStorage, 옛 버전이 남긴 값. **들어오는 자리에서 한 번** 다듬는다.
   버리지 않고 고친다 — [1,2] 는 [1,2,0,0,0,0] 이 된다. 기록을 지울 이유는 없다. */
var SRS0 = [0, 25, 0, 0, 0, 0];
function fixSrs(v) {
  if (!v || typeof v.length !== "number" || typeof v === "string") return null;
  var out = [], i, n;
  for (i = 0; i < 6; i++) { n = +v[i]; out[i] = isFinite(n) ? n : SRS0[i]; }
  return out;
}
function adopt(d) {
  var b = blank();
  ["star", "cram", "daily"].forEach(function (k) { b[k] = d[k] || {}; });
  b.srs = {};
  Object.keys(d.srs && typeof d.srs === "object" ? d.srs : {}).forEach(function (id) {
    var v = fixSrs(d.srs[id]); if (v) b.srs[id] = v;
  });
  b.my = Array.isArray(d.my) ? d.my : [];
  b.sets = Array.isArray(d.sets) ? d.sets : [];
  if (d.game) { Object.keys(b.game).forEach(function (k) { if (d.game[k] != null) b.game[k] = d.game[k]; }); }
  // 동료 기록도 [xp, lv] 두 칸이어야 한다 — charLv() 가 c[1] 을 그냥 읽는다
  if (b.game.chars && typeof b.game.chars === "object") {
    Object.keys(b.game.chars).forEach(function (id) {
      var c = b.game.chars[id];
      if (!c || typeof c.length !== "number") { delete b.game.chars[id]; return; }
      b.game.chars[id] = [+c[0] || 0, Math.max(1, Math.min(20, +c[1] || 1))];
    });
  } else b.game.chars = {};
  if (d.base) b.base = { mc: +d.base.mc || 4, type: +d.base.type || 12 };
  if (d.cfg) Object.keys(b.cfg).forEach(function (k) { if (d.cfg[k] != null) b.cfg[k] = d.cfg[k]; });
  /* 복습 상한 60 은 **옛 기본값**이다. 60 으로는 밀린 복습이 안 줄어 1,360개쯤에서
     새 단어가 영구 정지한다. 기본값을 200 으로 올렸지만 이미 60 이 저장된 사람은
     그대로 남으므로 여기서 한 번 올려준다.
     60 은 아무도 고른 적 없는 값이고(그때의 기본값), 상한은 천장이라 손해가 없다. */
  // **cfg.v 로 한 번만 돈다.** 매번 돌리면 60 을 일부러 고른 사람이
  // 다음 접속마다 200 으로 되돌려진다 — 60 은 슬라이더에서 고를 수 있는 값이다.
  if (!b.cfg.v) {
    if (b.cfg.rev === 60) b.cfg.rev = 200;
    b.cfg.v = 1;
  }
  /* 9개월 진도를 4개 시험 구간으로 합쳤다.
     cfg.start 는 "m1-3" 같은 **문자열**로 저장돼 있는데 3·5·6·9·11월이 MONTHS 에서
     사라졌다. 그대로 두면 mIdx() 가 -1 을 주고 ord() 가 gIdx*4 - 1 —
     **레벨테스트를 본 사람 전원의 시작 지점이 앞 학년 마지막 구간으로 밀린다.**
     저장된 월을 합쳐진 구간으로 옮긴다.
     (srs·star·cram·daily 는 단어 id 로만 키를 잡아 mo 를 저장하지 않으므로
      학습 기록 자체는 손댈 것이 없다.) */
  if (b.cfg.v < 2) {
    var MO_MERGE = { 3: 4, 4: 4, 5: 7, 6: 7, 7: 7, 9: 10, 10: 10, 11: 12, 12: 12 };
    if (b.cfg.start) {
      var mp = String(b.cfg.start).split("-");
      if (mp.length === 2 && MO_MERGE[+mp[1]]) b.cfg.start = mp[0] + "-" + MO_MERGE[+mp[1]];
    }
    b.cfg.v = 2;
  }
  /* 포인트가 생기기 전에 모은 XP 도 인정한다 — 열어보자마자 살 게 있어야 재밌다.
     이름변경권 한 장은 그냥 준다. 안 주면 오타 난 이름을 고칠 길이 없는 아이가 생긴다
     (실제로 형제가 둘 다 「단어짱」이 된 상태에서 이 기능이 들어간다).
     **낮은 번호부터 순서대로 둔다** — v3 를 위에 두면 v<2 가 영영 안 돈다. */
  if (b.cfg.v < 3) {
    if (!b.game.pt) b.game.pt = b.game.xp || 0;
    b.game.tick = b.game.tick || {};
    if (b.game.tick.name == null) b.game.tick.name = 1;
    b.cfg.v = 3;
  }
  b.updatedAt = d.updatedAt || 0;
  S = b; applyCfg();
}
/** 주 1회 이 기기에 스냅샷 — 서버가 죽어도 남는다 */
function snapshot() {
  try {
    var arr = JSON.parse(LS.get(LS_B) || "[]");
    var last = arr[arr.length - 1];
    if (last && G.dayDiff(last.d, today()) < 7) return;
    arr.push({ d: today(), s: JSON.stringify(S) });
    while (arr.length > 4) arr.shift();
    LS.set(LS_B, JSON.stringify(arr));
  } catch (e) {}
}
/** 설정 숫자를 읽는다. **0 을 넣었을 때 기본값으로 되돌아가면 안 된다** —
 *  "하루 새 단어 0개"(교과서 진도를 멈추고 학원 것만 하기)는 정당한 선택이다. */
function cfgN(k, dflt) { var v = S.cfg[k]; return (v === null || v === undefined || v === "") ? dflt : +v; }
function applyCfg() {
  document.documentElement.setAttribute("data-font", String(S.cfg.font || 1));
  document.documentElement.setAttribute("data-motion", S.cfg.motion ? "1" : "0");
}

/* ── 발음 ────────────────────────────────────────────────────────────
   Web Speech API 는 기기·브라우저마다 다르게 실패한다. 여기서 챙기는 것들:

   · **아이폰은 사용자 탭 안에서만 소리가 난다.** 타이머 안에서 부르면 통째로 무음이다.
     첫 탭에 빈 소리를 한 번 울려 잠금을 풀어 둔다(warm).
   · **크롬은 cancel() 직후 speak() 를 씹는다.** 말하는 중일 때만 끊는다.
   · **크롬은 한참 쉬면 엔진이 멎는다.** 말하기 전에 resume() 을 부른다.
   · 영어 목소리가 없는 기기가 있다. 정확히 고른 것 → 아무 영어 → 기본 순으로 떨어진다.
   · **실패해도 조용하다.** 눌렀는데 아무 일이 없으면 고장인지 기기 문제인지 모른다.
     onstart 가 안 오면 ttsBad 를 세워 화면에 안내를 띄운다.                        */
var VOICES = [];
var ttsBad = 0;                 // 0 모름 · 1 됨 · 2 안 됨
var ttsWarm = false;
function loadVoices() {
  try {
    var all = speechSynthesis.getVoices() || [];
    var en = all.filter(function (v) { return /^en/i.test(v.lang); });
    VOICES = en.length ? en : all;      // 영어가 없으면 있는 것이라도 쓴다
  } catch (e) {}
}
/** 아이폰 잠금 풀기 — **반드시 사용자 탭 안에서** 한 번 부른다 */
function ttsWake() {
  if (ttsWarm || !window.speechSynthesis) return;
  ttsWarm = true;
  try {
    var u = new SpeechSynthesisUtterance(" ");
    u.volume = 0; u.rate = 10;
    speechSynthesis.speak(u);
  } catch (e) {}
}
function say(text, rate) {
  if (!S.cfg.tts || !window.speechSynthesis || !text) return;
  try {
    // 말하는 중일 때만 끊는다 — 크롬은 cancel() 직후 speak() 를 씹는다
    if (speechSynthesis.speaking || speechSynthesis.pending) speechSynthesis.cancel();
    if (speechSynthesis.paused) speechSynthesis.resume();   // 오래 쉬면 멎는 버그

    var u = new SpeechSynthesisUtterance(String(text));
    u.lang = "en-US"; u.rate = rate || S.cfg.rate || 0.85;
    var v = VOICES.filter(function (x) { return x.name === S.cfg.voice; })[0] ||
            VOICES.filter(function (x) { return /^en/i.test(x.lang); })[0];
    if (v) u.voice = v;

    var started = false;
    u.onstart = function () { started = true; if (ttsBad !== 1) { ttsBad = 1; rerender(); } };
    u.onerror = function () { if (!started) markTtsBad(); };
    speechSynthesis.speak(u);
    // 1.2초 안에 시작도 안 하면 이 기기에서는 안 되는 것으로 본다
    setTimeout(function () { if (!started && !speechSynthesis.speaking) markTtsBad(); }, 1200);
  } catch (e) { markTtsBad(); }
}
/* 스피커를 **눌렀을 때**는 조용히 넘어가면 안 된다.
   say() 는 `if (!S.cfg.tts) return` 으로 시작한다. 자동 재생이라면 그게 맞지만,
   아이가 스피커를 직접 누른 것은 "소리를 내달라" 는 뜻이다. 아무 일도 안 일어나면
   고장으로 보인다 — 실제로 그렇게 신고가 들어왔다. 설정 입구도 안 보였으니
   켤 방법조차 없었다. 여기서 바로 켜 주고 그 자리에서 말한다. */
function sayTap(text) {
  G.initAudio(); ttsWake();
  if (!text) return;
  if (!window.speechSynthesis) { alert("이 기기는 소리 읽어주기를 지원하지 않아요."); return; }
  if (!S.cfg.tts) {
    if (!confirm("소리가 꺼져 있어요.\n지금 켤까요?")) return;
    S.cfg.tts = 1; touch();
    say(text);
    rerender();
    return;
  }
  say(text);
  if (ttsBad === 2) {
    alert("이 기기에서는 소리가 안 나요.\n설정 ⚙️ 에서 「들어보기」로 확인해 보세요.");
  }
}
function markTtsBad() {
  if (ttsBad === 2) return;
  ttsBad = 2;
  try { rerender(); } catch (e) {}
}
function sfx(n) { if (S.cfg.sfx && G.sfx[n]) G.sfx[n](); }

/* ── SRS ─────────────────────────────────────────────────────────── */
function srsOf(id) { return S.srs[id] || null; }
function isMature(id) { var s = S.srs[id]; return !!s && s[2] >= G.MATURE; }
function isSeen(id) { return !!S.srs[id]; }

/** 출제 단계 — 숙련도가 오르면 난이도가 올라간다 */
function stageFor(id) {
  var s = S.srs[id];
  if (!s || !s[4]) return 1;                 // 처음 만나기
  var w = wordOf(id);
  var b = s[0];
  if (b < 3) return 2;                       // 알아보기 (영→한 4지)
  if (b < 5) return 3;                       // 떠올리기 (한→영 4지 ↔ 타이핑 교대)
  if (b < 7) return (w && w.e) ? 4 : 3;      // 빈칸 채우기 — 예문 없는 내 단어는 건너뛴다
  return 5;                                  // 듣고 쓰기
}
var STG = { 1: "처음 만나기", 2: "알아보기", 3: "떠올리기", 4: "빈칸 채우기", 5: "듣고 쓰기", 6: "시험" };

/** 반응 시간으로 자동 채점. 고정 3초는 저학년에게 무너지므로 개인 기준선을 쓴다. */
/* 기준은 **최근 응답의 중앙값** 이다. 예전에는 `m × 0.8` — 중앙값보다 20% 더 빨라야
   5점이라 정답의 3분의 1만 5점이었다. 그런데 ease 는 5점에서만 오르고(+1) 3점에서
   내려가므로(−1), 그러면 ease 가 계속 하한 13 에 눌린다.
   e = 13 이면 3점 배수가 1.04 라 **틀려서 0 으로 리셋되는 것을 따라잡지 못한다.**

   실측 (3,560단어 완주까지, 복습 상한 200):
     정답률 82%   m × 0.8 → 630일   ·   m → 217일
     정답률 88%   m × 0.8 → 166일   ·   m → 150일
   잘하는 아이에겐 차이가 작지만 **어려워하는 아이에게는 되고 안 되고의 차이**다.
   중앙값 기준이면 5점이 절반이 되어 ease 가 20 언저리에서 논다 (SM-2 의 2.0). */
function gradeBy(correct, t, kind) {
  if (!correct) return 0;
  var m = S.base[kind] || (kind === "mc" ? 4 : 12);
  return t <= m ? 5 : 3;
}
/** 기준선을 중앙값 쪽으로 조금씩 민다 (streaming median) */
function updBase(kind, t) {
  var b = S.base[kind] || (kind === "mc" ? 4 : 12);
  var step = Math.max(0.04, b * 0.03);
  var hi = kind === "mc" ? 30 : 90;
  S.base[kind] = Math.round(Math.max(0.5, Math.min(hi, b + (t > b ? step : -step))) * 100) / 100;
}

/* SM-2 축약. **두 군데가 SM-2 와 어긋나 있었고 둘 다 치명적이었다.**

   ① 간격이 3일에서 영원히 멈췄다.
      e 하한이 13 이라 3점 배수가 1.3 × 0.8 = 1.04 다. Math.round(3 × 1.04) = 3 —
      수학적 고정점이라 절대 못 벗어난다. 실측:
        전부 3점  1 → 3 → 3 → 3 → 3 → …   (영원히)
      그런데 gradeBy 는 **중앙값보다 20% 빠를 때만** 5점을 주므로 정답의 2/3 가 3점이다.
      즉 대부분의 단어가 3일마다 돌아온다 → 복습이 안 줄고 → 밀린 복습 100개를 넘겨
      새 단어가 영구 정지 → **3,560단어 완주 경로 자체가 막힌다.**
      → Math.max(i + 1, ...) 로 최소 하루는 늘게 한다.

   ② ease 폭이 SM-2 의 10배였다.
      SM-2 는 −0.20 / −0.15 / +0.10 인데 여기는 (×10 스케일에서) −20 / −15 / +10 이라
      −2.0 / −1.5 / +1.0 에 해당했다. 범위가 1.3~2.8 뿐인데 한 번에 그만큼 움직이니
      **직전 한 문항이 전부를 결정**했다 — 5점 5회로 쌓은 ease 2.8 이 한 번 틀리면 1.3 이다.
      → −2 / −1 / +1 (즉 −0.2 / −0.1 / +0.1) 로 되돌린다.

   전부 5점인 경로의 간격은 고치기 전과 **완전히 같다** (1 → 4 → 11 → 31 → 87 → 244 → 365).
   막혀 있던 3점 경로만 풀린다: 1 → 3 → 5 → 8 → 13 → 20 → 29 → 39 → 50.       */
function review(id, q) {
  var s = S.srs[id] || [0, 25, 0, 0, 0, 0];
  var b = s[0], e = s[1], i = s[2], n = s[4], w = s[5];
  if (q < 3) { b = 0; e = Math.max(13, e - 2); i = 0; w++; }
  else if (q === 3) {
    b++; e = Math.max(13, e - 1);
    i = b === 1 ? 1 : b === 2 ? 3 : Math.max(i + 1, Math.round(i * e / 10 * 0.8));
  } else {
    b++; e = Math.min(28, e + 1);
    i = b === 1 ? 1 : b === 2 ? 4 : Math.max(i + 1, Math.round(i * e / 10));
  }
  i = Math.max(0, Math.min(365, i));
  if (S.cram[id]) i = Math.min(i, 3);                  // 집중 지정은 간격을 강제한다
  S.srs[id] = [b, e, i, eday() + Math.max(1, i), n + 1, w];
}

/* ── 오늘의 큐 ───────────────────────────────────────────────────── */
function inScope(w) { return !belowStart(w.g, w.mo); }

function dueIds() {
  var t = eday(), out = [];
  Object.keys(S.srs).forEach(function (id) { if (S.srs[id][3] <= t && wordOf(id)) out.push(id); });
  return out;
}
function newPool() {
  var out = [];
  allWords().forEach(function (w) { if (!S.srs[w.i] && inScope(w)) out.push(w); });
  out.sort(function (a, b) { return ord(a.g, a.mo) - ord(b.g, b.mo) || a.i.localeCompare(b.i); });
  return out.map(function (w) { return w.i; });
}
/** 아직 한 번도 안 본 내 단어 — 오늘 외우려고 직접 넣은 것이라 상한에 걸리지 않는다 */
function myNew() {
  return myWords().filter(function (m) { return !S.srs[m.i] && m.k && m.k.indexOf("(") !== 0; })
    .map(function (m) { return m.i; });
}
function rank(id) {
  var s = S.srs[id]; if (!s) return 9;
  if (S.cram[id]) return 0;                            // 집중 지정이 최우선
  var wr = s[4] ? s[5] / s[4] : 0;
  return wr >= 0.5 ? 1 : wr > 0 ? 2 : 3;
}
/** 철자가 비슷한 단어를 5문항 안에 붙여놓지 않는다 — 서로를 헷갈리게 만든다 */
function similar(a, b) {
  var x = (wordOf(a) || {}).w || "", y = (wordOf(b) || {}).w || "";
  if (!x || !y) return false;
  x = x.toLowerCase(); y = y.toLowerCase();
  return x.slice(0, 3) === y.slice(0, 3) || x.indexOf(y) === 0 || y.indexOf(x) === 0;
}
function spread(ids) {
  var out = [], hold = [];
  var clash = function (id) { return out.slice(-5).some(function (p) { return similar(p, id); }); };
  var pool = ids.slice();
  while (pool.length) {
    var picked = -1;
    for (var i = 0; i < pool.length && i < 12; i++) { if (!clash(pool[i])) { picked = i; break; } }
    if (picked < 0) picked = 0;
    out.push(pool.splice(picked, 1)[0]);
    // 밀어둔 것 중 이제 괜찮아진 게 있으면 되돌린다
    for (var j = hold.length - 1; j >= 0; j--) if (!clash(hold[j])) { out.push(hold.splice(j, 1)[0]); }
  }
  return out.concat(hold);
}

/* ── 고집 센 단어 (leech) ─────────────────────────────────────────
   srs[5] 에 틀린 횟수가 쌓이는데 여태 쓰이지 않았다. 이게 두 가지 문제를 만든다.

   ① **8번 틀린 단어를 9번째도 똑같이 물어보는 것은 의미가 없다.**
      뭘 보고 떠올려야 하는지 실마리를 줘야 넘어간다.
   ② 그런 단어는 간격이 안 늘어 1~3일마다 돌아온다. 40개만 쌓여도
      하루 복습 상한 60개를 통째로 잡아먹어 **정상 단어가 밀린다.**

     3회 틀림  어근을 문제에 같이 보여준다 (spect = 보다)
     5회 틀림  예문도 보여준다 — 단, **답이 될 자리는 빈칸으로** 가린다
     8회 틀림  정상 큐에서 빼고 **하루 5개만** 따로 본다.
               3연속으로 맞히면 정상 큐로 돌아온다 (기록은 안 건드린다).
               **돌아와도 실마리는 계속 준다** — 이제 막 잡기 시작한 참인데
               그 순간 도움을 거두면 다시 무너진다. */
var LEECH_DAY = 5;
/* 쉬어 갈 자리 — 몇 문항마다 / 최소 몇 개 남아야 세우는가 / 어떤 판에서 */
var REST_AT = 10, REST_MIN = 4, RESTABLE = ["daily", "light", "cram", "set"];
function leechLv(id) {
  var s = S.srs[id]; if (!s) return 0;
  var w = s[5] || 0, b = s[0] || 0;
  if (w >= 8 && b < 3) return 3;
  if (w >= 5) return 2;
  if (w >= 3) return 1;
  return 0;
}
function leechAll() {
  return Object.keys(S.srs).filter(function (id) { return leechLv(id) === 3 && wordOf(id); });
}

function todayCounts() {
  var dueRaw = dueIds();
  var stuck = dueRaw.filter(function (id) { return leechLv(id) === 3; });
  var due = dueRaw.filter(function (id) { return leechLv(id) !== 3; });
  var fresh = newPool(), mine = myNew();
  var cap = cfgN("rev", 200);
  var backlog = Math.max(0, due.length - cap);
  var open = openSets();
  var left = open.reduce(function (a, s) {
    return a + Math.max(0, s.w.length * 3 - s.r[0] - s.r[1] - s.r[2]);
  }, 0);
  // 학원 세트가 남아 있거나 복습이 크게 밀리면 교과서 신규를 멈춘다.
  // 매일 80개가 들어오는데 교과서 20개까지 얹으면 2주 만에 포기한다.
  var blocked = backlog > 100 || open.length > 0;
  return {
    due: Math.min(due.length, cap), backlog: backlog, dueAll: due.length,
    fresh: blocked ? 0 : Math.min(fresh.length, cfgN("new", 20)),
    freshAll: fresh.length, blocked: blocked,
    mine: mine.length,                                  // 내 단어는 상한과 무관하게 전부 나온다
    // 고집 센 단어는 상한 밖에서 하루 몇 개만 — 안 그러면 이것들이 큐를 다 잡아먹는다
    stuck: Math.min(stuck.length, LEECH_DAY), stuckAll: leechAll().length,
    sets: open.length, setLeft: left,
    why: open.length ? "set" : backlog > 100 ? "backlog" : ""
  };
}

function buildQueue(mode) {
  var c = todayCounts();
  var ord2 = function (a, b) {
    var d = rank(a) - rank(b); if (d) return d;
    d = (S.srs[a][3] || 0) - (S.srs[b][3] || 0); if (d) return d;
    return a < b ? -1 : 1;
  };
  var dueRaw = dueIds();
  // 고집 센 단어는 **상한 밖에서 따로** 센다. 같이 세면 이것들이 큐를 다 잡아먹는다.
  var due = dueRaw.filter(function (id) { return leechLv(id) !== 3; }).sort(ord2).slice(0, c.due);
  var stuck = dueRaw.filter(function (id) { return leechLv(id) === 3; }).sort(ord2).slice(0, LEECH_DAY);
  var fresh = newPool().slice(0, c.fresh);
  // 내 단어를 앞에 둔다 — 오늘 외우겠다고 직접 넣은 것이 가장 급하다
  var all = spread(myNew().concat(due).concat(stuck)).concat(fresh);
  if (mode === "light") all = all.slice(0, 10);         // 오늘 가볍게
  return all;
}
function cramQueue() {
  var ids = Object.keys(S.cram).filter(function (id) { return wordOf(id); });
  return spread(ids);
}
/** 오늘 할 게 남았는가 */
function hasWork(c) { return !!(c.due || c.fresh || c.mine || c.stuck); }
function startLabel(c) {
  var p = [];
  if (c.mine) p.push("내 단어 " + c.mine);
  if (c.due) p.push("복습 " + c.due);
  if (c.stuck) p.push("고집쟁이 " + c.stuck);
  if (c.fresh) p.push("새 단어 " + c.fresh);
  return p.join(" + ") + " 시작";
}

/* ── 진행 상황 집계 ──────────────────────────────────────────────── */
function matureCount() { var n = 0; Object.keys(S.srs).forEach(function (id) { if (isMature(id)) n++; }); return n; }
function recentAcc() {
  var ks = Object.keys(S.daily).sort().slice(-7), t = 0, c = 0;
  ks.forEach(function (k) { t += S.daily[k][0] || 0; c += S.daily[k][1] || 0; });
  return t >= 10 ? Math.round(c / t * 100) : 70;        // 데이터가 없으면 보통 수준으로 가정
}
function myStats() { return G.stats(S, { mature: matureCount(), acc: recentAcc() }); }

/** 학기·학년 진행률 — 보스 해금 판정에 쓴다 */
/* 그 구간의 진행도.
   **시작점 아래 단어는 분모에서 뺀다.** 진단에서 "이미 안다"고 본 구간은
   새 단어 큐(nextNew)에 아예 안 들어가므로 영원히 안 외워지고 안 성숙한다.
   그것까지 세면 분모만 커져서 **마스터 보스가 영영 안 열린다** —
   중1에서 시작하면 초3~초6 마스터 4판이 "0%" 로 굳는다. 실제로 그랬다.
   학기말 보스는 belowStart 우회가 따로 있어 안 걸렸고, 마스터만 걸렸다. */
function segProgress(g, months) {
  var ws = allWords().filter(function (w) {
    return w.g === g && months.indexOf(+w.mo) >= 0 && inScope(w);
  });
  // 셀 것이 하나도 없다 = 진단이 통째로 건너뛴 구간이다. 잠글 이유가 없다.
  if (!ws.length) return { n: 0, seen: 0, acc: 0, mature: 0, matureRate: 0, seenRate: 0, none: 1 };
  var seen = 0, mat = 0, tot = 0, cor = 0;
  ws.forEach(function (w) {
    var s = S.srs[w.i];
    if (!s) return;
    seen++; tot += s[4]; cor += s[4] - s[5];
    if (isMature(w.i)) mat++;
  });
  return {
    n: ws.length, seen: seen, mature: mat,
    acc: tot ? cor / tot : 0,
    matureRate: mat / ws.length,
    seenRate: seen / ws.length
  };
}
// 1학기 = 중간·기말, 2학기 = 중간·기말. termOf 의 (+mo <= 7) 판정은 그대로 맞는다.
var T1 = [4, 7], T2 = [10, 12];

/* ── 하루 대결 ───────────────────────────────────────────────────────
   형제 격차가 크다 — 실측으로 본 단어 324 vs 117, 도감 9 vs 3.
   같은 문제를 같은 기준으로 붙이면 형이 매번 이기고 동생은 며칠 만에 안 온다.

   그래서 **자기 최근 기록과 겨룬다.** 문제는 각자 자기가 배운 단어에서 뽑고,
   점수는 「내 평소보다 얼마나 잘했나」로 매긴다. 실력이 아니라 그날의 노력으로
   겨루므로 동생도 1등을 할 수 있고, 형도 매일 새 목표가 생긴다.

   날짜로 시드를 고정한다 — 마음에 안 든다고 다시 뽑을 수 없어야 시합이 된다. */
var DUEL_N = 12;
function duelIds() {
  // 배운 것 중에서 낸다. 아직 아무것도 안 배웠으면 지금 진도 구간에서.
  var pool = Object.keys(S.srs).filter(function (id) { return wordOf(id); });
  if (pool.length < DUEL_N) {
    pool = pool.concat(allWords().filter(inScope).map(function (w) { return w.i; }));
  }
  if (!pool.length) return [];
  var uniq = {}, out = [];
  shuffle(pool.slice(), G.hash("duel" + today() + (S.cfg.name || "")) % 99999 + 1)
    .forEach(function (id) { if (!uniq[id]) { uniq[id] = 1; out.push(id); } });
  return out.slice(0, DUEL_N);
}
/* 점수 — **100점이 「평소만큼」이다. 누구에게나.**

     100  +  나아진 만큼(±50)  +  빨라진 만큼(±25)

   처음에는 「맞은 만큼 0~60」을 깔고 거기에 핸디캡 ±30 을 얹었다. 그런데 재보니
   평소 40% 인 아이는 평소만큼 해서 42점, 평소 95% 인 아이는 67점이었다 —
   **둘 다 평소만큼 했는데 25점 차다.** 정확도 항(0~60)이 핸디캡(±30)보다 커서
   실력 차를 못 덮었고, 「동생도 이긴다」는 설계가 절반만 돌고 있었다.

   맞은 개수를 점수에 직접 안 넣는다. **오직 자기 평소와의 차이**로만 매긴다.
   그래야 평소 40% 인 아이와 95% 인 아이가 par 에서 똑같이 100점이 되고,
   그날 더 나아진 쪽이 이긴다.

   잘하는 아이가 손해 보는 것이 아니다 — 95% 인 아이는 정확도로 올릴 여지가
   적은 대신 **속도**로 올린다. 오르는 길이 다를 뿐 둘 다 열려 있다. */
function duelScore(right, asked, secPer) {
  var acc = asked ? right / asked : 0;
  var mine = recentAcc() / 100;                 // recentAcc 는 0~100 을 준다
  var gain = Math.max(-50, Math.min(50, Math.round((acc - mine) * 100)));
  var std = (S.base && S.base.mc) || 4;
  var fast = Math.max(-25, Math.min(25, Math.round((std / Math.max(0.5, secPer) - 1) * 50)));
  return Math.max(0, 100 + gain + fast);
}

/* ── 구간 시험 ───────────────────────────────────────────────────────
   **학기말 보스는 두 구간을 다 요구한다.** 4구간 개편 뒤 1학기는 4월+7월인데,
   4월(1학기 중간고사)만 끝낸 아이는 받는 게 하나도 없다. 한 학년에 그런 구간이
   둘이다(4월·10월) — 열 학년이면 스무 구간이 무보상이다.

   보스를 더 만들지 않는다. 캐릭터가 35종으로 정해져 있고, 보상이 흔해지면
   학기말 보스가 싱거워진다. 대신 **학원 세트의 모의 시험과 같은 것**을 준다 —
   구간 단어를 다 봤으면 힌트 없이 재보고, 점수와 XP 를 받는다.
   재는 것이 곧 다음 목표가 된다.                                            */
var UNIT_PASS = 80;                       // 몇 점부터 통과인가
/* ── 구간을 12개씩 묶는다 ────────────────────────────────────────────
   구간을 통째로 내면 40구간 중 37개가 40문항을 넘고 제일 큰 중3 1학기
   기말고사는 167문항 = 힌트 없는 타이핑으로 22분이다. 처음엔 40개로 잘라
   뽑았는데, 뽑기는 두 가지가 나쁘다 —
     · 167개 중 40개만 재고 "다 안다" 고 표시한다
     · 40개도 5분이라 여전히 한 자리에 앉아야 한다

   **뽑지 않고 나눈다.** 12개씩 순서대로 묶으면
     · 한 묶음 1.6분 — 자투리 시간에 하나씩
     · 묶음마다 끝이 있어 언제든 그만둬도 잃는 게 없다
     · 결국 **모든 단어를 다 재게 된다** (뽑기는 안 그렇다)

   층이 이렇게 된다 — 학년 → 학기 → 중간·기말 → **묶음**.
   3,560단어가 300묶음이다 (마지막 자투리를 앞에 붙인 뒤 실측).

   12 를 고른 이유: 10 이면 제일 큰 구간이 17묶음으로 길어지고,
   15 면 2분이라 "잠깐" 의 느낌을 넘는다. 그 사이다.                       */
var UNIT_BLOCK = 12;
/* 묶기 전에 섞는다 — **파일 순서대로 묶으면 같은 종류가 뭉친다.**
   실제로 고3 1학기 기말고사 7·8·9번째 묶음이 12문항 전부 구절이었다
   (in the wake of · on behalf of · give rise to …). 뜻만 보고 통 철자를
   쳐야 하는데 시험은 오타를 한 글자도 안 봐주고 80점이 통과라, 여기서
   막히면 unitExam() 이 첫 미통과 묶음만 내주므로 **그 구간이 통째로 잠긴다.**

   시드는 **구간 키뿐**이다. 날짜를 섞으면 날마다 묶음 구성이 바뀌어
   통과 표시("0110")가 다른 단어를 가리키게 된다.                          */
function shuffleSeeded(arr, seed) {
  var a = arr.slice(), s = seed >>> 0;
  var rnd = function () { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  for (var i = a.length - 1; i > 0; i--) {
    var j = Math.floor(rnd() * (i + 1)), t = a[i]; a[i] = a[j]; a[j] = t;
  }
  return a;
}
/** 구간 단어를 12개씩 묶는다. 마지막이 너무 짧으면 앞 묶음에 붙인다 */
function unitChunks(ids, key) {
  var src = key ? shuffleSeeded(ids, G.hash("unit|" + key)) : ids;
  var out = [];
  for (var i = 0; i < src.length; i += UNIT_BLOCK) out.push(src.slice(i, i + UNIT_BLOCK));
  // 4문항짜리 묶음은 시험이 아니다 — 앞에 합친다 (최대 16문항이 된다)
  if (out.length > 1 && out[out.length - 1].length <= UNIT_BLOCK / 3) {
    var tail = out.pop();
    out[out.length - 1] = out[out.length - 1].concat(tail);
  }
  return out;
}
/** 통과 표시 문자열 "0110…" — 한 글자가 한 묶음이다 */
function unitMask(rec, n) {
  var s = rec && typeof rec[0] === "string" ? rec[0] : "";
  /* 묶음이 생기기 전의 기록은 [맞은 수, 문항 수, 날짜] 였다.
     그때 통과했으면 전 묶음을 통과한 것으로 친다 — 다시 시키면 벌이 된다. */
  if (!s && rec && typeof rec[0] === "number" && rec[1] && pct(rec[0], rec[1]) >= UNIT_PASS) {
    s = new Array(n + 1).join("1");
  }
  while (s.length < n) s += "0";
  return s.slice(0, n);
}
function unitKey(g, mo) { return g + "-" + mo; }
/** 그 구간의 단어 id — 진단으로 건너뛴 구간은 빈 배열이다 */
function unitWords(g, mo) {
  var out = [];
  allWords().forEach(function (w) {
    if (w.g === g && +w.mo === +mo && inScope(w)) out.push(w.i);
  });
  return out;
}
/** 지금 볼 수 있는 구간 시험 하나 — 단어를 다 봤고 아직 통과 못 한 것 중 제일 앞 */
function unitExam() {
  if (!IX || !IX.grades) return null;
  var rec = (S.game.unit = S.game.unit || {});
  // **한 번만 훑는다.** 구간마다 unitWords() 를 부르면 40구간 × 3,560단어를 다시 센다.
  var by = {};
  allWords().forEach(function (w) {
    if (!inScope(w)) return;
    var k = unitKey(w.g, w.mo);
    (by[k] = by[k] || []).push(w.i);
  });
  for (var i = 0; i < IX.grades.length; i++) {
    var g = IX.grades[i].g;
    for (var j = 0; j < MONTHS.length; j++) {
      var mo = MONTHS[j], k = unitKey(g, mo);
      var ids = by[k];
      if (!ids || !ids.length) continue;                    // 건너뛴 구간
      var ch = unitChunks(ids, k), mask = unitMask(rec[k], ch.length);
      if (mask.indexOf("0") < 0) continue;                  // 묶음을 전부 통과했다
      // 다 봐야 재본다 — 안 배운 걸 재면 점수가 아니라 벌이 된다
      var seen = 0;
      for (var x = 0; x < ids.length; x++) if (S.srs[ids[x]]) seen++;
      if (seen < ids.length) return null;                   // 여기가 지금 배우는 중인 구간
      var at = mask.indexOf("0");
      return { g: g, mo: mo, key: k, ids: ids, chunks: ch, mask: mask, at: at,
        done: mask.split("1").length - 1, total: ch.length, next: ch[at],
        name: unitName(g, mo), label: (gradeOf(g) || {}).short + " " + unitName(g, mo) };
    }
  }
  return null;
}
function progFor(u) {
  if (!u) return {};
  if (u.t === "term") {
    var p = segProgress(u.g, u.term === 1 ? T1 : T2);
    return { seen: (p.none || p.seenRate >= 1) ? 1 : 0, acc: p.none ? 1 : p.acc, raw: p };
  }
  if (u.t === "master") {
    var m = segProgress(u.g, MONTHS);
    return { matureRate: m.none ? 1 : m.matureRate, raw: m };
  }
  return {
    streak: S.game.streak[0] || 0, bestDay: S.game.best.day || 0,
    bestCombo: S.game.best.combo || 0, owned: Object.keys(S.game.chars).length,
    mature: matureCount()
  };
}

/* ── 캐릭터 ──────────────────────────────────────────────────────── */
function charOf(id) { return CH ? (CH.chars.filter(function (c) { return c.id === id; })[0] || null) : null; }
function skillOf(id) { return CH ? (CH.skills.filter(function (s) { return s.id === id; })[0] || null) : null; }
function owned(id) { return !!S.game.chars[id]; }
function charLv(id) { var c = S.game.chars[id]; return c ? c[1] : 1; }
function charXp(id) { var c = S.game.chars[id]; return c ? c[0] : 0; }
function stageName(c, lv) { var st = G.stageOf(lv); return (c.stages && c.stages[st] ? c.stages[st].name : c.id); }
function partner() { return charOf(S.game.partner) || charOf(CH && CH.chars[0] && CH.chars[0].id); }

/* 그림 파일이 아직 없을 때 쓰는 자리표시자.
   38종이 전부 똑같은 동그라미면 첫인상이 나쁘므로, id 로 색·귀·눈·장식을 흩뜨려
   **서로 다른 캐릭터처럼 보이게** 만든다. 진짜 그림을 chars/img/ 에 넣으면 이건 안 보인다. */
function ph(c) {
  var h = G.hash(c.id);
  var hue = h % 360, hue2 = (hue + 40 + (h >> 3) % 60) % 360;
  var body = "hsl(" + hue + ",62%," + (52 + (h >> 5) % 12) + "%)";
  var dark = "hsl(" + hue + ",58%,34%)";
  var acc = "hsl(" + hue2 + ",70%,58%)";
  var ear = h % 4;                       // 0 없음 · 1 둥근귀 · 2 뾰족귀 · 3 뿔
  var eye = (h >> 2) % 3;                // 0 동그란눈 · 2 반달눈
  var w = (h >> 4) % 3;                  // 몸통 폭

  var s = "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 200 200'>";
  // 귀·뿔
  if (ear === 1) s += "<circle cx='66' cy='62' r='19' fill='" + body + "'/><circle cx='134' cy='62' r='19' fill='" + body + "'/>";
  if (ear === 2) s += "<path d='M58 78 L66 36 L88 62 Z' fill='" + body + "'/><path d='M142 78 L134 36 L112 62 Z' fill='" + body + "'/>";
  if (ear === 3) s += "<path d='M70 62 L62 30 L88 52 Z' fill='" + acc + "'/><path d='M130 62 L138 30 L112 52 Z' fill='" + acc + "'/>";
  // 몸통
  s += "<ellipse cx='100' cy='116' rx='" + (60 + w * 6) + "' ry='62' fill='" + body + "'/>";
  s += "<ellipse cx='100' cy='138' rx='" + (34 + w * 4) + "' ry='30' fill='#fff' opacity='.35'/>";
  // 눈
  if (eye === 2) {
    s += "<path d='M72 104 Q82 92 92 104' stroke='#1a1a22' stroke-width='7' fill='none' stroke-linecap='round'/>";
    s += "<path d='M108 104 Q118 92 128 104' stroke='#1a1a22' stroke-width='7' fill='none' stroke-linecap='round'/>";
  } else {
    s += "<circle cx='82' cy='102' r='13' fill='#fff'/><circle cx='118' cy='102' r='13' fill='#fff'/>";
    s += "<circle cx='83' cy='104' r='7' fill='#1a1a22'/><circle cx='119' cy='104' r='7' fill='#1a1a22'/>";
    s += "<circle cx='86' cy='100' r='2.6' fill='#fff'/><circle cx='122' cy='100' r='2.6' fill='#fff'/>";
  }
  // 입
  s += "<path d='M88 128 Q100 139 112 128' stroke='" + dark + "' stroke-width='5' fill='none' stroke-linecap='round'/>";
  // 등급 장식 — C 없음 · B 머리띠 · A 문양 · S 오라 고리
  if (c.tier === "B") s += "<rect x='58' y='74' width='84' height='11' rx='5' fill='" + acc + "'/>";
  if (c.tier === "A") s += "<circle cx='100' cy='76' r='11' fill='none' stroke='" + acc + "' stroke-width='5'/>" +
    "<circle cx='100' cy='76' r='4' fill='" + acc + "'/>";
  if (c.tier === "S") s += "<circle cx='100' cy='110' r='84' fill='none' stroke='" + acc + "' stroke-width='4' opacity='.75'/>" +
    "<path d='M100 22 L107 40 L126 42 L112 55 L116 74 L100 64 L84 74 L88 55 L74 42 L93 40 Z' fill='" + acc + "'/>";
  s += "</svg>";
  // CSS 의 **따옴표 없는** url() 토큰에는 ' ( ) 가 들어갈 수 없다.
  // encodeURIComponent 는 이 셋을 건드리지 않으므로 여기서 마저 인코딩한다.
  // 하나라도 남으면 background-image 선언 전체가 무효가 되어 webp 레이어까지 함께 사라진다.
  return "data:image/svg+xml," + encodeURIComponent(s)
    .replace(/'/g, "%27").replace(/\(/g, "%28").replace(/\)/g, "%29");
}
function art(c, stage, cls) {
  if (!c) return "";
  var url = "./chars/img/" + c.id + ".webp";
  var aura = stage >= 2 ? '<div class="aura s3"></div>' : stage >= 1 ? '<div class="aura s2"></div>' : "";
  if ((cls || "").indexOf("dark") >= 0) aura = '<div class="aura boss"></div>';
  return '<div class="cart ' + (cls || "") + '" style="background-image:url(' + url + '),url(' + ph(c) + ')"></div>' + aura;
}

/* ── 화면 연출 ───────────────────────────────────────────────────── */
function fullscreen(html, cb) {
  FX = cb || null;
  $("fx").innerHTML = '<div class="fs" id="fsw">' + html + '<div class="tap">화면을 누르면 넘어갑니다</div></div>';
  $("fsw").onclick = function () {
    $("fx").innerHTML = "";
    /* 전체화면 연출을 보는 동안에도 문항 시계는 돌고 있었다. 진화 연출을 5초
       구경하고 닫으면 그 다음 문항이 "5초 걸림" 으로 채점된다 — 연출이 벌이 된다.
       아직 답을 안 한 문항에만 다시 잡는다. */
    if (SESS && !SESS.shown && !SESS.rest) SESS.t0 = Date.now();
    var f = FX; FX = null; if (f) f();
  };
}
function popXp(txt) {
  var d = document.createElement("div"); d.className = "pop"; d.textContent = txt;
  $("fx").appendChild(d); setTimeout(function () { if (d.parentNode) d.parentNode.removeChild(d); }, 950);
}
function celebrateLevel(ups) {
  if (!ups || !ups.length) return;
  var evo = ups.filter(function (u) { return u.evolved; })[0];
  if (evo) {
    var c = charOf(evo.id), st = G.stageOf(evo.to);
    sfx("up");
    fullscreen(
      '<div><div class="art"><div class="rays"></div>' + art(c, st) + '</div>' +
      '<div class="big">' + esc(stageName(c, evo.to)) + ' 로 진화!</div>' +
      '<div class="sub">Lv.' + evo.to + ' · ' + esc(c.desc || "") + '</div></div>');
  } else { sfx("up"); popXp("LV UP!"); }
}
function celebrateChar(id) {
  var c = charOf(id); if (!c) return;
  sfx("get");
  fullscreen('<div><div class="art"><div class="rays"></div>' + art(c, 0) + '</div>' +
    '<div class="big">' + esc(stageName(c, 1)) + ' 획득!</div>' +
    '<div class="sub"><span class="tag ' + c.tier + '">' + c.tier + '</span> ' + esc(c.desc || "") + '</div></div>');
}

/* ── 오늘 기록 ───────────────────────────────────────────────────── */
function logAnswer(correct, fresh) {
  var t = today(), d = S.daily[t] || [0, 0, 0];
  d[0]++; if (correct) d[1]++; if (fresh) d[2]++;
  S.daily[t] = d;
  if (d[0] > (S.game.best.day || 0)) S.game.best.day = d[0];
}
function grantChar(id) {
  if (owned(id)) return false;
  S.game.chars[id] = [0, 1];
  if (!S.game.partner) S.game.partner = id;
  return true;
}
function grantSkill(id) {
  if (!id || S.game.skills[id]) return false;
  S.game.skills[id] = today();
  if ((S.game.equip || []).length < 3) S.game.equip.push(id);
  return true;
}

/* ══════════════════════════════════════════════════════════════════
   화면
   ══════════════════════════════════════════════════════════════════ */

/** 링크에 비밀번호가 없이 들어왔을 때만 보인다 — 정상 경로에서는 안 뜬다 */
/* ── 로그인 · 회원가입 ──────────────────────────────────────────────
   주소만 쳐도 들어와야 한다. 그래서 링크에 암호를 담지 않는다.
     처음   이름 + PIN 4자리 + 가입 코드(부모가 알려줌)
     이후   이름 누르고 PIN 4자리
     같은 기기  아무것도 안 물어봄
   PIN 을 잊으면 부모가 가입 코드로 초기화한다. 학습 기록은 안 지워진다. */
var LOGIN = { who: "", u: "", mode: "" };   // who 는 표시용 이름, u 는 자리 id (신원)
var myCamHelp = false;            // "폰으로 직접 읽기" 안내 펼침 여부

/* ── 종이 사진에서 단어 가져오기 ──────────────────────────────────
   학원에서 받은 종이를 찍으면 서버(functions/api/ocr.js)가 비전 모델로 읽어
   `단어 | 뜻` 줄을 돌려준다. 그 결과를 **바로 세트로 만들지 않는다.**
   글자를 잘못 읽는 일이 반드시 있으므로 **체크박스로 고르고 고칠 수 있는
   목록**을 한 단계 끼운다. 사람이 한 번 보면 OCR 오류는 사고가 아니라 오타다.

   **사진은 여러 장 쌓을 수 있다.** 하루치 프린트가 두 장이면 세트도 둘로 갈려
   3회독이 따로 도는데, 그건 같은 날 외울 단어를 억지로 쪼개는 것이다.
   그래서 고르기 화면에 「+ 사진 더 넣기」를 두고 **세트는 마지막에 한 번만** 만든다.
   기존 세트에 나중에 합치는 길은 일부러 안 만들었다 — 2회독 40/40 이던 아이가
   갑자기 40/80 이 되면 진행률이 거짓말이 된다.

   busy 읽는 중 · err 실패 안내 · pick 고르는 목록 · name 세트 이름
   shot 지금까지 찍은 장수 · add 이번 요청이 누적인지 · left 오늘 남은 횟수
   ac   돌고 있는 요청을 끊을 손잡이 · timer 30초 시한 · seq 늦은 응답 거르기 */
var CAM = {
  busy: false, err: "", pick: null, name: "",
  shot: 0, add: false, left: -1, got: 0,
  ac: null, timer: 0, seq: 0
};

/** 폰 사진은 4,000px 12MB 다. 그대로 보내면 느리고 한도에 걸린다.
 *  긴 변 1600px · JPEG 0.8 로 줄인다 — 실측에서 인식률 손실이 없었다. */
function shrinkImage(file) {
  return new Promise(function (ok, no) {
    var fr = new FileReader();
    fr.onerror = function () { no(new Error("사진을 열지 못했어요.")); };
    fr.onload = function () {
      var im = new Image();
      im.onerror = function () { no(new Error("사진을 열지 못했어요.")); };
      im.onload = function () {
        var MAX = 1600, w = im.width, h = im.height;
        var r = Math.min(1, MAX / Math.max(w, h));
        var cv = document.createElement("canvas");
        cv.width = Math.round(w * r); cv.height = Math.round(h * r);
        var cx = cv.getContext("2d");
        cx.fillStyle = "#fff"; cx.fillRect(0, 0, cv.width, cv.height);   // 투명 PNG 대비
        cx.drawImage(im, 0, 0, cv.width, cv.height);
        try { ok(cv.toDataURL("image/jpeg", 0.8)); }
        catch (e) { no(new Error("사진을 변환하지 못했어요.")); }
      };
      im.src = fr.result;
    };
    fr.readAsDataURL(file);
  });
}

/** 사진 한 장 → 고를 수 있는 단어 목록.
 *  30초 안에 답이 없으면 스스로 끊는다 — 안 그러면 "읽는 중…" 이 영원히 남는다.
 *  화면을 벗어나거나 취소를 누르면 같은 방법으로 끊어 하루 상한도 아낀다. */
function readPhoto(file) {
  var add = !!(CAM.add && CAM.pick);       // camAbort 가 add 를 지우기 전에 잡아둔다
  camAbort();
  // 늦게 온 응답은 **순번**으로 가른다. AbortController 가 없는 옛 브라우저에서도
  // 두 번 연달아 찍었을 때 먼저 것의 결과가 끼어들지 않는다.
  var my = CAM.seq;
  var ac = window.AbortController ? new AbortController() : null;
  CAM.busy = true; CAM.err = ""; CAM.ac = ac;
  CAM.timer = setTimeout(function () {
    if (CAM.seq !== my) return;
    camAbort(); CAM.err = "너무 오래 걸려서 멈췄어요. 다시 찍어보세요."; rerender();
  }, 30000);
  rerender();

  return shrinkImage(file)
    .then(function (dataUrl) {
      return fetch(Q().replace("/progress", "/ocr"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ img: dataUrl }),
        signal: ac ? ac.signal : undefined
      });
    })
    .then(function (r) { return r.json().then(function (d) { return { s: r.status, d: d }; }); })
    .then(function (x) {
      if (CAM.seq !== my) return;                 // 그 사이에 취소되거나 다시 찍었다
      camAbort();
      if (!x.d || !x.d.ok) {
        // 서버 오류 문구를 날것으로 보여주지 않는다 — 아이가 읽는 화면이다
        CAM.err = x.s === 401 ? "로그인이 풀렸어요. 화면을 새로 고치고 다시 들어와 주세요."
          : x.s === 429 ? ((x.d && x.d.error) || "오늘 사진 읽기를 다 썼어요. 붙여넣기를 쓰세요.")
          : x.s === 413 ? "사진이 너무 커요. 다시 찍어주세요."
          : (x.d && x.d.error) || "사진을 읽지 못했어요.";
        rerender(); return;
      }
      if (x.d.left >= 0) CAM.left = x.d.left;

      // 붙여넣기와 **완전히 같은 파서**를 탄다. 길이 하나뿐이라 어긋날 데가 없다.
      var got = parseWords(x.d.text);
      if (!got.length) {
        CAM.err = CAM.pick
          ? "이 사진에서는 단어를 못 찾았어요. 앞에서 읽은 것은 그대로 있어요."
          : "사진에서 단어를 찾지 못했어요. 더 밝은 곳에서 반듯하게 찍어보세요.";
        rerender(); return;
      }

      // 누적이면 **먼저 화면의 수정을 거둔다.** 안 그러면 고쳐둔 글자가 날아간다.
      var keep = (add && CAM.pick) ? (harvestPk(), CAM.pick.slice()) : [];
      var have = {};
      (S.my || []).forEach(function (m) { have[String(m.w).toLowerCase()] = 1; });
      var seen = {};
      keep.forEach(function (x2) { seen[x2.w] = 1; });

      CAM.shot = keep.length ? CAM.shot + 1 : 1;
      var fresh = [], skipped = 0;
      got.forEach(function (g) {
        // 앞 사진에 이미 있으면 조용히 건너뛴다 — 같은 단어를 두 줄로 보여줄 이유가 없다
        if (seen[g.w]) { skipped++; return; }
        seen[g.w] = 1;
        fresh.push({ w: g.w, k: g.k, s: CAM.shot, on: have[g.w] ? 0 : 1, dup: have[g.w] ? 1 : 0 });
      });
      CAM.pick = keep.concat(fresh);
      CAM.got = fresh.length;
      if (keep.length && !fresh.length) {
        CAM.err = "이 사진의 " + skipped + "개는 이미 들어와 있어요.";
      } else if (skipped) {
        CAM.err = "겹치는 " + skipped + "개는 빼고 " + fresh.length + "개를 넣었어요.";
      }
      rerender();
    })
    .catch(function (e) {
      if (CAM.seq !== my) return;                 // 우리가 일부러 끊은 것이다
      camAbort();
      CAM.err = (e && e.name === "AbortError") ? "" : ((e && e.message) || "사진을 읽지 못했어요.");
      rerender();
    });
}

/** 돌고 있는 사진 읽기를 끊는다.
 *  **여기서 busy 도 내린다** — 시한 초과 경로는 이 함수만 부르므로,
 *  안 내리면 "읽는 중…" 과 "너무 오래 걸렸어요" 가 같이 남는다. */
function camAbort() {
  clearTimeout(CAM.timer); CAM.timer = 0;
  CAM.busy = false; CAM.add = false;
  CAM.seq++;                       // 늦게 온 응답을 버리는 표. AbortController 가 없어도 는다.
  if (CAM.ac) { try { CAM.ac.abort(); } catch (e) {} CAM.ac = null; }
}

/** 화면에서 고친 글자를 CAM.pick 으로 거둔다.
 *  체크 하나를 눌러도 다시 그리므로, 그 전에 거두지 않으면 수정이 날아간다. */
function harvestPk() {
  if (!CAM.pick) return;
  var app = $("app");
  if ($("pkName")) CAM.name = $("pkName").value.trim();
  [].forEach.call(app.querySelectorAll("[data-pkw]"), function (inp) {
    var x = CAM.pick[+inp.getAttribute("data-pkw")];
    if (x) x.w = inp.value.trim().toLowerCase();
  });
  [].forEach.call(app.querySelectorAll("[data-pkk]"), function (inp) {
    var x = CAM.pick[+inp.getAttribute("data-pkk")];
    if (x) x.k = inp.value.trim();
  });
}

/** 읽어온 단어를 고르는 화면 — 체크 · 단어 · 뜻 모두 고칠 수 있다 */
function viewCamPick() {
  var list = CAM.pick, on = list.filter(function (x) { return x.on; }).length;
  var dup = list.filter(function (x) { return x.dup; }).length;
  var noK = list.filter(function (x) { return x.on && !x.k; }).length;

  return '<div class="card"><div class="row" style="justify-content:space-between">' +
    '<h2 style="margin:0">' + (CAM.shot > 1 ? '사진 ' + CAM.shot + '장에서 ' : '사진에서 ') +
    list.length + '개를 읽었어요</h2>' +
    '<button class="ghost sm" id="pkCancel">취소</button></div>' +
    '<div class="muted" style="font-size:.86rem">글자를 잘못 읽은 것이 있을 수 있어요. ' +
    '<b>한 번 훑어보고</b> 틀린 것은 눌러서 고치세요. 체크를 풀면 빠집니다.' +
    (dup ? '<br><span class="dim">이미 갖고 있는 ' + dup + '개는 체크를 풀어뒀어요.</span>' : "") +
    '</div>' +

    '<div class="row" style="margin:10px 0"><input type="text" id="pkName" class="f1" ' +
    'placeholder="세트 이름 (비우면 오늘 날짜)" autocomplete="off" value="' + esc(CAM.name) + '"></div>' +
    '<input type="file" id="camFile" accept="image/*" capture="environment" style="display:none">' +
    examDayRow() +

    // 종이가 여러 장이면 여기서 쌓는다. 세트는 마지막에 한 번만 만든다.
    (CAM.busy
      ? '<div class="note" style="margin:0 0 8px"><div class="row" style="align-items:center">' +
        '<div class="f1"><b>사진을 더 읽는 중…</b> <span class="dim">보통 5~10초 걸려요.</span></div>' +
        '<button class="ghost sm" id="camStop">그만</button></div></div>'
      : '<div class="row" style="margin-bottom:8px">' +
        '<button class="ghost f1" id="pkMore">＋ 사진 더 넣기</button></div>') +
    (CAM.err ? '<div class="note" style="color:var(--warn);margin:0 0 8px">' + esc(CAM.err) + '</div>' : "") +
    (CAM.left >= 0 && CAM.left < 10
      ? '<div class="dim" style="font-size:.78rem;margin-bottom:6px">오늘 ' + CAM.left + '번 더 찍을 수 있어요.</div>' : "") +

    '<div class="row" style="margin-bottom:6px"><button class="ghost sm" id="pkAll">전체 선택</button>' +
    '<button class="ghost sm" id="pkNone">전체 해제</button>' +
    '<span class="dim" style="font-size:.8rem;margin-left:auto">' + on + ' / ' + list.length + ' 선택</span></div>' +

    '<div>' + list.map(function (x, i) {
      // 40개가 78개가 되면 뭐가 새로 왔는지 안 보인다. 사진이 바뀌는 자리에 줄을 긋는다.
      var head = "";
      if (CAM.shot > 1 && (i === 0 || list[i - 1].s !== x.s)) {
        var cnt = list.filter(function (y) { return y.s === x.s; }).length;
        head = '<div class="dim" style="font-size:.74rem;margin:12px 0 2px;' +
          'border-top:1px solid var(--line);padding-top:6px">' +
          (x.s || 1) + '번째 사진 · ' + cnt + '개</div>';
      }
      return head + '<div class="row" style="gap:8px;margin-top:6px;align-items:center' +
        (x.on ? "" : ";opacity:.42") + '">' +
        '<input type="checkbox" data-pk="' + i + '"' + (x.on ? " checked" : "") +
        ' style="flex:none;width:22px;height:22px" aria-label="' + esc(x.w) + ' 선택">' +
        '<input type="text" data-pkw="' + i + '" value="' + esc(x.w) + '" autocomplete="off" ' +
        'style="flex:0 0 40%;font-weight:700" aria-label="단어">' +
        '<input type="text" data-pkk="' + i + '" value="' + esc(x.k || "") + '" autocomplete="off" ' +
        'placeholder="뜻 (비워도 됨)" class="f1" aria-label="뜻"></div>';
    }).join("") + '</div>' +

    (noK ? '<div class="note" style="margin-top:10px">뜻이 빈 것이 ' + noK + '개 있어요. ' +
      '교과서 3,560단어에 있으면 <b>저절로 채워집니다.</b></div>' : "") +

    '<div class="row" style="margin-top:12px"><button class="f1" id="pkMake"' +
    (on ? "" : " disabled") + '>' +
    (on ? '이 ' + on + '개로 세트 만들기' : '고른 단어가 없어요') + '</button></div>' +
    '<div class="note">세트를 만들면 <b>1회독 → 2회독 → 3회독</b> 순서로 외우고, ' +
    '시험이 끝나면 복습 목록으로 넘겨 <b>잊을 때쯤 다시 나오게</b> 합니다.</div></div>';
}

function viewLock() {
  if (!BOARD) {
    if (boardErr) return boardFail();
    if (boardTry === 0) loadBoard(true).then(function () { rerender(); });
    return '<div class="card"><div class="empty">불러오는 중…</div></div>';
  }
  var rows = (BOARD.rows || []);
  var full = rows.length >= (BOARD.max || 8);

  /* ①  PIN 을 넣는 중 */
  if (LOGIN.mode === "login") {
    /* **자리 id 로 찾는다.** 이름으로 찾으면 같은 이름이 둘일 때 앞엣것이 걸려
       엉뚱한 아이의 캐릭터가 뜨고, 그대로 로그인하면 남의 자리에 PIN 을 넣는 꼴이 된다.
       u 가 없는 것은 옛 ?n=이름 링크로 들어온 경우다 — 그때만 이름으로 떨어진다. */
    var r = rows.filter(function (x) { return LOGIN.u ? x.id === LOGIN.u : x.name === LOGIN.who; })[0] || {};
    // 링크가 가리키던 자리가 사라졌다 — 막다른 화면에 가두지 말고 목록으로 돌린다
    if (LOGIN.u && !r.id) { LOGIN = { who: "", u: "", mode: "" }; return viewLock(); }
    var c = r.partner ? charOf(r.partner) : null;
    return '<div class="card"><div class="row" style="gap:12px;align-items:center">' +
      '<div style="flex:none;width:56px;height:56px;border-radius:14px;background:var(--panel2);position:relative;overflow:hidden">' +
      (c ? art(c, G.stageOf(r.plv || 1)) : "") + '</div>' +
      '<div><div style="font-size:1.15rem;font-weight:800">' + esc(LOGIN.who) + '</div>' +
      '<div class="dim" style="font-size:.8rem">Lv.' + (r.lv || 1) + ' · 🏆 ' + (r.tro || 0) + ' · 외운 단어 ' + (r.mature || 0) + '</div></div></div>' +
      '<label style="margin-top:14px">비밀번호 4자리</label>' +
      '<div class="row"><input type="tel" id="pinIn" class="f1" inputmode="numeric" maxlength="4" ' +
      'autocomplete="off" placeholder="0000" style="font-size:1.6rem;text-align:center;letter-spacing:.5em">' +
      '<button id="pinGo">들어가기</button></div>' +
      '<div class="row" style="margin-top:8px"><button class="ghost f1" id="loginBack">← 다른 사람</button>' +
      '<button class="ghost" id="pinForgot">비밀번호 잊음</button></div></div>';
  }

  /* ①-b  비밀번호가 없는 계정 — 새로 정한다.
          **가입 코드를 함께 받는다.** 이름만 아는 사람이 남의 계정을 가로채는 것을 막는다. */
  if (LOGIN.mode === "setpin") {
    return '<div class="card"><h2>비밀번호 정하기</h2>' +
      '<div class="muted" style="font-size:.88rem"><b>' + esc(LOGIN.who) + '</b> 의 비밀번호가 아직 없어요. ' +
      '지금 정하면 다음부터는 이름과 비밀번호만 넣으면 됩니다.</div>' +
      '<label style="margin-top:14px">새 비밀번호 4자리</label>' +
      '<input type="tel" id="spPin" inputmode="numeric" maxlength="4" autocomplete="off" placeholder="0000" ' +
      'style="font-size:1.6rem;text-align:center;letter-spacing:.5em">' +
      '<label style="margin-top:12px">가입 코드</label>' +
      '<input type="text" id="spCode" autocomplete="off" placeholder="어른한테 물어보세요">' +
      '<div class="row" style="margin-top:12px"><button class="f1" id="spGo">정하고 들어가기</button></div>' +
      '<div class="row" style="margin-top:8px"><button class="ghost f1" id="loginBack">← 돌아가기</button></div>' +
      '<div class="note">남의 이름으로는 들어갈 수 없게 <b>가입 코드</b>를 한 번 더 확인합니다.</div></div>';
  }

  /* ②  새로 가입하는 중 */
  if (LOGIN.mode === "signup") {
    return '<div class="card"><h2>처음이에요</h2>' +
      '<div class="muted" style="font-size:.88rem">이름은 순위표에 나와요. 비밀번호는 <b>숫자 4자리</b>만 있으면 됩니다.</div>' +
      '<label style="margin-top:14px">이름</label>' +
      '<input type="text" id="suName" maxlength="12" autocomplete="off" placeholder="예: 지훈, 큰형, 단어왕">' +
      '<label style="margin-top:12px">비밀번호 4자리</label>' +
      '<input type="tel" id="suPin" inputmode="numeric" maxlength="4" autocomplete="off" placeholder="0000" ' +
      'style="font-size:1.6rem;text-align:center;letter-spacing:.5em">' +
      '<label style="margin-top:12px">가입 코드</label>' +
      '<input type="text" id="suCode" autocomplete="off" placeholder="어른한테 물어보세요">' +
      '<div class="row" style="margin-top:12px"><button class="f1" id="suGo">시작하기</button></div>' +
      '<div class="row" style="margin-top:8px"><button class="ghost f1" id="loginBack">← 돌아가기</button></div>' +
      '<div class="note">가입 코드는 <b>처음 한 번만</b> 필요해요. 다음부터는 이름과 비밀번호만 넣으면 됩니다.</div></div>';
  }

  /* ③  비밀번호 초기화 (어른용) */
  if (LOGIN.mode === "reset") {
    return '<div class="card"><h2>비밀번호 초기화</h2>' +
      '<div class="muted" style="font-size:.88rem"><b>' + esc(LOGIN.who) + '</b> 의 비밀번호를 지웁니다. ' +
      '학습 기록과 동료는 그대로예요. 다음에 들어올 때 새로 정하면 됩니다.</div>' +
      '<label style="margin-top:14px">가입 코드</label>' +
      '<input type="text" id="rsCode" autocomplete="off" placeholder="어른만 아는 코드">' +
      '<div class="row" style="margin-top:12px"><button class="f1 danger" id="rsGo">초기화</button>' +
      '<button class="ghost" id="loginBack">취소</button></div></div>';
  }

  /* ④  첫 화면 — 누구인지 고른다 */
  return '<div class="card" style="text-align:center;padding:22px 16px">' +
    '<div style="font-size:2.2rem">📚</div>' +
    '<div style="font-size:1.3rem;font-weight:800;letter-spacing:-.03em">영단어 모험</div>' +
    '<div class="muted" style="font-size:.88rem;margin-top:4px">누구인가요?</div></div>' +
    (rows.length ? '<div class="card">' + rows.map(function (r) {
      var c = r.partner ? charOf(r.partner) : null;
      /* **이름이 겹치면 자기 자리를 못 찾는다.** 실제로 형제가 둘 다 「단어짱」을 썼다
         (이름 바꾸기는 경고만 하고 막지 않는다). 잘못 누르면 남의 PIN 을 넣게 되고,
         5번 틀리면 30초부터 잠기기 시작해 최대 30분이다 — 아이한테는 그냥 고장이다.
         겹칠 때는 **본 단어 수**를 크게 띄운다. 레벨보다 사람마다 확실히 다르고
         아이가 "나는 많이 했지" 로 바로 알아본다. */
      var twin = rows.filter(function (x) {
        return x.id !== r.id && String(x.name || "").trim() === String(r.name || "").trim();
      }).length > 0;
      return '<div class="li"><div style="flex:none;width:46px;height:46px;border-radius:12px;' +
        'background:var(--panel2);position:relative;overflow:hidden">' + (c ? art(c, G.stageOf(r.plv || 1)) : "") + '</div>' +
        '<div class="mid"><div class="lw">' + esc(r.name) +
        (twin ? ' <span class="dim" style="font-size:.76rem;font-weight:700">본 단어 ' +
          (r.seen || 0) + '개</span>' : "") + '</div>' +
        '<div class="dim" style="font-size:.76rem">' + (c ? esc(stageName(c, r.plv || 1)) + " · " : "") +
        'Lv.' + (r.lv || 1) + ' · 🏆 ' + (r.tro || 0) + ' · 외운 단어 ' + (r.mature || 0) + '</div></div>' +
        '<button data-who="' + esc(r.name) + '" data-u="' + esc(r.id) + '">나예요</button></div>';
    }).join("") + '</div>' +
      // 겹치는 이름이 있으면 헷갈리지 말라고 한 줄 붙인다
      (rows.some(function (r) {
        return rows.filter(function (x) { return x.name === r.name; }).length > 1;
      }) ? '<div class="note">이름이 같은 사람이 있어요. <b>본 단어 개수</b>로 자기 자리를 찾으세요 — ' +
        '남의 자리에 비밀번호를 여러 번 넣으면 잠깁니다.</div>' : "") : '<div class="card"><div class="empty">아직 아무도 없어요.<br>첫 번째로 시작해 보세요!</div></div>') +
    '<div class="row"><button class="' + (rows.length ? "ghost " : "") + 'f1" id="suOpen"' + (full ? " disabled" : "") + '>' +
    (full ? "자리가 다 찼어요 (" + (BOARD.max || 8) + "명)" : "＋ 처음이에요") + '</button></div>' +
    '<div class="note">비밀번호는 <b>숫자 4자리</b>예요. 잊어버리면 어른한테 말하면 됩니다.</div>';
}

/* ── 별명 ─────────────────────────────────────────────────────────
   **이름은 표시용이다. 신원은 자리 id 다.** 그래서 언제든 바꿔도 된다 —
   로그인은 목록에서 자기 카드를 눌러서 하고, 개인 링크도 ?u=자리 로 담는다.
   겹쳐도 안 망가지므로 **막지 않고 물어만 본다.** 여덟 명뿐인데 "나도 단어왕
   할래" 를 금지할 이유가 없다. */
function cleanNick(v) {
  return String(v == null ? "" : v).replace(/[<>&"'\n\r]/g, "").replace(/\s+/g, " ").trim().slice(0, 12);
}
/** 이미 같은 이름이 있으면 한 번 물어본다. 서버의 sameName 과 같은 방식으로 맞춘다. */
/* ── 상점 ────────────────────────────────────────────────────────────
   파는 것은 이름변경권 하나다. 2,000pt 는 하루 900pt 기준 **이틀치** —
   오타를 고치기엔 부담이 없고, 심심해서 매일 바꾸기엔 아깝다. 그 사이를 노렸다. */
var NAME_TICKET = 2000;
/** 무기 이름 — 없으면 id 를 그대로 */
function weapName(id) {
  for (var i = 0; i < G.WEAP.length; i++) if (G.WEAP[i].id === id) return G.WEAP[i].name;
  return id || "";
}
function weapOf(id) {
  for (var i = 0; i < G.WEAP.length; i++) if (G.WEAP[i].id === id) return G.WEAP[i];
  return null;
}
function nameTickets() { return ((S.game.tick || {}).name) || 0; }
function useNameTicket() {
  var t = (S.game.tick = S.game.tick || {});
  if (!t.name) return false;
  t.name--;
  return true;
}
function okDupNick(v) {
  var key = function (x) {
    var s = String(x == null ? "" : x).toLowerCase().replace(/\s/g, "");
    try { s = s.normalize("NFC"); } catch (e) {}
    return s;
  };
  var dup = ((BOARD && BOARD.rows) || []).some(function (r) {
    return r.id !== slot && r.name && key(r.name) === key(v);
  });
  return !dup || confirm("이미 「" + v + "」 가 있어요.\n순위표에서 헷갈릴 수 있는데 그래도 할까요?");
}

/** 로그인 — 자리 id + PIN. code 는 비밀번호가 없는 계정에 새로 정할 때만 붙는다.
 *  이름도 같이 보낸다 — 서버가 u 를 못 알아보는 옛 배포본을 위한 뒷길이다. */
function doLogin(name, pin, code, u) {
  return fetch(API + "?login=" + encodeURIComponent(name) + "&pin=" + encodeURIComponent(pin || "") +
    (u ? "&u=" + encodeURIComponent(u) : "") +
    (code ? "&code=" + encodeURIComponent(code) : ""), { method: "POST" })
    .then(function (r) { return r.json().then(function (d) { return { s: r.status, d: d }; }); })
    .then(function (x) {
      if (x.d && x.d.ok) return afterLogin(x.d);
      if (x.s === 429) { alert((x.d && x.d.message) || "잠시 뒤에 다시 해보세요."); return; }
      if (x.s === 401) {
        var left = x.d && x.d.left;
        alert("비밀번호가 맞지 않아요." + (left > 0 ? "\n" + left + "번 더 틀리면 잠깐 잠깁니다." : ""));
        return;
      }
      if (x.s === 404) { alert("그런 이름이 없어요."); LOGIN.mode = ""; rerender(); return; }
      // 비밀번호가 없는 계정 — 가입 코드와 함께 새로 정하는 화면으로 보낸다
      if (x.s === 428) { LOGIN.mode = "setpin"; rerender(); return; }
      alert("들어가지 못했어요.");
    })
    .catch(function () { alert("연결에 실패했어요."); });
}
/** 회원가입 — 이름 + PIN + 가입 코드 */
function doSignup(name, pin, code) {
  return fetch(API + "?signup=" + encodeURIComponent(name) + "&pin=" + encodeURIComponent(pin) +
    "&code=" + encodeURIComponent(code), { method: "POST" })
    .then(function (r) { return r.json().then(function (d) { return { s: r.status, d: d }; }); })
    .then(function (x) {
      if (x.d && x.d.ok) return afterLogin(x.d);
      if (x.s === 403) { alert("가입 코드가 맞지 않아요. 어른한테 물어보세요."); return; }
      if (x.s === 409 && x.d.error === "name taken") { alert("이미 있는 이름이에요. 다른 이름으로 해주세요."); return; }
      if (x.s === 409) { alert("자리가 다 찼어요."); return; }
      alert("가입하지 못했어요.");
    })
    .catch(function () { alert("연결에 실패했어요."); });
}
function afterLogin(d) {
  slot = d.u; token = d.t;
  LS.set(LS_U, slot); LS.set(LS_T, token);
  EDIT = true; LOGIN = { who: "", u: "", mode: "" };

  // **이 기기에 남아 있던 앞사람 기록을 반드시 비운다.**
  // 안 비우면 pull() 이 "로컬이 더 최신" 이라고 보고 push() 해서
  // 방금 로그인한 사람의 서버 기록을 앞사람 것으로 덮어쓴다.
  S = blank(); applyCfg(); saveLocal();

  // 짝으로 — 서버를 못 읽었으면 **빈 상태를 올리지 않는다.**
  // 올리면 급감 가드가 "그래도 저장할까요?" 를 묻고, 누르는 순간 기록이 사라진다.
  return pull().then(function (ok) {
    // 실패했으면 **touch() 도 부르지 않는다.** touch() 는 3초 뒤 flush 를 예약하므로
    // 여기서 부르면 return 으로 막아도 빈 상태가 3초 뒤에 새어 나간다.
    if (!ok) {
      dirty = false; clearTimeout(saveTimer);
      chip("bad", "서버에 연결하지 못했어요 — 잠시 뒤 다시 열어주세요");
      return;
    }
    if (!S.cfg.name) { S.cfg.name = d.name || ""; touch(); }
    return flush();
  }).then(function () { return loadBoard(true); }).then(function () { route(); });
}

/* ══════════════════════════════════════════════════════════════════
   실력 시험 — 관문 격파

   시험지 30문항으로 시작하면 아이의 첫 경험이 시험이 된다. 최악의 첫인상이다.
   대신 **내 동료로 관문을 하나씩 격파**하게 한다.
   전투를 첫 5분에 가르치고, "검성까지 이겼어"가 "중1 수준"보다 잘 기억된다.

   학년당 관문 하나. 지면 거기서 끝, 그 지점이 시작 위치가 된다.
   ══════════════════════════════════════════════════════════════════ */
// 세계관 사다리가 관문에서 그대로 보인다 — 숲마을 → 수호 학교 → 검의 길 → 밤의 술사
// 캐릭터 팩을 갈아끼워도 안 깨지도록 **이름이 아니라 id 로** 지목한다.
var GATES = [
  { g: "e3", pick: 0 },                                              // 숲마을 (내 스타터 제외)
  { g: "e4", id: "c09" }, { g: "e5", id: "c15" }, { g: "e6", id: "c16" },
  { g: "m1", id: "c17" }, { g: "m2", id: "c19" }, { g: "m3", id: "c35" },
  { g: "h1", id: "c23" }, { g: "h2", id: "c37" }, { g: "h3", id: "c38" }
];
var GA = null;

function gateChar(i) {
  var G0 = GATES[i]; if (!G0 || !CH) return null;
  if (G0.id) {
    var hit = CH.chars.filter(function (c) { return c.id === G0.id; })[0];
    if (hit) return hit;
    // 팩에 그 id 가 없으면 같은 학년의 아무 보스나 세운다 — 관문이 비면 거기서 진행이 막힌다
    return CH.chars.filter(function (c) { return c.unlock && c.unlock.g === G0.g; })[0] || null;
  }
  // 숲마을 중 내가 고른 스타터를 뺀 순서대로 — 자기 자신과는 싸우지 않는다
  var pool = starters().filter(function (c) { return c.id !== S.game.partner; });
  return pool[G0.pick] || pool[0] || null;
}
function startGauntlet() {
  GA = { i: 0, hp: 0, hpMax: 0, bhp: 0, bhpMax: 0, q: null, qi: 0, combo: 0, cleared: [], shown: null, t0: Date.now() };
  enterGate(0);
}
function enterGate(i) {
  var c = gateChar(i);
  if (!c || i >= GATES.length) { finishGauntlet(); return; }
  var st = myStats();
  GA.i = i;
  GA.hp = st.hp; GA.hpMax = st.hp;
  GA.bhpMax = 40 + i * 9; GA.bhp = GA.bhpMax;
  GA.atk = i === 0 ? 0 : 26;                       // 첫 관문은 반격하지 않는다 — 첫날부터 지면 안 온다
  GA.combo = 0; GA.qi = 0; GA.shown = null;
  nextGateQ();
}
function gatePool(i) {
  var g = GATES[i].g;
  return allWords().filter(function (w) { return w.g === g; });
}
function nextGateQ() {
  var pool = gatePool(GA.i);
  if (!pool.length) { GA.q = null; return; }
  var w = pool[G.hash("gate" + GA.i + "_" + GA.qi + "_" + (S.cfg.name || "")) % pool.length];
  GA.q = { w: w, opts: mcOptions(w, "ko", GA.i * 100 + GA.qi) };
  GA.t0 = Date.now();
}
function gateAnswer(ok) {
  var st = myStats();
  if (ok) {
    GA.combo++;
    var dmg = Math.round(st.atk * G.comboMult(GA.combo, []));
    GA.bhp = Math.max(0, GA.bhp - dmg);
    GA.lastDmg = dmg; sfx("hit");
  } else {
    GA.combo = 0;
    var d = GA.atk ? Math.max(1, Math.round(GA.atk * (1 - st.def / 200))) : 0;
    GA.hp -= d; GA.lastDmg = -d; sfx(d ? "hurt" : "no");
  }
  GA.qi++;
  GA.shown = { ok: ok };
  if (GA.bhp <= 0) { GA.result = "win"; }
  else if (GA.hp <= 0) { GA.result = "lose"; }
  else GA.result = null;
}
function gateNext() {
  if (GA.result === "win") {
    var c = gateChar(GA.i);
    GA.cleared.push(c ? c.id : "");
    sfx("win");
    var last = GA.i >= GATES.length - 1;
    var cc = c;
    fullscreen('<div><div class="art">' + art(cc, 0) + '</div>' +
      '<div class="big">' + esc(cc ? cc.stages[0].name : "") + ' 격파!</div>' +
      '<div class="sub">' + (last ? "전부 이겼어요! 최고예요." : "다음 상대가 기다려요.") + '</div></div>',
      function () { if (last) finishGauntlet(); else { enterGate(GA.i + 1); rerender(); } });
    return;
  }
  if (GA.result === "lose") { finishGauntlet(); return; }
  GA.shown = null; nextGateQ(); rerender();
}
function finishGauntlet() {
  var n = GA ? GA.cleared.length : 0;
  var startG = Math.min(9, n);                      // 이긴 관문 수 = 다음 학년부터 시작
  var g = IX.grades[startG];
  S.cfg.start = g.g + "-" + MONTHS[0];        // 3월은 이제 없는 월이다

  // 만난 캐릭터는 도감에 회색으로 남는다 — 볼거리는 생기고 모으고 싶은 마음은 남는다
  S.game.met = S.game.met || {};
  (GA ? GA.cleared : []).forEach(function (id) { if (id) S.game.met[id] = today(); });

  // 첫 관문 상대 하나만 동료로 준다. 다 주면 첫날에 도감이 절반 차 버린다.
  var first = GA && GA.cleared[0];
  var got = first && !owned(first) ? grantChar(first) : false;

  var lbl = posLabel(ord(g.g, MONTHS[0]));   // 3월은 이제 없는 월이다
  var cleared = n;
  GA = null; touch(); flush();

  fullscreen('<div><div class="big">' + esc(lbl) + ' 부터 시작!</div>' +
    '<div class="sub">관문 <b>' + cleared + '개</b>를 이겼어요.<br>' +
    '이 아래는 이미 아는 걸로 두고 넘어갑니다. 보스는 언제든 다시 도전할 수 있어요.' +
    (got ? '<br><br><b>' + esc((charOf(first) || {}).stages[0].name) + '</b> 이(가) 동료가 됐어요!' : "") +
    '</div></div>', function () { location.hash = "#/"; });
}

function viewTest() {
  if (!S.cfg.name) { location.replace("#/pick"); return ""; }
  if (!Object.keys(S.game.chars).length) { location.replace("#/pick"); return ""; }
  if (!GA) startGauntlet();
  if (!GA || !GA.q) return '<div class="card"><div class="empty">문제를 준비하지 못했어요.</div></div>';

  var c = gateChar(GA.i), st = myStats(), p = partner();
  var g = gradeOf(GATES[GA.i].g);
  var sh = GA.shown;

  return '<div class="card tight"><div class="qbar"><span>실력 시험</span>' +
    '<span class="stg">관문 ' + (GA.i + 1) + ' / ' + GATES.length + '</span>' +
    '<span class="sp"></span><span>' + esc(g ? g.short + " 단어" : "") + '</span></div>' +
    '<div class="bar"><i style="width:' + pct(GA.i, GATES.length) + '%"></i></div></div>' +

    '<div class="bhead' + (GA.lastDmg > 0 ? " hit" : "") + '">' +
    '<div class="bn">' + esc(g ? g.name + " 관문" : "") + '</div>' +
    '<div class="bt">' + esc(c ? c.stages[0].name : "") + '</div>' +
    '<div class="bart">' + art(c, 0, "dark") + '</div>' +
    (GA.lastDmg > 0 ? '<div class="dmg">-' + GA.lastDmg + '</div>' : "") +
    '<div class="bar hp big"><i style="width:' + pct(GA.bhp, GA.bhpMax) + '%"></i></div>' +
    '<div class="hpnum mono">' + GA.bhp + ' / ' + GA.bhpMax + '</div></div>' +

    '<div class="qcard' + (sh ? (sh.ok ? " ok" : " no") : "") + '">' +
    '<div class="qw">' + esc(GA.q.w.w) + '</div>' +
    '<div class="qipa">' + esc(GA.q.w.p || "") + '</div></div>' +
    '<div class="opts">' + GA.q.opts.map(function (o, i) {
      var cls = "opt";
      if (sh) { if (o.ok) cls += " right"; else cls += ""; }
      return '<button class="' + cls + '" data-t="' + i + '"' + (sh ? " disabled" : "") + '>' +
        '<span class="no">' + (i + 1) + '</span>' + esc(o.k) + '</button>';
    }).join("") + '</div>' +
    (sh ? '<div class="verd ' + (sh.ok ? "ok" : "no") + '"><span class="sym">' + (sh.ok ? "○" : "×") + '</span>' +
      (sh.ok ? "명중!" : (GA.atk ? "반격당했어요" : "괜찮아요, 계속!")) + '</div>' +
      '<div class="row" style="margin-top:10px"><button class="f1" id="gNext">다음</button></div>'
      : '<div class="row" style="margin-top:10px"><button class="ghost f1" id="tSkip">모르겠어요</button></div>') +

    '<div class="bfoot"><div class="r1">' +
    '<span>' + esc(p ? p.stages[0].name : "") + '</span><span class="sp"></span>' +
    '<span class="mono" style="color:var(--hp)">HP ' + Math.max(0, GA.hp) + '/' + GA.hpMax + '</span></div>' +
    '<div class="bar hp"><i style="width:' + pct(Math.max(0, GA.hp), GA.hpMax) + '%"></i></div>' +
    '<div class="r1" style="font-size:.78rem;color:var(--tx2)"><span>⚔ ' + st.atk + '</span>' +
    '<span>⛨ ' + st.def + '</span>' +
    (GA.combo > 1 ? '<span class="combo">콤보 ×' + G.comboMult(GA.combo, []).toFixed(1) + '</span>' : "") + '</div></div>' +

    '<div class="note">모르면 <b>모르겠어요</b>를 누르세요. 어디서 시작할지 정하는 것뿐이라 ' +
    '<b>지는 게 손해가 아니에요.</b></div>';
}

/* ── 4지선다 보기 만들기 ─────────────────────────────────────────
   같은 구간·같은 품사에서 뽑되 철자가 비슷한 단어를 우선한다.
   초등 한 구간은 22단어뿐이라 후보가 모자라면 학년 → 트랙으로 넓힌다. */
function mcOptions(w, want, seed) {
  var pool = allWords();
  var lv1 = pool.filter(function (x) { return x.i !== w.i && x.g === w.g && +x.mo === +w.mo && x.s === w.s; });
  var lv2 = pool.filter(function (x) { return x.i !== w.i && x.g === w.g && x.s === w.s; });
  var lv3 = pool.filter(function (x) { return x.i !== w.i && x.g === w.g; });
  var lv4 = pool.filter(function (x) { return x.i !== w.i; });

  var head = String(w.w).toLowerCase();
  var score = function (x) {
    var y = String(x.w).toLowerCase(), s = 0;
    if (y.slice(0, 3) === head.slice(0, 3)) s += 3;
    if (Math.abs(y.length - head.length) <= 1) s += 1;
    if (y.slice(-2) === head.slice(-2)) s += 1;
    return s;
  };
  var picked = [], seen = {};
  [lv1, lv2, lv3, lv4].forEach(function (list) {
    if (picked.length >= 3) return;
    list.slice().sort(function (a, b) { return score(b) - score(a); }).forEach(function (x) {
      if (picked.length >= 3) return;
      var key = want === "ko" ? x.k : x.w;
      if (seen[key] || key === (want === "ko" ? w.k : w.w)) return;
      seen[key] = 1; picked.push(x);
    });
  });
  var opts = picked.slice(0, 3).map(function (x) { return { k: want === "ko" ? x.k : x.w, ok: false }; });
  opts.push({ k: want === "ko" ? w.k : w.w, ok: true });
  return shuffle(opts, G.hash(w.i + "|" + (seed || 0)) % 100000 + 1);
}

/* ── 세션 (학습 · 집중 · 보스 · 미니배틀) ─────────────────────────── */
function newSession(mode, opts) {
  opts = opts || {};
  var q = mode === "cram" ? cramQueue()
        : mode === "boss" || mode === "mob" ? opts.queue
        : mode === "duel" ? (opts.only || []).filter(function (id) { return wordOf(id); })
        : mode === "exam" ? spread((opts.only || opts.set.w).filter(function (id) { return wordOf(id); }))
        : mode === "set" ? spread(opts.set.w.filter(function (id) {
            return wordOf(id) && !(opts.did && opts.did[id]);   // 이미 맞힌 건 빼고 이어서
          }))
        : buildQueue(mode);
  if (!q || !q.length) return null;
  var st = myStats();
  return {
    mode: mode, queue: q, i: 0, tail: [], done: 0, correct: 0, combo: 0, maxCombo: 0,
    // 이어서 하는 회독이면 앞서 맞힌 것을 hit 에 미리 채운다 — 회독 진행도가 이 개수다
    setId: opts.set ? opts.set.i : null, run: opts.run || 0, hit: opts.did || {},
    // 모의 시험 — bad 는 이번 판에 틀린 것, round 는 몇 번째 시도인지
    bad: {}, round: opts.round || 1, full: !opts.only,
    unit: opts.unit || null,         // 커리큘럼 구간 시험 — 세트에 안 묶인다
    aided: {},                       // 실마리를 띄워 준 문항 — 만점을 안 준다
    shape: null,                     // 지금 문항의 모양 — 답해도 안 바뀌게 고정한다
    shown: null, pick: null, t0: Date.now(), began: Date.now(), typed: "", missed: {},
    boss: opts.boss || null,
    // 조건을 못 채우고 들어간 구경 판인가. 기록·보상 판정에 쓴다.
    peek: !!opts.peek,
    B: opts.boss ? {
      hp: st.hp, hpMax: st.hp, bhp: opts.boss.hp, bhpMax: opts.boss.hp, atk: opts.boss.atk,
      combo: 0, hits: 0, equip: S.game.equip || [], endured: false, over: null, log: ""
    } : null,
    stats: st
  };
}
function curId() { return SESS && SESS.i < SESS.queue.length ? SESS.queue[SESS.i] : null; }
/** 세트 회독 진행을 갱신한다 — 그 회독에서 처음 맞힌 단어만 센다 */
function bumpSet() {
  var s = setOf(SESS.setId); if (!s || !SESS.run) return;
  s.r[SESS.run - 1] = Object.keys(SESS.hit).length;
  /* **어디까지 했는지 남긴다.** 안 남기면 끊고 나갔을 때 처음부터 다시다 —
     40단어 세트를 30개까지 하고 그만두면 그 30개를 또 풀어야 했고,
     버튼에는 「이어하기」라고 쓰여 있었다. 끊을 수 없다는 말이 여기서 나왔다.
     단어 번호만 적는다 — 40단어짜리가 40바이트다. */
  var rp = [SESS.run];
  for (var j = 0; j < s.w.length; j++) if (SESS.hit[s.w[j]]) rp.push(j);
  s.rp = rp;
}
/** 그 회독에서 이미 맞힌 단어들 `{id:1}` — 없으면 빈 객체. 개수는 Object.keys 로 센다 */
function runDone(s, run) {
  var out = {};
  if (!s || !s.rp || s.rp[0] !== run) return out;
  for (var j = 1; j < s.rp.length; j++) if (s.w[s.rp[j]]) out[s.w[s.rp[j]]] = 1;
  return out;
}

function sessAdvance() {
  SESS.i++;
  if (SESS.i >= SESS.queue.length && SESS.tail.length) {  // 세션 끝 재출제
    SESS.queue = SESS.queue.concat(SESS.tail); SESS.tail = [];
  }
  /* ── 10문항마다 쉬어 갈 자리 ──────────────────────────────────────
     복습이 쌓이면 한 세션이 길어진다. 정답률 85% · 하루 신규 20개로 재보니
     30일 116문항(15분) · 90일 181문항(23분) · 150일 244문항(31분)이었다.
     끝까지 안 가면 진 것 같아서 아이는 시작을 미룬다.

     순서는 건드리지 않는다 — 월이나 구간으로 자르면 오늘 복습해야 할 단어를
     건너뛰어 SRS 가 무너진다. **자르는 게 아니라 쉼표만 찍는다.**
     전투(보스·잡몹)와 모의 시험은 흐름이 끊기면 안 되니 뺀다.
     남은 게 얼마 없으면 굳이 세우지 않고 그냥 끝낸다.                      */
  if (REST_AT && SESS.done && SESS.done % REST_AT === 0 &&
      RESTABLE.indexOf(SESS.mode) >= 0 &&
      SESS.queue.length - SESS.i + SESS.tail.length >= REST_MIN) SESS.rest = 1;
  // 다음 문항으로 넘어가니 모양을 다시 정한다
  SESS.shape = null;
  SESS.shown = null; SESS.pick = null; SESS.typed = ""; SESS.t0 = Date.now();
}
/** 오답 교정 루프 — 3문항 뒤에 한 번, 세션 끝에 한 번 더 */
/** 학습 화면으로 보낸다.
 *  **이미 #/drill 에 있으면 hashchange 가 안 뜬다** — 회독 완료 화면에서
 *  「2회독 이어서」나 「모의 시험」을 눌러도 아무 일이 안 일어났다.
 *  주소가 같으면 직접 다시 그린다. */
function goDrill() {
  if (location.hash === "#/drill") { window.scrollTo(0, 0); route(); }
  else location.hash = "#/drill";
}

function scheduleRedo(id) {
  // 시험은 한 번에 쭉 본다. 틀린 것을 그 자리에서 다시 내면 점수가 실력이 아니게 된다.
  // 틀린 것은 시험이 끝난 뒤 「틀린 것만 다시」로 몰아서 잡는다.
  if (SESS.mode === "exam" || SESS.mode === "duel") return;
  var at = Math.min(SESS.queue.length, SESS.i + 4);
  SESS.queue.splice(at, 0, id);
  if (SESS.tail.indexOf(id) < 0) SESS.tail.push(id);
}

function answer(correct, kind) {
  var id = curId(), w = wordOf(id); if (!w) return;
  var t = (Date.now() - SESS.t0) / 1000;
  var fresh = !S.srs[id];
  var q = gradeBy(correct, t, kind);
  // **실마리를 보고 맞힌 것은 만점이 아니다.** 어근·예문을 띄워 준 문항에서
  // 빨리 맞혔다고 5점을 주면 간격이 실력보다 빨리 벌어져 다음에 무너진다.
  if (q === 5 && SESS.aided && SESS.aided[id]) q = 3;

  /* **이 답을 기록에 남길 것인가.**

     1학기말 보스는 조건 없이 열려 있어 중1 아이도 고3 보스를 구경할 수 있다.
     구경 판에서 찍은 답까지 남기면 네 군데가 한꺼번에 망가진다 —
       ① 못 외울 단어가 복습 큐에 박혀 밀린 복습 100개를 넘기고 진도가 멈춘다
       ② 죽고-다시-죽고를 반복해 XP 와 레벨을 딴다
       ③ daily[2]·daily[0] 이 늘어 「새 단어 20개」·「하루 200문항」이 공짜로 열린다
       ④ updBase 가 **찍어서 맞은 짧은 시간**으로 기준선을 좁혀, 나중에 진짜 공부에서
          제대로 맞힌 답까지 5점 대신 3점을 받는다 (복습 간격이 실력보다 느려진다)

     구경 판에서는 **이미 외우고 있던 단어만** 기록한다. 그건 진짜 실력이다.

     가르는 기준은 **판의 성격**이지 단어가 아니다. inScope 로 가르면 두 군데가 틀린다 —
       · 고3 단어는 중1 아이에게도 inScope 다 (시작점 "아래"만 거르므로)
       · **학원 단어(내 단어)는 g·mo 가 없어 언제나 inScope 가 아니다** —
         이걸로 가르면 정작 이 사이트의 주 용도인 학원 세트가 XP 도 기록도 못 받는다. */
  var mine = !SESS.peek || !!S.srs[id];
  if (correct && mine) updBase(kind, t);

  var mature = isMature(id);
  var wasMissed = !!SESS.missed[id];

  // 학원 세트 회독 중에는 SRS 를 건드리지 않는다.
  // 3회독이 끝나야 복습 목록으로 넘어간다 — 매일 80개가 바로 쌓이면 큐가 터진다.
  if (SESS.mode === "set") {
    if (correct && !SESS.hit[id]) { SESS.hit[id] = 1; bumpSet(); }
  } else if (SESS.mode === "exam" || SESS.mode === "duel") {
    // 모의 시험도 SRS 를 안 건드린다 — 시험은 재는 것이지 외우는 자리가 아니다.
    // 대신 맞고 틀린 것을 판 안에 남겨 「틀린 것만 다시」로 이어붙인다.
    if (correct) SESS.hit[id] = 1; else SESS.bad[id] = 1;
  } else if (mine) {
    review(id, q);
  }
  // 구경은 **오늘의 기록에도 안 남는다.** 남기면 두 군데가 어긋난다 —
  //   daily[2] 가 늘어 "새 단어 20개 배우기" 가 SRS 에 하나도 안 들어갔는데 ✓ 가 되고,
  //   daily[0] 이 늘어 도전 보스 「하루 200문항」을 찍기만으로 열 수 있게 된다.
  // (XP 는 아래에서 이미 0 으로 막아 두었다.)
  if (mine) logAnswer(correct, fresh);

  if (correct) {
    SESS.correct++; SESS.combo++;
    if (SESS.combo > SESS.maxCombo) SESS.maxCombo = SESS.combo;
    if (SESS.combo > (S.game.best.combo || 0)) S.game.best.combo = SESS.combo;
    sfx(q === 5 ? "ok" : "ok");
  } else {
    SESS.combo = 0; SESS.missed[id] = 1; scheduleRedo(id); sfx("no");
  }
  SESS.done++;

  // XP — 콤보 배수와 오늘의 이벤트가 곱해진다
  var base = q === 5 ? 10 : q === 3 ? 5 : 1;
  if (fresh) base += 3;
  var mult = G.comboMult(SESS.combo, S.game.equip);
  var ev = G.rollEvent(S, today());
  if (ev.k === "xp2") mult *= 2;
  if (ev.k === "gold" && G.isGolden(S, today(), id)) { mult *= 10; popXp("🌟 황금!"); }
  var gain = mine ? Math.round(base * mult) : 0;
  var ups = gain ? G.addXp(S, gain) : [];
  if (correct && gain) popXp("+" + gain);

  // 전투 — 문제 자체가 공격이다
  if (SESS.B) battleTurn(q, t, { mature: mature, fresh: fresh, missedHere: wasMissed });

  SESS.shown = { correct: correct, q: q, t: t };
  touch();
  if (ups.length) SESS.pendUps = (SESS.pendUps || []).concat(ups);
  live((correct ? "정답" : "오답") + ". " + w.w + ", " + w.k);
}

function battleTurn(q, t, o) {
  var B = SESS.B, st = SESS.stats;
  B.combo = SESS.combo;
  if (q >= 3) {
    var r = G.strike(st, B, { q: q, t: t, mature: o.mature, fresh: o.fresh, missedHere: o.missedHere });
    var total = r.dmg + r.extra;
    B.bhp = Math.max(0, B.bhp - total);
    B.hits++;
    B.lastDmg = total; B.lastCrit = r.crit;
    sfx(r.crit ? "crit" : "hit");
    var heal = G.onCombo(B);
    if (heal) B.hp = Math.min(B.hpMax, B.hp + heal);
  } else {
    var c = G.counter(st, B);
    B.hp -= c.dmg;
    if (c.back) B.bhp = Math.max(0, B.bhp - c.back);
    B.lastDmg = -c.dmg; B.lastCrit = false;
    sfx("hurt");
    if (B.hp <= 0 && G.endure(B)) B.hp = 1;
  }
  if (B.bhp <= 0) B.over = "win";
  else if (B.hp <= 0) B.over = "lose";
}

function finishBattle() {
  // 화면이 다시 그려지면서 종료 타이머가 두 번 걸릴 수 있다. 두 번째는 그냥 나간다.
  if (!SESS || !SESS.B || !SESS.B.over) return;
  var B = SESS.B, boss = SESS.boss;
  if (B.over === "win") {
    sfx("win");
    var gotChar = false, gotSkill = false, xpGot = 80, held = false;
    if (SESS.mode === "boss") {
      var k = boss.key;
      /* S.game.boss[k] = **[이긴 횟수, 도전 횟수]**.
         예전에는 [클리어여부, 도전횟수] 였고 XP 를 rec[1](도전 횟수)로 깎았다 —
         **지면 그 값이 올라가므로 제일 고생한 아이가 제일 적게 받았다.**
         해금 조건(정답률 70%)에서 승률이 4.0% 라 평균 24번을 지고 한 번 이기는데,
         그 첫 승리가 20 XP 였다. 정확히 거꾸로였다.
         (cleared: !!rec[0] 은 0/1 이 횟수로 바뀌어도 그대로 맞아
          기존 저장 데이터에 마이그레이션이 필요 없다.) */
      var rec = S.game.boss[k] || [0, 0];
      xpGot = G.bossXp(rec[0]);                 // **이긴 횟수**로만 깎는다
      S.game.boss[k] = [rec[0] + 1, rec[1] + 1];
      G.addXp(S, xpGot);                        // 이긴 것은 사실이니 XP 는 준다

      /* **「처음 이겼나」가 아니라 「아직 안 가졌나」로 묻는다.**
         rec[0] 을 0/1 플래그에서 이긴 횟수로 바꾸면서 **보류된 승리도 이 값을 올리게 됐다.**
         그러면 `!rec[0]` 이 두 번째 승리에서 false 라 —
           1회차 조건 미달로 이김 → 보류. rec = [1, 1]
           2회차 조건 채우고 이김 → first = false → **동료를 영영 못 받는다**
         조건을 채우기 전에 이기는 것이 정상 경로라(연속 3일뿐인 아이가 8종 중 7종을 이긴다)
         예외가 아니라 거의 모든 아이에게 일어난다.
         grantChar·grantSkill 은 이미 멱등이라 여러 번 불러도 안전하다. */
      var canGet = !owned(boss.charId);
      // 습관 조건(연속일·도감·하루 문항)은 전투로 대신할 수 없다 — 이겨도 보류한다
      if (canGet && !boss.hold) { gotChar = grantChar(boss.charId); gotSkill = grantSkill(boss.reward); }
      else if (canGet && boss.hold) held = true;
      if (SESS.done < (S.game.best.clear || 999)) S.game.best.clear = SESS.done;
    } else {
      G.addXp(S, 80);
      var ev = G.rollEvent(S, today());
      if (ev.k === "heal" && (S.game.freeze || 0) < 2) S.game.freeze++;
    }
    touch();
    // 세션을 먼저 닫고 저장한다. 안 그러면 축하 화면을 닫아도 끝난 전투 화면에
    // 갇히고, 방금 얻은 동료가 2분 안전망에만 매달린다.
    // celebrateChar 는 charId 만 쓰므로 SESS 를 비운 뒤에 불러도 안전하다.
    if (gotChar) { SESS = null; flush(); celebrateChar(boss.charId); return; }
    /* 이겼는데 동료를 못 받은 경우 — 왜인지 말해줘야 한다.
       연속일·도감처럼 **전투로 대신할 수 없는 조건**이라 이긴 것만으로는 안 된다.
       실측 — 연속 3일뿐인 아이(Lv6·정답률 90%)가 스타터 8종 중 7종을 이긴다. */
    if (held) {
      var hb = bossList().filter(function (x) { return x.key === boss.key; })[0];
      fullscreen('<div><div class="big">이겼어요!</div><div class="sub">' +
        '실력은 충분해요. 다만 <b>' + esc(hb ? bossNeed(hb) : "조건") + '</b> 을 채워야 ' +
        '동료가 됩니다.<br>조건을 채우면 그때 다시 와서 데려가세요.' +
        '<br><br>XP +' + xpGot + '</div></div>');
      return;
    }
    fullscreen('<div><div class="big">승리!</div><div class="sub">' +
      "XP +" + xpGot +
      (gotSkill ? '<br>기술 「' + esc((skillOf(boss.reward) || {}).name || "") + '」 획득' : "") +
      '</div></div>');
  } else {
    sfx("lose");
    // 구경 판의 패배는 안 센다 — 세면 아직 조건도 안 채운 아이에게 약화가 공짜로 열린다
    if (SESS.mode === "boss" && !SESS.peek) {
      var r2 = S.game.boss[boss.key] || [0, 0];
      S.game.boss[boss.key] = [r2[0], r2[1] + 1];
      touch();
    }
    fullscreen('<div><div class="big">아깝다!</div>' +
      '<div class="sub">체력이 다 떨어졌어요.<br>다시 도전할 수 있고, <b>잃는 건 없습니다.</b></div></div>');
  }
  SESS = null; flush();
}

/* ── 학습 화면 ───────────────────────────────────────────────────── */
function viewDrill() {
  if (!SESS) return viewDrillStart();
  // 종료 예약은 한 번만 — rerender 가 여러 번 돌아도 타이머가 겹치지 않게 한다
  if (SESS.B && SESS.B.over && !SESS.ending) {
    SESS.ending = 1;
    setTimeout(function () { finishBattle(); route(); }, 400);
  }
  var id = SESS.over ? null : curId();
  if (!id) return viewDrillEnd();          // 진짜로 끝났으면 결산 화면이 먼저다
  if (SESS.rest) return viewRest();
  var w = wordOf(id); if (!w) { sessAdvance(); return viewDrill(); }

  /* **문항의 모양은 처음 그릴 때 정해서 고정한다.**

     답하면 review() 가 b 를, answer() 가 SESS.done 을 올린다. 그런데 모양을 고르는
     세 군데가 전부 그 값을 보고 있었다 —
       ① stageFor(id) 가 b 를 본다 → b 2→3 이면 4지선다가 **타이핑으로 바뀐다**
       ② 3단계 안에서 b % 2 로 4지↔타이핑을 고른다 → 답하면 뒤집힌다
       ③ 보스·미니배틀은 hash(id + SESS.done) % 2 로 방향을 고른다 →
          **답한 순간 방향이 뒤집혀 선택지가 통째로 다른 단어들로 바뀐다.**
          SESS.pick 은 옛 인덱스라, 맞게 골랐는데 엉뚱한 칸이 빨갛게 된다.

     qMC 의 시드를 SESS.i 로 고정한 것만으로는 부족했다 — **시드 위쪽이 흔들렸다.**
     여기서 한 번 정해 두면 이 종류의 버그가 통째로 사라진다.                      */
  if (!SESS.shape || SESS.shape.i !== SESS.i) {
    var st0 = SESS.mode === "exam" || SESS.mode === "duel" ? 6   // 뜻만 보고 철자, 힌트 없음
            : SESS.mode === "boss" || SESS.mode === "mob" ? 0
            : SESS.mode === "set" ? SESS.run          // 1 훑어보기 · 2 골라내기 · 3 직접 쓰기
            : stageFor(id);
    if (st0 === 2 && !w.k) st0 = 1;                    // 뜻이 없으면 4지선다를 못 만든다
    SESS.shape = {
      i: SESS.i, stage: st0,
      dir: G.hash(id + SESS.done) % 2 ? "ko" : "en",   // 보스 문항의 방향
      // 3단계는 4지선다와 타이핑을 번갈아 낸다.
      // 세트 3회독은 아직 SRS 에 없고(S.srs[id] 가 undefined), 학원 단어는
      // **쓰는 연습**이 시험과 직결되므로 세트에서는 항상 타이핑이다.
      mc3: !!(SESS.mode !== "set" && S.srs[id] && S.srs[id][0] % 2 === 1)
    };
  }
  var stage = SESS.shape.stage;
  var head = SESS.B ? bossHead() : drillHead(w, stage);
  var body = stage === 6 ? qType(w, "exam")
           : stage === 1 ? qFlash(w)
           : stage === 2 ? qMC(w, "ko")
           : stage === 3 ? (SESS.shape.mc3 ? qMC(w, "en") : qType(w, "hint"))
           : stage === 4 ? qType(w, "cloze")
           : stage === 5 ? qType(w, "listen")
           : qMC(w, SESS.shape.dir);
  return head + body + (SESS.B ? bossFoot() : "");
}
function drillHead(w, stage) {
  var g = gradeOf(w.g);
  var tot = SESS.queue.length;
  var where = SESS.mode === "set"
    ? (function () { var s = setOf(SESS.setId); return (s ? s.n : "세트") + " · " + SESS.run + "회독"; })()
    : (g ? g.short + " " + unitShort(w.g, w.mo) : "내 단어");
  return '<div class="qbar"><span>' + esc(where) + '</span>' +
    '<span class="stg">' + (SESS.mode === "set" ? RUNS[SESS.run - 1].name : STG[stage]) + '</span><span class="sp"></span>' +
    '<span class="mono">' + Math.min(SESS.i + 1, tot) + ' / ' + tot + '</span>' +
    '<button class="spk" id="star" title="다시 볼 것">' + (S.star[w.i] ? "★" : "☆") + '</button></div>' +
    '<div class="bar"><i style="width:' + pct(SESS.i, tot) + '%"></i></div>';
}
function exHtml(w, blank) {
  if (!w.e) return "";
  var en = esc(w.e);
  if (blank) en = en.replace(new RegExp("\\b" + w.w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\w*", "i"), "____");
  else en = en.replace(new RegExp("(\\b" + w.w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\w*)", "i"), "<b>$1</b>");
  return '<div class="qex"><div class="en">' + en +
    ' <button class="spk" data-sayex="1" title="예문 듣기">🔊</button></div>' +
    '<div class="ko">' + esc(w.ek || "") + '</div>' +
    (w.f && w.f.length ? '<div class="fam">↳ ' + w.f.map(esc).join(" · ") + '</div>' : "") + '</div>';
}

/* ══════════════════════════════════════════════════════════════════
   어근 — 모으는 것이 아니라 **자라는 것**

   같은 뿌리의 단어를 여럿 외우면 그 어근이 자란다. 자란 어근은 그 뒤로 만나는
   **새 단어에 실마리를 붙여준다** — spect 를 알면 inspect 를 처음 봐도 반쯤 읽힌다.
   수능은 결국 처음 보는 단어를 쪼개 읽는 시험이라 여기가 가장 큰 지렛대다.

   **출제는 건드리지 않는다.** 형태·의미가 비슷한 단어를 처음 배울 때 묶어 내면
   서로 간섭해서 오히려 느려진다. 어근은 답한 뒤와 실마리로만 쓴다.

     Lv.0 아직  ·  Lv.1 만남(1개 이상)
     Lv.2 익히는 중(40% 를 떠올릴 수 있다)   ← 여기부터 새 단어에 실마리가 붙는다
     Lv.3 익힘(70%)                          ← 도감에 기록되고 XP 를 준다
     Lv.4 통달(70% 완전히 외움)
   ══════════════════════════════════════════════════════════════════ */
var ROOT_XP = 150;

/* roots.json 은 라틴 어근 43개를 골라 담은 것이라, 단어 데이터의 `r` 값 중
   **516종이 거기 없다.** 그 단어들은 어근이 영영 Lv.0 이라 실마리를 못 받았다 —
   973개 중 695개가 그랬다.

   그중 **단어가 3개 이상인 41종(127단어)** 은 묶을 값어치가 있다. 뜻(`rk`)도 다 있다.
   자료를 안 고치고 여기서 만들어 붙인다.
   1~2개짜리 382종은 그냥 둔다 — 하나뿐인 어근은 옮겨 쓸 데가 없어 묶어도 의미가 없다. */
var LOOSE_MIN = 3;
function buildLooseRoots() {
  if (!RT) RT = { v: 0, groups: [], affixes: [] };
  if (!RT.groups) RT.groups = [];
  var by = {};
  allWords().forEach(function (w) {
    if (w.r && !STEM[w.r]) (by[w.r] = by[w.r] || []).push(w);
  });
  Object.keys(by).forEach(function (r) {
    var ws = by[r];
    if (ws.length < LOOSE_MIN) return;
    var kr = "";
    for (var i = 0; i < ws.length; i++) if (ws[i].rk) { kr = ws[i].rk; break; }
    if (!kr) return;                       // 뜻이 없으면 실마리로 쓸 수가 없다
    var g = { id: r, stems: [r], kr: kr, n: ws.length, loose: 1 };
    RT.groups.push(g);
    STEM[r] = g;
  });
}

/** 어근 레벨표를 다시 만든다. 로드 직후와 학습이 끝날 때만 부른다. */
function rebuildRootLv() {
  ROOTLV = {};
  if (!RT || !RT.groups) return;
  RT.groups.forEach(function (g) {
    var n = 0, k = 0, m = 0;
    (g.stems || []).forEach(function (st) {
      (ROOTS[st] || []).forEach(function (id) {
        n++;
        var sr = S.srs[id];
        if (!sr) return;
        if (sr[0] >= 3) k++;                 // 떠올릴 수 있다
        if (isMature(id)) m++;
      });
    });
    var lv = 0;
    if (k + m > 0 || (g.stems || []).some(function (st) {
      return (ROOTS[st] || []).some(function (id) { return !!S.srs[id]; });
    })) lv = 1;
    if (n && k / n >= 0.4) lv = 2;
    if (n && k / n >= 0.7) lv = 3;
    if (n && m / n >= 0.7) lv = 4;
    ROOTLV[g.id] = { n: n, k: k, m: m, lv: lv };
  });
}

/** 이 단어가 속한 어근 그룹의 레벨 */
function rootLvOf(w) {
  if (!w || !w.r) return 0;
  var g = STEM[w.r];
  if (!g) return 0;
  var r = ROOTLV[g.id];
  return r ? r.lv : 0;
}

/** 새로 Lv.3 에 오른 어근을 기록하고 XP 를 준다. 학습이 끝날 때 한 번 부른다. */
function harvestRoots() {
  if (!RT || !RT.groups) return [];
  S.game.roots = S.game.roots || {};
  var got = [];
  RT.groups.forEach(function (g) {
    var r = ROOTLV[g.id];
    if (!r || r.lv < 3 || S.game.roots[g.id]) return;
    S.game.roots[g.id] = today();
    got.push(g);
  });
  if (got.length) { G.addXp(S, ROOT_XP * got.length); touch(); }
  return got;
}

/** 그 어근을 알려준 동료 */
function rootOwner(gid) {
  if (!CH) return null;
  return CH.chars.filter(function (c) {
    return (c.roots || []).indexOf(gid) >= 0;
  })[0] || null;
}
function affixOwner(aid) {
  if (!CH) return null;
  return CH.chars.filter(function (c) { return c.affix === aid; })[0] || null;
}

/** 같은 뿌리의 단어들. pos/pon 처럼 어간이 갈린 것도 한 뿌리로 묶는다. */
function rootSibs(w) {
  var g = STEM[w.r], ids = [];
  var stems = g ? g.stems : [w.r];
  stems.forEach(function (st) { ids = ids.concat(ROOTS[st] || []); });
  return ids.filter(function (i) { return i !== w.i; })
    .map(function (i) { return (wordOf(i) || {}).w; }).filter(Boolean);
}
/* ── 접사 품사 신호 ──────────────────────────────────────────────────
   `-tion` 으로 끝나면 명사다. 처음 보는 단어를 만났을 때 품사만 알아도
   문장에서 자리를 잡을 수 있다 — 수능 지문에서 이게 크다.

   **아무 접사나 쓰면 안 된다.** roots.json 의 sig 가 셋을 가른다 —
     spell  철자만 봐도 된다 (-tion 99%)
     stem   어간이 단어 목록에 있을 때만 (-ment 100%)
     off    쓰지 마라 (-ive 89% · -ly 78%)
   `-ly` 를 부사라고 가르치면 daily·family·apply 에서 틀리게 배운다.
   **틀린 신호는 없는 신호보다 나쁘다.**

   sigRule(구절 제외 · 어간 3자 이상)을 반드시 같이 지킨다. 안 지키면
   -ize 가 prize·size 를 물어 100% 가 89% 로 떨어진다.

   `pos`(화면용 "명사")와 `posCode`(w.s 와 비교할 "n")는 다른 것이다. */
function affixOf(w) {
  if (!RT || !RT.affixes || !w || !w.w) return null;
  var lw = String(w.w).toLowerCase();
  var sr = RT.sigRule || { minStem: 3, skipPhrase: 1 };
  if (sr.skipPhrase && lw.indexOf(" ") >= 0) return null;
  for (var i = 0; i < RT.affixes.length; i++) {
    var a = RT.affixes[i];
    if (a.type !== "suf" || !a.sig || a.sig === "off" || !a.pos) continue;
    if (lw.length <= a.id.length || lw.slice(-a.id.length) !== a.id) continue;
    var base = lw.slice(0, -a.id.length);
    if (base.length < (sr.minStem || 0)) continue;
    if (a.sig === "stem" && !(WSET[base] || WSET[base + "e"] || WSET[base.replace(/i$/, "y")])) continue;
    /* **아는 단어에 대해서는 틀릴 이유가 없다.**
       -tion 은 122개 중 121개가 명사다. 나머지 하나가 mention(동사)인데,
       바로 위에 "v. 언급하다" 를 띄워 놓고 "이렇게 끝나면 명사" 라고 하면
       아이가 보는 것은 규칙이 아니라 모순이다.
       신호의 값어치는 **처음 보는 단어**로 옮겨 가는 데 있다. 우리 목록 안에서는
       진짜 품사를 알고 있으니 어긋나는 단어에서는 그냥 입을 다문다. */
    if (w.s && a.posCode && w.s !== a.posCode) continue;
    return a;
  }
  return null;
}
function affixHtml(w) {
  var a = affixOf(w);
  if (!a) return "";
  return '<div class="qroot">-' + esc(a.id) + ' <span class="dim">' + esc(a.kr) + '</span> — ' +
    '이렇게 끝나면 <b>' + esc(a.pos) + '</b>예요' +
    (a.ex && a.ex.length ? ' <span class="dim">(' + a.ex.slice(0, 3).map(esc).join(", ") + ')</span>' : "") +
    '</div>';
}
function rootHtml(w) {
  // 어근이 없어도 접사는 있을 수 있다 — 151개가 여기서 설명을 아예 못 받고 있었다
  var af = affixHtml(w);
  if (!w.r) return af;
  var g = STEM[w.r];
  var sibs = rootSibs(w).slice(0, 6);
  return '<div class="qroot">어근 <b>' + esc(g ? g.stems.join(" · ") : w.r) + '</b> — ' +
    esc((g && g.kr) || w.rk || "") +
    (g && g.latin ? ' <span class="dim">(' + esc(g.latin) + ')</span>' : "") +
    (sibs.length ? '<br><span class="dim">같은 뿌리: ' + sibs.map(esc).join(", ") + '</span>' : "") + '</div>' + af;
}
function k2Html(w) { return w.k2 && w.k2.length ? ' <span class="dim">(' + w.k2.map(esc).join(", ") + ')</span>' : ""; }

/* 여러 번 틀린 단어에는 **문제를 낼 때부터** 실마리를 준다.
   8번 틀린 단어를 9번째도 똑같이 물어보는 것은 아이를 괴롭히는 것일 뿐이다.
   답이 새면 안 되므로 예문에서 그 단어 자리는 빈칸으로 가린다. */
/* **답이 영어 철자일 때는 어간을 가린다.**
   한→영 4지선다·타이핑에서 어간(spect)을 그대로 보여주면 그 글자가 든 보기를
   고르면 끝이다 — 실측으로 어근 단어 973개 중 **826개(85%)가 그냥 찍힌다.**
   (어간이 표제어 안에 그대로 들어 있는 단어가 89% 다.)
   가려도 **뜻은 남는다** — "놓다" 를 알면 떠올리는 데 도움이 되고 철자는 안 샌다.
   hide = 답이 영어 철자인 문항인가 */
function leechAid(w, hide) {
  var lv = leechLv(w.i);
  var rl = rootLvOf(w);
  // **자란 어근은 새 단어에도 실마리를 붙인다.** spect 를 알면 inspect 가 반쯤 읽힌다.
  // 이게 이 사이트가 3,560단어 밖의 단어를 읽게 만드는 유일한 길이다.
  if (!lv && rl < 2) return "";
  var g = w.r ? STEM[w.r] : null;
  var meaning = (g && g.kr) || w.rk || "";
  var hasEx = lv >= 2 && !!w.e;
  // 줄 것이 아무것도 안 남으면 띄우지 않는다
  if (!w.r && !hasEx) return "";
  if (hide && !meaning && !hasEx) return "";

  if (SESS) { SESS.aided = SESS.aided || {}; SESS.aided[w.i] = 1; }
  var out = '<div class="note" style="margin:8px 0 0;padding:8px 10px;font-size:.82rem">' +
    (lv ? '<b>여러 번 놓친 단어예요.</b> 실마리를 같이 볼게요.'
        : '<b>아는 어근이 들어 있어요.</b> 쪼개서 읽어보세요.');
  if (w.r) {
    out += hide
      ? '<br>어근 뜻 <b>' + esc(meaning) + '</b> <span class="dim">(철자는 가렸어요)</span>'
      : '<br>어근 <b>' + esc(g ? g.stems.join(" · ") : w.r) + '</b> — ' + esc(meaning);
  }
  if (hasEx) {
    var re = new RegExp("\\b" + w.w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\w*", "i");
    out += '<br>' + esc(w.e).replace(re, "____");
  }
  return out + '</div>';
}

function qFlash(w) {
  if (!SESS.shown) {
    return '<div class="qcard"><div class="qw">' + esc(w.w) +
      ' <button class="spk" data-say="1">🔊</button></div>' +
      '<div class="qipa">' + esc(w.p || "") + '</div></div>' +
      '<div class="row" style="margin-top:14px"><button class="f1" id="flip">뜻 보기</button></div>' +
      '<div class="note">처음 만나는 단어예요. 편하게 보고 넘어가세요.</div>';
  }
  return '<div class="qcard"><div class="qw">' + esc(w.w) + ' <button class="spk" data-say="1">🔊</button></div>' +
    '<div class="qipa">' + esc(w.p || "") + '</div>' +
    '<div style="margin-top:12px"><span class="qpos">' + esc(w.s || "") + '.</span> ' +
    '<span class="qk">' + esc(w.k) + '</span>' + k2Html(w) + '</div>' +
    exHtml(w) + rootHtml(w) + '</div>' +
    '<div class="opts" style="grid-template-columns:1fr 1fr 1fr">' +
    '<button class="opt" data-g="0">모르겠어</button>' +
    '<button class="opt" data-g="3">애매해</button>' +
    '<button class="opt" data-g="5">알겠어</button></div>';
}
function qMC(w, want) {
  /* 시드는 **문항 위치(SESS.i)** 다. SESS.done 을 쓰면 답하는 순간 done 이 늘어
     재렌더에서 배치가 뒤바뀐다 — SESS.pick 은 옛 배치의 인덱스이므로
     **정답을 맞게 골라도 엉뚱한 단어가 빨갛게** 표시된다.
     SESS.i 는 sessAdvance() 에서만 늘고 그때 shown·pick 도 같이 비워지므로,
     한 문항이 끝날 때까지 배치가 고정된다. 오답 복습으로 다시 나오면
     SESS.i 가 달라 배치도 달라져서 위치를 외워 찍는 것도 막힌다. */
  var opts = mcOptions(w, want === "ko" ? "ko" : "en", SESS.i);
  SESS.opts = opts;
  var sh = SESS.shown;
  var prompt = want === "ko"
    ? '<div class="qw">' + esc(w.w) + (sh ? ' <button class="spk" data-say="1">🔊</button>' : "") + '</div>' +
      '<div class="qipa">' + esc(w.p || "") + '</div>'
    : '<div class="qk">' + esc(w.k) + '</div><div class="qpos">' + esc(w.s || "") + '.</div>';
  var gone = SESS.hintUsed || {};
  /* 예문·어근은 **보기 아래**에 붙인다.
     카드 안에 넣으면 답하는 순간 카드가 100~160px 길어져 보기 버튼이 통째로 내려간다.
     방금 누른 자리 바로 아래에 다음 버튼이 와서 오작동하기 쉽다.
     아래로 내리면 버튼이 제자리에 있고, 읽는 순서도
     질문 → 보기 → 정답! → 예문·어근 → 다음 이 되어 자연스럽다. */
  return '<div class="qcard' + (sh ? (sh.correct ? " ok" : " no") : "") + '">' + prompt +
    (sh ? "" : leechAid(w, want !== "ko")) + '</div>' +
    '<div class="opts">' + opts.map(function (o, i) {
      var cls = "opt";
      if (sh) { if (o.ok) cls += " right"; else if (SESS.pick === i) cls += " wrong"; }
      if (gone[i] && !sh) cls += " gone";
      return '<button class="' + cls + '" data-o="' + i + '"' + (sh || gone[i] ? " disabled" : "") + '>' +
        '<span class="no">' + (i + 1) + '</span>' + esc(o.k) + '</button>';
    }).join("") + '</div>' + verdict() + nextBtn() +
    // 예문·어근은 **「다음」 아래**에 둔다. 위에 두면 157px 만큼 버튼이 내려가
    // iPhone SE(667px) 에서 스크롤을 해야 다음으로 갈 수 있다 (실측 64px 초과).
    // 맞힌 아이는 바로 넘어가고, 더 보고 싶은 아이만 내려 본다.
    (sh ? exHtml(w) + rootHtml(w) : "");
}
function qType(w, kind) {
  var sh = SESS.shown;
  var head;
  if (kind === "listen") {
    /* 아이폰은 **사용자 탭 안에서만** 소리가 난다 — 자동 재생이 막힌다.
       그래서 이 버튼을 작게 두면 안 되고, 눌러야 들린다는 것도 알려줘야 한다. */
    head = '<div class="qw">🔊</div><div class="qipa">소리를 듣고 철자를 쓰세요</div>' +
      '<div class="row" style="margin-top:10px"><button class="f1" data-say="1">🔊 소리 듣기</button></div>' +
      (ttsBad === 2
        ? '<div class="note" style="color:var(--warn);margin-top:8px">이 기기에서는 소리가 안 나요. ' +
          '설정에서 <b>발음</b>을 확인해 보세요.</div>'
        : '<div class="dim" style="font-size:.76rem;text-align:center;margin-top:6px">' +
          '소리가 안 나면 버튼을 눌러주세요</div>');
  } else if (kind === "cloze") {
    head = '<div class="qk" style="font-size:1.15rem;line-height:1.5">' +
      esc(w.e || "").replace(new RegExp("\\b" + w.w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\w*", "i"), "______") +
      '</div><div class="qipa">' + esc(w.ek || "") + '</div>';
  } else {
    head = '<div class="qk">' + esc(w.k) + '</div><div class="qpos">' + esc(w.s || "") + '.</div>';
  }
  // 시험 모드는 **힌트가 없다.** 학원 시험지에 첫 글자가 적혀 있지 않기 때문이다.
  // 연습(3회독)에서만 첫 글자를 준다 — 모바일 타이핑 부담을 줄이려는 것이다.
  var hint = kind === "exam" || SESS.mode === "duel"
    ? w.w.replace(/[A-Za-z]/g, "_ ").replace(/\s+$/, "")
    : w.w[0] + " " + w.w.slice(1).replace(/./g, "_ ").trim();
  return '<div class="qcard' + (sh ? (sh.correct ? " ok" : " no") : "") + '">' + head +
    (sh ? '<div style="margin-top:12px"><span class="qw" style="font-size:1.6rem">' + esc(w.w) + '</span>' +
      ' <button class="spk" data-say="1">🔊</button></div>'
      : '<div class="hint">' + esc(hint) + '</div>' + leechAid(w, true)) + '</div>' +
    (sh ? "" : '<div class="typerow"><input type="text" id="ti" class="f1" autocomplete="off" ' +
      'autocorrect="off" autocapitalize="off" spellcheck="false" placeholder="영어로 쓰기">' +
      '<button id="tok2">확인</button></div>') +
    verdict() + nextBtn() + (sh ? exHtml(w) + rootHtml(w) : "");
}
function verdict() {
  var sh = SESS.shown; if (!sh) return "";
  return '<div class="verd ' + (sh.correct ? "ok" : "no") + '"><span class="sym">' +
    (sh.correct ? "○" : "×") + '</span>' +
    (sh.correct ? (sh.q === 5 ? "정답!" : "정답 (조금 느렸어요)") : "다시 만나요") +
    ' <span class="dim mono" style="font-weight:600">' + sh.t.toFixed(1) + '초</span></div>';
}
function nextBtn() {
  if (!SESS.shown) return "";
  return '<div class="row" style="margin-top:10px"><button class="f1" id="next">다음</button></div>';
}
function bossHead() {
  var B = SESS.B, b = SESS.boss, c = charOf(b.charId);
  return '<div class="bhead' + (B.lastDmg > 0 ? " hit" : "") + '">' +
    '<div class="bn">' + esc(b.label) +
    (b.weak ? ' · <span style="color:var(--ok)">' + esc(b.weak) + '</span>' : "") +
    '</div><div class="bt">' + esc(b.name) + '</div>' +
    '<div class="bart">' + art(c, 2, "dark") + '</div>' +
    (B.lastDmg > 0 ? '<div class="dmg' + (B.lastCrit ? " crit" : "") + '">-' + B.lastDmg + '</div>' : "") +
    '<div class="bar hp big"><i style="width:' + pct(B.bhp, B.bhpMax) + '%"></i></div>' +
    '<div class="hpnum mono">' + B.bhp + ' / ' + B.bhpMax + '</div></div>';
}
function bossFoot() {
  var B = SESS.B, st = SESS.stats, p = partner();
  return '<div class="bfoot"><div class="r1">' +
    '<span>' + esc(p ? stageName(p, st.lv) : "") + ' Lv.' + st.lv + '</span>' +
    '<span class="sp"></span><span class="mono" style="color:var(--hp)">HP ' + Math.max(0, B.hp) + '/' + B.hpMax + '</span></div>' +
    '<div class="bar hp"><i style="width:' + pct(Math.max(0, B.hp), B.hpMax) + '%"></i></div>' +
    '<div class="r1" style="font-size:.78rem;color:var(--tx2)">' +
    '<span>⚔ ' + st.atk + '</span><span>⛨ ' + st.def + '</span>' +
    '<span class="combo">콤보 ×' + G.comboMult(SESS.combo, S.game.equip).toFixed(1) + '</span></div>' +
    ((S.game.equip || []).length ? '<div class="sk">' + S.game.equip.map(function (s) {
      var k = skillOf(s); return k ? '<span>「' + esc(k.name) + '」</span>' : "";
    }).join("") + '</div>' : "") + '</div>';
}

function viewDrillStart() {
  var c = todayCounts();
  if (!hasWork(c)) {
    return '<div class="card"><div class="empty">오늘 할 학습을 다 끝냈어요! 🎉<br>' +
      '<span class="dim">보스에 도전하거나 오늘 외울 단어를 넣어보세요.</span></div>' +
      '<div class="row"><a class="chip" href="#/boss">보스 보러 가기</a>' +
      '<a class="chip" href="#/my">오늘 외울 단어 넣기</a></div></div>';
  }
  return '<div class="card"><h2>오늘의 학습</h2>' +
    '<div class="row"><button class="f1" id="go">' + startLabel(c) + '</button></div>' +
    '<div class="row" style="margin-top:8px"><button class="ghost f1" id="goLight">오늘 가볍게 (10문항)</button></div>' +
    (c.backlog ? '<div class="note">밀린 복습이 <b>' + c.backlog + '개</b> 있어요. 오늘 것부터 차근차근 하면 됩니다.' +
      (c.blocked ? ' 밀린 게 많아서 <b>새 단어는 잠시 멈췄어요.</b>' : "") + '</div>' : "") + '</div>';
}
/* ── 10문항 쉼표 ────────────────────────────────────────────────────
   "여기서 그만해도 된다" 를 눈에 보이게 하는 것이 전부다.
   그만두는 쪽을 벌하지 않는다 — 여기까지 한 건 이미 저장돼 있고,
   복습은 내일 그대로 이어진다(답한 단어는 due 가 미뤄져 큐에서 빠진다).
   세트 회독도 이제 맞힌 자리부터 이어진다.                              */
function viewRest() {
  var left = SESS.queue.length - SESS.i + SESS.tail.length;
  var acc = SESS.done ? pct(SESS.correct, SESS.done) : 0;
  var setLine = "";
  if (SESS.mode === "set") {
    var s = setOf(SESS.setId);
    if (s) setLine = '<div class="note" style="margin-top:10px">' + esc(s.n) + ' · ' + SESS.run +
      '회독 <b>' + Object.keys(SESS.hit).length + '/' + s.w.length + '</b> — ' +
      '그만둬도 <b>여기부터 이어서</b> 할 수 있어요.</div>';
  }
  // .stats 는 3열이다 — 4개를 넣으면 마지막 하나가 혼자 떨어진다
  return '<div class="card"><h2>' + SESS.done + '문항 했어요 👏</h2>' +
    '<div class="stats"><div class="stat"><div class="k">푼 문항</div><div class="v mono">' + SESS.done + '</div></div>' +
    '<div class="stat"><div class="k">정답률</div><div class="v mono">' + acc + '%</div></div>' +
    '<div class="stat"><div class="k">남은 문항</div><div class="v mono">' + left + '</div></div></div>' +
    setLine +
    '<div class="row" style="margin-top:12px"><button class="f1" id="goOn">계속하기 (' + Math.min(REST_AT, left) + '문항 더)</button></div>' +
    '<div class="row" style="margin-top:8px"><button class="ghost f1" id="stopHere">오늘은 여기까지</button></div>' +
    '<div class="dim" style="font-size:.76rem;margin-top:9px">여기까지 한 건 저장됐어요. 남은 ' + left +
    '개는 다음에 이어서 나와요.</div></div>';
}
/* ── 구간 시험 결과 ─────────────────────────────────────────────────
   세트 모의 시험과 같은 화면이지만 **세트가 없다.** 예전에는 여기서
   setOf(null) 이 없어 `#/my` 로 튕겼다 — 그래서 이 기능을 못 만들었다.

   XP 는 첫 통과에만 크게 준다. 재응시로 무한히 벌 수 있으면 이게
   제일 싼 XP 벌이가 되어 정작 복습을 안 한다.                          */
/* 묶음 하나가 끝났다. **구간이 아니라 묶음을 통과시킨다.**
   XP 는 묶음마다 조금, 구간을 다 채웠을 때 크게 준다 —
   묶음마다 크게 주면 12문항이 제일 싼 XP 벌이가 되어 복습을 안 한다. */
function viewUnitEnd(u, right, asked, bad, score, wasFull, round) {
  var rec = (S.game.unit = S.game.unit || {});
  var ch = unitChunks(u.ids, u.key);
  var mask = unitMask(rec[u.key], ch.length);
  var was = mask.charAt(u.at) === "1";
  var passed = score >= UNIT_PASS;
  var xp = 15;
  var allDone = false;
  // 「틀린 것만 다시」 점수로는 통과를 안 준다 — 그건 구간 점수가 아니다
  if (wasFull && passed && !was) {
    mask = mask.slice(0, u.at) + "1" + mask.slice(u.at + 1);
    rec[u.key] = [mask, ch.length, today()];
    xp = 20;
    if (mask.indexOf("0") < 0) { xp += 200; allDone = true; }   // 구간을 다 채웠다
  } else if (wasFull && passed) {
    xp = 5;                                                     // 이미 통과한 묶음 재응시
  }
  var doneN = mask.split("1").length - 1;
  var ups = G.addXp(S, xp);
  touch(); flush();
  // 결과 화면을 먼저 보여주고 레벨업 연출을 얹는다 — 지금은 렌더 중이라 바로 못 띄운다
  if (ups.length) setTimeout(function () { celebrateLevel(ups); }, 500);

  return '<div class="card' + (passed ? ' ok' : '') + '">' +
    '<h2>' + esc(u.label) + ' ' + (u.at + 1) + '묶음' +
    (wasFull ? '' : ' ' + round + '차 다시보기') + ' 결과</h2>' +
    '<div class="stats"><div class="stat"><div class="k">점수</div><div class="v mono">' +
    score + '</div><div class="n">점</div></div>' +
    '<div class="stat"><div class="k">맞은 개수</div><div class="v mono">' + right + '</div>' +
    '<div class="n">/ ' + asked + '</div></div>' +
    '<div class="stat"><div class="k">받은 XP</div><div class="v mono">' + xp + '</div></div></div>' +
    // 묶음 진행을 눈에 보이게 — 몇 개 남았는지가 다음에 또 오게 만든다
    '<div class="bar big" style="margin-top:10px"><i style="width:' + pct(doneN, ch.length) + '%"></i></div>' +
    '<div class="dim" style="font-size:.78rem">' + esc(u.name) + ' · ' + doneN + '/' + ch.length + '묶음</div>' +
    (allDone
      ? '<div class="note" style="color:var(--ok);margin-top:12px"><b>구간 완주!</b> ' +
        esc(u.name) + ' 단어를 전부 다시 맞혔어요. 이 학기를 끝까지 하면 <b>학기말 보스</b>가 기다립니다.</div>'
      : passed
        // 남은 개수를 말할 때는 **다음 묶음**의 크기를 쓴다. 방금 푼 묶음 크기를
        // 쓰면 자투리가 붙은 마지막 묶음에서 숫자가 어긋난다 (12 vs 16).
        ? '<div class="note" style="color:var(--ok);margin-top:12px"><b>' + (u.at + 1) + '묶음 통과!</b> ' +
          (ch.length - doneN) + '묶음 남았어요 — 다음은 ' +
          (ch[mask.indexOf("0")] || ch[u.at] || []).length + '문항이에요.</div>'
        : '<div class="note" style="margin-top:12px"><b>' + UNIT_PASS + '점</b>이면 통과예요. ' +
          '틀린 <b>' + bad.length + '개</b>만 다시 보면 금방입니다.</div>') +
    (bad.length
      ? '<div class="row" style="margin-top:10px"><button class="f1" data-unretry="' + esc(u.key) +
        '" data-at="' + u.at + '">틀린 ' + bad.length + '개만 다시</button></div>'
      : '') +
    // 통과했고 남은 묶음이 있으면 바로 이어갈 수 있게 한다. 다만 기본은 「홈으로」다 —
    // 계속하기를 크게 두면 결국 한 자리에서 다 하라는 말이 된다.
    (passed && !allDone
      ? '<div class="row" style="margin-top:8px"><button class="ghost f1" data-unit="' + esc(u.key) + '">' +
        '다음 묶음 (' + (ch[u.at + 1] || []).length + '문항)</button></div>'
      : '') +
    '<div class="row" style="margin-top:8px"><a class="chip f1" href="#/" style="text-align:center;padding:10px">홈으로</a></div>' +
    (bad.length ? '<div style="margin-top:14px">' + bad.map(function (id) {
      var w = wordOf(id); if (!w) return "";
      return '<div class="li"><div class="mid"><div class="lw">' + esc(w.w) +
        ' <button class="spk" data-sayw="' + esc(w.w) + '">🔊</button></div>' +
        '<div class="lk">' + esc(w.k || "") + '</div></div></div>';
    }).join("") + '</div>' : "") +
    '</div>';
}
/* ── 대결 결과 ──────────────────────────────────────────────────────
   점수를 **어떻게 나왔는지 뜯어서 보여준다.** 아이가 「왜 내가 졌지」를 알아야
   내일 다시 온다. 특히 「평소보다」 칸이 핵심이다 — 형보다 못 맞혀도
   자기 평소보다 잘하면 이길 수 있다는 걸 눈으로 봐야 한다. */
function viewDuelEnd() {
  var right = Object.keys(SESS.hit).length;
  var asked = SESS.queue.length;
  var secPer = Math.max(0.5, (Date.now() - SESS.began) / 1000 / Math.max(1, SESS.done));
  var mine = recentAcc();
  var acc = pct(right, asked);
  var sc = duelScore(right, asked, secPer);
  var gain = Math.max(-50, Math.min(50, acc - mine));   // duelScore 와 같은 폭
  SESS = null;
  S.game.duel = [today(), sc, (S.game.duel && S.game.duel[2]) || ""];
  /* **여기서 rerender() 를 부르면 안 된다.** 바로 위에서 SESS 를 비웠으므로
     다시 그리면 viewDrill() 이 시작 화면으로 떨어뜨려 **결과가 사라진다.**
     순위표만 몰래 새로 받아 두면 「순위 보러 가기」를 눌렀을 때 내 점수가 이미 있다. */
  touch();
  flush().then(function () { return loadBoard(true); });

  return '<div class="card ok"><h2>오늘의 대결 — ' + sc + '점</h2>' +
    '<div class="stats"><div class="stat"><div class="k">맞은 개수</div><div class="v mono">' + right +
    '</div><div class="n">/ ' + asked + '</div></div>' +
    '<div class="stat"><div class="k">평소보다</div><div class="v mono" style="color:var(--' +
    (gain >= 0 ? "ok" : "warn") + ')">' + (gain >= 0 ? "+" : "") + gain + '</div><div class="n">%p</div></div>' +
    '<div class="stat"><div class="k">문항당</div><div class="v mono">' + secPer.toFixed(1) +
    '</div><div class="n">초</div></div></div>' +
    '<div class="note" style="margin-top:12px">' +
    '<b>100점이 평소만큼</b>이에요 — 누구에게나 그래요. ' +
    '거기에 <b>평소보다 나아진 만큼</b>(±50)과 <b>빨라진 만큼</b>(±25)을 더해요.<br>' +
    '맞은 개수는 점수에 직접 안 들어가요. 그래야 단어를 적게 배운 아이도 ' +
    '<b>오늘 열심히 하면 1등</b>할 수 있어요.<br>' +
    '내 평소 정답률은 <b>' + mine + '%</b> 였어요 — ' +
    (gain > 0 ? '오늘은 <b>' + gain + '%p 더</b> 맞혔어요! 👏'
      : gain === 0 ? '딱 평소만큼 했어요.'
        : '오늘은 조금 아쉬웠어요. 내일 다시!') + '</div>' +
    '<div class="row" style="margin-top:10px"><a class="chip f1" href="#/rank" ' +
    'style="text-align:center;padding:10px">순위 보러 가기</a></div></div>';
}
function viewDrillEnd() {
  if (SESS.mode === "duel") return viewDuelEnd();
  var acc = SESS.done ? pct(SESS.correct, SESS.done) : 0;
  var mode = SESS.mode;

  /* ── 모의 시험이 끝났다 ──────────────────────────────────────────
     여기가 "학원 가서 100점" 의 리허설이다. 회독은 연습이고, 이건 재는 것이다.
     **다 맞을 때까지 틀린 것만 다시 본다** — 이게 100점의 실제 방법이다.
     한 번 훑고 80% 인 채로 시험장에 가면 80점을 맞는다.                    */
  if (mode === "exam") {
    var es = setOf(SESS.setId);
    var bad = Object.keys(SESS.bad);
    var right = Object.keys(SESS.hit).length;
    var asked = SESS.queue.length;
    var wasFull = SESS.full, round = SESS.round;
    var score = pct(right, asked);
    var unit = SESS.unit;
    SESS = null;
    if (unit) return viewUnitEnd(unit, right, asked, bad, score, wasFull, round);
    if (!es) { location.hash = "#/my"; return ""; }

    // 전체 시험 점수만 세트에 남긴다. 「틀린 것만 다시」 점수는 기록하지 않는다.
    if (wasFull) { es.t = [right, asked]; es.x = today(); bumpStep(es); }
    es.m = bad;                                   // 아직 못 외운 것
    if (!bad.length) es.ok = 1;                   // 한 번이라도 전부 맞혔다
    touch(); flush();

    var perfect = !bad.length;
    return '<div class="card' + (perfect ? ' ok' : '') + '">' +
      '<h2>' + (wasFull ? '모의 시험' : round + '차 다시보기') + ' 결과</h2>' +
      '<div class="stats"><div class="stat"><div class="k">점수</div><div class="v mono">' +
      score + '</div><div class="n">점</div></div>' +
      '<div class="stat"><div class="k">맞은 개수</div><div class="v mono">' + right + '</div>' +
      '<div class="n">/ ' + asked + '</div></div>' +
      '<div class="stat"><div class="k">틀린 개수</div><div class="v mono">' + bad.length + '</div></div></div>' +

      (perfect
        ? '<div class="note" style="color:var(--ok);margin-top:12px"><b>100점!</b> ' +
          (wasFull
            ? '이대로 시험 보면 됩니다. 자고 일어나서 <b>한 번 더</b> 보면 확실해요.'
            : '틀렸던 것까지 다 잡았어요. <b>전체를 한 번 더</b> 보면 진짜 100점입니다.') + '</div>' +
          '<div class="row" style="margin-top:10px">' +
          '<button class="f1" data-exam="' + es.i + '">전체 다시 보기</button></div>' +
          (es.done ? "" : '<div class="row" style="margin-top:8px">' +
            '<button class="ghost f1" data-grad="' + es.i + '">시험 봤어요 — 복습으로 넘기기</button></div>')
        : '<div class="note" style="margin-top:12px">아직 <b>' + bad.length + '개</b>가 안 외워졌어요. ' +
          '이것만 다시 보면 금방입니다.</div>' +
          '<div class="row" style="margin-top:10px">' +
          '<button class="f1" data-exretry="' + es.i + '">틀린 ' + bad.length + '개만 다시</button></div>' +
          '<div class="row" style="margin-top:8px">' +
          '<button class="ghost f1" data-run="' + es.i + '|3">3회독으로 돌아가 연습</button></div>') +

      (bad.length ? '<div style="margin-top:14px">' + bad.map(function (id) {
        var w = wordOf(id); if (!w) return "";
        return '<div class="li"><div class="mid"><div class="lw">' + esc(w.w) +
          ' <button class="spk" data-sayw="' + esc(w.w) + '">🔊</button></div>' +
          '<div class="lk">' + esc(w.k || "") + '</div></div></div>';
      }).join("") + '</div>' : "") +
      '<div class="row" style="margin-top:10px"><a class="chip" href="#/set/' + es.i + '">세트 화면으로</a></div>' +
      '</div>';
  }

  // 학원 세트 회독이 끝났다 — 다음 회독으로 이어주거나 복습으로 넘긴다
  if (mode === "set") {
    var s = setOf(SESS.setId), run = SESS.run, hit = Object.keys(SESS.hit).length;
    var full = s ? s.w.length : 0, mx = SESS.maxCombo;
    // 한 바퀴 다 돌았으니 이어하기 자리를 지운다 — 안 지우면 다음에 열자마자 "끝" 이 뜬다
    if (s) { s.rp = null; touch(); }
    SESS = null; flush();
    if (!s) { location.hash = "#/my"; return ""; }
    var pass = hit >= Math.ceil(full * 0.8);
    if (pass) { bumpStep(s); touch(); flush(); }      // 오늘 한 단계 끝냈다
    var nxt = run < 3 ? run + 1 : 0;
    var pl = setPlan(s);
    return '<div class="card"><h2>' + run + '회독 · ' + RUNS[run - 1].name + ' 끝!</h2>' +
      '<div class="stats"><div class="stat"><div class="k">맞힌 단어</div><div class="v mono">' + hit + '</div><div class="n">/ ' + full + '</div></div>' +
      '<div class="stat"><div class="k">정답률</div><div class="v mono">' + acc + '%</div></div>' +
      '<div class="stat"><div class="k">최고 콤보</div><div class="v mono">' + mx + '</div></div></div>' +
      '<div class="bar big" style="margin-top:10px"><i style="width:' + pct(hit, full) + '%"></i></div>' +
      (nxt
        // 오늘 몫을 다 했으면 **멈추기를 권한다.** 다만 버튼은 그대로 눌린다 —
        // 시험 전날 밤에 처음 여는 아이를 막으면 안 된다.
        ? (pl.enough
          ? '<div class="note" style="color:var(--ok);margin-top:12px"><b>오늘은 여기까지가 좋아요.</b> ' +
            '내일 ' + nxt + '회독을 하면 시험날 훨씬 잘 나옵니다 — ' +
            '몰아서 하면 지금은 잘 맞는데 자고 나면 무너져요.' +
            (pl.left !== null ? ' <b>시험까지 ' + pl.left + '일</b> 남았어요.' : '') + '</div>' +
            '<div class="row" style="margin-top:10px"><a class="chip f1" href="#/my" ' +
            'style="text-align:center;padding:10px">오늘은 끝 — 잘했어요!</a></div>' +
            '<div class="row" style="margin-top:8px"><button class="ghost f1" data-run="' + s.i + '|' + nxt + '">' +
            '그래도 ' + nxt + '회독 계속하기</button></div>'
          : '<div class="row" style="margin-top:12px"><button class="f1" data-run="' + s.i + '|' + nxt + '">' +
            nxt + '회독 · ' + RUNS[nxt - 1].name + ' 이어서</button></div>' +
            '<div class="row" style="margin-top:8px"><a class="chip" href="#/set/' + s.i + '">세트 화면으로</a></div>')
        : pass
          // 3회독을 끝냈다고 100점이 아니다. **연습과 시험은 다르다** —
          // 여기서 바로 모의 시험으로 보내는 것이 이 흐름의 핵심이다.
          ? '<div class="note" style="color:var(--ok)"><b>3회독 완주!</b> 이제 진짜로 아는지 재봅시다. ' +
            '모의 시험은 <b>첫 글자 힌트가 없어요</b> — 학원 시험지와 같은 조건입니다.</div>' +
            '<div class="row" style="margin-top:10px"><button class="f1" data-exam="' + s.i + '">🎯 모의 시험 보기 (' + full + '개)</button></div>' +
            '<div class="row" style="margin-top:8px"><a class="chip" href="#/set/' + s.i + '">나중에 하기</a></div>'
          : '<div class="note">' + Math.ceil(full * 0.8) + '개는 맞혀야 완주예요. 한 번 더 해볼까요?</div>' +
            '<div class="row" style="margin-top:10px"><button class="f1" data-run="' + s.i + '|3">3회독 다시</button></div>') +
      '</div>';
  }

  var html = '<div class="card"><h2>' + (mode === "cram" ? "집중 훈련 끝!" : "오늘 학습 끝!") + '</h2>' +
    '<div class="stats"><div class="stat"><div class="k">푼 문항</div><div class="v mono">' + SESS.done + '</div></div>' +
    '<div class="stat"><div class="k">정답률</div><div class="v mono">' + acc + '%</div></div>' +
    '<div class="stat"><div class="k">최고 콤보</div><div class="v mono">' + SESS.maxCombo + '</div></div></div>';
  // SESS 를 여기서 지우면 화면이 한 번만 더 그려져도 요약이 사라진다
  // (레벨업 연출을 닫거나 동기화가 돌면 없어졌다). 대신 끝났다고만 표시하고
  // 화면을 벗어날 때 지운다. 마무리 처리는 처음 한 번만 한다.
  if (!SESS.over) {
    // 어근은 학습이 끝날 때만 다시 센다 — 문항마다 3,560단어를 훑을 수는 없다
    rebuildRootLv();
    var newRoots = harvestRoots();
    if (newRoots.length) SESS.gotRoots = newRoots;
    var ups = SESS.pendUps;
    SESS.over = 1; SESS.pendUps = null; flush();
    if (ups && ups.length) setTimeout(function () { celebrateLevel(ups); }, 200);
  }

  /* 어근 하나를 익히면 그 뿌리의 **새 단어에도 실마리가 붙기 시작한다.**
     그게 이 사이트가 3,560단어 밖으로 나가는 유일한 문이라 크게 알려준다. */
  if (SESS.gotRoots && SESS.gotRoots.length) {
    html += '<div class="note" style="color:var(--ok);margin-top:12px"><b>어근 ' +
      SESS.gotRoots.length + '개를 익혔어요!</b> ' +
      SESS.gotRoots.map(function (g) {
        return '<b>' + esc((g.stems || []).join("·")) + '</b>(' + esc(g.kr) + ')';
      }).join(" · ") +
      '<br>이제 이 뿌리를 가진 <b>처음 보는 단어에도 실마리가 붙어요.</b> ' +
      '<span class="dim">+' + (ROOT_XP * SESS.gotRoots.length) + ' XP</span>' +
      '<div class="row" style="margin-top:8px"><a class="chip" href="#/dex">어근 도감 보기</a></div></div>';
  }

  var c = todayCounts();
  if (!c.due && !c.fresh && !c.mine) {
    var mob = makeMob();
    if (mob) html += '<div class="row" style="margin-top:12px"><button class="f1" id="mob">' +
      '👾 ' + esc(mob.name) + ' 이(가) 나타났다!</button></div>' +
      '<div class="note">복습을 끝내서 미니 배틀이 열렸어요. 10문항이면 끝납니다.</div>';
    else html += '<div class="note">오늘 할 일을 전부 끝냈어요.</div>';
  } else {
    html += '<div class="row" style="margin-top:12px"><button class="f1" id="go">이어서 하기</button></div>';
  }
  return html + '</div>';
}

/* ── 미니 배틀 ───────────────────────────────────────────────────── */
function makeMob() {
  var seen = Object.keys(S.srs).filter(function (id) { return wordOf(id); });
  if (seen.length < 10) return null;
  var t = today();
  var pool = shuffle(seen.slice(), G.hash("mob" + t) % 99999 + 1).slice(0, 10);
  var lows = CH ? CH.chars.filter(function (c) { return c.tier === "C" || c.tier === "B"; }) : [];
  var c = lows[G.hash("mobc" + t) % Math.max(1, lows.length)] || (CH && CH.chars[0]);
  var st = myStats();
  return {
    key: "mob", charId: c ? c.id : "", label: "미니 배틀",
    name: (c && c.stages ? c.stages[0].name : "잡몹") + "의 그림자",
    hp: Math.max(200, Math.round(st.atk * 8)), atk: Math.max(8, Math.round(st.atk * 0.35)),
    queue: pool
  };
}

/* ── 홈 ──────────────────────────────────────────────────────────── */
/* 안내는 네 가지를 다 갖춰야 쓸모가 있다 —
   ① 무엇이 지금 상태인가  ② 왜 문제인가  ③ 얼마나(숫자)  ④ 한 번에 해결(버튼).
   방향만 알려주는 "많이 외우면 ↑" 같은 것은 아이가 뭘 해야 할지 모른다. */

/** 파트너보다 센 동료가 있다 — 바꾸면 보스가 몇 문항 줄어드는지까지 보여준다 */
function swapTip(st) {
  var pid = S.game.partner;
  if (!pid || !CH) return "";
  var best = null, bl = charLv(pid);
  Object.keys(S.game.chars).forEach(function (id) {
    var lv = charLv(id);
    if (id !== pid && lv > bl && (!best || lv > charLv(best))) best = id;
  });
  if (!best) return "";
  var c2 = charOf(best); if (!c2) return "";
  // 공격력은 파트너 레벨로만 달라진다 — 나머지 항은 그대로다
  var now = st.atk, next = now + (charLv(best) - bl) * 2;
  var HP = 1000;                                   // 중간 보스 한 판으로 환산해 체감시킨다
  var q1 = Math.ceil(HP / Math.max(1, Math.round(now * 1.4)));
  var q2 = Math.ceil(HP / Math.max(1, Math.round(next * 1.4)));
  return '<div class="note" style="margin:10px 0 0">' +
    '<b>' + esc(stageName(c2, charLv(best))) + ' Lv.' + charLv(best) + '</b> 가 지금 파트너보다 세요. ' +
    '바꾸면 <b>공격력 ' + now + ' → ' + next + '</b> (+' + (next - now) + ')' +
    (q2 < q1 ? ' — 보스 체력 1,000 기준 <b>' + q1 + '문항 → ' + q2 + '문항</b>' : "") + '.' +
    '<div class="row" style="margin-top:8px"><button class="sm" data-partner="' + best + '">' +
    esc(stageName(c2, charLv(best))) + ' 와 함께 다니기</button></div></div>';
}

/** 고집 센 단어를 큐에서 뺐다는 것을 알려준다 — 안 그러면 "사라졌나?" 한다 */
function stuckTip(c) {
  if (!c.stuckAll) return "";
  return '<div class="card" style="border-color:var(--warn)">' +
    '<div class="row" style="justify-content:space-between;align-items:flex-start">' +
    '<div class="mid"><b>잘 안 외워지는 단어 ' + c.stuckAll + '개를 따로 뺐어요.</b>' +
    '<div class="dim" style="font-size:.82rem;margin-top:3px">' +
    '이 단어들은 1~3일마다 돌아와서 <b>복습을 다 잡아먹거든요.</b> ' +
    '이제 <b>하루 ' + LEECH_DAY + '개씩만</b> 나오고, 문제에 어근·예문 실마리가 같이 붙어요. ' +
    '<b>3번 연속 맞히면</b> 원래대로 돌아옵니다.' +
    (c.stuck ? ' 오늘은 그중 <b>' + c.stuck + '개</b>가 나와요.' : "") + '</div></div>' +
    '<a class="chip" href="#/stats">어떤 단어인지 보기</a></div></div>';
}

function viewHome() {
  if (!S.cfg.start) {
    return '<div class="card"><h2>처음이네요!</h2>' +
      '<div class="muted">먼저 <b>실력 알아보기</b>로 어디서 시작할지 정해요. 이길 수 있는 데까지 가면 거기가 시작 지점이에요 — 보통 2~5분.</div>' +
      '<div class="row" style="margin-top:12px"><a class="f1" href="#/test">' +
      '<button class="f1" style="width:100%">실력 알아보기 시작</button></a></div></div>';
  }
  var st = myStats(), p = partner(), lp = G.levelProgress(p ? charXp(p.id) : 0);
  var c = todayCounts(), ev = G.rollEvent(S, today());
  var g = S.game, evo = G.toNextEvo(p ? charXp(p.id) : 0);

  var hero = '<div class="card"><div class="hero">' +
    '<div class="art">' + art(p, G.stageOf(lp.lv)) + '</div>' +
    '<div class="info"><div class="nm">' + esc(p ? stageName(p, lp.lv) : "—") + '</div>' +
    '<div class="lv">Lv.' + lp.lv + (lp.need ? ' · ' + lp.cur + '/' + lp.need + ' XP' : ' · 최고 레벨') + '</div>' +
    '<div class="bar xp"><i style="width:' + lp.pct + '%"></i></div>' +
    (evo ? '<div class="dim" style="font-size:.76rem">Lv.' + evo.lv + ' 에 진화 · ' + evo.xp + ' XP 남음</div>' : "") +
    '</div></div>' +
    '<div class="stats"><div class="stat atk"><div class="k">공격력</div><div class="v mono">' + st.atk + '</div>' +
    '<div class="n">많이 외우면 ↑</div></div>' +
    '<div class="stat hp"><div class="k">체력</div><div class="v mono">' + st.hp + '</div>' +
    '<div class="n">매일 오면 ↑</div></div>' +
    '<div class="stat def"><div class="k">방어력</div><div class="v mono">' + st.def + '</div>' +
    '<div class="n">정확하면 ↑</div></div></div>' + swapTip(st) + '</div>' + stuckTip(c);

  var goals = [
    { t: "오늘 복습 끝내기", d: c.due === 0, r: "+XP" },
    { t: "새 단어 " + cfgN("new", 20) + "개 배우기", d: (S.daily[today()] || [0, 0, 0])[2] >= cfgN("new", 20), r: "+XP" },
    { t: "정답률 80% 넘기기", d: (S.daily[today()] || [0, 0, 0])[0] >= 10 && pct((S.daily[today()] || [0, 0, 0])[1], (S.daily[today()] || [0, 0, 1])[0]) >= 80, r: "+XP" }
  ];

  var main = '<div class="card"><div class="row" style="justify-content:space-between">' +
    '<div><div class="dim" style="font-size:.76rem;font-weight:700">지금 진도</div>' +
    '<div style="font-size:1.15rem;font-weight:800">' + esc(posLabel()) + '</div></div>' +
    '<div style="text-align:right"><span class="streak">🔥 ' + (g.streak[0] || 0) + '일</span>' +
    (g.freeze ? '<div class="freeze">🎟 쉬는 날 티켓 ' + g.freeze + '</div>' : "") + '</div></div>' +
    '<div class="bar" style="margin-top:10px"><i style="width:' + pct(g.week.d || 0, 5) + '%"></i></div>' +
    '<div class="dim" style="font-size:.76rem">이번 주 ' + (g.week.d || 0) + '/5일</div>' +
    '<div style="margin-top:12px">' + goals.map(function (x) {
      return '<div class="todo' + (x.d ? " done" : "") + '"><span class="mk">' + (x.d ? "✓" : "·") + '</span>' +
        '<span class="tt">' + esc(x.t) + '</span><span class="rw">' + x.r + '</span></div>';
    }).join("") + '</div>' +
    '<div class="row" style="margin-top:12px">' +
    (hasWork(c)
      ? '<button class="f1" id="go">' + startLabel(c) + '</button>'
      : '<button class="f1 ghost" disabled>오늘 학습 완료 🎉</button>') + '</div>' +
    (hasWork(c) ? '<div class="row" style="margin-top:8px"><button class="ghost f1" id="goLight">오늘 가볍게 (10문항)</button></div>' : "") +
    '<div class="row" style="margin-top:8px"><a class="chip" href="#/my">✏️ 오늘 외울 단어 넣기</a>' +
    (Object.keys(S.cram).length ? '<a class="chip" href="#/my">집중 외우기 ' + Object.keys(S.cram).length + '개</a>' : "") + '</div>' +
    (c.why === "set" ? '<div class="note">학원 단어가 남아 있어서 <b>교과서 새 단어는 잠시 멈췄어요.</b> ' +
      '학원 것 먼저 끝내요.</div>'
      : c.backlog ? '<div class="note">밀린 복습 <b>' + c.backlog + '개</b>' +
        (c.blocked ? ' — 새 단어는 잠시 멈췄어요. 밀린 것부터 갚아요.' : "") + '</div>' : "") +
    '</div>';

  /* 구간을 다 봤으면 재보게 한다 — 학기말 보스만 보상이면 중간고사 구간은 무보상이다 */
  var ue = unitExam();
  var unitCard = ue
    ? '<div class="card" style="border-color:var(--gold)"><div class="row" style="justify-content:space-between">' +
      '<div><b>🎯 ' + esc(ue.label) + '</b>' +
      '<div class="dim" style="font-size:.8rem">' + ue.ids.length + '개를 <b>' + ue.total +
      '묶음</b>으로 나눴어요 · 지금 <b>' + (ue.at + 1) + '묶음</b>' +
      (ue.done ? ' <span style="color:var(--ok)">(' + ue.done + '개 통과)</span>' : '') + '</div></div>' +
      '<button class="sm" data-unit="' + esc(ue.key) + '">' + ue.next.length + '문항</button></div>' +
      '<div class="bar" style="margin:7px 0 2px"><i style="width:' + pct(ue.done, ue.total) + '%"></i></div>' +
      '<div class="dim" style="font-size:.74rem">힌트 없이 ' + ue.next.length + '문항 · 약 ' +
      Math.max(1, Math.round(ue.next.length * 8 / 60)) + '분 · ' + UNIT_PASS + '점이면 통과' +
      (ue.total > 1 ? ' · 전부 통과하면 <b>XP 200</b>' : '') + '</div></div>'
    : "";

  /* 동료를 빼앗겼으면 **반드시 알려준다.** 조용히 사라지면 아이는 버그로 여긴다.
     그리고 되찾는 길을 같은 자리에서 보여준다 — 화나서 끝나면 안 되고
     "오늘 대결로 되찾자" 가 되어야 한다. */
  var tk = S.game.taken || [];
  var tkCard = "";
  if (tk[0] && tk[1]) {
    var tc = charOf(tk[1]);
    tkCard = '<div class="card" style="border-color:var(--bad)">' +
      '<div class="row" style="justify-content:space-between"><div>' +
      '<b>😮 ' + esc(tc ? stageName(tc, 1) : tk[1]) + ' 을(를) 빼앗겼어요</b>' +
      '<div class="dim" style="font-size:.8rem">' + esc(tk[2] || "누군가") + ' 한테 ' +
      (tk[0] === today() ? "오늘" : esc(tk[0])) + '</div></div>' +
      '<a class="chip" href="#/rank">되찾으러 가기</a></div>' +
      '<div class="note" style="margin-top:8px">오늘 대결에서 <b>그 친구보다 높은 점수</b>를 내면 데려올 수 있어요. ' +
      '점수는 <b>내 평소보다 얼마나 잘했나</b>로 매기니까 지금부터 열심히 하면 됩니다.</div></div>';
  }

  var evt = '<div class="evt"><span class="ic">' + ev.ic + '</span><span><b>' + esc(ev.t) + '</b> ' +
    '<span class="dim" style="font-weight:600">' + esc(ev.d) + '</span></span></div>';

  // 학원 세트가 있으면 오늘의 주인공이다 — 맨 위에 크게
  var open = openSets();
  var setCard = open.length
    ? '<div class="card" style="border-color:var(--acc)"><div class="row" style="justify-content:space-between">' +
      '<h2 style="margin:0">오늘 외울 단어</h2>' +
      '<a class="chip" href="#/my">+ 새 세트</a></div>' +
      open.slice(0, 3).map(function (s) {
        var run = s.r[0] < Math.ceil(s.w.length * 0.8) ? 1 : s.r[1] < Math.ceil(s.w.length * 0.8) ? 2 : 3;
        var done3 = s.r[2] >= Math.ceil(s.w.length * 0.6);
        var miss = (s.m || []).length;
        var pl = setPlan(s);
        /* 3회독을 끝냈으면 다음 할 일은 회독이 아니라 **시험**이다.
           연습을 몇 바퀴 더 도는 것보다 한 번 재보는 쪽이 점수를 훨씬 올린다. */
        var next = miss ? { t: '못 외운 ' + miss + '개', a: 'data-exretry="' + s.i + '"' }
          : done3 && !s.ok ? { t: '🎯 시험 보기', a: 'data-exam="' + s.i + '"' }
            : { t: '이어하기', a: 'data-run="' + s.i + '|' + run + '"' };
        /* **s.t 가 없을 수 있다.** 못 외운 목록(s.m)은 「틀린 것만 다시」에서도 갱신되는데
           점수(s.t)는 전체 시험에서만 적힌다. 서버 sanitize 도 t 가 없으면 통째로 뺀다.
           예전에는 여기서 s.t[0] 을 바로 읽어 **홈 화면이 통째로 안 뜨고 하얗게** 됐다. */
        var line = miss ? (s.t ? '모의 시험 ' + pct(s.t[0], s.t[1]) + '점 · ' : '') + '못 외운 ' + miss + '개'
          : s.ok ? '모의 시험 100점 — 자고 일어나서 한 번 더!'
            : done3 ? '3회독 끝 · 이제 재볼 차례'
              : run + '회독 · ' + RUNS[run - 1].name + ' · 전체 ' + setPct(s) + '%';
        // 오늘 몫을 다 했으면 그렇게 말해준다. 버튼은 흐리게 두되 여전히 눌린다.
        if (pl.enough) line = "오늘 몫 완료 — 내일 「" + STEPS[pl.step] + "」";
        return '<div class="li"><div class="mid"><div class="lw">' + esc(s.n) +
          ' <span class="dim" style="font-weight:600;font-size:.8rem">' + s.w.length + '개</span> ' + ddayChip(s) + '</div>' +
          '<div class="bar" style="margin:5px 0 2px"><i style="width:' + setPct(s) + '%"></i></div>' +
          '<div class="dim" style="font-size:.74rem">' + esc(line) + '</div></div>' +
          '<button class="' + ((s.ok && !miss) || pl.enough ? "ghost " : "") + 'sm" ' + next.a + '>' + next.t + '</button></div>';
      }).join("") + '</div>'
    : '<div class="card"><div class="row" style="justify-content:space-between">' +
      '<div><b>학원 단어 있어요?</b><div class="dim" style="font-size:.82rem">받은 목록을 붙여넣으면 하루 3회독으로 외워요.</div></div>' +
      '<a href="#/my"><button class="sm">넣기</button></a></div></div>';

  // 학원 세트가 먼저다 — 시험 날짜가 박혀 있다. 구간 시험은 그 다음.
  return evt + tkCard + setCard + unitCard + '<div class="cols"><div>' + hero + '</div><div>' + main + '</div></div>' + rankMini();
}
/** 홈 아래에 붙는 미니 순위표 — 4명이 같이 쓰니 경쟁이 보여야 한다 */
function rankMini() {
  if (!BOARD || !BOARD.rows || BOARD.rows.length < 2) return "";
  /* **아직 아무도 못 외운 단계에서는 「외운 단어」로 줄 세우지 않는다.**
     간격 21일 이상이라 처음 몇 주는 전원 0 이고, 그러면 순위가 뜻 없이 고정돼 보인다.
     한 명이라도 값이 생기면 그때 「외운 단어」로 바꾼다 — 그게 진짜 목표 지표다. */
  var anyMature = BOARD.rows.some(function (r) { return (r.mature || 0) > 0; });
  var k = anyMature ? "mature" : "seen";
  var title = anyMature ? "외운 단어 순위" : "본 단어 순위";
  var rows = BOARD.rows.slice().sort(function (a, b) {
    return (b[k] || 0) - (a[k] || 0) || (b.xp || 0) - (a.xp || 0);
  }).slice(0, 4);
  return '<div class="card"><div class="row" style="justify-content:space-between">' +
    '<h2 style="margin:0">' + title + '</h2><a class="chip" href="#/rank">전체 보기</a></div>' +
    rows.map(function (r, i) {
      var me = r.id === BOARD.me;
      return '<div class="li"><span style="min-width:26px;font-weight:800">' + (["🥇", "🥈", "🥉"][i] || (i + 1)) + '</span>' +
        '<div class="mid"><div class="lw">' + esc(r.name || "?") + (me ? ' <span class="dim" style="font-size:.72rem;font-weight:600">나</span>' : "") +
        // 칭호는 **남이 봐야** 모으고 싶어진다. 순위표가 그 자리다.
        (r.title ? ' <span class="chip" style="font-size:.64rem;padding:1px 7px;font-weight:700">' + esc(r.title) + '</span>' : "") + '</div>' +
        '<div class="dim" style="font-size:.74rem">Lv.' + (r.lv || 1) + ' · 🏆 ' + (r.tro || 0) + ' · 🔥 ' + (r.streak || 0) + '</div></div>' +
        '<b class="mono">' + (r[k] || 0) + '</b></div>';
    }).join("") +
    (anyMature ? "" : '<div class="dim" style="font-size:.72rem;padding:2px 2px 0">' +
      '「외운 단어」는 며칠 간격으로 여러 번 맞혀야 올라가요 — 곧 여기 나옵니다.</div>') + '</div>';
}

/* ── 보스 ────────────────────────────────────────────────────────── */
function bossList() {
  if (!CH) return [];
  return CH.chars.filter(function (c) {
    // 이미 내 동료인 스타터는 보스로 안 나온다 — 자기 자신과 싸울 이유가 없다
    return c.boss && !(c.unlock.t === "start" && owned(c.id));
  }).map(function (c) {
    // 스타터로 못 고른 동료는 **도전 과제(win)** 를 깨야 만난다
    var u = (c.unlock.t === "start" && c.win) ? c.win : c.unlock;
    var key = c.unlock.t === "start" ? "st_" + c.id : bossKey(u);
    var label = u.t === "term" ? (gradeOf(u.g) || {}).short + " " + (u.term === 1 ? "1학기말" : "2학기말")
      : u.t === "master" ? (gradeOf(u.g) || {}).short + " 마스터"
      : u.t === "streak" ? (u.days + "일 연속")
      : "도전";
    var p = progFor(u);
    // 진단이 통째로 건너뛴 구간은 학기말이든 마스터든 똑같이 바로 열어준다.
    // 예전에는 학기말만 열어줘서 마스터가 영구 잠김이었다.
    var free = !!(p.raw && p.raw.none);
    var met = free || G.canUnlock(u, p);

    /* **모든 보스에 언제든 도전할 수 있다.**
       전투가 이미 문지기라 잠금이 필요 없다. 실측 승률 —

         3일차 초보 (Lv2 · 찍기 30%)     38판 전부 0%
         2주차     (Lv5 · 정답률 60%)    38판 전부 0%
         한 달 열심 (Lv9 · 정답률 80%)   스타터 85% · 학기말 72% · 마스터 50%

       게다가 보스 문제는 **그 학년 단어**에서 뽑는다. 안 배운 학년에 들어가면
       정답률이 찍기 수준이라 저절로 막힌다. 조건은 전투와 겹치는 장치였다.

       잠가 두면 아이는 보스가 누군지도 못 보고 회색 버튼만 본다.
       열어 두면 그게 목표가 된다 — "아직 못 이기네, 좀 더 외우고 오자".
       조건을 못 채우고 들어간 판은 SESS.peek 로 표시돼 **기록·보상에 안 남는다.** */
    var peek = !met;
    /* **조건이 습관인가, 학습량인가.**
       학기말·마스터는 "그 학년 단어를 외웠나" 를 묻고 전투가 같은 것을 잰다 —
       이겼으면 실질적으로 조건을 채운 것이라 그냥 준다.
       스타터 8종은 조건이 연속일·도감·하루 문항 수라 **전투로는 못 잰다.**
       실측 — 연속 3일뿐인 아이(Lv6·정답률 90%)가 8종 중 7종을 이긴다.
       정답률이 높으면 거의 안 맞아서 HP(=연속일)가 무의미해지기 때문이다.
       그래서 습관 조건 보스는 **이겨도 조건을 채워야** 동료가 된다. */
    var habit = c.unlock.t === "start";
    var rec = S.game.boss[key] || [0, 0];
    return {
      c: c, u: u, key: key, label: label, ok: met || peek, met: met, free: free, peek: peek,
      habit: habit, hold: habit && peek,
      /* **「이겼나」와 「받았나」는 다르다.**
         습관 조건 보스는 이겨도 보류라 rec[0] 만 오르고 동료는 안 온다.
         cleared 하나로 둘 다 판단하면 보류된 아이한테서 —
           · 예고 보상에서 동료·기술이 사라지고 (도전할 이유가 안 보인다)
           · 「아직 조건 미달」 안내가 사라진다 (뭘 해야 하는지 모른다)
         받았는지는 도감이 안다. owned() 로 따로 묻는다. */
      cleared: !!rec[0], got: owned(c.id), wins: rec[0], tries: rec[1], p: p
    };
  });
}
/* 이 보스를 이기면 무엇을 받는가 — **미리 다 보여준다.**
   안 보이면 아이는 도전할 이유를 못 찾는다.
   재도전 XP 가 줄어드는 것도 여기서 솔직하게 밝힌다. */
function bossPrize(b) {
  var out = [];
  // 이겼는지가 아니라 **아직 안 가졌는지**로 묻는다 — 보류된 승리는 동료를 안 준다
  if (!b.got) {
    var c = b.c;
    out.push('<b>' + esc(c.stages && c.stages[0] ? c.stages[0].name : c.id) + '</b> 동료');
    var sk = skillOf(b.c.boss.reward);
    if (sk) out.push('기술 「' + esc(sk.name) + '」');
  }
  // **이긴 횟수**로 계산한다. 도전 횟수로 하면 질 때마다 예고 보상이 줄어드는 것이
  // 아이 눈에 보여서, 다시 붙어보려는 아이를 정확히 반대로 민다.
  var xp = G.bossXp(b.wins || 0);
  out.push('XP ' + xp + (b.cleared && xp > 20 ? ' <span class="dim">(다음엔 ' + G.bossXp((b.wins || 0) + 1) + ')</span>'
    : b.cleared ? ' <span class="dim">(더 안 줄어요)</span>' : ""));
  return '<div class="bs" style="color:var(--acc)">🎁 ' + out.join(' · ') + '</div>' +
    (b.hold && !b.got ? '<div class="bs dim">' + (b.cleared ? '이겼지만 아직 <b>조건을 채워야</b> 동료가 돼요 — '
      : '이겨도 <b>조건을 채워야</b> 동료가 돼요 — ') + esc(bossNeed(b)) + '</div>' : "");
}

function bossKey(u) {
  if (u.t === "term") return u.g + "_t" + u.term;
  if (u.t === "master") return u.g + "_m";
  if (u.t === "streak") return "st" + u.days;
  return "ch_" + (u.k || "x");
}
function bossNeed(b) {
  var u = b.u, p = b.p;
  if (u.t === "term") {
    var r = p.raw || {};
    return "그 학기 단어를 전부 한 번 이상 + 정답률 70% (지금 " +
      Math.round((r.seenRate || 0) * 100) + "% · " + Math.round((r.acc || 0) * 100) + "%)";
  }
  if (u.t === "master") return "그 학년 75% 완전히 외우기 (지금 " + Math.round((p.matureRate || 0) * 100) + "%)";
  if (u.t === "streak") return u.days + "일 연속 학습 (지금 " + (p.streak || 0) + "일)";
  var m = String(u.k || "").match(/^(dex|nomiss|day|mature)(\d+)$/);
  if (m) {
    var n = +m[2];
    if (m[1] === "dex") return "동료 " + n + "종 모으기 (지금 " + (p.owned || 0) + "종)";
    if (m[1] === "nomiss") return n + "연속 정답 (최고 " + (p.bestCombo || 0) + ")";
    if (m[1] === "day") return "하루 " + n + "문항 (최고 " + (p.bestDay || 0) + ")";
    if (m[1] === "mature") return "완전히 외운 단어 " + n + "개 (지금 " + (p.mature || 0) + "개)";
  }
  return "";
}
function viewBoss() {
  if (!CH) return '<div class="card"><div class="empty">불러오는 중…</div></div>';
  var c = todayCounts();
  /* **복습이 남았다고 보스를 잠그지 않는다.**
     예전에는 `due > 0` 이면 모든 버튼을 disabled 로 만들었다. 그런데 복습은
     매일 쌓이므로 사실상 **늘 잠겨 있었다** — "모든 보스에 언제든 도전한다" 는
     설계와 정면으로 어긋났고, 아이 눈에는 보스 화면이 그냥 안 열리는 화면이었다.
     권하기는 하되 막지는 않는다. 실제로 복습을 먼저 하는 편이 유리하기도 하다 —
     공격력이 완전히 외운 단어 수에서 나오기 때문이다. */
  var todo = c.due > 0;
  var list = bossList();
  var byG = {};
  list.forEach(function (b) {
    var k = b.u.t === "term" || b.u.t === "master" ? b.u.g : "chal";
    (byG[k] = byG[k] || []).push(b);
  });
  var order = IX.grades.map(function (g) { return g.g; }).concat(["chal"]);

  var head = '<div class="card tight">' +
    (todo ? '<div class="note" style="margin:0">오늘 복습이 <b>' + c.due + '개</b> 남았어요. ' +
      '먼저 하고 오면 <b>공격력이 올라</b> 훨씬 쉬워집니다 — 그래도 지금 도전할 수 있어요.</div>'
      : '<div class="note" style="margin:0;color:var(--ok)"><b>복습 완료!</b> 지금이 제일 셀 때예요.</div>') + '</div>';

  return head + order.map(function (k) {
    var arr = byG[k]; if (!arr || !arr.length) return "";
    var g = gradeOf(k);
    var name = g ? g.name : "도전 과제";
    // **데려온 수**로 센다. 이긴 수로 세면 보류가 많은 아이가 8/8 을 보고 도감에는 1명이다.
    var done = arr.filter(function (b) { return b.got; }).length;
    var open = mapOpen[k];
    return '<div class="grp' + (open ? " open" : "") + '" data-grp="' + k + '">' +
      '<div class="grph"><span class="chev">▶</span><span class="gn">' + esc(name) + '</span>' +
      '<span class="gm">' + done + '/' + arr.length + '</span></div><div class="grpb">' +
      arr.map(function (b) {
        var can = b.ok;                    // 복습이 남아도 도전은 언제나 열려 있다
        var cls = "bcard" + (can ? " can" : "") + (b.cleared ? " clear" : "");
        return '<div class="' + cls + '"><div class="art">' + art(b.c, b.cleared ? 0 : 2, b.cleared ? "" : "dark") + '</div>' +
          '<div class="mid"><div class="bn">' + esc(b.c.boss.name) + '</div>' +
          '<div class="bs dim">' + esc(b.label) +
          // tries 는 **도전 횟수**다 — 여기에 쓰면 20번 지고 한 번 이긴 아이가 "21번 이김" 을 본다
          (b.cleared ? ' · <span style="color:var(--ok)">' + b.wins + '번 이김</span>' : "") +
          // "미달" 은 잠겼다는 뜻으로 읽힌다 — 잠기지 않았으므로 그렇게 쓰지 않는다
          (b.peek && !b.got ? ' · <span style="color:var(--warn)">아직 어려워요</span>' : "") + '</div>' +
          '<div class="bs">HP ' + b.c.boss.hp + ' · 공격 ' + b.c.boss.atk + '</div>' +
          // **이기면 뭘 받는지 미리 다 보여준다.** 안 보이면 도전할 이유가 안 생긴다.
          bossPrize(b) +
          /* **학기말·마스터는 조건을 안 채워도 이기면 동료를 준다** (finishBattle 의
             canGet && !boss.hold). 그런데 "정식 해금까지" 라고 써 놔서 잠긴 것처럼 보였다.
             잠금이 아니라 **권장 실력**이라고 말해야 맞다. */
          (b.peek && !b.got && !b.hold ? '<div class="bs dim">권장 — ' + esc(bossNeed(b)) +
            ' <span class="dim">(안 채워도 도전할 수 있어요)</span></div>' : "") +
          '</div>' +
          '<button class="' + (b.cleared || b.peek ? "ghost " : "") + 'sm" data-boss="' + b.key + '"' +
          (can ? "" : " disabled") + '>' +
          (b.cleared ? "재도전" : "도전") + '</button></div>';
      }).join("") + '</div></div>';
  }).join("");
}
/* 몇 번 졌는지에 따라 보스가 약해진다. 진 횟수 = 도전 − 승리.
   말해주지 않으면 아이는 왜 갑자기 쉬워졌는지 모른다. */
function bossWeak(b) {
  var lost = Math.max(0, (b.tries || 0) - (b.wins || 0));
  if (lost >= 7) return { mul: 0.35, msg: "보스가 많이 약해졌어요" };
  if (lost >= 5) return { mul: 0.50, msg: "이제 거의 다 왔어요" };
  if (lost >= 3) return { mul: 0.75, msg: "보스가 지쳐 보여요" };
  return { mul: 1, msg: "" };
}

function startBoss(key) {
  var b = bossList().filter(function (x) { return x.key === key; })[0];
  if (!b) return;
  var u = b.u, months = u.t === "term" ? (u.term === 1 ? T1 : T2) : MONTHS;
  var pool = u.t === "term" || u.t === "master"
    ? allWords().filter(function (w) { return w.g === u.g && months.indexOf(+w.mo) >= 0; }).map(function (w) { return w.i; })
    : Object.keys(S.srs).filter(function (id) { return wordOf(id); });
  /* 도전 보스는 **내가 배운 단어**에서 낸다. 그런데 오늘 처음 온 아이는 S.srs 가 비어 있어
     "단어를 불러오지 못했습니다" 만 보고 튕겼다 — 모든 보스가 열려 있다고 해 놓고
     실제로는 못 들어가는 자리가 남아 있었다. 배운 게 없으면 **지금 진도 구간**에서 낸다. */
  if (!pool.length) {
    pool = allWords().filter(inScope).map(function (w) { return w.i; });
  }
  if (!pool.length) { alert("이 보스의 단어를 불러오지 못했습니다."); return; }
  pool = shuffle(pool.slice(), G.hash(key + today()) % 99999 + 1);
  var q = [];
  while (q.length < 60) q = q.concat(pool);           // 문제가 모자라면 순환한다
  /* **못 이기는 아이도 결국 얻되, 공짜는 아니게.**
     학기말 보스는 정답률 70% 에 열리는데 이기려면 80% 가 필요하다 —
     실측으로 해금 지점(Lv7·70%)의 승률이 4.0% 다. 조건을 정직하게 채운 아이가
     평균 스무 번 넘게 지고 한 번 이긴다. 그건 도전이 아니라 벽이다.
     **진 횟수**로만 센다 — 이긴 뒤의 재도전은 약화 대상이 아니다.
     3패 전에는 아무 일도 안 일어나므로 잘 이기는 아이는 존재조차 모른다. */
  var wk = bossWeak(b);
  SESS = newSession("boss", {
    queue: q.slice(0, 60),
    peek: !!b.peek,
    boss: {
      key: key, charId: b.c.id, label: b.label, name: b.c.boss.name,
      hp: Math.round(b.c.boss.hp * wk.mul), atk: b.c.boss.atk, reward: b.c.boss.reward,
      hold: !!b.hold,                      // 이겨도 조건을 채워야 동료가 되는가
      weak: wk.msg                         // 약해졌으면 아이에게 말해준다
    }
  });
  G.initAudio();
  goDrill();                       // 전투 끝 화면에서 재도전을 눌러도 다시 그려져야 한다
}

/* ══════════════════════════════════════════════════════════════════
   시작 동료 고르기 · 순위표

   4명이 같이 쓴다. 먼저 고른 사람이 그 동료를 가져간다.
   스타터는 8종이라 4명이 골라도 4종이 남는다 — 마지막 사람도 진짜로 고른다.
   남이 가져간 스타터는 스타터로만 못 쓸 뿐, 나중에 도전으로 만날 수 있다.
   ══════════════════════════════════════════════════════════════════ */
var BOARD = null, boardAt = 0, boardErr = "", boardTry = 0;
function loadBoard(force) {
  if (BOARD && !force && Date.now() - boardAt < 60000) return Promise.resolve(BOARD);
  // **먼저 세어둔다.** 어떤 이유로든 실패했을 때 화면이 다시 불러오기를 반복하면
  // 무한 루프에 빠져 아무것도 눌리지 않는다.
  boardTry++;
  // 참가자 목록은 로그인 전에도 봐야 한다 — 여기서 누구인지 고르기 때문이다
  var u = API + "?board=1" + (slot ? "&u=" + encodeURIComponent(slot) : "");
  return fetch(u, { cache: "no-store" })
    .then(function (r) {
      if (r.status === 401) { boardErr = "auth"; return null; }
      if (!r.ok) { boardErr = "net"; return null; }
      return r.json();
    })
    .then(function (d) { if (d) { BOARD = d; boardAt = Date.now(); boardErr = ""; } return BOARD; })
    .catch(function () { boardErr = "net"; return null; });
}
/** 불러오지 못했을 때 보여줄 화면. **여기서 다시 불러오지 않는다** —
 *  실패할 때마다 다시 그리면 무한 루프가 되어 입력창에 글자가 안 들어간다. */
function boardFail() {
  if (boardErr === "auth") {
    return '<div class="card lock"><div class="em">🔑</div>' +
      '<div class="t">암호가 맞지 않아요</div>' +
      '<div class="muted" style="margin:8px 0 18px">예전 링크가 저장돼 있는 것 같아요.<br>' +
      '<b>새로 받은 링크</b>를 눌러서 들어와 주세요.</div>' +
      '<div class="row" style="max-width:400px;margin:0 auto">' +
      '<button class="f1" id="tokClear">저장된 암호 지우고 다시 시작</button></div></div>';
  }
  return '<div class="card lock"><div class="em">📡</div>' +
    '<div class="t">연결하지 못했어요</div>' +
    '<div class="muted" style="margin:8px 0 18px">인터넷을 확인하고 다시 눌러주세요.</div>' +
    '<div class="row" style="max-width:400px;margin:0 auto">' +
    '<button class="f1" id="boardRetry">다시 시도</button></div></div>';
}
function starters() { return CH ? CH.chars.filter(function (c) { return c.unlock && c.unlock.t === "start"; }) : []; }
function takenBy(cid) {
  if (!BOARD || !BOARD.rows) return null;
  var r = BOARD.rows.filter(function (x) { return x.starter === cid && x.id !== BOARD.me; })[0];
  return r ? r.name : null;
}
function myStarter() {
  if (!BOARD || !BOARD.rows) return "";
  var r = BOARD.rows.filter(function (x) { return x.id === BOARD.me; })[0];
  return r ? (r.starter || "") : "";
}

function viewPick() {
  var list = starters();
  if (!list.length) return '<div class="card"><div class="empty">동료 목록을 불러오지 못했어요.</div></div>';
  var mine = myStarter();

  // 이름부터 정한다. 순위표에 이 이름으로 뜬다.
  if (!S.cfg.name) {
    return '<div class="card"><h2>이름을 정해요</h2>' +
      '<div class="muted" style="font-size:.9rem">순위표에 이 이름으로 나와요. 나중에 설정에서 바꿀 수 있어요.</div>' +
      '<div class="row" style="margin-top:12px"><input type="text" id="nmIn" class="f1" maxlength="12" ' +
      'placeholder="예: 지훈, 큰형, 단어왕" autocomplete="off"><button id="nmSave">정했어요</button></div>' +
      '<div class="note">본명이 아니어도 괜찮아요. 친구들이 알아볼 수 있는 이름이면 됩니다.</div></div>';
  }

  return '<div class="card"><div class="row" style="justify-content:space-between">' +
    '<h2 style="margin:0">함께 갈 동료를 고르세요</h2>' +
    '<span class="chip" id="nmEdit">' + esc(S.cfg.name) + ' ✎</span></div>' +
    '<div class="muted" style="font-size:.88rem">앞으로 이 친구를 키우게 됩니다. ' +
    '<b>먼저 고른 사람이 가져가요</b> — 다른 사람은 이 친구를 시작 동료로 쓸 수 없어요.<br>' +
    '<span class="dim">고르지 못한 친구도 나중에 도전 과제를 깨면 만날 수 있으니 너무 고민하지 마세요.</span></div></div>' +
    '<div class="dex">' + list.map(function (c) {
      var who = takenBy(c.id), on = mine === c.id;
      return '<div class="dcell' + (who ? " lock" : "") + (on ? " now" : "") + '" data-pick="' + c.id + '">' +
        '<div class="art">' + art(c, 0) + '</div>' +
        '<div class="nm">' + esc(c.stages[0].name) + '</div>' +
        '<div class="lv">' + (who ? '<span class="dim">' + esc(who) + ' 가 데려감</span>'
          : on ? '<span style="color:var(--ok)">내 동료</span>' : '<span class="tag C">고르기</span>') + '</div></div>';
    }).join("") + '</div>' +
    '<div class="card"><h2>어떤 친구인가요?</h2>' + list.map(function (c) {
      var who = takenBy(c.id);
      return '<div class="li"><div class="mid"><div class="lw">' + esc(c.stages[0].name) +
        ' <span class="dim" style="font-weight:600;font-size:.8rem">→ ' +
        esc(c.stages[1].name) + ' → ' + esc(c.stages[2].name) + '</span></div>' +
        '<div class="lk">' + esc(c.desc) + '</div>' +
        (who ? '<div class="dim" style="font-size:.74rem">' + esc(who) + ' 가 데려갔어요 · 나중에 「' +
          esc(c.alt.label) + '」 로 만날 수 있어요</div>' : "") + '</div></div>';
    }).join("") +
    '<div class="note"><b>등급은 희귀도 표시일 뿐 성능 차이가 없습니다.</b> ' +
    '공격력은 레벨과 외운 단어 수로만 정해져요 — 누구를 골라도 불리하지 않아요.</div></div>';
}
function claimStarter(cid) {
  return fetch(Q("&claim=" + encodeURIComponent(cid)), { method: "POST" })
    .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
    .then(function (x) {
      if (!x.ok) {
        if (x.d.error === "taken") alert(esc(x.d.by) + " 님이 이미 데려갔어요. 다른 친구를 골라보세요.");
        else if (x.d.error === "already chosen") alert("이미 시작 동료를 골랐어요.");
        else alert("고르지 못했습니다. 잠시 후 다시 시도해 주세요.");
        return loadBoard(true).then(function () { rerender(); });
      }
      grantChar(cid); S.game.partner = cid; touch(); flush();
      return loadBoard(true).then(function () {
        var c = charOf(cid);
        fullscreen('<div><div class="art"><div class="rays"></div>' + art(c, 0) + '</div>' +
          '<div class="big">' + esc(c.stages[0].name) + ' 와(과) 함께!</div>' +
          '<div class="sub">' + esc(c.desc || "") + '<br><br>' +
          '이제 <b>실력 시험</b>이에요. 관문을 하나씩 이기면서<br>어디서 시작할지 정합니다.</div></div>',
          function () { location.hash = S.cfg.start ? "#/" : "#/test"; });
      });
    })
    .catch(function () { alert("연결에 실패했습니다."); });
}

function viewRank() {
  if (!BOARD) {
    if (boardErr) return boardFail();
    if (boardTry === 0) loadBoard().then(function () { rerender(); });
    return '<div class="card"><div class="empty">불러오는 중…</div></div>';
  }
  var rows = (BOARD.rows || []).slice();
  var KEYS = [
    { k: "lv", t: "레벨", s: "가장 높은 동료" },
    { k: "tro", t: "트로피", s: "이긴 보스 수" },
    { k: "seen", t: "본 단어", s: "한 번 이상 만난 단어" },
    { k: "mature", t: "외운 단어", s: "완전히 외운 단어" },
    { k: "dex", t: "도감", s: "모은 동료 수" },
    { k: "streak", t: "연속", s: "연속 학습 일수" }
  ];
  var sortKey = rankSort;
  rows.sort(function (a, b) { return (b[sortKey] || 0) - (a[sortKey] || 0) || (b.xp || 0) - (a.xp || 0); });

  /* ── 오늘의 대결 ────────────────────────────────────────────────
     여기가 경쟁의 자리다. 절대 실력이 아니라 **그날 자기 평소보다 얼마나 잘했나**로
     줄을 세우므로, 본 단어가 117개인 아이도 324개인 형을 이길 수 있다. */
  var td = today();
  var duels = rows.filter(function (r) { return r.duel && r.duel[0] === td; })
    .sort(function (a, b) { return b.duel[1] - a.duel[1]; });
  var meRow = rows.filter(function (r) { return r.id === slot; })[0] || {};
  var myD = meRow.duel && meRow.duel[0] === td ? meRow.duel[1] : null;
  var tookToday = (S.game.duel || [])[2] === td;
  var MEDAL = ["🥇", "🥈", "🥉"];
  var duelCard = '<div class="card" style="border-color:var(--gold)">' +
    '<div class="row" style="justify-content:space-between"><h2 style="margin:0">⚔️ 오늘의 대결</h2>' +
    (myD === null ? '<button class="sm" id="duelGo">' + DUEL_N + '문항 도전</button>'
      : '<span class="chip on">내 점수 ' + myD + '</span>') + '</div>' +
    (duels.length
      ? '<div style="margin-top:8px">' + duels.map(function (r, i) {
        var mineRow = r.id === slot;
        // 내가 이겼고, 아직 오늘 안 데려왔고, 상대에게 여유가 있으면 도전장이 열린다
        var canTake = !mineRow && myD !== null && myD > r.duel[1] && !tookToday && (r.dex || 0) > 2;
        return '<div class="li"><span style="flex:none;width:26px">' + (MEDAL[i] || (i + 1)) + '</span>' +
          '<div class="mid"><div class="lw">' + esc(r.name || "?") +
          (mineRow ? ' <span class="dim" style="font-size:.72rem">나</span>' : "") + '</div>' +
          '<div class="dim" style="font-size:.74rem">' + r.duel[1] + '점 · 도감 ' + (r.dex || 0) + '종</div></div>' +
          (canTake ? '<button class="sm" data-take="' + esc(r.id) + '">데려오기</button>'
            : mineRow ? "" : '<span class="dim" style="font-size:.72rem">' +
              (myD === null ? "먼저 도전" : tookToday ? "오늘 완료" : myD <= r.duel[1] ? "점수 부족" : "여유 없음") +
              '</span>') + '</div>';
      }).join("") + '</div>'
      : '<div class="dim" style="font-size:.82rem;margin-top:8px">아직 아무도 안 했어요. 먼저 해보세요!</div>') +
    '<div class="note" style="margin-top:9px">점수는 <b>내 평소보다 얼마나 잘했나</b>로 매겨요. ' +
    '단어를 적게 배웠어도 <b>오늘 열심히 하면 1등</b>할 수 있어요.<br>' +
    '이기면 상대 동료를 하루 <b>한 명</b> 데려올 수 있어요 — 함께 다니는 동료와 마지막 2종은 못 데려와요. ' +
    '<b>다시 이기면 되찾을 수 있어요.</b></div></div>';

  return duelCard +
    '<div class="card tight"><div class="row" style="justify-content:space-between">' +
    '<h2 style="margin:0">순위표</h2>' +
    '<button class="ghost sm" id="rkRef">새로고침</button></div>' +
    '<div class="chips" style="margin-top:9px">' + KEYS.map(function (x) {
      return '<span class="chip' + (sortKey === x.k ? " on" : "") + '" data-rk="' + x.k + '">' + x.t + '</span>';
    }).join("") + '</div></div>' +
    '<div class="card">' + rows.map(function (r, i) {
      var c = r.partner ? charOf(r.partner) : (r.starter ? charOf(r.starter) : null);
      var me = r.id === BOARD.me;
      var medal = ["🥇", "🥈", "🥉"][i] || (i + 1) + "위";
      return '<div class="li"' + (me ? ' style="background:color-mix(in srgb,var(--acc) 8%,transparent);border-radius:10px;padding-left:8px;padding-right:8px"' : "") + '>' +
        '<span style="min-width:34px;font-weight:800;font-size:.92rem">' + medal + '</span>' +
        '<div style="flex:none;width:44px;height:44px;border-radius:11px;background:var(--panel2);position:relative;overflow:hidden">' +
        (c ? art(c, G.stageOf(r.plv || 1)) : "") + '</div>' +
        '<div class="mid"><div class="lw">' + esc(r.name || "?") + (me ? ' <span class="dim" style="font-size:.72rem;font-weight:600">나</span>' : "") +
        // 칭호는 **남이 봐야** 모으고 싶어진다. 순위표가 그 자리다.
        (r.title ? ' <span class="chip" style="font-size:.64rem;padding:1px 7px;font-weight:700">' + esc(r.title) + '</span>' : "") + '</div>' +
        '<div class="lk">' + (c ? esc(stageName(c, r.plv || 1)) + " Lv." + (r.plv || 1) : '<span class="dim">아직 시작 안 함</span>') + '</div>' +
        '<div class="dim" style="font-size:.74rem">🏆 ' + (r.tro || 0) + ' · 📖 ' + (r.dex || 0) + ' · 🔥 ' + (r.streak || 0) + '일</div></div>' +
        '<div style="text-align:right"><div class="mono" style="font-size:1.25rem;font-weight:800">' + (r[sortKey] || 0) + '</div>' +
        // KEYS 의 s(설명)를 실제로 쓴다. 왼쪽에 "포포 Lv.3" 이 있는데 오른쪽에도 그냥
    // 「레벨」이라고 쓰면 왜 숫자가 다른지 알 수가 없다 — "최고 레벨" 이면 설명이 된다.
    '<div class="dim" style="font-size:.68rem">' +
    esc((KEYS.filter(function (x) { return x.k === sortKey; })[0] || {}).s || "") + '</div></div></div>';
    }).join("") + '</div>' +
    // 전원 0 이면 왜 0 인지 알려준다. 안 그러면 고장난 것처럼 보인다.
    (rows.length && rows.every(function (r) { return !(r[sortKey] > 0); })
      ? '<div class="note">' + (sortKey === "mature"
        ? '<b>아직 아무도 없어요.</b> 「외운 단어」는 같은 단어를 <b>며칠 간격으로 여러 번</b> 맞혀야 올라가요 — 빨라도 2~3주 걸립니다. 그동안은 「본 단어」나 「레벨」로 겨뤄보세요.'
        : '아직 아무도 없어요.') + '</div>'
      : "") +
    '<div class="note">순위표에는 <b>이름·레벨·트로피·본 단어·외운 단어 수</b>만 올라가요. ' +
    '학습 기록과 내 단어는 각자 것이라 남이 볼 수 없습니다.</div>';
}
/* 기본 정렬은 **첫날부터 값이 다른 것**이어야 한다.
   「외운 단어」는 간격 21일 이상이라 아무리 빨라도 16일, 보통은 50일이 걸린다.
   그걸 기본으로 두면 처음 한 달 내내 전원 0 으로 보인다 (실제로 "왜 0이냐"는 말이 나왔다). */
var rankSort = "lv";

/* ── 도감 ────────────────────────────────────────────────────────── */
var dexOpen = null;
var dexTab = "char";              // char = 동료 · root = 어근
function viewDex() {
  if (!CH) return '<div class="card"><div class="empty">불러오는 중…</div></div>';
  var tabs = '<div class="chips" style="margin-bottom:10px">' +
    '<span class="chip' + (dexTab === "char" ? " on" : "") + '" data-dtab="char">동료</span>' +
    '<span class="chip' + (dexTab === "root" ? " on" : "") + '" data-dtab="root">어근·접사</span>' +
    '<span class="chip' + (dexTab === "gear" ? " on" : "") + '" data-dtab="gear">장비·칭호</span></div>';
  if (dexTab === "root") return tabs + viewRootDex();
  if (dexTab === "gear") return tabs + viewGearDex();
  var have = Object.keys(S.game.chars).length;
  var grid = '<div class="card tight"><div class="row" style="justify-content:space-between">' +
    '<h2 style="margin:0">도감</h2><span class="mono" style="font-weight:800">' + have + ' / ' + CH.chars.length + '</span></div>' +
    '<div class="bar"><i style="width:' + pct(have, CH.chars.length) + '%"></i></div></div>' +
    '<div class="dex">' + CH.chars.map(function (c) {
      var ow = owned(c.id), met = !ow && S.game.met && S.game.met[c.id];
      var lv = charLv(c.id), st = G.stageOf(lv);
      return '<div class="dcell' + (ow ? "" : met ? " met" : " lock") + (S.game.partner === c.id ? " now" : "") + '" data-dex="' + c.id + '">' +
        '<div class="art">' + art(c, ow ? st : 0, ow ? "" : "gray") + '</div>' +
        '<div class="nm">' + esc(ow ? stageName(c, lv) : met ? c.stages[0].name : "???") + '</div>' +
        '<div class="lv">' + (ow ? "Lv." + lv : met ? '<span class="dim">만난 적 있음</span>'
          : '<span class="tag ' + c.tier + '">' + c.tier + '</span>') + '</div></div>';
    }).join("") + '</div>';
  return tabs + grid + (dexOpen ? dexDetail(dexOpen) : "") + skillPanel();
}

/* 어근 도감 — 모은 것이 아니라 **자란 것**을 보여준다.
   레벨이 오르면 그 어근의 새 단어에 실마리가 붙으므로,
   여기는 "앞으로 뭘 읽을 수 있게 되는가" 를 보는 자리다. */
var ROOT_LVN = ["아직", "만남", "익히는 중", "익힘", "통달"];
function viewRootDex() {
  if (!RT || !RT.groups) {
    return '<div class="card"><div class="empty">어근 자료를 불러오지 못했어요.</div></div>';
  }
  var gs = RT.groups.slice().sort(function (a, b) {
    var la = (ROOTLV[a.id] || {}).lv || 0, lb = (ROOTLV[b.id] || {}).lv || 0;
    return lb - la || (a.kr < b.kr ? -1 : 1);
  });
  var done = gs.filter(function (g) { return ((ROOTLV[g.id] || {}).lv || 0) >= 3; }).length;

  var head = '<div class="card tight"><div class="row" style="justify-content:space-between">' +
    '<h2 style="margin:0">어근</h2><span class="mono" style="font-weight:800">' + done + ' / ' + gs.length + '</span></div>' +
    '<div class="bar"><i style="width:' + pct(done, gs.length) + '%"></i></div>' +
    '<div class="note" style="margin:8px 0 0">어근이 <b>익히는 중</b>이 되면 그 뿌리의 ' +
    '<b>새 단어에도 실마리가 붙어요.</b> 처음 보는 단어를 쪼개 읽게 되는 지점입니다.</div></div>';

  var list = '<div class="card">' + gs.map(function (g) {
    var r = ROOTLV[g.id] || { n: 0, k: 0, m: 0, lv: 0 };
    var own = rootOwner(g.id);
    var mine = own && owned(own.id);
    return '<div class="li"' + (r.lv ? "" : ' style="opacity:.55"') + '>' +
      '<span class="mk" style="flex:none;width:34px;height:34px;border-radius:9px;display:grid;' +
      'place-items:center;font-weight:800;font-size:.78rem;background:' +
      (r.lv >= 3 ? "color-mix(in srgb,var(--ok) 22%,transparent);color:var(--ok)"
        : r.lv >= 2 ? "color-mix(in srgb,var(--acc) 20%,transparent);color:var(--acc)"
          : "var(--panel2);color:var(--tx3)") + '">' + (r.lv ? "Lv" + r.lv : "—") + '</span>' +
      '<div class="mid"><div class="lw">' + esc((g.stems || []).join(" · ")) +
      ' <span class="dim" style="font-weight:600;font-size:.82rem">' + esc(g.kr) + '</span></div>' +
      '<div class="lk">' + esc(ROOT_LVN[r.lv]) + ' · 떠올릴 수 있는 단어 ' + r.k + '/' + r.n +
      (r.m ? ' · 완전히 외움 ' + r.m : "") +
      (g.latin ? ' <span class="dim">(' + esc(g.latin) + ')</span>' : "") + '</div>' +
      '<div class="bar" style="margin:5px 0 0"><i style="width:' + pct(r.k, r.n) + '%"></i></div>' +
      (own ? '<div class="dim" style="font-size:.72rem;margin-top:3px">' +
        (mine ? '알려준 친구 ' + esc(stageName(own, charLv(own.id))) : '<span class="dim">아직 못 만난 친구가 알려줍니다</span>') +
        '</div>' : "") + '</div>' +
      (S.game.roots && S.game.roots[g.id]
        ? '<span class="st mature">' + esc(S.game.roots[g.id]) + '</span>' : "") + '</div>';
  }).join("") + '</div>';

  var af = '<div class="card"><h2>접사</h2>' +
    '<div class="muted" style="font-size:.84rem">단어 앞뒤에 붙어 뜻을 바꾸는 조각들이에요. ' +
    '외우는 것이 아니라 <b>읽을 때 떠올리는 것</b>입니다.</div>' +
    (RT.affixes || []).map(function (a) {
      var own = affixOwner(a.id);
      var ex = (a.inList && a.inList.length ? a.inList : a.ex || []).slice(0, 4);
      return '<div class="li"><span class="mk" style="flex:none;width:auto;padding:0 9px;height:30px;' +
        'border-radius:9px;display:grid;place-items:center;font-weight:800;font-size:.8rem;' +
        'background:var(--panel2)">' + esc(a.type === "pre" ? a.id + "-" : "-" + a.id) + '</span>' +
        '<div class="mid"><div class="lw" style="font-size:.92rem">' + esc(a.kr) + '</div>' +
        '<div class="lk">' + ex.map(esc).join(", ") +
        (own && owned(own.id) ? ' <span class="dim">· ' + esc(stageName(own, charLv(own.id))) + '</span>' : "") +
        '</div></div></div>';
    }).join("") + '</div>';

  return head + list + af;
}

function dexDetail(id) {
  var c = charOf(id); if (!c) return "";
  var ow = owned(id), lv = charLv(id), xp = charXp(id), lp = G.levelProgress(xp), evo = G.toNextEvo(xp);
  var b = bossList().filter(function (x) { return x.c.id === id; })[0];
  return '<div class="card" id="dexd"><div class="row" style="justify-content:space-between">' +
    '<h2 style="margin:0">' + esc(ow ? stageName(c, lv) : "???") + ' <span class="tag ' + c.tier + '">' + c.tier + '</span></h2>' +
    '<button class="ghost sm" id="dexClose">닫기</button></div>' +
    '<div class="row" style="gap:12px;align-items:flex-start;margin-top:8px">' +
    (c.stages || []).map(function (s, i) {
      var un = ow && G.stageOf(lv) >= i;
      return '<div style="text-align:center;flex:1"><div style="position:relative;aspect-ratio:1">' +
        art(c, i, un ? "" : "dark") + '</div>' +
        '<div style="font-size:.76rem;font-weight:800;margin-top:4px">' + esc(un ? s.name : "???") + '</div>' +
        '<div class="dim" style="font-size:.7rem">Lv.' + s.lv + '</div></div>';
    }).join("") + '</div>' +
    (ow
      ? '<div class="bar xp" style="margin-top:12px"><i style="width:' + lp.pct + '%"></i></div>' +
        '<div class="dim" style="font-size:.78rem">Lv.' + lv + (lp.need ? ' · ' + lp.cur + '/' + lp.need + ' XP' : " · 최고 레벨") +
        (evo ? ' · Lv.' + evo.lv + ' 에 진화 (' + evo.xp + ' XP 남음)' : "") + '</div>' +
        '<div class="note">' + esc(c.desc || "") + '</div>' +
        (S.game.partner === id ? '<div class="row" style="margin-top:10px"><button class="ghost f1" disabled>지금 함께 다니는 중</button></div>'
          : '<div class="row" style="margin-top:10px"><button class="f1" data-partner="' + id + '">이 친구와 함께 다니기</button></div>')
      : '<div class="note"><b>아직 못 만난 친구예요.</b><br>' +
        (b ? esc(b.c.boss.name) + ' 을(를) 이기면 함께 다닐 수 있어요.<br><span class="dim">' + esc(bossNeed(b)) + '</span>'
           : "특별한 조건이 필요해요.") + '</div>') + '</div>';
}
function skillPanel() {
  if (!CH) return "";
  var have = Object.keys(S.game.skills);
  if (!have.length) return '<div class="card"><h2>기술</h2><div class="empty">보스를 이기면 기술을 배워요.</div></div>';
  return '<div class="card"><h2>기술 <span class="dim" style="font-size:.8rem;font-weight:600">— 3개까지 장착</span></h2>' +
    CH.skills.filter(function (s) { return S.game.skills[s.id]; }).map(function (s) {
      var on = (S.game.equip || []).indexOf(s.id) >= 0;
      return '<div class="li"><div class="mid"><div class="lw">「' + esc(s.name) + '」</div>' +
        '<div class="lk">' + esc(s.desc) + '</div></div>' +
        '<button class="' + (on ? "" : "ghost ") + 'sm" data-skill="' + s.id + '">' + (on ? "장착 중" : "장착") + '</button></div>';
    }).join("") + '</div>';
}

/* ══════════════════════════════════════════════════════════════════
   학원 세트 — 하루치 단어 묶음

   학원 단어의 진짜 문제는 **시험 보고 나면 다 잊는 것**이다.
   그래서 시험까지는 하루 3회독으로 벼락치기를 돕고,
   3회독이 끝나면 그 단어들을 SRS 로 넘겨 장기 기억으로 붙잡는다.

   3회독을 마치기 전에는 SRS 큐에 넣지 않는다 — 매일 80개가 그대로 쌓이면
   일주일 만에 복습 큐가 터져서 아이가 포기한다.
   ══════════════════════════════════════════════════════════════════ */
var RUNS = [
  { n: 1, name: "훑어보기", desc: "뜻을 보면서 빠르게 한 바퀴" },
  { n: 2, name: "골라내기", desc: "4개 중에 고르기" },
  { n: 3, name: "직접 쓰기", desc: "첫 글자만 보고 써보기" }
];

/* 형식이 제각각인 붙여넣기를 받아낸다.
   손으로 친 목록뿐 아니라 **사진에서 읽어온 글자**도 받아야 한다.
   폰 기본 기능(아이폰 라이브 텍스트 / 안드로이드 렌즈)으로 읽으면 이런 모양이 나온다.

     1. abandon            ← 영어만 한 줄
     버리다, 포기하다        ← 한글만 다음 줄        → 짝지어 붙인다
     1 abandon 버리다  41 negotiate 협상하다        → 2단 인쇄물, 쪼갠다

   구분자는 **띄어쓰기로 감싸인 것만** 인정한다 — 안 그러면 well-being 이 well 로 잘린다. */
var HAN = /[가-힣]/;
var ENG = /[A-Za-z]/;

/** "1 abandon 버리다 41 negotiate 협상하다" 처럼 한 줄에 여러 개가 붙은 것을 쪼갠다 */
function splitColumns(ln) {
  // 한글 뒤에 곧바로 "번호 + 영어" 가 또 나오면 거기서 자른다.
  // lookbehind (?<=) 는 ES2018 이라 iOS 16.3 이하에서 **파일 전체가 파싱 실패**한다.
  // 앞글자를 캡처해서 되붙이는 방식으로 같은 일을 한다. lookahead 는 ES5 라 그대로 둔다.
  var parts = [], last = 0, m;
  var re = /([가-힣.,)\]])\s+(?=\d{1,3}\s*[.)\]]?\s*[A-Za-z])/g;
  while ((m = re.exec(ln)) !== null) {
    parts.push(ln.slice(last, m.index + m[1].length));
    last = re.lastIndex;
  }
  if (!parts.length) return [ln];
  parts.push(ln.slice(last));
  return parts;
}

/** 한 줄에서 표제어와 뜻을 뽑는다. 못 뽑으면 null. */
function splitOne(ln) {
  ln = ln.replace(/^\s*\d+\s*[.)\]:\-]?\s*/, "").trim();       // "1." "12)" "3-" 제거
  if (!ln || !ENG.test(ln)) return null;
  var w, k;
  var sep = ln.match(/^(.*?)(?:\s+[-–—~]\s+|\s*[:：=|]\s*|\t+|\s{2,})(.*)$/);
  if (sep && /^[A-Za-z]/.test(sep[1].trim())) { w = sep[1]; k = sep[2]; }
  else {
    var mm = ln.match(/^([A-Za-z][A-Za-z'’.\- ]*?)(?=\s*[^A-Za-z'’.\-\s]|\s*$)/);
    w = mm ? mm[1] : ln;
    k = ln.slice(w.length);
  }
  w = String(w).trim().toLowerCase()
    .replace(/[^a-z'’\- ]/g, "").replace(/\s+/g, " ")
    .replace(/^[-'’\s]+|[-'’\s]+$/g, "");
  k = String(k || "").trim().replace(/^[\-–—~:：=|\s]+/, "").trim();
  if (!w || !/^[a-z]/.test(w)) return null;
  return { w: w, k: k };
}

function parseWords(text) {
  var lines = String(text).split(/[\n\r]+/).map(function (x) { return x.trim(); });
  var out = [], seen = {};

  for (var i = 0; i < lines.length; i++) {
    var ln = lines[i];
    if (!ln) continue;
    var cols = splitColumns(ln);
    for (var c = 0; c < cols.length; c++) {
      var r = splitOne(cols[c]);
      if (!r) continue;

      // 뜻이 비었고 **다음 줄이 한글만** 이면 그 줄을 뜻으로 삼는다.
      // 사진에서 읽으면 영어와 뜻이 줄로 갈리는 일이 아주 흔하다.
      if (!r.k && c === cols.length - 1) {
        var nx = lines[i + 1];
        if (nx && HAN.test(nx) && !ENG.test(nx.replace(/[a-z]{1,2}\./gi, ""))) {
          r.k = nx.replace(/^\s*\d+\s*[.)\]:\-]?\s*/, "").trim();
          i++;                                              // 그 줄은 소비한다
        }
      }
      if (seen[r.w]) continue;
      seen[r.w] = 1; out.push(r);
    }
  }
  return out;
}
function previewSet(text) {
  var p = parseWords(text), filled = 0, blank = 0, dup = 0;
  var have = {}; (S.my || []).forEach(function (m) { have[m.w.toLowerCase()] = 1; });
  p.forEach(function (x) {
    if (have[x.w]) { dup++; return; }
    var db = allWords().filter(function (d) { return d.w.toLowerCase() === x.w; })[0];
    if (x.k) return;
    if (db) filled++; else blank++;
  });
  return { n: p.length, filled: filled, blank: blank, dup: dup };
}
function nextMyId() {
  var mx = 0;
  (S.my || []).forEach(function (m) { var n = +String(m.i).slice(1); if (n > mx) mx = n; });
  return function () { return "m" + String(++mx).padStart(4, "0"); };
}
function addSet(name, text, xd) {
  var parsed = parseWords(text);
  if (!parsed.length) return null;
  var gen = nextMyId(), ids = [], added = 0, filled = 0, blank = 0;
  var byWord = {}; (S.my || []).forEach(function (m) { byWord[m.w.toLowerCase()] = m; });

  parsed.forEach(function (x) {
    var ex = byWord[x.w];
    if (ex) { if (ids.indexOf(ex.i) < 0) ids.push(ex.i); if (x.k && !ex.k) { ex.k = x.k; } return; }
    var db = allWords().filter(function (d) { return d.w.toLowerCase() === x.w; })[0];
    var id = gen();
    var rec = db
      ? { i: id, w: db.w, p: db.p, s: db.s, k: x.k || db.k, e: db.e, ek: db.ek, add: today() }
      : { i: id, w: x.w, p: "", s: "", k: x.k || "", e: "", ek: "", add: today() };
    if (db && !x.k) filled++;
    if (!rec.k) blank++;
    S.my.push(rec); byWord[x.w] = rec; MAP[id] = rec; ids.push(id); added++;
  });

  var sid = "d" + String(Date.now()).slice(-9);
  S.sets.push({
    i: sid, n: name || (new Date().getMonth() + 1) + "/" + new Date().getDate() + " 학원",
    d: today(), w: ids, r: [0, 0, 0], done: 0,
    xd: xd || ""                                  // 학원 시험 예정일. 이게 있으면 회독을 날짜로 나눠준다
  });
  touch();
  return { id: sid, n: ids.length, added: added, filled: filled, blank: blank };
}
function setOf(id) { return (S.sets || []).filter(function (x) { return x.i === id; })[0] || null; }
function openSets() { return (S.sets || []).filter(function (x) { return !x.done; }); }
function setPct(s) { return pct(s.r[0] + s.r[1] + s.r[2], s.w.length * 3); }
function setRunReady(s, run) { return run === 1 || s.r[run - 2] >= Math.ceil(s.w.length * 0.6); }

/* ── 시험까지 남은 날에 맞춰 회독을 나눠준다 ─────────────────────────
   같은 3회독이라도 **30분에 몰아서 하는 것과 3일에 나눠 하는 것은 다음날 점수가 다르다.**
   몰아서 하면 그 자리 정답률은 높은데 하룻밤 자고 나면 무너진다.

   그렇다고 막지는 않는다 — 시험 전날 밤 11시에 처음 여는 아이도 있다.
   **권장할 뿐 잠그지 않는다.**

     남은 날 3일 이상  하루에 한 단계   (1회독 → 2회독 → 3회독 → 모의시험)
     남은 날 2일       하루에 두 단계
     남은 날 1일 이하  전부 오늘

   s.lp = [날짜, 그날 끝낸 단계 수] 로 오늘 몫을 셌는지 본다.            */
var STEPS = ["1회독 훑어보기", "2회독 골라내기", "3회독 직접 쓰기", "🎯 모의 시험"];

/** 시험까지 남은 날. 시험일이 없으면 null */
function daysLeft(s) {
  if (!s.xd) return null;
  return Math.max(0, eday(s.xd) - eday());
}

/** 이 세트의 다음 단계 (0~3), 다 끝났으면 4 */
function setStep(s) {
  var need = Math.ceil(s.w.length * 0.8);
  if (s.r[0] < need) return 0;
  if (s.r[1] < need) return 1;
  if (s.r[2] < need) return 2;
  if (!s.ok || (s.m || []).length) return 3;
  return 4;
}

/** 오늘 이 세트로 뭘 해야 하나 */
function setPlan(s) {
  var L = daysLeft(s);
  var step = setStep(s);
  var perDay = L === null ? 99 : L >= 3 ? 1 : L === 2 ? 2 : 99;
  var lp = s.lp || ["", 0];
  var doneToday = lp[0] === today() ? lp[1] : 0;
  return {
    left: L,                                   // 시험까지 남은 날 (null = 미정)
    step: step,                                // 다음 단계 0~3, 4 = 준비 끝
    perDay: perDay,                            // 오늘 권장 단계 수
    doneToday: doneToday,
    // 오늘 몫을 다 했는데 날이 남았다 — 여기서 멈추는 쪽이 점수가 더 잘 나온다
    enough: step < 4 && doneToday >= perDay,
    over: L !== null && L === 0               // 오늘이 시험날
  };
}

/** 한 단계를 끝냈다고 기록한다 */
function bumpStep(s) {
  var lp = s.lp || ["", 0];
  s.lp = lp[0] === today() ? [lp[0], lp[1] + 1] : [today(), 1];
}

/** D-3 · D-1 · D-DAY 배지 */
function ddayChip(s) {
  var L = daysLeft(s);
  if (L === null) return "";
  var t = L === 0 ? "오늘 시험!" : L === 1 ? "내일 시험" : "D-" + L;
  return '<span class="st ' + (L <= 1 ? "learn" : "") + '">' + t + '</span>';
}

/** 3회독이 끝나면 SRS 로 넘긴다 — 여기가 학원 단어를 장기 기억으로 붙잡는 지점이다 */
function graduateSet(s) {
  if (s.done) return 0;
  var pass = s.r[2] >= Math.ceil(s.w.length * 0.8);
  var n = 0;
  s.w.forEach(function (id) {
    if (S.srs[id] && S.srs[id][4] > 0) return;                  // 이미 SRS 에 있으면 건드리지 않는다
    S.srs[id] = pass ? [2, 25, 3, eday() + 3, 3, 0] : [1, 22, 1, eday() + 1, 3, 1];
    n++;
  });
  s.done = 1;
  s.w.forEach(function (id) { delete S.cram[id]; });
  G.addXp(S, 200);
  touch();
  return n;
}

function viewMy() {
  var sets = (S.sets || []).slice().reverse();
  var open = openSets();
  var noK = myWords().filter(function (m) { return !m.k; });

  // 사진을 읽고 나면 붙여넣기 칸 대신 **고르는 목록**을 보여준다
  if (CAM.pick) return viewCamPick() + setCards();

  var add = '<div class="card"><h2>오늘 외울 단어 넣기</h2>' +
    '<div class="muted" style="font-size:.86rem">학원에서 받은 종이를 <b>사진으로 찍거나</b> ' +
    '목록을 <b>그대로 붙여넣으세요.</b> 번호·하이픈·콜론 다 알아서 걸러냅니다.</div>' +

    // 카메라는 **세트 이름 바로 옆**에 둔다. 종이를 찍는 것이 기본 동선이다.
    '<div class="row" style="margin:10px 0 0"><input type="text" id="setName" class="f1" ' +
    'placeholder="세트 이름 (비우면 오늘 날짜)" autocomplete="off">' +
    '<button class="ghost" id="camGo" title="종이 사진 찍기" ' +
    'style="flex:none;padding:0 14px;font-size:1.25rem" aria-label="종이 사진 찍기">📷</button></div>' +
    '<input type="file" id="camFile" accept="image/*" capture="environment" style="display:none">' +

    examDayRow() +

    (CAM.busy
      ? '<div class="note" style="margin-top:10px"><div class="row" style="align-items:center">' +
        '<div class="f1"><b>사진에서 단어를 읽는 중…</b> ' +
        '<span class="dim">보통 5~10초 걸려요.</span></div>' +
        '<button class="ghost sm" id="camStop">그만</button></div></div>'
      : '') +
    (CAM.err ? '<div class="note" style="color:var(--warn);margin-top:10px">' + esc(CAM.err) + '</div>' : "") +

    '<textarea id="myIn" placeholder="1. abandon - 버리다&#10;2. brave : 용감한&#10;&#10;사진에서 복사한 것도 그대로 붙여넣으세요" style="margin-top:8px"></textarea>' +
    '<div id="prev" class="dim" style="font-size:.8rem;margin-top:6px"></div>' +
    '<div class="row" style="margin-top:8px"><button id="setAdd">세트 만들기</button>' +
    '<button class="ghost" id="myAdd">세트 없이 낱개로</button></div>' +
    '<div class="note">교과서 3,560단어에 있는 단어는 <b>뜻·발음·예문이 저절로</b> 채워져요. ' +
    '뜻을 안 적어도 됩니다.</div>' +

    '<div class="row" style="margin-top:10px"><button class="ghost f1" id="camHelp" ' +
    'style="font-size:.82rem">📷 가 잘 안 될 때 — 폰으로 직접 읽기</button></div>' +
    (myCamHelp ? '<div class="note" style="line-height:1.75">' +
      '<b>아이폰</b> — 카메라로 종이를 찍기 → 사진 앱에서 열기 → 오른쪽 아래 <b>글자 인식 아이콘</b>(⿻) 누르기 → ' +
      '글자 길게 눌러 <b>전체 선택</b> → <b>복사</b> → 여기에 붙여넣기<br><br>' +
      '<b>안드로이드</b> — 카메라로 찍기 → 갤러리에서 <b>구글 렌즈</b>(◎) 누르기 → <b>텍스트</b> 탭 → ' +
      '<b>모두 선택</b> → <b>복사</b> → 여기에 붙여넣기</div>' : "") +
    '</div>';

  var fix = noK.length ? '<div class="card" style="border-color:var(--warn)">' +
    '<h2>뜻이 비어 있는 단어 ' + noK.length + '개</h2>' +
    '<div class="muted" style="font-size:.84rem">뜻이 없으면 <b>골라내기·직접 쓰기</b>를 못 해요. 채워주세요.</div>' +
    noK.slice(0, 20).map(function (m) {
      return '<div class="row" style="margin-top:7px"><span style="min-width:110px;font-weight:800">' + esc(m.w) + '</span>' +
        '<input type="text" class="f1" data-fix="' + m.i + '" placeholder="뜻" autocomplete="off"></div>';
    }).join("") +
    '<div class="row" style="margin-top:9px"><button id="fixSave">저장</button>' +
    (noK.length > 20 ? '<span class="dim" style="font-size:.8rem">20개씩 보여줍니다</span>' : "") + '</div></div>' : "";

  return add + fix + setCards() +
    (open.length ? "" : '<div class="note">세트를 만들면 <b>하루 3회독</b>으로 외우고, ' +
      '끝나면 자동으로 복습 목록에 들어가 <b>잊을 때쯤 다시 나옵니다.</b></div>');
}

/* 시험 날짜 — 이게 있어야 회독을 날짜로 나눠줄 수 있다.
   학원 단어는 대개 **다음날 시험**이라 「내일」을 기본으로 잡아 둔다.
   날짜를 안 넣어도 세트는 만들어진다 (그때는 예전처럼 한 번에 다 할 수 있다). */
var newXd = null;                    // null = 아직 안 고름 → 내일로 친다
var setXdOpen = "";                  // 세트 화면에서 날짜 고르기를 편 세트 id
function xdVal() { return newXd === null ? dayPlus(1) : newXd; }
function dayPlus(n) { return ymd(new Date(Date.now() + n * 86400000)); }

function examDayRow() {
  var v = xdVal();
  var opt = function (n, t) {
    var d = n < 0 ? "" : dayPlus(n);
    return '<button class="chip' + (v === d ? " on" : "") + '" data-xd="' + d + '">' + t + '</button>';
  };
  return '<div style="margin-top:10px"><div class="dim" style="font-size:.8rem;margin-bottom:5px">' +
    '학원 시험이 언제예요? <b>날짜를 넣으면 며칠에 나눠서 외우게</b> 짜드려요.</div>' +
    '<div class="row" style="flex-wrap:wrap;gap:6px">' +
    opt(0, "오늘") + opt(1, "내일") + opt(2, "모레") + opt(3, "3일 뒤") + opt(7, "일주일 뒤") +
    opt(-1, "안 정함") + '</div>' +
    (v ? '<div class="dim" style="font-size:.76rem;margin-top:5px">' + esc(v) + ' · ' +
      esc(planHint(Math.max(0, eday(v) - eday()))) + '</div>' : "") + '</div>';
}

/** 남은 날에 따라 어떻게 나눠줄지 한 줄로 알려준다 */
function planHint(L) {
  return L >= 3 ? "하루에 한 단계씩 — 가장 잘 외워지는 방법이에요"
    : L === 2 ? "오늘 1·2회독, 내일 3회독과 모의 시험"
      : L === 1 ? "오늘 전부 하고, 내일 아침에 모의 시험 한 번 더"
        : "오늘 다 해야 해요. 바로 시작합시다";
}

/** 만들어 둔 세트 목록. 사진 고르기 화면에서도 아래에 그대로 보인다. */
function setCards() {
  var sets = (S.sets || []).slice().reverse();
  if (!sets.length) return "";
  return '<div class="card"><h2>세트 ' + sets.length + '개</h2>' +
    sets.map(function (s) {
      return '<div class="li"><div class="mid"><div class="lw">' + esc(s.n) +
        (s.done ? ' <span class="st mature">시험 끝</span>' : "") + '</div>' +
        '<div class="lk">' + s.w.length + '개 · ' + esc(s.d) + '</div>' +
        '<div class="bar" style="margin:5px 0 0"><i style="width:' + setPct(s) + '%"></i></div>' +
        '<div class="dim" style="font-size:.72rem">1회독 ' + s.r[0] + ' · 2회독 ' + s.r[1] +
        ' · 3회독 ' + s.r[2] + ' / ' + s.w.length + '</div></div>' +
        '<a href="#/set/' + s.i + '"><button class="' + (s.done ? "ghost " : "") + 'sm">' +
        (s.done ? "보기" : "이어하기") + '</button></a></div>';
    }).join("") + '</div>';
}

function viewSet(id) {
  var s = setOf(id);
  if (!s) return '<div class="card"><div class="empty">세트를 찾을 수 없어요.</div></div>';
  var full = s.w.length;
  var words = s.w.map(wordOf).filter(Boolean);
  var noK = words.filter(function (w) { return !w.k; }).length;

  var pl = setPlan(s);
  return '<div class="card"><div class="row" style="justify-content:space-between">' +
    '<h2 style="margin:0">' + esc(s.n) + ' ' + ddayChip(s) + '</h2>' +
    '<a href="#/my"><button class="ghost sm">목록</button></a></div>' +
    '<div class="dim" style="font-size:.82rem">' + full + '개 · ' + esc(s.d) +
    (s.xd ? ' · 시험 ' + esc(s.xd) : "") + '</div>' +
    '<div class="bar big" style="margin-top:10px"><i style="width:' + setPct(s) + '%"></i></div>' +
    '<div class="dim" style="font-size:.78rem">전체 진행 ' + setPct(s) + '%</div>' +

    // 오늘 뭘 해야 하는지 한 줄로 — 아이가 화면을 열자마자 보는 것이다
    (pl.step >= 4
      ? '<div class="note" style="color:var(--ok)"><b>준비 끝!</b> ' +
        (pl.left === null || pl.left > 0 ? '시험 전에 모의 시험 한 번만 더 보면 완벽해요.' : '잘 보고 오세요!') + '</div>'
      : pl.enough
        // 막지는 않는다. 계속할 수 있고, 다만 왜 멈추는 게 나은지 알려준다.
        ? '<div class="note" style="color:var(--ok)"><b>오늘 몫은 다 했어요.</b> ' +
          '내일 「' + STEPS[pl.step] + '」을 하면 훨씬 잘 외워져요 — ' +
          '몰아서 하면 그 자리에선 잘 맞는데 자고 나면 무너집니다. ' +
          '<span class="dim">그래도 계속하고 싶으면 아래에서 하면 됩니다.</span></div>'
        : '<div class="note"><b>오늘 할 일 — ' + esc(STEPS[pl.step]) + '</b>' +
          (pl.left === null ? "" : '<br><span class="dim">' + esc(planHint(pl.left)) + '</span>') + '</div>') +

    '<div class="row" style="margin-top:8px"><button class="ghost sm" id="setXd">시험 날짜 ' +
    (s.xd ? '바꾸기 (' + esc(s.xd) + ')' : '정하기') + '</button></div>' +
    (setXdOpen === s.i ? examDayRow() +
      '<div class="row" style="margin-top:8px"><button class="sm" data-setxd="' + s.i + '">이 날짜로</button></div>' : "") +
    (noK ? '<div class="note" style="color:var(--warn)">뜻이 빈 단어가 ' + noK + '개 있어요. ' +
      '<a href="#/my">채우러 가기</a></div>' : "") + '</div>' +

    '<div class="card"><h2>회독</h2>' + RUNS.map(function (r) {
      var got = s.r[r.n - 1], done = got >= Math.ceil(full * 0.8);
      var ready = setRunReady(s, r.n);
      return '<div class="li"><span class="mk" style="flex:none;width:30px;height:30px;border-radius:9px;' +
        'display:grid;place-items:center;font-weight:800;background:' +
        (done ? "color-mix(in srgb,var(--ok) 22%,transparent);color:var(--ok)" : "var(--panel2);color:var(--tx3)") + '">' +
        (done ? "✓" : r.n) + '</span>' +
        '<div class="mid"><div class="lw">' + r.n + '회독 · ' + r.name + '</div>' +
        '<div class="lk">' + r.desc + '</div>' +
        '<div class="bar" style="margin:5px 0 0"><i style="width:' + pct(got, full) + '%"></i></div>' +
        '<div class="dim" style="font-size:.72rem">' + got + ' / ' + full + '</div></div>' +
        '<button class="' + (ready && !done ? "" : "ghost ") + 'sm" data-run="' + s.i + '|' + r.n + '"' +
        (ready ? "" : " disabled") + '>' + (done ? "다시" : ready ? "시작" : "잠김") + '</button></div>';
    }).join("") +
    (setRunReady(s, 2) ? "" : '<div class="note">1회독을 60% 이상 하면 2회독이 열려요.</div>') + '</div>' +

    examCard(s) +

    (s.done
      ? '<div class="card"><div class="note" style="color:var(--ok);margin:0"><b>시험 준비 끝!</b> ' +
        '이 단어들은 이제 복습 목록에 들어가 잊을 때쯤 다시 나옵니다.</div></div>'
      : '<div class="card"><h2>학원 시험 끝났나요?</h2>' +
        '<div class="muted" style="font-size:.86rem">시험을 봤으면 여기를 누르세요. ' +
        '이 단어들이 <b>복습 목록으로 넘어가</b> 3일 뒤부터 점점 긴 간격으로 다시 나옵니다. ' +
        '학원 단어를 오래 기억하게 만드는 게 이 사이트의 진짜 일이에요.</div>' +
        '<div class="row" style="margin-top:10px"><button class="f1" data-grad="' + s.i + '">' +
        '시험 봤어요 — 복습으로 넘기기</button></div></div>') +

    '<div class="card"><h2>단어 ' + full + '개</h2>' + words.map(function (w) {
      var sr = S.srs[w.i];
      return '<div class="li"><div class="mid"><div class="lw">' + esc(w.w) +
        ' <button class="spk" data-sayw="' + esc(w.w) + '">🔊</button></div>' +
        '<div class="lk">' + esc(w.k || "(뜻 없음)") + '</div></div>' +
        (sr ? '<span class="st ' + (isMature(w.i) ? "mature" : "learn") + '">' +
          (isMature(w.i) ? "완전히 외움" : "복습 중") + '</span>' : "") + '</div>';
    }).join("") + '</div>' +
    '<div class="card"><h2>친구에게 주기</h2>' +
    '<div class="muted" style="font-size:.86rem">같은 학원 친구가 있으면 아래를 복사해서 주세요. ' +
    '붙여넣기 한 번이면 같은 세트가 생깁니다.</div>' +
    '<textarea id="shareOut" readonly style="min-height:90px">' +
    esc(words.map(function (w) { return w.w + " " + (w.k || ""); }).join("\n")) + '</textarea>' +
    '<div class="row" style="margin-top:8px"><button class="ghost" id="shareCopy">복사하기</button></div></div>';
}

/* 모의 시험 카드 — 학원 시험지와 **같은 조건**으로 재는 자리.
   회독은 연습이고 이건 시험이다. 둘을 섞으면 아이가 자기 실력을 모른 채 시험장에 간다.

     · 뜻만 보고 영어 철자를 쓴다 (한→영). 학원 시험이 가장 흔히 그렇다
     · **첫 글자 힌트가 없다.** 연습(3회독)에는 있고 여기엔 없다
     · 틀려도 그 자리에서 다시 안 낸다 — 다시 내면 점수가 실력이 아니게 된다
     · 끝나면 점수와 틀린 목록이 나오고, **다 맞을 때까지** 틀린 것만 반복한다 */
function examCard(s) {
  var full = s.w.length;
  var ready = s.r[2] >= Math.ceil(full * 0.6);        // 3회독을 60% 는 해야 재는 의미가 있다
  var t = s.t, miss = (s.m || []).length;
  var score = t ? pct(t[0], t[1]) : -1;

  return '<div class="card' + (s.ok && !miss ? ' ok' : '') + '"><h2>🎯 모의 시험</h2>' +
    '<div class="muted" style="font-size:.86rem">학원 시험지와 <b>똑같은 조건</b>이에요 — ' +
    '뜻만 보고 영어 철자를 씁니다. <b>첫 글자 힌트가 없어요.</b><br>' +
    '여기서 100점이 나와야 학원에서도 100점입니다.</div>' +

    (score >= 0
      ? '<div class="stats" style="margin-top:12px">' +
        '<div class="stat"><div class="k">지난 점수</div><div class="v mono">' + score + '</div><div class="n">점</div></div>' +
        '<div class="stat"><div class="k">맞은 개수</div><div class="v mono">' + t[0] + '</div><div class="n">/ ' + t[1] + '</div></div>' +
        '<div class="stat"><div class="k">남은 단어</div><div class="v mono">' + miss + '</div></div></div>' +
        '<div class="bar big" style="margin-top:8px"><i style="width:' + score + '%"></i></div>'
      : "") +

    (miss
      ? '<div class="row" style="margin-top:12px"><button class="f1" data-exretry="' + s.i + '">' +
        '못 외운 ' + miss + '개만 다시</button></div>' +
        '<div class="row" style="margin-top:8px"><button class="ghost f1" data-exam="' + s.i + '">' +
        '전체 ' + full + '개 다시 보기</button></div>'
      : '<div class="row" style="margin-top:12px"><button class="f1" data-exam="' + s.i + '"' +
        (ready ? "" : " disabled") + '>' +
        (ready ? (score >= 0 ? '한 번 더 보기' : '시험 보기 (' + full + '개)') : '3회독을 60% 하면 열려요') +
        '</button></div>') +

    (s.ok && !miss
      ? '<div class="note" style="color:var(--ok)"><b>전부 맞혔어요.</b> ' +
        '자고 일어나서 한 번 더 보면 시험장에서도 그대로 나옵니다.</div>'
      : score >= 0 && miss
        ? '<div class="note">틀린 것만 잡으면 됩니다. ' +
          '<b>다 맞을 때까지</b> 반복하는 게 100점의 방법이에요.</div>'
        : '') + '</div>';
}

/* ── 커리큘럼 단어 ───────────────────────────────────────────────── */
var wq = "", wfilter = "all", wgrade = "", mapOpen = {};
function viewWords() {
  var pool = allWords();
  if (wgrade) pool = pool.filter(function (w) { return w.g === wgrade; });
  if (wq) {
    var q = wq.toLowerCase();
    pool = pool.filter(function (w) { return w.w.toLowerCase().indexOf(q) >= 0 || (w.k || "").indexOf(wq) >= 0 || (w.r || "").indexOf(q) >= 0; });
  }
  if (wfilter === "new") pool = pool.filter(function (w) { return !S.srs[w.i]; });
  else if (wfilter === "learn") pool = pool.filter(function (w) { return S.srs[w.i] && !isMature(w.i); });
  else if (wfilter === "mature") pool = pool.filter(function (w) { return isMature(w.i); });
  else if (wfilter === "wrong") pool = pool.filter(function (w) { var s = S.srs[w.i]; return s && s[5] > 0; });
  else if (wfilter === "star") pool = pool.filter(function (w) { return S.star[w.i]; });

  var FIL = [["all", "전체"], ["new", "아직 안 봄"], ["learn", "외우는 중"], ["mature", "완전히 외움"], ["wrong", "틀린 적 있음"], ["star", "★"]];
  var head = '<div class="card tight">' +
    '<input type="text" id="wq" placeholder="영어·한국어·어근으로 찾기" value="' + esc(wq) + '">' +
    '<div class="chips" style="margin-top:9px">' + FIL.map(function (f) {
      return '<span class="chip' + (wfilter === f[0] ? " on" : "") + '" data-wf="' + f[0] + '">' + f[1] + '</span>';
    }).join("") + '</div>' +
    '<div class="chips" style="margin-top:6px"><span class="chip' + (!wgrade ? " on" : "") + '" data-wg="">전 학년</span>' +
    IX.grades.map(function (g) {
      return '<span class="chip' + (wgrade === g.g ? " on" : "") + '" data-wg="' + g.g + '">' + g.short + '</span>';
    }).join("") + '</div>' +
    '<div class="dim" style="font-size:.78rem;margin-top:8px">' + pool.length + '개</div></div>';

  return head + '<div class="card">' + (pool.length ? pool.slice(0, 300).map(function (w) {
    var s = S.srs[w.i], stt = !s ? "" : isMature(w.i) ? "mature" : s[5] > 0 ? "wrong" : "learn";
    var lbl = !s ? "안 봄" : isMature(w.i) ? "완전히 외움" : s[5] > 0 ? "틀린 적 " + s[5] : "외우는 중";
    return '<div class="li"><div class="mid"><div class="lw">' + esc(w.w) +
      ' <button class="spk" data-sayw="' + esc(w.w) + '">🔊</button>' +
      (S.star[w.i] ? ' <span style="color:var(--gold)">★</span>' : "") + '</div>' +
      '<div class="lk">' + esc(w.k) + k2Html(w) + '</div>' +
      '<div class="dim" style="font-size:.76rem">' + esc((gradeOf(w.g) || {}).short + " " + unitShort(w.g, w.mo)) +
      (w.r ? " · 어근 " + esc(w.r) : "") + '</div></div>' +
      '<span class="st ' + stt + '">' + lbl + '</span>' +
      '<button class="' + (S.cram[w.i] ? "" : "ghost ") + 'sm" data-tog="' + w.i + '">집중</button></div>';
  }).join("") + (pool.length > 300 ? '<div class="note">300개까지만 보여줍니다. 검색으로 좁혀보세요.</div>' : "")
    : '<div class="empty">해당하는 단어가 없어요.</div>') + '</div>';
}

/* ── 기록 ────────────────────────────────────────────────────────── */
function viewStats() {
  var days = [], t = eday();
  for (var i = 363; i >= 0; i--) days.push(dayStr(t - i));
  var max = 1; days.forEach(function (d) { var v = (S.daily[d] || [0])[0]; if (v > max) max = v; });
  var heat = '<div class="heat">' + days.map(function (d) {
    var v = (S.daily[d] || [0])[0];
    var l = !v ? 0 : v >= max * 0.75 ? 4 : v >= max * 0.5 ? 3 : v >= max * 0.25 ? 2 : 1;
    return '<i data-l="' + l + '" title="' + d + ' ' + v + '문항"></i>';
  }).join("") + '</div>';

  var mat = matureCount(), seen = Object.keys(S.srs).length, all = allWords().length;
  var tot = 0, cor = 0;
  Object.keys(S.daily).forEach(function (k) { tot += S.daily[k][0]; cor += S.daily[k][1]; });

  // 앞으로 30일 복습 예정
  var fut = [];
  for (var d = 0; d < 30; d++) fut.push(0);
  Object.keys(S.srs).forEach(function (id) { var g = S.srs[id][3] - t; if (g >= 0 && g < 30) fut[g]++; });
  var fmax = Math.max.apply(null, fut.concat([1]));

  var wrong = Object.keys(S.srs).filter(function (id) { return S.srs[id][5] > 0 && wordOf(id); })
    .sort(function (a, b) { return S.srs[b][5] - S.srs[a][5]; }).slice(0, 30);
  var stuckN = leechAll().length;

  return '<div class="card"><h2>매일 얼마나 했나</h2>' + heat +
    '<div class="dim" style="font-size:.76rem;margin-top:6px">최근 1년 · 하루 최고 ' + max + '문항</div></div>' +
    '<div class="cols"><div>' +
    '<div class="card"><h2>지금까지</h2><div class="stats">' +
    '<div class="stat"><div class="k">완전히 외움</div><div class="v mono">' + mat + '</div><div class="n">/ ' + all + '</div></div>' +
    '<div class="stat"><div class="k">본 단어</div><div class="v mono">' + seen + '</div><div class="n">' + pct(seen, all) + '%</div></div>' +
    '<div class="stat"><div class="k">전체 정답률</div><div class="v mono">' + pct(cor, tot) + '%</div><div class="n">' + tot + '문항</div></div>' +
    '</div><div class="bar" style="margin-top:10px"><i style="width:' + pct(mat, all) + '%"></i></div>' +
    '<div class="dim" style="font-size:.76rem">외운 비율 ' + pct(mat, all) + '%</div></div>' +
    '<div class="card"><h2>내 최고 기록</h2>' +
    '<div class="li"><span class="mid">최고 콤보</span><b class="mono">' + (S.game.best.combo || 0) + '</b></div>' +
    '<div class="li"><span class="mid">하루 최다 문항</span><b class="mono">' + (S.game.best.day || 0) + '</b></div>' +
    '<div class="li"><span class="mid">최장 연속</span><b class="mono">' + (S.game.streak[0] || 0) + '일</b></div>' +
    (S.game.best.clear ? '<div class="li"><span class="mid">최단 보스 클리어</span><b class="mono">' + S.game.best.clear + '문항</b></div>' : "") +
    '</div></div><div>' +
    '<div class="card"><h2>앞으로 30일 복습량</h2>' +
    '<div style="display:flex;align-items:flex-end;gap:2px;height:80px">' + fut.map(function (v, i) {
      return '<div title="' + i + '일 뒤 ' + v + '개" style="flex:1;background:var(--acc);opacity:' +
        (v ? .35 + .65 * v / fmax : .1) + ';height:' + Math.max(3, Math.round(v / fmax * 80)) + 'px;border-radius:2px"></div>';
    }).join("") + '</div>' +
    '<div class="dim" style="font-size:.76rem;margin-top:6px">가장 많은 날 ' + fmax + '개</div></div>' +
    '<div class="card"><h2>자주 틀리는 단어</h2>' +
    (stuckN ? '<div class="note" style="margin:0 0 8px">그중 <b>' + stuckN + '개</b>는 ' +
      '<b>고집쟁이</b>로 따로 빼뒀어요. 복습을 다 잡아먹지 않게 <b>하루 ' + LEECH_DAY + '개씩</b>만 나오고, ' +
      '문제에 어근·예문 실마리가 같이 나옵니다. <b>3번 연속 맞히면</b> 원래대로 돌아와요.</div>' : "") +
    (wrong.length ? wrong.map(function (id) {
      var w = wordOf(id), s = S.srs[id], lv = leechLv(id);
      return '<div class="li"><div class="mid"><div class="lw">' + esc(w.w) +
        (lv === 3 ? ' <span class="st wrong">고집쟁이</span>' : "") + '</div>' +
        '<div class="lk">' + esc(w.k) + '</div></div>' +
        '<span class="st wrong">' + s[5] + '/' + s[4] + '</span>' +
        '<button class="' + (S.cram[id] ? "" : "ghost ") + 'sm" data-tog="' + id + '">집중</button></div>';
    }).join("") : '<div class="empty">아직 없어요.</div>') + '</div></div></div>';
}

/* ── 설정 ────────────────────────────────────────────────────────── */
/* ── 상점 ─────────────────────────────────────────────────────────
   **자기 탭이다.** 처음엔 ⚙️ 설정 안에 넣었다가 "어디서 사?" 를 들었다 —
   아이가 설정을 뒤질 리가 없다. 파는 게 생기면 파는 자리도 보여야 한다.

   XP 는 「공부하면 쌓이는 숫자」인데 나가는 구멍이 없어 불어나기만 했다
   (실측 10,738 / 13,875 / 2,902). 포인트를 따로 만들지 않고 XP 와 같이
   적립해 쓰는 자리만 냈다. xp 는 누적으로 남으므로 **사도 레벨은 안 내려간다.** */
/* ── 장비·칭호 도감 ─────────────────────────────────────────────────
   **없는 것을 실루엣으로 보여주는 게 도감의 전부다.** 가진 것만 보여주면
   그건 목록이지 도감이 아니다. 무기 6종은 상점에 값까지 다 보이지만,
   칭호 30종은 뭐가 있는지 모르는 채로 뽑으므로 여기서 채워가는 맛이 난다. */
function viewGearDex() {
  var own = S.game.own || {}, got = titleGot(), all = titleAll();
  var gear = '<div class="card"><div class="row" style="justify-content:space-between">' +
    '<h2 style="margin:0">장비</h2><span class="mono" style="font-weight:800">' +
    Object.keys(own).length + ' / ' + G.WEAP.length + '</span></div>' +
    G.WEAP.map(function (wp) {
      var have = !!own[wp.id], on = S.game.weap === wp.id;
      return '<div class="li"><span style="flex:none;width:30px;font-size:1.15rem' +
        (have ? '' : ';filter:grayscale(1) opacity(.3)') + '">' + (wp.kind === "s" ? "⚔️" : "🛡️") + '</span>' +
        '<div class="mid"><div class="lw"' + (have ? '' : ' style="color:var(--tx3)"') + '>' +
        esc(have ? wp.name : "？？？") +
        (on ? ' <span class="chip on" style="font-size:.64rem;padding:1px 7px">드는 중</span>' : "") + '</div>' +
        '<div class="dim" style="font-size:.74rem">' + (wp.kind === "s" ? "공격력" : "체력") +
        ' ×' + wp.mul.toFixed(2) + (have ? "" : ' · ' + wp.cost.toLocaleString() + 'pt') + '</div></div>' +
        (have && !on ? '<button class="sm" data-weap="' + wp.id + '">들기</button>'
          : have ? '<button class="ghost sm" data-weap="">벗기</button>' : "") + '</div>';
    }).join("") + '</div>';

  var tt = '<div class="card"><div class="row" style="justify-content:space-between">' +
    '<h2 style="margin:0">칭호</h2><span class="mono" style="font-weight:800">' +
    got.length + ' / ' + all.length + '</span></div>' +
    (S.game.title ? '<div class="dim" style="font-size:.8rem;margin-top:4px">지금 「' +
      esc(S.game.title) + '」 을(를) 달고 있어요 — 순위표에 보여요</div>' : "") +
    '<div class="chips" style="margin-top:9px">' + all.map(function (t) {
      var have = got.indexOf(t) >= 0;
      if (!have) return '<span class="chip" style="opacity:.34">？？？</span>';
      return '<span class="chip' + (S.game.title === t ? " on" : "") + '" data-title="' + esc(t) + '">' +
        esc(t) + '</span>';
    }).join("") + '</div>' +
    (got.length
      ? '<div class="note">눌러서 바꿔 달 수 있어요.' +
        (S.game.title ? ' <button class="ghost sm" id="ttOff" style="margin-left:6px">떼기</button>' : '') + '</div>'
      : '<div class="note">🏪 상점의 <b>칭호 상자</b>를 열면 하나씩 나와요.</div>') + '</div>';
  return gear + tt;
}

/* ── 칭호 상자 ──────────────────────────────────────────────────────
   **중복이 안 나온다.** 열 때마다 반드시 안 가진 것이 하나 나온다.

   중복이 나오는 뽑기는 도박 구조다 — 돈을 내고 아무것도 못 얻을 수 있고,
   그 「못 얻음」이 다시 사게 만드는 게 상품이다. 초4·중1 이 쓰는 앱에서
   그 갈고리를 만들 이유가 없다. 중복을 없애면 손해가 사라지고
   「뭐가 나올까」 하는 재미만 남는다.

   칭호는 **그림이 0장**이라 서른 종이든 백 종이든 비용이 같고,
   힘이 안 붙어서 밸런스를 안 건드린다 (포인트로 세지는 일이 안 생긴다). */
var TITLE_BOX_COST = 1000;
function titleAll() { return (CH && CH.titles) || []; }
function titleGot() { return S.game.tt || []; }
function titleLeft() {
  var got = titleGot();
  return titleAll().filter(function (t) { return got.indexOf(t) < 0; });
}
function viewShop() {
  var all = titleAll(), got = titleGot(), left = titleLeft();
  var poor = (S.game.pt || 0) < TITLE_BOX_COST;
  var boxCard = '<div class="card" style="border-color:var(--gold)">' +
    '<div class="row" style="justify-content:space-between"><h2 style="margin:0">🎁 칭호 상자</h2>' +
    '<span class="chip on">' + (S.game.pt || 0).toLocaleString() + ' pt</span></div>' +
    '<div class="bar" style="margin:9px 0 3px"><i style="width:' + pct(got.length, all.length) + '%"></i></div>' +
    '<div class="dim" style="font-size:.78rem">모은 칭호 <b>' + got.length + ' / ' + all.length + '</b>' +
    (S.game.title ? ' · 지금 「' + esc(S.game.title) + '」' : "") + '</div>' +
    (left.length
      ? '<div class="row" style="margin-top:10px"><button class="' + (poor ? "ghost " : "") + 'f1" id="openBox"' +
        (poor ? " disabled" : "") + '>상자 열기 (' + TITLE_BOX_COST.toLocaleString() + 'pt)</button></div>' +
        '<div class="note">열 때마다 <b>안 가진 칭호</b>가 하나 나와요 — 같은 게 또 나오는 일은 없어요.' +
        (poor ? '<br>' + (TITLE_BOX_COST - (S.game.pt || 0)).toLocaleString() + ' pt 더 모으면 열 수 있어요.' : '') +
        '</div>'
      : '<div class="note" style="color:var(--ok);margin-top:10px"><b>칭호를 전부 모았어요!</b> ' +
        '도감에서 마음에 드는 걸 골라 다세요.</div>') +
    '</div>';
  return boxCard +
    '<div class="card" style="border-color:var(--gold)"><div class="row" style="justify-content:space-between">' +
    '<h2 style="margin:0">🏪 상점</h2>' +
    '<span class="chip on">' + (S.game.pt || 0).toLocaleString() + ' pt</span></div>' +
    '<div class="dim" style="font-size:.78rem;margin-top:6px">공부해서 XP 를 받으면 포인트도 같이 쌓여요. ' +
    '써도 <b>레벨은 안 내려가요.</b></div>' +
    /* 무기 — **하나만 든다.** 「빨리 이길래, 안 질래?」 한 문장으로 설명되어야
       초4 가 고를 수 있다. 윗단계는 아랫단계를 가져야 살 수 있다. */
    '<div style="margin-top:10px">' + G.WEAP.map(function (wp) {
      var own = (S.game.own || {})[wp.id];
      var on = S.game.weap === wp.id;
      var lack = wp.need && !(S.game.own || {})[wp.need];
      var poor = (S.game.pt || 0) < wp.cost;
      return '<div class="li"><span style="flex:none;width:26px;font-size:1.1rem">' +
        (wp.kind === "s" ? "⚔️" : "🛡️") + '</span>' +
        '<div class="mid"><div class="lw">' + esc(wp.name) +
        (on ? ' <span class="chip on" style="font-size:.66rem;padding:2px 7px">드는 중</span>' : "") + '</div>' +
        '<div class="dim" style="font-size:.74rem">' +
        (wp.kind === "s" ? "공격력" : "체력") + ' ×' + wp.mul.toFixed(2) +
        ' · ' + wp.cost.toLocaleString() + 'pt' +
        (lack ? ' <span style="color:var(--warn)">— ' + esc(weapName(wp.need)) + ' 먼저</span>' : "") +
        '</div></div>' +
        (own
          ? (on ? '<button class="ghost sm" data-weap="">벗기</button>'
            : '<button class="sm" data-weap="' + wp.id + '">들기</button>')
          : '<button class="' + (!lack && !poor ? "" : "ghost ") + 'sm" data-buyw="' + wp.id + '"' +
            (!lack && !poor ? "" : " disabled") + '>사기</button>') + '</div>';
    }).join("") + '</div>' +
    '<div class="li" style="margin-top:8px"><div class="mid"><div class="lw">✏️ 이름변경권 ' +
    '<span class="dim" style="font-size:.76rem;font-weight:700">' + NAME_TICKET.toLocaleString() + ' pt</span></div>' +
    '<div class="dim" style="font-size:.76rem">가진 것 <b>' + nameTickets() + '장</b> · 이름을 한 번 바꿀 수 있어요</div></div>' +
    '<button class="' + ((S.game.pt || 0) >= NAME_TICKET ? "" : "ghost ") + 'sm" id="buyName"' +
    ((S.game.pt || 0) >= NAME_TICKET ? "" : " disabled") + '>사기</button></div>' +
    ((S.game.pt || 0) < NAME_TICKET
      ? '<div class="note">' + (NAME_TICKET - (S.game.pt || 0)).toLocaleString() + ' pt 더 모으면 살 수 있어요.</div>' : "") +
    '</div>' +
    '<div class="note">포인트는 <b>공부해서 XP 를 받을 때</b> 같이 쌓여요. ' +
    '대결·보스·구간 시험에서도 들어와요.</div>';
}
function viewSettings() {
  var vs = VOICES.map(function (v) {
    return '<option value="' + esc(v.name) + '"' + (S.cfg.voice === v.name ? " selected" : "") + '>' + esc(v.name) + '</option>';
  }).join("");
  var site = location.origin + location.pathname;
  // **자리 id 로 담는다.** 이름으로 담으면 별명을 바꾸는 순간 전에 복사해 둔
  // 링크·북마크가 전부 죽는다. 자리 id 는 안 바뀐다.
  var mine = slot ? site + "?u=" + encodeURIComponent(slot) : site;
  var me = partner();

  /* 지금 누구로 들어와 있나 — **맨 위에 둔다.**
     형제가 태블릿 하나를 같이 쓰면 사람을 바꾸는 것은 드문 일이 아니라 자주 하는 일이다.
     예전에는 「친구 부르기」 카드 안에 묻혀 있어서 찾을 수가 없었다. */
  return '<div class="card"><h2>지금 들어와 있는 사람</h2>' +
    '<div class="row" style="gap:12px;align-items:center;margin-top:6px">' +
    '<div style="flex:none;width:52px;height:52px;border-radius:14px;background:var(--panel2);' +
    'position:relative;overflow:hidden">' + (me ? art(me, G.stageOf(charLv(me.id))) : "") + '</div>' +
    '<div class="mid"><div style="font-size:1.15rem;font-weight:800">' + esc(S.cfg.name || "이름 없음") + '</div>' +
    '<div class="dim" style="font-size:.8rem">' +
    (me ? esc(stageName(me, charLv(me.id))) + ' Lv.' + charLv(me.id) + ' · ' : "") +
    '외운 단어 ' + matureCount() + '개</div></div></div>' +
    '<div class="row" style="margin-top:12px">' +
    '<button class="f1" id="whoOut">다른 사람으로 바꾸기</button></div>' +
    '<div class="note">기록은 서버에 그대로 남아요. 다시 <b>이름과 비밀번호 4자리</b>를 넣으면 돌아옵니다.<br>' +
    '<span class="dim" style="font-size:.74rem">화면 버전 ' + esc(BUILD) + '</span></div></div>' +

    '<div class="card" style="border-color:var(--acc)"><h2>주소</h2>' +
    '<div class="muted" style="font-size:.86rem">주소만 알면 어디서든 들어올 수 있어요. ' +
    '<b>이름과 비밀번호 4자리</b>만 있으면 됩니다.</div>' +
    '<textarea id="inviteOut" readonly style="min-height:56px;font-size:.9rem">' + esc(site) + '</textarea>' +
    '<div class="row" style="margin-top:8px"><button class="ghost" id="inviteCopy">주소 복사</button>' +
    '<button class="ghost" id="mineCopy">내 이름까지 담아 복사</button></div>' +
    '<textarea id="mineOut" readonly style="display:none">' + esc(mine) + '</textarea>' +
    '<div class="note"><b>홈 화면에 추가</b> 해두면 앱처럼 열려요. ' +
    '아이폰은 그래야 저장소가 안 지워집니다.</div></div>' +

    '<div class="card"><h2>친구 부르기</h2>' +
    '<div class="muted" style="font-size:.86rem">주소를 알려주고 <b>가입 코드</b>도 같이 알려주세요. ' +
    '가입 코드는 처음 만들 때만 필요합니다.</div>' +
    '<div class="row" style="margin-top:10px"><button class="ghost" id="tidyBtn">빈 자리 정리</button></div>' +
    '<div class="note">가입 코드를 모르면 새 계정을 만들 수 없어요. 아이들에게는 알려주지 마세요 — ' +
    '가입할 때 어른이 직접 넣어주면 됩니다.</div></div>' +
    '<div class="card"><h2>학습량</h2>' +
    '<label>하루 새 단어 <b>' + cfgN("new", 20) + '개</b></label>' +
    '<input type="range" id="cNew" min="0" max="100" step="5" value="' + cfgN("new", 20) + '" style="min-height:auto;padding:0">' +
    '<label style="margin-top:12px">하루 복습 상한 <b>' + cfgN("rev", 200) + '개</b></label>' +
    '<input type="range" id="cRev" min="20" max="200" step="10" value="' + cfgN("rev", 200) + '" style="min-height:auto;padding:0">' +
    '<div class="note">상한이 있어야 밀려도 끝낼 수 있는 크기가 됩니다. 넘친 만큼은 내일로 넘어가요.</div></div>' +

    '<div class="card"><h2>소리</h2>' +
    // **되는지 안 되는지를 먼저 보여준다.** 눌렀는데 조용하면 고장인지 기기 문제인지 모른다.
    (ttsBad === 2
      ? '<div class="note" style="color:var(--warn);margin:0 0 10px"><b>이 기기에서 발음이 안 나요.</b><br>' +
        '· 아이폰 — 설정 › 손쉬운 사용 › 콘텐츠 말하기 에서 <b>영어 음성</b>을 받아주세요<br>' +
        '· 안드로이드 — 설정 › 언어 › 음성 › <b>Google 음성 인식</b> 설치<br>' +
        '· 카카오톡·네이버 앱 안에서 열면 소리가 막힙니다. <b>크롬·사파리로 열어주세요</b></div>'
      : ttsBad === 1
        ? '<div class="note" style="color:var(--ok);margin:0 0 10px">이 기기에서 발음이 잘 나와요 ✓</div>'
        : '<div class="note" style="margin:0 0 10px">아래 <b>소리 시험</b>을 눌러 이 기기에서 나는지 확인해 보세요.</div>') +
    '<div class="dim" style="font-size:.76rem;margin-bottom:8px">찾은 목소리 ' + VOICES.length + '개' +
    (VOICES.length ? "" : ' — <b>하나도 없으면 소리가 안 납니다</b>') + '</div>' +
    '<div class="row"><button class="' + (S.cfg.tts ? "" : "ghost ") + 'sm" id="cTts">발음 ' + (S.cfg.tts ? "켬" : "끔") + '</button>' +
    '<button class="' + (S.cfg.sfx ? "" : "ghost ") + 'sm" id="cSfx">효과음 ' + (S.cfg.sfx ? "켬" : "끔") + '</button>' +
    '<button class="' + (S.cfg.auto !== 0 ? "" : "ghost ") + 'sm" id="cAuto">맞히면 자동으로 넘기기 ' +
    (S.cfg.auto !== 0 ? "켬" : "끔") + '</button></div>' +
    '<div class="note">맞히면 1.2초 뒤 저절로 넘어가요. <b>틀렸을 때는 안 넘어갑니다</b> — ' +
    '정답과 예문을 보는 그 순간이 제일 중요하거든요. 천천히 보고 싶으면 끄세요.</div>' +
    '<label style="margin-top:12px">말하기 속도</label>' +
    '<div class="chips">' + [[0.75, "느리게"], [0.85, "보통"], [1, "빠르게"]].map(function (r) {
      return '<span class="chip' + (Math.abs((S.cfg.rate || .85) - r[0]) < .01 ? " on" : "") + '" data-rate="' + r[0] + '">' + r[1] + '</span>';
    }).join("") + '</div>' +
    (vs ? '<label style="margin-top:12px">목소리</label><select id="cVoice"><option value="">기본</option>' + vs + '</select>' : "") +
    '<div class="row" style="margin-top:10px"><button class="ghost sm" id="cTest">들어보기</button></div></div>' +

    '<div class="card"><h2>보기</h2>' +
    '<label>글자 크기</label><div class="chips">' + [[1, "보통"], [2, "크게"], [3, "아주 크게"]].map(function (f) {
      return '<span class="chip' + ((S.cfg.font || 1) === f[0] ? " on" : "") + '" data-fsz="' + f[0] + '">' + f[1] + '</span>';
    }).join("") + '</div>' +
    '<div class="row" style="margin-top:12px"><button class="' + (S.cfg.motion ? "" : "ghost ") + 'sm" id="cMot">' +
    '움직이는 연출 ' + (S.cfg.motion ? "켬" : "끔") + '</button></div></div>' +

    '<div class="card"><div class="row" style="justify-content:space-between">' +
    '<div><b>🏪 상점</b><div class="dim" style="font-size:.8rem">이름변경권·무기는 상점에서 사요</div></div>' +
    '<a class="chip" href="#/shop">가기</a></div></div>' +
    '<div class="card"><h2>내 정보</h2>' +
    '<label>순위표에 뜰 이름 <span class="dim" style="font-weight:600">— 바꾸려면 이름변경권 1장 (지금 ' +
    nameTickets() + '장)</span></label>' +
    '<div class="row"><input type="text" id="nmSet" class="f1" maxlength="12" value="' + esc(S.cfg.name || "") + '" autocomplete="off">' +
    '<button class="' + (nameTickets() ? "" : "ghost ") + '" id="nmSetBtn">저장</button></div>' +
    '<div class="muted" style="font-size:.86rem;margin-top:12px">지금 시작 지점은 <b>' + esc(posLabel()) + '</b> 입니다.</div>' +
    '<div class="row" style="margin-top:8px"><button class="ghost" id="reTest">실력 시험 다시 보기</button></div>' +
    '<div class="note">다시 보면 시작 지점만 바뀝니다. <b>학습 기록과 동료는 그대로예요.</b></div></div>' +

    '<div class="card"><h2>백업</h2>' +
    '<div class="row"><button class="ghost" id="bkOut">파일로 내보내기</button>' +
    '<button class="ghost" id="bkIn">파일에서 가져오기</button>' +
    '<button class="ghost" id="bkRoll">서버 직전 버전으로</button></div>' +
    '<input type="file" id="bkFile" accept="application/json" style="display:none">' +
    '<div class="note">7개월치 기록이 서버 한 곳에 있습니다. 가끔 파일로 빼두세요.</div></div>' +

    '<div class="card"><h2 style="color:var(--bad)">초기화</h2>' +
    '<div class="row"><button class="ghost sm" id="rsStar">★ 전부 해제</button>' +
    '<button class="ghost sm" id="rsCram">집중 전부 해제</button>' +
    '<button class="danger sm" id="rsAll">학습 기록 전부 지우기</button></div>' +
    '<div class="note">전부 지우기는 되돌릴 수 없습니다. 오답과 별표 이력이 곧 우선순위의 연료입니다.</div></div>';
}

/* ══════════════════════════════════════════════════════════════════
   라우터
   ══════════════════════════════════════════════════════════════════ */
/* route() 가 자기 자신을 계속 불러 화면이 멈추는 사고가 두 번 있었다.
   원인을 그때그때 고치되, **어떤 버그가 있어도 화면은 살아 있어야 한다.**
   같은 순간에 너무 여러 번 불리면 멈추고 사람에게 알린다. */
var __rN = 0, __rT = 0;
function route() {
  if (!IX) return;
  var now = Date.now();
  if (now - __rT > 400) { __rN = 0; __rT = now; }
  if (++__rN > 30) {
    try { console.error("route 반복 감지", location.hash); } catch (e) {}
    $("app").innerHTML = '<div class="card lock"><div class="em">⚠️</div>' +
      '<div class="t">화면을 그리지 못했어요</div>' +
      '<div class="muted" style="margin:8px 0 18px">잠시 뒤 다시 열어주세요.</div>' +
      '<div class="row" style="max-width:360px;margin:0 auto">' +
      '<button class="f1" onclick="location.reload()">새로고침</button></div></div>';
    return;
  }
  var h = location.hash.replace(/^#/, "") || "/", html, nav = "home", wide = false;
  // 로그인 안 했으면 로그인 화면. 세션이 만료됐어도 여기로 돌아온다.
  if (!slot || !token || boardErr === "auth") {
    // 세션이 끊겼으면 **학습 기록까지** 지운다. 남겨두면 다음에 로그인하는
    // 사람이 앞사람 기록을 자기 서버 기록 위에 덮어쓴다 (로그아웃 경로와 같게 맞춘다).
    if (boardErr === "auth") {
      LS.del(LS_U); LS.del(LS_T); LS.del(LS_S);
      slot = ""; token = ""; EDIT = false; boardErr = ""; boardTry = 0;
      S = blank(); applyCfg();
    }
    $("app").className = "wrap narrow"; $("app").innerHTML = viewLock();
    $("foot").innerHTML = ""; navOn(""); bind(); return;
  }
  if (!CH) { $("app").innerHTML = '<div class="card"><div class="empty">불러오는 중…</div></div>'; return; }

  // 인트로 순서 — ① 닉네임 ② 시작 동료 선점 ③ 관문 격파로 시작 지점 정하기
  if (h !== "/settings") {
    if (!S.cfg.name || !Object.keys(S.game.chars).length) {
      if (h !== "/pick") { location.replace("#/pick"); return; }
    } else if (!S.cfg.start && h !== "/test") { location.replace("#/test"); return; }
    // **시작 동료를 이미 고른 사람은 선택 화면에 머물지 않는다.**
    // 부팅은 route() 를 먼저 부르고 pull() 이 나중에 끝난다. 연결이 느리면 그 사이
    // S 가 비어 있어 #/pick 으로 밀려나는데, 기록이 도착해도 그 화면에 갇혀 있었다.
    // (#/test 는 여기서 건드리지 않는다 — 설정의 「실력 재측정」이 일부러 들어간다.)
    else if (h === "/pick") { location.replace("#/"); return; }
  }

  /* **시험 도중에 나가면 전부 사라진다.** 점수는 끝까지 가야 남는다 —
     복습·회독과 달리 시험은 문항마다 저장할 것이 없기 때문이다.
     학습 화면에는 하단 탭이 그대로 있어서 홈을 한 번 누르면 끝이었다.
     되돌릴 수 없는 손실이니 한 번 물어본다. 「그만」 버튼은 이 앞에서 SESS 를
     비우고 나가므로 여기에 안 걸린다. */
  if (SESS && (SESS.mode === "exam" || SESS.mode === "duel") && SESS.done > 0 && h !== "/drill") {
    if (!confirm("시험을 그만둘까요?\n" + SESS.done + "문항까지 왔는데 점수는 안 남아요.")) {
      location.replace("#/drill"); return;
    }
    SESS = null;
  }

  var m;
  if (h === "/" || h === "") { html = viewHome(); nav = "home"; wide = true; }
  else if (h === "/drill") { html = viewDrill(); nav = "drill"; }
  else if (h === "/boss") { html = viewBoss(); nav = "boss"; }
  else if (h === "/dex") { html = viewDex(); nav = "dex"; wide = true; }
  else if (h === "/rank") { html = viewRank(); nav = "rank"; }
  else if (h === "/pick") { html = viewPick(); nav = ""; wide = true; }
  else if (h === "/my") { html = viewMy(); nav = "my"; }
  else if ((m = h.match(/^\/set\/(.+)$/))) { html = viewSet(m[1]); nav = "my"; }
  else if (h === "/words") { html = viewWords(); nav = "my"; }
  else if (h === "/stats") { html = viewStats(); nav = "stats"; wide = true; }
  else if (h === "/shop") { html = viewShop(); nav = "shop"; }
  else if (h === "/test") { html = viewTest(); nav = ""; }
  else if (h === "/settings") { html = viewSettings(); nav = "settings"; }
  else { html = viewHome(); nav = "home"; wide = true; }

  /* **지금 어느 화면인가를 html 에 남긴다.** 학습 화면에서만 상단을 눌러 줄 때 쓴다 —
     답하고 다음으로 넘어가면 goNext() 가 맨 위로 되돌리는데, 그 「맨 위」에
     보기가 안 들어오면 이번엔 아래로 스크롤해야 한다. 작은 화면(iPhone SE 급 463px)에서
     nav 35 + 진도 51 + 카드 210 + 보기 143 = 462px 로 4번 보기가 접힘선에 걸렸다. */
  document.documentElement.setAttribute("data-view", h === "/drill" ? "drill" : "");
  $("app").className = "wrap" + (wide ? "" : " narrow");
  $("app").innerHTML = html;
  $("foot").innerHTML = (nav === "drill" && SESS && !SESS.B) ? drillFoot() : "";
  navOn(nav); bind();
}
function navOn(n) {
  [].forEach.call(document.querySelectorAll("[data-nav]"), function (a) {
    a.classList.toggle("on", a.getAttribute("data-nav") === n);
  });
}
function drillFoot() {
  var p = partner(), lp = G.levelProgress(p ? charXp(p.id) : 0);
  var c = SESS.combo, mult = G.comboMult(c, S.game.equip);
  return '<div class="foot"><div class="footin">' +
    '<div class="mini">' + art(p, G.stageOf(lp.lv)) + '</div>' +
    '<div class="mid"><div class="l1"><span>' + esc(p ? stageName(p, lp.lv) : "") + ' Lv.' + lp.lv + '</span>' +
    '<span class="streak" style="font-size:.74rem">🔥' + (S.game.streak[0] || 0) + '</span>' +
    '<span class="sp"></span>' + (c > 1 ? '<span class="combo' + (c % 5 === 0 ? " hot" : "") + '">콤보 ×' + mult.toFixed(1) + '</span>' : "") + '</div>' +
    '<div class="bar xp" style="margin:3px 0"><i style="width:' + lp.pct + '%"></i></div>' +
    '<div class="l2">오늘 ' + SESS.done + '문항 · 정답률 ' + (SESS.done ? pct(SESS.correct, SESS.done) : 0) + '%</div></div>' +
    '<button class="ghost sm" id="quit">그만</button></div></div>';
}
function rerender() {
  var y = window.pageYOffset;
  var op = [].map.call(document.querySelectorAll("#app .grp"), function (e) { return e.classList.contains("open"); });
  route();
  [].forEach.call(document.querySelectorAll("#app .grp"), function (e, i) { if (op[i]) e.classList.add("open"); });
  window.scrollTo(0, y);
}

/* ══════════════════════════════════════════════════════════════════
   이벤트 바인딩
   ══════════════════════════════════════════════════════════════════ */
function bind() {
  // 한 군데서 예외가 나도 나머지 버튼이 전부 죽으면 안 된다 —
  // 화면이 통째로 "터치가 안 되는" 상태가 된다.
  try { bindAll(); } catch (e) {
    try { console.error("bind 실패", e); } catch (_) {}
    chip("bad", "화면 오류");
  }
}
function bindAll() {
  var app = $("app");

  /* ── 눌러야 하는데 <button> 이 아닌 것들 ──────────────────────────
     도감 칸(`div.dcell`)·도감 탭(`span.chip`)·아코디언 머리(`div.grph`)는
     클릭 핸들러만 있고 tabindex 가 없어 **키보드로 아예 닿지 않았다.**
     보스 목록은 학년별 아코디언이고 접힌 몸통은 `display:none` 이라,
     머리에 못 닿으면 **보스 버튼 전체에 못 닿는다.**
     전역 단축키(1~4·Space)는 `#/drill` 에서만 도므로 여기와 겹치지 않는다. */
  [].forEach.call(app.querySelectorAll("[data-dex],[data-dtab],[data-pick],.grph"), function (e) {
    if (/^(BUTTON|A|INPUT|SELECT|TEXTAREA)$/.test(e.tagName)) return;
    e.setAttribute("tabindex", "0");
    if (!e.getAttribute("role")) e.setAttribute("role", "button");
    var grp = e.classList.contains("grph") ? e.parentNode : null;
    if (grp) e.setAttribute("aria-expanded", grp.classList.contains("open") ? "true" : "false");
    e.onkeydown = function (ev) {
      if (ev.key !== "Enter" && ev.key !== " ") return;
      ev.preventDefault(); e.click();
      if (grp) e.setAttribute("aria-expanded", grp.classList.contains("open") ? "true" : "false");
    };
  });

  /* ── 로그인 · 회원가입 ─────────────────────────────────────────── */
  [].forEach.call(app.querySelectorAll("[data-who]"), function (b) {
    b.onclick = function () {
      LOGIN = { who: b.getAttribute("data-who") || "", u: b.getAttribute("data-u") || "", mode: "login" };
      rerender();
    };
  });
  if ($("suOpen")) $("suOpen").onclick = function () { LOGIN = { who: "", u: "", mode: "signup" }; rerender(); };
  if ($("loginBack")) $("loginBack").onclick = function () { LOGIN = { who: "", u: "", mode: "" }; rerender(); };

  if ($("pinGo")) {
    var goPin = function () {
      var v = ($("pinIn").value || "").replace(/\D/g, "");
      if (v.length !== 4) { alert("숫자 4자리를 넣어주세요."); return; }
      doLogin(LOGIN.who, v, null, LOGIN.u);
    };
    $("pinGo").onclick = goPin;
    $("pinIn").onkeydown = function (e) { if (e.key === "Enter") goPin(); };
    setTimeout(function () { var t = $("pinIn"); if (t) t.focus(); }, 60);
  }
  if ($("pinForgot")) $("pinForgot").onclick = function () { LOGIN.mode = "reset"; rerender(); };

  if ($("spGo")) {
    var goSp = function () {
      var pn = ($("spPin").value || "").replace(/\D/g, "");
      var cd = ($("spCode").value || "").trim();
      if (pn.length !== 4) { alert("비밀번호는 숫자 4자리예요."); return; }
      if (!cd) { alert("가입 코드를 넣어주세요. 어른한테 물어보세요."); return; }
      doLogin(LOGIN.who, pn, cd, LOGIN.u);
    };
    $("spGo").onclick = goSp;
    if ($("spCode")) $("spCode").onkeydown = function (e) { if (e.key === "Enter") goSp(); };
    setTimeout(function () { var t = $("spPin"); if (t) t.focus(); }, 60);
  }

  if ($("suGo")) {
    var goSu = function () {
      var nm = ($("suName").value || "").trim().replace(/[<>&"'\n\r]/g, "").slice(0, 12);
      var pn = ($("suPin").value || "").replace(/\D/g, "");
      var cd = ($("suCode").value || "").trim();
      if (!nm) { alert("이름을 적어주세요."); return; }
      if (pn.length !== 4) { alert("비밀번호는 숫자 4자리예요."); return; }
      if (!cd) { alert("가입 코드를 넣어주세요. 어른한테 물어보세요."); return; }
      doSignup(nm, pn, cd);
    };
    $("suGo").onclick = goSu;
    if ($("suCode")) $("suCode").onkeydown = function (e) { if (e.key === "Enter") goSu(); };
    setTimeout(function () { var t = $("suName"); if (t) t.focus(); }, 60);
  }
  if ($("rsGo")) $("rsGo").onclick = function () {
    var cd = ($("rsCode").value || "").trim();
    if (!cd) { alert("가입 코드를 넣어주세요."); return; }
    // **자리 id 를 같이 보낸다.** 이름만 보내면 같은 이름이 둘일 때
    // 앞엣것이 걸려 **엉뚱한 아이의 비밀번호가 지워진다.**
    fetch(API + "?resetpin=" + encodeURIComponent(LOGIN.who) +
      (LOGIN.u ? "&u=" + encodeURIComponent(LOGIN.u) : "") + "&code=" + encodeURIComponent(cd), { method: "POST" })
      .then(function (r) { return r.json().then(function (d) { return { s: r.status, d: d }; }); })
      .then(function (x) {
        if (x.d && x.d.ok) { alert("비밀번호를 지웠어요. 이름을 누르고 새로 정하면 됩니다."); LOGIN = { who: "", u: "", mode: "" }; BOARD = null; boardTry = 0; return loadBoard(true).then(route); }
        alert(x.s === 403 ? "가입 코드가 맞지 않아요." : "초기화하지 못했어요.");
      }).catch(function () { alert("연결에 실패했어요."); });
  };

  if ($("boardRetry")) $("boardRetry").onclick = function () {
    boardErr = ""; boardTry = 0;
    $("app").innerHTML = '<div class="card"><div class="empty">불러오는 중…</div></div>';
    loadBoard(true).then(function () { route(); });
  };
  if ($("whoOut")) $("whoOut").onclick = function () {
    if (!confirm("다른 사람으로 바꿀까요?\n\n" + (S.cfg.name || "지금 사람") +
      " 의 기록은 서버에 남고, 다시 이름과 비밀번호 4자리를 넣으면 돌아옵니다.")) return;
    chip("warn", "저장 중…");
    flush(true).then(function () {
      // **저장에 실패했는데 로그아웃하면 방금 공부한 것이 사라진다.**
      // push() 는 실패해도 promise 를 resolve 하고 dirty 를 되돌려 놓는다 —
      // 그 표시를 보고 한 번 더 묻는다. 여기서 그냥 지우면 되돌릴 방법이 없다.
      if (dirty && !confirm(
        "⚠ 서버에 저장하지 못했어요 (인터넷이 끊겼을 수 있어요).\n\n" +
        "지금 바꾸면 이 기기에 남아 있는 " + (S.cfg.name || "") +
        " 의 최근 학습 기록이 사라집니다.\n\n" +
        "인터넷을 확인하고 잠시 뒤 다시 하는 걸 권합니다.\n그래도 지금 바꿀까요?")) {
        chip("bad", "저장 실패 (이 기기에 보관)");
        return;
      }
      LS.del(LS_U); LS.del(LS_T); LS.del(LS_S);
      slot = ""; token = ""; EDIT = false; dirty = false;
      S = blank(); applyCfg();            // 글자 크기·연출 설정도 앞사람 것을 안 물려받는다
      BOARD = null; boardTry = 0; boardErr = ""; SESS = null;
      location.hash = "#/"; route();
    });
  };

  // 학습 시작
  if ($("go")) $("go").onclick = function () { G.initAudio(); SESS = newSession("daily"); goDrill(); };
  if ($("goLight")) $("goLight").onclick = function () { G.initAudio(); SESS = newSession("light"); goDrill(); };
  if ($("quit")) $("quit").onclick = function () {
    if (!confirm("학습을 그만할까요? 지금까지 한 건 저장돼요.")) return;
    SESS = null; flush(); location.hash = "#/";
  };
  // 10문항 쉼표 — 스스로 고른 것이니 다시 묻지 않는다
  if ($("goOn")) $("goOn").onclick = function () {
    /* **시계를 다시 잡는다.** t0 는 sessAdvance() 에서만 잡히는데 그때는 아직
       쉼표 화면이다. 안 고치면 5분 쉬고 온 아이의 첫 문항이 "300초 걸림" 으로
       채점되어 아는 단어가 「애매」가 된다 — 쉬라고 만든 화면이 벌을 준다. */
    SESS.rest = 0; SESS.t0 = Date.now();
    window.scrollTo(0, 0); rerender();
  };
  if ($("stopHere")) $("stopHere").onclick = function () {
    SESS = null; flush(); location.hash = "#/";
  };
  if ($("mob")) $("mob").onclick = function () {
    var m = makeMob(); if (!m) return;
    G.initAudio(); SESS = newSession("mob", { queue: m.queue, boss: m }); rerender();
  };

  // 발음
  [].forEach.call(app.querySelectorAll("[data-say]"), function (b) {
    b.onclick = function (e) { e.stopPropagation(); var w = wordOf(curId()); if (w) sayTap(w.w); };
  });
  [].forEach.call(app.querySelectorAll("[data-sayex]"), function (b) {
    b.onclick = function (e) { e.stopPropagation(); var w = wordOf(curId()); if (w && w.e) sayTap(w.e); };
  });
  [].forEach.call(app.querySelectorAll("[data-sayw]"), function (b) {
    b.onclick = function (e) { e.stopPropagation(); sayTap(b.getAttribute("data-sayw")); };
  });
  if ($("star")) $("star").onclick = function () {
    var id = curId(); if (!id) return;
    if (S.star[id]) delete S.star[id]; else S.star[id] = 1;
    touch(); rerender();
  };

  // 1단계 플래시카드
  if ($("flip")) $("flip").onclick = function () {
    SESS.shown = { flip: 1 }; G.initAudio();
    var w = wordOf(curId()); if (w) say(w.w);      // iOS 는 탭 안에서만 소리가 난다
    rerender();
  };
  [].forEach.call(app.querySelectorAll("[data-g]"), function (b) {
    b.onclick = function () {
      var q = +b.getAttribute("data-g");
      var id = curId(), fresh = !S.srs[id];
      if (SESS.mode === "set") { if (q >= 3 && !SESS.hit[id]) { SESS.hit[id] = 1; bumpSet(); } }
      else review(id, q);
      logAnswer(q >= 3, fresh);
      var gain = (q === 5 ? 10 : q === 3 ? 5 : 1) + (fresh ? 3 : 0);
      var ups = G.addXp(S, gain); popXp("+" + gain);
      if (q < 3) { SESS.missed[id] = 1; scheduleRedo(id); SESS.combo = 0; }
      else { SESS.combo++; SESS.correct++; if (SESS.combo > SESS.maxCombo) SESS.maxCombo = SESS.combo; }
      SESS.done++;
      if (ups.length) SESS.pendUps = (SESS.pendUps || []).concat(ups);
      touch(); sessAdvance(); rerender();
    };
  });

  // 4지선다
  [].forEach.call(app.querySelectorAll("[data-o]"), function (b) {
    b.onclick = function () {
      if (SESS.shown) return;
      var i = +b.getAttribute("data-o");
      SESS.pick = i;
      var ok = SESS.opts[i].ok;
      G.initAudio();
      answer(ok, "mc");
      var w = wordOf(curId()); if (w) say(w.w);
      rerender();
    };
  });

  // 타이핑
  if ($("ti")) {
    var submit = function () {
      if (SESS.shown) return;
      var w = wordOf(curId()); if (!w) return;
      var v = $("ti").value.trim().toLowerCase(), t = w.w.toLowerCase();
      /* 연습에서는 오타 1글자를 봐준다 (모바일 타이핑이 힘들다).
         **모의 시험에서는 안 봐준다** — 학원 시험지가 안 봐주기 때문이다.
         여기서 봐주면 아이가 "안다"고 착각한 채로 시험장에 간다.

         다만 **구절은 시험에서도 한 글자를 봐준다.** `in accordance with` 를
         통째로 치는데 한 글자도 안 봐주는 것은 어휘가 아니라 타자를 재는 것이다.
         실제 시험도 구절은 부분점수를 준다. 단어 하나가 통째로 틀리면
         편집거리가 1을 훌쩍 넘으므로 "아는 척" 은 여전히 안 통한다. */
      var loose = (SESS.mode !== "exam" && SESS.mode !== "duel") || w.w.indexOf(" ") >= 0;
      var ok = v === t || (loose && v.length > 3 && lev(v, t) <= 1);
      G.initAudio(); answer(ok, "type"); say(w.w); rerender();
    };
    $("ti").onkeydown = function (e) { if (e.key === "Enter") submit(); };
    if ($("tok2")) $("tok2").onclick = submit;
    setTimeout(function () { var t = $("ti"); if (t) t.focus(); }, 30);
    /* 듣고 쓰기 — 화면에 단어가 없으니 들려준다.
       **화면과 같은 판정(SESS.shape)** 을 써야 한다. stageFor 는 답하면 b 가 바뀌어 값이 달라진다.
       타이머로 부르면 아이폰이 막으므로(사용자 탭 밖) **크롬 등에서만** 자동으로 울리고,
       아이폰에서는 아래 「소리 듣기」 버튼을 눌러야 난다 — 그래서 그 버튼을 늘 띄운다. */
    if (SESS.shape && SESS.shape.stage === 5 && !SESS.shown && !SESS.said) {
      SESS.said = 1;
      setTimeout(function () { var w0 = wordOf(curId()); if (w0) say(w0.w); }, 250);
    }
  }
  if ($("next")) {
    var goNext = function () {
      clearTimeout(autoT); autoT = 0;
      SESS.said = 0; sessAdvance();
      var ups = SESS.pendUps; SESS.pendUps = null;
      if (ups && ups.length) celebrateLevel(ups);
      /* **맨 위로 되돌린다.** 답하면 카드에 예문·어근·판정·「다음」이 붙어 길어지는데,
         rerender() 는 스크롤을 그대로 복원한다. 다음 문항은 다시 짧아지므로
         그대로 두면 문제가 화면 위로 올라가 **스크롤을 올려야 보인다.**
         rerender() 가 호출 시점의 위치를 읽으므로 반드시 그 **앞**에 둔다. */
      window.scrollTo(0, 0);
      rerender();
    };
    $("next").onclick = goNext;

    /* **맞혔을 때는 저절로 넘어간다.**
       3,560단어를 6~7번씩 인출하면 2만 문항이다. 문항마다 「다음」을 누르면
       그 탭만 2만 번 — 문항당 2.5초씩 잡아도 14시간이다. 하루 32분이 24분이 된다.
       틀렸을 때는 안 넘긴다 — 정답과 예문을 봐야 하는 순간이라 그게 학습의 핵심이다.
       레벨업 연출이 걸려 있을 때도 기다린다. 설정에서 끌 수 있다. */
    if (S.cfg.auto !== 0 && SESS.shown && SESS.shown.correct &&
        !(SESS.pendUps && SESS.pendUps.length) && !(SESS.B && SESS.B.over)) {
      clearTimeout(autoT);
      autoT = setTimeout(function () { if ($("next")) goNext(); }, 1200);
    }
  }

  // 실력 시험 — 관문 격파
  [].forEach.call(app.querySelectorAll("[data-t]"), function (b) {
    b.onclick = function () {
      if (!GA || GA.shown) return;
      G.initAudio();
      gateAnswer(GA.q.opts[+b.getAttribute("data-t")].ok);
      rerender();
    };
  });
  if ($("tSkip")) $("tSkip").onclick = function () { if (!GA || GA.shown) return; gateAnswer(false); rerender(); };
  if ($("gNext")) $("gNext").onclick = function () { gateNext(); };

  // 보스
  [].forEach.call(app.querySelectorAll("[data-boss]"), function (b) {
    b.onclick = function () { startBoss(b.getAttribute("data-boss")); };
  });
  [].forEach.call(app.querySelectorAll("[data-grp]"), function (e) {
    e.querySelector(".grph").onclick = function () {
      var k = e.getAttribute("data-grp"); mapOpen[k] = !mapOpen[k]; e.classList.toggle("open");
    };
  });

  // 도감
  [].forEach.call(app.querySelectorAll("[data-dex]"), function (e) {
    e.onclick = function () {
      dexOpen = e.getAttribute("data-dex"); rerender();
      var d = $("dexd"); if (d) d.scrollIntoView({ behavior: S.cfg.motion ? "smooth" : "auto", block: "start" });
    };
  });
  [].forEach.call(app.querySelectorAll("[data-dtab]"), function (e) {
    e.onclick = function () { dexTab = e.getAttribute("data-dtab"); dexOpen = null; rerender(); };
  });
  if ($("dexClose")) $("dexClose").onclick = function () { dexOpen = null; rerender(); };
  [].forEach.call(app.querySelectorAll("[data-partner]"), function (b) {
    b.onclick = function () { S.game.partner = b.getAttribute("data-partner"); touch(); rerender(); };
  });
  [].forEach.call(app.querySelectorAll("[data-skill]"), function (b) {
    b.onclick = function () {
      var id = b.getAttribute("data-skill"), eq = S.game.equip || [];
      var at = eq.indexOf(id);
      if (at >= 0) eq.splice(at, 1);
      else { if (eq.length >= 3) { alert("기술은 3개까지 장착할 수 있어요."); return; } eq.push(id); }
      S.game.equip = eq; touch(); rerender();
    };
  });

  // ── 이름 정하기 ────────────────────────────────────────────────
  if ($("nmSave")) {
    var setName = function () {
      var v = cleanNick($("nmIn").value);
      if (!v) { alert("이름을 적어주세요."); return; }
      if (!okDupNick(v)) return;
      S.cfg.name = v; touch(); flush().then(function () { return loadBoard(true); }).then(rerender);
      rerender();
    };
    $("nmSave").onclick = setName;
    $("nmIn").onkeydown = function (e) { if (e.key === "Enter") setName(); };
    setTimeout(function () { var t = $("nmIn"); if (t) t.focus(); }, 40);
  }
  if ($("nmEdit")) $("nmEdit").onclick = function () {
    var v = prompt("순위표에 뜰 이름 (12자까지)", S.cfg.name || "");
    if (v == null) return;
    v = cleanNick(v);
    if (!v || !okDupNick(v)) return;
    S.cfg.name = v; touch(); flush().then(function () { return loadBoard(true); }).then(rerender);
  };

  // ── 시작 동료 고르기 · 순위표 ──────────────────────────────────
  [].forEach.call(app.querySelectorAll("[data-pick]"), function (e) {
    e.onclick = function () {
      var id = e.getAttribute("data-pick");
      if (takenBy(id)) { alert(takenBy(id) + " 님이 이미 데려갔어요."); return; }
      var c = charOf(id);
      if (!confirm(c.stages[0].name + " 와(과) 함께 갈까요?\n한 번 고르면 다른 사람은 이 친구를 시작 동료로 쓸 수 없어요.")) return;
      G.initAudio(); claimStarter(id);
    };
  });
  [].forEach.call(app.querySelectorAll("[data-rk]"), function (e) {
    e.onclick = function () { rankSort = e.getAttribute("data-rk"); rerender(); };
  });
  if ($("rkRef")) $("rkRef").onclick = function () { flush().then(function () { return loadBoard(true); }).then(rerender); };

  // ── 학원 세트 ──────────────────────────────────────────────────
  if ($("myIn")) {
    var pv = function () {
      var p = previewSet($("myIn").value), e = $("prev");
      if (!e) return;
      e.innerHTML = p.n
        ? "<b>" + p.n + "개</b> 인식됐어요" +
          (p.filled ? " · " + p.filled + "개는 뜻·예문 자동 완성" : "") +
          (p.blank ? ' · <span style="color:var(--warn)">' + p.blank + "개는 뜻이 없어요</span>" : "") +
          (p.dup ? " · " + p.dup + "개는 이미 있어요" : "")
        : "";
    };
    $("myIn").oninput = pv; pv();
  }
  if ($("setAdd")) $("setAdd").onclick = function () {
    var r = addSet($("setName").value.trim(), $("myIn").value, xdVal());
    if (!r) { alert("단어를 인식하지 못했어요. 한 줄에 하나씩 넣어주세요."); return; }
    flush();
    location.hash = "#/set/" + r.id;
  };
  if ($("camHelp")) $("camHelp").onclick = function () { myCamHelp = !myCamHelp; rerender(); };

  if ($("setXd")) $("setXd").onclick = function () {
    var h = location.hash.replace("#/set/", "");
    setXdOpen = setXdOpen === h ? "" : h;
    var s0 = setOf(h); newXd = s0 ? (s0.xd || "") : null;
    rerender();
  };
  [].forEach.call(app.querySelectorAll("[data-setxd]"), function (b) {
    b.onclick = function () {
      var s0 = setOf(b.getAttribute("data-setxd")); if (!s0) return;
      s0.xd = xdVal(); setXdOpen = ""; newXd = null;
      touch(); flush(); rerender();
    };
  });
  [].forEach.call(app.querySelectorAll("[data-xd]"), function (b) {
    b.onclick = function () {
      if (CAM.pick) harvestPk();          // 고르기 화면에서 눌러도 수정이 안 날아가게
      newXd = b.getAttribute("data-xd");
      rerender();
    };
  });

  /* ── 종이 사진 ─────────────────────────────────────────────────── */
  // 파일 입력은 두 화면(붙여넣기 · 고르기)에 같은 id 로 하나씩 있다
  if ($("camFile")) $("camFile").onchange = function () {
    var f = this.files && this.files[0];
    this.value = "";                                  // 같은 사진을 다시 골라도 걸리게
    if (f) readPhoto(f);
  };
  if ($("camStop")) $("camStop").onclick = function () {
    camAbort(); CAM.err = ""; rerender();
  };
  if ($("camGo")) $("camGo").onclick = function () {
    // 세트 이름을 적어두고 찍었으면 그대로 이어받는다
    CAM.name = ($("setName") && $("setName").value.trim()) || "";
    CAM.add = false; CAM.shot = 0;          // 첫 장이다 — 쌓지 않고 새로 시작한다
    $("camFile").click();
  };
  // 「+ 사진 더 넣기」 — 앞 사진 결과 위에 **쌓는다.** 세트는 마지막에 한 번만 만든다.
  if ($("pkMore")) $("pkMore").onclick = function () {
    harvestPk();                    // 고쳐둔 글자를 먼저 거둔다. 안 하면 날아간다.
    CAM.add = true; CAM.err = "";
    $("camFile").click();
  };
  if ($("pkCancel")) $("pkCancel").onclick = function () {
    if (!confirm(CAM.shot > 1
      ? "사진 " + CAM.shot + "장에서 읽은 것을 전부 버릴까요?"
      : "읽어온 단어를 버릴까요?")) return;
    camAbort();
    CAM.pick = null; CAM.err = ""; CAM.shot = 0; CAM.got = 0;
    rerender();
  };
  if ($("pkAll") || $("pkNone")) {
    var setAllPk = function (v) {
      // 화면에서 고친 글자를 먼저 거둬야 체크만 바꿔도 수정이 안 날아간다
      harvestPk();
      CAM.pick.forEach(function (x) { x.on = v; });
      rerender();
    };
    if ($("pkAll")) $("pkAll").onclick = function () { setAllPk(1); };
    if ($("pkNone")) $("pkNone").onclick = function () { setAllPk(0); };
  }
  [].forEach.call(app.querySelectorAll("[data-pk]"), function (cb) {
    cb.onchange = function () {
      harvestPk();
      CAM.pick[+cb.getAttribute("data-pk")].on = cb.checked ? 1 : 0;
      rerender();
    };
  });
  if ($("pkMake")) $("pkMake").onclick = function () {
    harvestPk();
    var lines = CAM.pick.filter(function (x) { return x.on && x.w; })
      .map(function (x) { return x.w + (x.k ? " | " + x.k : ""); }).join("\n");
    if (!lines) { alert("고른 단어가 없어요."); return; }
    var r = addSet(CAM.name, lines, xdVal());
    if (!r) { alert("세트를 만들지 못했어요."); return; }
    CAM.pick = null; CAM.name = ""; CAM.err = ""; CAM.shot = 0; CAM.got = 0;
    flush();
    location.hash = "#/set/" + r.id;
  };
  if ($("myAdd")) $("myAdd").onclick = function () {
    var r = addSet("", $("myIn").value);
    if (!r) { alert("단어를 인식하지 못했어요."); return; }
    // 세트 없이 낱개로 — 방금 만든 세트를 지우고 단어만 집중 지정으로 남긴다
    var s = setOf(r.id);
    if (s) { s.w.forEach(function (id) { S.cram[id] = today(); }); S.sets = S.sets.filter(function (x) { return x.i !== r.id; }); }
    touch(); flush();
    alert(r.n + "개를 넣고 집중 외우기로 지정했어요.");
    rerender();
  };
  if ($("fixSave")) $("fixSave").onclick = function () {
    var n = 0;
    [].forEach.call(app.querySelectorAll("[data-fix]"), function (inp) {
      var v = inp.value.trim(); if (!v) return;
      var id = inp.getAttribute("data-fix");
      var m = (S.my || []).filter(function (x) { return x.i === id; })[0];
      if (m) { m.k = v.slice(0, 120); n++; }
    });
    if (n) { touch(); flush(); }
    alert(n + "개 저장했어요.");
    rerender();
  };
  [].forEach.call(app.querySelectorAll("[data-run]"), function (b) {
    b.onclick = function () {
      var p = b.getAttribute("data-run").split("|");
      var s = setOf(p[0]); if (!s) return;
      var run = +p[1];
      /* 끊고 나갔던 회독이면 **남은 것만** 이어서 한다.
         예전에는 여기서 무조건 0 으로 밀어 처음부터 다시 시켰다. */
      var did = runDone(s, run);
      G.initAudio();
      SESS = newSession("set", { set: s, run: run, did: did });
      // 남은 게 없으면 이미 한 바퀴 돈 것이다 — 그 회독을 처음부터 다시 연다
      if (!SESS) { s.rp = null; SESS = newSession("set", { set: s, run: run }); did = {}; }
      if (!SESS) { alert("이 세트에 학습할 단어가 없어요."); return; }
      s.r[run - 1] = Object.keys(did).length; // 이어하기면 그 자리에서, 새로 시작이면 0
      touch();
      goDrill();
    };
  });
  // 🎯 모의 시험 — 전체 / 못 외운 것만
  [].forEach.call(app.querySelectorAll("[data-exam],[data-exretry]"), function (b) {
    b.onclick = function () {
      var only = b.hasAttribute("data-exretry");
      var s = setOf(b.getAttribute(only ? "data-exretry" : "data-exam"));
      if (!s) return;
      G.initAudio();
      SESS = newSession("exam", {
        set: s,
        only: only ? (s.m || []).slice() : null,
        round: only ? ((s.rd || 0) + 1) : 1
      });
      if (!SESS) { alert("시험 볼 단어가 없어요."); return; }
      s.rd = only ? (s.rd || 0) + 1 : 0;
      touch();
      goDrill();
    };
  });
  /* 구간 시험 — 세트에 안 묶인 exam. 「틀린 것만 다시」는 방금 화면의 오답 목록을 쓴다.
     세트처럼 s.m 에 남길 자리가 없어 화면에 실어 보낸다. */
  [].forEach.call(app.querySelectorAll("[data-unit],[data-unretry]"), function (b) {
    b.onclick = function () {
      var only = b.hasAttribute("data-unretry");
      var key = b.getAttribute(only ? "data-unretry" : "data-unit");
      var p = String(key).split("-");
      var ids = unitWords(p[0], p[1]);
      if (!ids.length) { alert("이 구간에 시험 볼 단어가 없어요."); return; }
      var ch = unitChunks(ids, key);
      var rec = (S.game.unit = S.game.unit || {});
      var mask = unitMask(rec[key], ch.length);
      /* **재응시는 방금 본 묶음 번호를 그대로 받는다.**
         여기서 다시 mask.indexOf("0") 를 쓰면, 방금 통과한 묶음은 이미 "1" 이라
         **다음 묶음 번호**가 잡힌다 — 7묶음의 오답을 다시 보는데 화면에는
         "8묶음 2차 다시보기" 가 뜬다. 10/12(83%) 로 통과하는 흔한 경우에 바로 걸린다. */
      var at = only ? +(b.getAttribute("data-at") || 0) : mask.indexOf("0");
      if (at < 0 || at >= ch.length) at = ch.length - 1;   // 다 통과했으면 마지막 묶음을 다시 본다
      var miss = only ? [].map.call(app.querySelectorAll("[data-sayw]"), function (x) {
        var wd = x.getAttribute("data-sayw");
        for (var i = 0; i < ids.length; i++) { var w = wordOf(ids[i]); if (w && w.w === wd) return ids[i]; }
        return "";
      }).filter(Boolean) : null;
      if (only && (!miss || !miss.length)) return;
      G.initAudio();
      SESS = newSession("exam", {
        // at 을 실어 보낸다 — 결과 화면이 **어느 묶음을 통과시킬지** 알아야 한다
        unit: { g: p[0], mo: +p[1], key: key, ids: ids, at: at,
          name: unitName(p[0], p[1]),
          label: (gradeOf(p[0]) || {}).short + " " + unitName(p[0], p[1]) },
        only: only ? miss : ch[at].slice(),
        round: only ? 2 : 1
      });
      // only 를 항상 넘기므로 full 을 직접 세운다 — 묶음 전체를 봤을 때만 통과다
      if (!SESS) { alert("시험 볼 단어가 없어요."); return; }
      SESS.full = !only;
      goDrill();
    };
  });
  /* ── 하루 대결 ─────────────────────────────────────────────────── */
  if ($("duelGo")) $("duelGo").onclick = function () {
    var ids = duelIds();
    if (ids.length < 3) { alert("아직 배운 단어가 적어요. 먼저 조금 공부하고 오세요!"); return; }
    G.initAudio();
    SESS = newSession("duel", { only: ids });
    if (!SESS) { alert("대결할 단어를 못 만들었어요."); return; }
    goDrill();
  };
  /* 데려오기 — **서버가 심판이다.** 클라이언트는 요청만 하고 판정은 안 한다.
     여기서 이겼다고 우겨도 서버가 두 사람의 오늘 점수를 직접 읽어 확인한다. */
  [].forEach.call(app.querySelectorAll("[data-take]"), function (b) {
    b.onclick = function () {
      var foe = b.getAttribute("data-take");
      var row = ((BOARD && BOARD.rows) || []).filter(function (r) { return r.id === foe; })[0] || {};
      /* **누구를 데려올지는 서버가 고른다.** 고르게 하려면 남의 도감을 통째로
         내보내야 하는데, 그건 「남의 자리는 못 본다」를 깨는 것이다.
         누가 올지 모르는 편이 아이한테도 더 재밌다. */
      if (!confirm((row.name || "상대") + " 한테서 동료를 한 명 데려올까요?\n" +
        "누가 올지는 열어봐야 알아요. 하루에 한 번만 할 수 있어요.")) return;
      b.disabled = true; b.textContent = "데려오는 중…";
      fetch(Q("&steal=" + encodeURIComponent(foe)), { method: "POST" })
        .then(function (r) { return r.json().then(function (d) { return { s: r.status, d: d }; }); })
        .then(function (x) {
          if (x.s !== 200) { alert(x.d.message || "지금은 데려올 수 없어요."); rerender(); return; }
          // 서버가 양쪽 기록을 고쳤다. **내 것을 다시 읽어야** 화면과 어긋나지 않는다.
          return pull().then(function () { return loadBoard(true); }).then(function () {
            var c = charOf(x.d.char);
            fullscreen('<div><div class="big">' + esc(c ? stageName(c, 1) : x.d.char) + ' 이(가) 왔어요!</div>' +
              '<div class="sub">' + esc(x.d.from) + ' 한테서 데려왔어요.<br>' +
              '<span class="dim">레벨은 안 따라와요 — Lv.1 부터 같이 키워요.</span></div></div>');
            rerender();
          });
        })
        .catch(function () { alert("연결이 안 됐어요."); rerender(); });
    };
  });

  [].forEach.call(app.querySelectorAll("[data-grad]"), function (b) {
    b.onclick = function () {
      var s = setOf(b.getAttribute("data-grad")); if (!s) return;
      // 실제 간격은 3 → 8 → 22일이다 (틀리면 더 짧아진다). 딱 떨어지는 숫자를 적으면 거짓말이 된다.
      if (!confirm("이 세트를 복습 목록으로 넘길까요?\n" + s.w.length + "개가 3일 뒤부터 점점 긴 간격으로 다시 나옵니다.")) return;
      var n = graduateSet(s); flush();
      fullscreen('<div><div class="big">복습 목록으로!</div>' +
        '<div class="sub">' + n + '개가 들어갔어요. XP +200<br>' +
        '<b>잊을 때쯤 다시 나옵니다.</b></div></div>', function () { rerender(); });
    };
  });
  if ($("shareCopy")) $("shareCopy").onclick = function () {
    var t = $("shareOut"); t.select();
    try { document.execCommand("copy"); alert("복사했어요. 친구에게 붙여넣기 하라고 주세요."); }
    catch (e) { alert("길게 눌러서 복사해 주세요."); }
  };
  if ($("tidyBtn")) $("tidyBtn").onclick = function () {
    if (!confirm("아직 아무것도 안 한 빈 자리를 지울까요?\n진행 중인 친구는 지워지지 않아요.")) return;
    fetch(Q("&tidy=1"), { method: "POST" }).then(function (r) { return r.json(); })
      .then(function (d) {
        alert(d.removed && d.removed.length ? d.removed.join(", ") + " 자리를 정리했어요." : "지울 빈 자리가 없어요.");
        return loadBoard(true);
      }).then(rerender).catch(function () { alert("실패했어요."); });
  };
  if ($("inviteCopy")) $("inviteCopy").onclick = function () {
    var t = $("inviteOut"); t.select();
    try { document.execCommand("copy"); alert("초대 링크를 복사했어요. 카톡으로 보내주세요."); }
    catch (e) { alert("길게 눌러서 복사해 주세요."); }
  };
  if ($("mineCopy")) $("mineCopy").onclick = function () {
    var t = $("mineOut"); t.select();
    try { document.execCommand("copy"); alert("내 링크를 복사했어요.\n나에게 보내는 카톡에 저장해 두면 좋아요."); }
    catch (e) { alert("길게 눌러서 복사해 주세요."); }
  };
  [].forEach.call(app.querySelectorAll("[data-tog]"), function (b) {
    b.onclick = function () {
      var id = b.getAttribute("data-tog");
      if (S.cram[id]) delete S.cram[id]; else S.cram[id] = today();
      touch(); rerender();
    };
  });
  [].forEach.call(app.querySelectorAll("[data-del]"), function (b) {
    b.onclick = function () {
      var id = b.getAttribute("data-del");
      if (!confirm("이 단어를 지울까요?")) return;
      S.my = S.my.filter(function (m) { return m.i !== id; });
      delete S.cram[id]; delete S.srs[id]; delete MAP[id];
      touch(); rerender();
    };
  });
  [].forEach.call(app.querySelectorAll("[data-cram]"), function (b) {
    b.onclick = function () { G.initAudio(); SESS = newSession("cram"); if (!SESS) { alert("집중 지정된 단어가 없어요."); return; } goDrill(); };
  });

  // 단어장 필터
  if ($("wq")) { var tm = null; $("wq").oninput = function () { clearTimeout(tm); var v = $("wq").value; tm = setTimeout(function () { wq = v; var p = $("wq") && $("wq").selectionStart; rerender(); var n = $("wq"); if (n) { n.focus(); try { n.setSelectionRange(p, p); } catch (e) {} } }, 250); }; }
  [].forEach.call(app.querySelectorAll("[data-wf]"), function (e) { e.onclick = function () { wfilter = e.getAttribute("data-wf"); rerender(); }; });
  [].forEach.call(app.querySelectorAll("[data-wg]"), function (e) { e.onclick = function () { wgrade = e.getAttribute("data-wg"); rerender(); }; });

  // 설정
  bindSettings();
}

function bindSettings() {
  if ($("nmSetBtn")) $("nmSetBtn").onclick = function () {
    var v = cleanNick($("nmSet").value);
    if (!v) { alert("이름을 적어주세요."); return; }
    if (v === S.cfg.name) { alert("지금 이름과 같아요."); return; }
    /* **이름 바꾸기에 값을 매긴다.** 공짜라서 형제가 둘 다 「단어짱」이 됐고
       자리 고르기 화면에서 서로를 못 알아봤다. 한 번 더 생각하게 만드는 게 목적이라
       못 바꾸게 막지는 않는다 — 상점에서 이용권을 사면 된다. */
    if (!nameTickets()) {
      alert("이름변경권이 없어요.\n위 상점에서 " + NAME_TICKET.toLocaleString() + " pt 로 살 수 있어요.\n" +
        "지금 포인트: " + (S.game.pt || 0).toLocaleString());
      return;
    }
    if (!okDupNick(v)) return;
    if (!confirm("이름변경권 1장을 써서 「" + v + "」 로 바꿀까요?")) return;
    var was = S.cfg.name;
    useNameTicket();
    S.cfg.name = v; touch();
    // **저장이 됐는지 보고 말한다.** 전에는 실패해도 "저장했어요" 가 떴다 —
    // push() 가 실패를 삼키고 정상 resolve 하기 때문이다. 그러면 화면 이름은
    // 새것, 서버는 옛것이 되어 순위표에 옛 이름이 그대로 남는다.
    flush().then(function (ok) {
      if (!ok) {
        // 저장이 안 됐으면 **이용권도 되돌린다.** 안 그러면 이름은 그대로인데 한 장이 사라진다.
        S.cfg.name = was;
        S.game.tick.name = (S.game.tick.name || 0) + 1;
        alert("연결이 안 돼서 저장하지 못했어요.\n잠시 뒤에 다시 해주세요.");
        rerender(); return;
      }
      return loadBoard(true).then(function () { alert("저장했어요."); rerender(); });
    });
  };
  if ($("buyName")) $("buyName").onclick = function () {
    if ((S.game.pt || 0) < NAME_TICKET) { alert("포인트가 모자라요."); return; }
    if (!confirm("이름변경권을 " + NAME_TICKET.toLocaleString() + " pt 에 살까요?\n" +
      "지금 포인트: " + (S.game.pt || 0).toLocaleString())) return;
    S.game.pt -= NAME_TICKET;
    var t = (S.game.tick = S.game.tick || {});
    t.name = (t.name || 0) + 1;
    touch(); flush();
    alert("이름변경권을 샀어요! 지금 " + t.name + "장 있어요.");
    rerender();
  };
  [].forEach.call(app.querySelectorAll("[data-title]"), function (b) {
    b.onclick = function () {
      var t = b.getAttribute("data-title");
      if (titleGot().indexOf(t) < 0) return;
      S.game.title = t; touch(); flush().then(function () { return loadBoard(true); });
      rerender();
    };
  });
  if ($("ttOff")) $("ttOff").onclick = function () {
    S.game.title = ""; touch(); flush().then(function () { return loadBoard(true); }); rerender();
  };
  if ($("openBox")) $("openBox").onclick = function () {
    var left = titleLeft();
    if (!left.length) { alert("칭호를 이미 다 모았어요!"); return; }
    if ((S.game.pt || 0) < TITLE_BOX_COST) { alert("포인트가 모자라요."); return; }
    S.game.pt -= TITLE_BOX_COST;
    // **안 가진 것 중에서만 고른다** — 중복이 없으니 열 때마다 반드시 하나 는다
    var got = left[Math.floor(Math.random() * left.length)];
    S.game.tt = (S.game.tt || []).concat([got]);
    if (!S.game.title) S.game.title = got;      // 첫 칭호는 바로 달아준다
    touch(); flush();
    G.initAudio(); sfx("up");
    fullscreen('<div><div class="big">「' + esc(got) + '」</div><div class="sub">새 칭호를 얻었어요!<br>' +
      '<span class="dim">모은 칭호 ' + S.game.tt.length + ' / ' + titleAll().length +
      ' · 도감에서 바꿔 달 수 있어요</span></div></div>');
    rerender();
  };
  [].forEach.call(app.querySelectorAll("[data-buyw]"), function (b) {
    b.onclick = function () {
      var wp = weapOf(b.getAttribute("data-buyw")); if (!wp) return;
      var own = (S.game.own = S.game.own || {});
      if (wp.need && !own[wp.need]) { alert(weapName(wp.need) + " 을(를) 먼저 사야 해요."); return; }
      if ((S.game.pt || 0) < wp.cost) { alert("포인트가 모자라요."); return; }
      if (!confirm(wp.name + " 을(를) " + wp.cost.toLocaleString() + " pt 에 살까요?\n" +
        (wp.kind === "s" ? "공격력" : "체력") + " 이 " + wp.mul.toFixed(2) + "배가 돼요.")) return;
      S.game.pt -= wp.cost;
      own[wp.id] = 1;
      S.game.weap = wp.id;                 // 사면 바로 든다 — 또 눌러야 하면 산 걸 잊는다
      touch(); flush();
      var st = myStats();
      fullscreen('<div><div class="big">' + esc(wp.name) + '</div><div class="sub">' +
        (wp.kind === "s" ? "공격력" : "체력") + ' <b>' + (wp.kind === "s" ? st.atk : st.hp) + '</b> 이 됐어요!' +
        '<br><span class="dim">많이 외울수록 무기가 더 세집니다 — 곱하기라서요.</span></div></div>');
      rerender();
    };
  });
  [].forEach.call(app.querySelectorAll("[data-weap]"), function (b) {
    b.onclick = function () {
      var id = b.getAttribute("data-weap");
      if (id && !(S.game.own || {})[id]) return;
      S.game.weap = id;                    // 빈 값이면 벗는다
      touch(); flush(); rerender();
    };
  });
  if ($("reTest")) $("reTest").onclick = function () {
    if (!confirm("실력 시험을 다시 볼까요?\n시작 지점만 바뀌고 학습 기록과 동료는 그대로예요.")) return;
    GA = null; S.cfg.start = ""; touch(); location.hash = "#/test";
  };
  if ($("cNew")) $("cNew").oninput = function () { S.cfg.new = +this.value; touch(); rerender(); };
  if ($("cRev")) $("cRev").oninput = function () { S.cfg.rev = +this.value; touch(); rerender(); };
  if ($("cTts")) $("cTts").onclick = function () { S.cfg.tts = S.cfg.tts ? 0 : 1; touch(); rerender(); };
  if ($("cSfx")) $("cSfx").onclick = function () { S.cfg.sfx = S.cfg.sfx ? 0 : 1; G.initAudio(); touch(); rerender(); };
  if ($("cAuto")) $("cAuto").onclick = function () {
    S.cfg.auto = S.cfg.auto === 0 ? 1 : 0; clearTimeout(autoT); autoT = 0; touch(); rerender();
  };
  if ($("cMot")) $("cMot").onclick = function () { S.cfg.motion = S.cfg.motion ? 0 : 1; applyCfg(); touch(); rerender(); };
  if ($("cVoice")) $("cVoice").onchange = function () { S.cfg.voice = this.value; touch(); };
  if ($("cTest")) $("cTest").onclick = function () { G.initAudio(); ttsWake(); say("Hello, this is your voice."); };
  [].forEach.call(document.querySelectorAll("#app [data-rate]"), function (e) {
    e.onclick = function () { S.cfg.rate = +e.getAttribute("data-rate"); touch(); rerender(); G.initAudio(); say("This is the speed."); };
  });
  [].forEach.call(document.querySelectorAll("#app [data-fsz]"), function (e) {
    e.onclick = function () { S.cfg.font = +e.getAttribute("data-fsz"); applyCfg(); touch(); rerender(); };
  });

  if ($("bkOut")) $("bkOut").onclick = function () {
    var blob = new Blob([JSON.stringify(S, null, 1)], { type: "application/json" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = "vocab5-백업-" + today() + ".json";
    a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  };
  if ($("bkIn")) $("bkIn").onclick = function () { $("bkFile").click(); };
  if ($("bkFile")) $("bkFile").onchange = function () {
    var f = this.files[0]; if (!f) return;
    var r = new FileReader();
    r.onload = function () {
      try {
        var d = JSON.parse(r.result);
        if (!confirm("지금 기록을 덮어씁니다. 계속할까요?")) return;
        adopt(d); S.updatedAt = Date.now(); saveLocal(); push(true); route();
      } catch (e) { alert("파일을 읽지 못했습니다."); }
    };
    r.readAsText(f);
  };
  if ($("bkRoll")) $("bkRoll").onclick = function () {
    if (!confirm("서버의 직전 버전으로 되돌릴까요?")) return;
    fetch(Q("&rollback=1"), { method: "POST" })
      .then(function (r) { return r.json(); })
      .then(function (d) { if (d.ok) { alert("되돌렸습니다."); pull().then(route); } else alert(d.error || "되돌릴 버전이 없습니다."); })
      .catch(function () { alert("실패했습니다."); });
  };

  if ($("rsStar")) $("rsStar").onclick = function () { S.star = {}; touch(); rerender(); };
  if ($("rsCram")) $("rsCram").onclick = function () { S.cram = {}; touch(); rerender(); };
  if ($("rsAll")) $("rsAll").onclick = function () {
    if (!confirm("학습 기록을 전부 지웁니다. 정말인가요?")) return;
    if (!confirm("되돌릴 수 없습니다. 한 번 더 확인할게요 — 정말 지울까요?")) return;
    var my = S.my, cfg = S.cfg;
    S = blank(); S.my = my; S.cfg = cfg;
    S.updatedAt = Date.now(); saveLocal(); push(true); route();
  };
}

/** 오타 1글자까지 허용 */
function lev(a, b) {
  var m = a.length, n = b.length;
  if (Math.abs(m - n) > 1) return 9;
  var prev = [], cur = [];
  for (var j = 0; j <= n; j++) prev[j] = j;
  for (var i = 1; i <= m; i++) {
    cur[0] = i;
    for (var k = 1; k <= n; k++) {
      cur[k] = Math.min(prev[k] + 1, cur[k - 1] + 1, prev[k - 1] + (a[i - 1] === b[k - 1] ? 0 : 1));
    }
    prev = cur.slice();
  }
  return prev[n];
}

/* ── 키보드 ──────────────────────────────────────────────────────── */
document.addEventListener("keydown", function (e) {
  if (!SESS || location.hash !== "#/drill") return;
  if (/^(INPUT|TEXTAREA|SELECT)$/.test((e.target.tagName || ""))) {
    return;
  }
  if (e.key === " " || e.key === "Enter") {
    var n = $("next") || $("flip"); if (n) { e.preventDefault(); n.click(); }
  } else if (/^[1-4]$/.test(e.key)) {
    var b = document.querySelector('[data-o="' + (+e.key - 1) + '"]') || document.querySelector('[data-g]');
    var gs = document.querySelectorAll("#app [data-g]");
    if (gs.length && +e.key <= 3) { gs[+e.key - 1].click(); }
    else if (b) b.click();
  } else if (e.key === "s" || e.key === "S") {
    if ($("star")) $("star").click();
  }
});

/* ── 시작 ────────────────────────────────────────────────────────── */
/* 주소에 ?u=자리 가 붙어 있으면 로그인 화면에서 그 사람을 미리 골라준다.
   암호는 주소에 담지 않는다 — 주소만 쳐도 로그인할 수 있어야 한다.
   ?n=이름 은 **옛 링크**다. 아이들이 이미 복사해 둔 것이 죽지 않게 계속 읽는다. */
var wantName = "", wantSlot = "";
(function () {
  var p = new URLSearchParams(location.search);
  var n = p.get("n"), u = p.get("u");
  if (n) wantName = String(n).trim().slice(0, 12);
  if (u) wantSlot = String(u).trim().slice(0, 4);
  if (n || u || p.get("k")) history.replaceState(null, "", location.pathname + location.hash);
})();
try { var raw = LS.get(LS_S); if (raw) { adopt(JSON.parse(raw)); loaded = true; } } catch (e) {}
applyCfg();

if (window.speechSynthesis) {
  loadVoices();
  speechSynthesis.onvoiceschanged = loadVoices;
  /* **아이폰은 사용자 탭 안에서 한 번 울려야** 그 뒤로 소리가 난다.
     화면 아무 데나 처음 누를 때 소리 없는 발화로 잠금을 풀어 둔다.
     안 해두면 듣고 쓰기의 자동 재생이 통째로 무음이다. */
  document.addEventListener("pointerdown", function once() {
    ttsWake();
    document.removeEventListener("pointerdown", once);
  }, true);
}
window.addEventListener("hashchange", function () {
  // 끝난 세션은 화면을 벗어날 때 정리한다 (요약 화면은 그때까지 남아 있어야 한다)
  if (SESS && SESS.over && location.hash !== "#/drill") SESS = null;
  // 사진에서 읽은 목록도 내 단어를 벗어나면 버린다. 남겨두면 나중에 들어왔을 때
  // 어디서 온 것인지 모를 목록이 갑자기 떠 있다.
  // 돌고 있는 요청도 끊는다 — 버릴 결과를 기다리느라 하루 상한을 태울 이유가 없다
  clearTimeout(autoT); autoT = 0;            // 자동 넘김이 다른 화면에서 늦게 터지지 않게
  if (location.hash !== "#/my") { camAbort(); CAM.pick = null; CAM.err = ""; CAM.shot = 0; }
  route(); window.scrollTo(0, 0);
  if (location.hash !== "#/drill") flush();     // 학습 화면을 벗어나면 서버에 보낸다
});

Promise.all([loadJSON("./words/index.json"),
             loadJSON("./chars/index.json").catch(function () { return null; }),
             loadJSON("./roots.json").catch(function () { return null; })])
  .then(function (r) {
    IX = r[0]; CH = r[1]; RT = r[2];
    if (!CH) CH = { v: 0, chars: [], skills: [] };
    if (RT && RT.groups) {
      RT.groups.forEach(function (g) {
        (g.stems || []).forEach(function (st) { STEM[st] = g; });
      });
    }
    return loadAllTracks().then(function (r2) {
      buildLooseRoots();
      // 접사의 stem 규칙이 "어간이 단어 목록에 있는가" 를 묻는다 — 한 번만 만들어 둔다
      allWords().forEach(function (w) { WSET[String(w.w).toLowerCase()] = 1; });
      return r2;
    });
  })
  .then(function () {
    chip(EDIT ? "ok" : "", EDIT ? "열림" : "로그인");
    // ?u= (또는 옛 ?n=) 이면 PIN 만 물어본다
    if (!EDIT && (wantSlot || wantName)) LOGIN = { who: wantName, u: wantSlot, mode: "login" };
    route();
    if (EDIT) {
      // **연속일과 오늘의 이벤트는 서버를 받아온 뒤에 굴린다.**
      // 먼저 굴리면 touch() 가 updatedAt 을 지금으로 올려 서버 기록이 더 낡아 보이고,
      // pull() 이 "내 것이 최신"이라며 **아직 못 받아온 상태를 서버에 덮어쓴다.**
      // 저장소가 깨진 기기에서는 그게 곧 그 아이 기록 전체를 지우는 일이다.
      pull().then(function () {
        rebuildRootLv();                 // 어근 레벨표를 한 번 만들어 둔다
        var t = G.tickStreak(S, today());
        G.rollEvent(S, today());
        if (t.changed) touch();
        // 홈화면 배지 — 안드로이드·PC 만 동작한다
        try { if (navigator.setAppBadge) { var c = todayCounts(); c.due + c.fresh ? navigator.setAppBadge(c.due + c.fresh) : navigator.clearAppBadge(); } } catch (e) {}
        return loadBoard(true);
      }).then(function () { route(); });
    } else loadBoard(true).then(function () { route(); });
  })
  .catch(function () {
    $("app").innerHTML = '<div class="card" style="border-color:var(--bad)"><b>단어 데이터를 불러오지 못했습니다.</b><br>' +
      '<span class="muted">파일을 더블클릭해 열면 브라우저 보안정책에 막힙니다. <code>npx serve public</code> 으로 실행하세요.</span></div>';
    chip("bad", "로드 실패");
  });

})();
