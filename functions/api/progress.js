/**
 * Cloudflare Pages Function — 학습 기록 저장소 (최대 8인)
 *
 * 로그인 전에도 되는 것
 *   GET  /api/progress?board=1                    → 순위표 · 참가자 목록 (이름·점수만)
 *   POST /api/progress?signup=<이름>&pin=&code=    → 가입. **가입 코드가 있어야 한다**
 *   POST /api/progress?login=<이름>&pin=           → 로그인 → 세션 토큰
 *   POST /api/progress?resetpin=<이름>&code=       → 비밀번호만 지운다 (어른용, 기록은 보존)
 *
 * 로그인한 본인만 (?u=<자리>&t=<세션토큰>)
 *   GET  ?u=u1                → 그 사람 기록
 *   PUT  ?u=u1                → 저장 + 순위 갱신
 *   POST ?u=u1&claim=c01      → 시작 동료 선점
 *   POST ?u=u1&rollback=1     → 백업으로 되돌린다
 *   POST ?u=u1&tidy=1         → 유령 자리 정리
 *
 * **주소만 쳐도 들어올 수 있어야 한다.** 그래서 링크에 암호를 담지 않는다.
 * 대신 **이름 + 숫자 4자리 PIN** 으로 들어오고, 가입할 때만 어른이 아는 **가입 코드**가 필요하다.
 * 로그인에 성공하면 **세션 토큰**을 받고 이후 모든 요청을 그것으로 증명한다.
 * 남의 자리는 읽지도 쓰지도 못한다.
 *
 * PIN 은 소금을 섞어 SHA-256 으로만 저장한다 (평문 없음).
 * 4자리는 1만 가지뿐이라 **실패 횟수를 세어 잠근다** — 5회부터 30초, 이후 배로 늘려 최대 30분.
 * 잠긴 동안에는 KV 에 쓰지 않는다 (공격자가 하루 쓰기 한도를 태우지 못하게).
 *
 * 그 밖의 안전장치:
 *   - robots.txt noindex — 검색에 안 걸린다
 *   - vocab:prev  하루 첫 저장 직전 — 어제 상태로 되돌린다
 *   - vocab:keep  기록이 줄기 직전 중 **가장 컸던 상태** — 연속 축소에도 안 잠식된다
 *   - 급감 거부 — 기록이 절반 아래로 줄면 저장을 거부한다
 *   - hasPin 은 내보내지 않는다 — 무방비 계정을 짚어주는 셈이 된다
 *
 * KV 키
 *   vocab:v1:<u1~u8>    학습 기록 본체
 *   vocab:prev:<u1~u8>  하루 첫 저장 직전 백업
 *   vocab:keep:<u1~u8>  축소 직전 백업 (가장 컸던 상태)
 *   vocab:row:<u1~u8>   순위표 한 줄 + 로그인 정보(pin·salt·tok)
 *   vocab:fail:<u1~u8>  로그인 실패 카운터 (24시간 TTL)
 *   vocab:ocr:<날짜>    사진 읽기 하루 호출 수 (functions/api/ocr.js 가 쓴다)
 *
 * 필요한 바인딩:
 *   VOCAB      KV namespace
 *   APP_TOKEN  시크릿 — **가입 코드**. 가입과 비밀번호 초기화에만 쓴다
 */

const MAX_USERS = 8;
const keyOf = (id) => "vocab:v1:" + id;
const prevOf = (id) => "vocab:prev:" + id;   // 하루 첫 저장 직전
const keepOf = (id) => "vocab:keep:" + id;   // 기록이 줄어들기 직전 (가장 컸던 상태)
// 순위표는 **사람마다 키를 따로 둔다.** 하나의 JSON 으로 묶어 읽고-고치고-쓰면
// KV 의 최종 일관성 때문에 낡은 값을 읽어 서로를 덮어쓴다 (실제로 터졌다).
const rowOf = (id) => "vocab:row:" + id;
const SLOTS = Array.from({ length: MAX_USERS }, (_, i) => "u" + (i + 1));

// 단어가 3,560개다. 전량 학습 + 내 단어 500개면 ~210KB, 여유를 둬서 1MB.
const MAX_BYTES = 1024 * 1024;

// 실수 초기화·버그로 인한 소실을 막는다. 기존의 이 비율 미만으로 줄면 거부한다.
const SHRINK_GUARD = 0.5;

/* 기록의 크기 — **srs 만 보면 안 된다.**
   「내 단어」·학원 세트·도감이 통째로 날아가도 srs 만 그대로면
   급감 가드도 안 걸리고 축소 백업도 안 남았다. 학원 시험 앞두고 세트가
   사라지는 것이 아이한테는 srs 가 줄어드는 것보다 훨씬 급하다.
   넷을 더해서 잰다. 가드에 걸려도 클라이언트가 「그래도 저장할까요?」를
   물어보므로, 넓게 잡아서 생기는 손해는 확인 한 번뿐이다. */
const sizeOf = (s) => !s ? 0 :
  Object.keys(s.srs || {}).length +
  (Array.isArray(s.my) ? s.my.length : 0) +
  (Array.isArray(s.sets) ? s.sets.length : 0) +
  Object.keys((s.game && s.game.chars) || {}).length;
/** 무엇이 줄었는지 사람이 읽게 — "단어 900 · 내 단어 12 · 세트 3 · 동료 5" */
const partsOf = (s) => !s ? "" :
  `단어 ${Object.keys(s.srs || {}).length}` +
  ` · 내 단어 ${Array.isArray(s.my) ? s.my.length : 0}` +
  ` · 세트 ${Array.isArray(s.sets) ? s.sets.length : 0}` +
  ` · 동료 ${Object.keys((s.game && s.game.chars) || {}).length}`;

// 자리를 잡은 직후에는 빈 자리 정리 대상에서 뺀다.
const FRESH_MS = 10 * 60 * 1000;

const EMPTY = {
  srs: {}, star: {}, cram: {}, my: [], sets: [], daily: {},
  game: {
    partner: "", chars: {}, skills: {}, equip: [], boss: {}, quests: {}, met: {}, roots: {}, unit: {}, duel: [], taken: [], pt: 0, tick: {}, own: {}, weap: "", tt: [], title: "",
    streak: [0, ""], freeze: 0, week: { w: "", d: 0 }, ev: { d: "", k: "" },
    best: { combo: 0, day: 0, clear: 0 }, xp: 0
  },
  base: { mc: 4.0, type: 12.0 },
  cfg: {
    name: "", start: "", new: 20, rev: 200, tts: 1, rate: 0.85, voice: "",
    sfx: 1, font: 1, motion: 1, auto: 1, v: 1
  },
  updatedAt: 0
};

/** 표시 이름 — 본인이 정한 것 > 자리 잡을 때 적은 것 */
const displayName = (st, row) =>
  (st && st.cfg && st.cfg.name) || (row && row.name) || "이름없음";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

// 쓰는 사람이 전부 한국에 있다. UTC 로 날짜를 자르면 하루 경계가 오전 9시에 걸린다.
const KST_OFFSET = 9 * 60 * 60 * 1000;
const kstDay = (t) => new Date((Number(t) || 0) + KST_OFFSET).toISOString().slice(0, 10);

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
  });
}

/** 타이밍 공격을 피하기 위한 상수시간 비교 */
function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** 가입 코드 — **새로 가입할 때만** 필요하다. 로그인은 이름+PIN 으로 한다.
 *  주소만 치고 들어와도 로그인이 되어야 하므로 링크에 암호를 담지 않는다. */
function signupCodeOk(env, given) {
  const secret = String(env.APP_TOKEN || "").trim();
  if (!secret) return false;
  return safeEqual(String(given || "").trim(), secret);
}

/** PIN 해시 — 4자리라 강력하진 않지만 평문으로 두지는 않는다 */
async function hashPin(pin, salt) {
  const buf = new TextEncoder().encode(String(salt) + "|" + String(pin));
  const d = await crypto.subtle.digest("SHA-256", buf);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const rnd = (n) => {
  const a = new Uint8Array(n); crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(36)).join("").slice(0, n);
};
const cleanPin = (v) => { const s = String(v || "").replace(/\D/g, ""); return s.length === 4 ? s : ""; };

/** 로그인 뒤 받는 세션 열쇠 — 이후 요청은 이걸로 본인을 증명한다 */
function sessionOk(row, given) {
  return !!row && !!row.tok && safeEqual(String(given || ""), row.tok);
}

/* ── 전수 대입 차단 ────────────────────────────────────────────────
   PIN 은 4자리라 1만 가지뿐이고, 이름은 ?board=1 로 누구나 본다.
   시도 제한이 없으면 스크립트로 몇 분이면 들어온다.

   실패를 자리별로 세고, 5회부터 기다리게 한다 — 5회 30초 · 6회 60초 · 7회 120초 …
   상한 30분. 잠긴 동안에는 **KV 에 쓰지 않는다** (공격자가 하루 쓰기 한도를
   태워서 저장 기능을 마비시키는 것을 막는다).                            */
const failOf = (id) => "vocab:fail:" + id;
const FAIL_FREE = 4;                 // 여기까지는 그냥 틀려도 된다
const FAIL_MAX_WAIT = 30 * 60 * 1000;

function waitFor(n) {
  if (n <= FAIL_FREE) return 0;
  return Math.min(FAIL_MAX_WAIT, 30000 * Math.pow(2, n - FAIL_FREE - 1));
}

async function lockState(env, id) {
  let f = null;
  try { f = JSON.parse(await env.VOCAB.get(failOf(id))); } catch {}
  const n = (f && +f.n) || 0, at = (f && +f.at) || 0;
  const need = waitFor(n), left = at + need - Date.now();
  return { n, at, locked: left > 0, wait: Math.ceil(Math.max(0, left) / 1000) };
}

async function noteFail(env, id, lock) {
  const n = lock.n + 1;
  await env.VOCAB.put(failOf(id), JSON.stringify({ n, at: Date.now() }), { expirationTtl: 86400 });
  // 잠기는 것은 n > FAIL_FREE 부터다. 방금 n 번 틀렸으니 **앞으로 몇 번 더 틀리면
  // 잠기는가**는 FAIL_FREE + 1 - n 이다. FAIL_FREE - n 으로 쓰면 마지막 한 번,
  // 즉 경고가 가장 필요한 순간에 경고가 안 뜬다.
  return { n, left: Math.max(0, FAIL_FREE + 1 - n) };
}

async function clearFails(env, id) {
  // 성공했을 때만 지운다. 애초에 실패가 없었으면 쓰기도 하지 않는다.
  try { if (await env.VOCAB.get(failOf(id))) await env.VOCAB.delete(failOf(id)); } catch {}
}

/** 자리 번호 — u1 ~ u8 만 받는다 */
function slotOf(request) {
  const u = new URL(request.url).searchParams.get("u") || "";
  return SLOTS.indexOf(u) >= 0 ? u : null;
}

/** 이름 정리 — 앞뒤 공백, 가운데 공백 중복, 위험 문자를 없애고 NFC 로 맞춘다 */
function cleanName(v) {
  let s = String(v == null ? "" : v).slice(0, 24).replace(/[<>&"'\n\r\t]/g, "").replace(/\s+/g, " ").trim();
  try { s = s.normalize("NFC"); } catch {}
  return s.slice(0, 12);
}
/** 어느 자리를 여는 것인가 — **자리 id 가 우선, 이름은 뒷길.**
 *  이름은 아이가 언제든 바꾸는 표시용이라 신원이 못 된다. 겹치면 엉뚱한 자리가 걸린다.
 *  이름 경로를 지우지 않는 이유는 옛 app.js 가 캐시된 기기가 못 들어오면 안 되기 때문이다. */
function pickSlot(board, u, name) {
  const q = String(u || "").trim();
  if (q && SLOTS.includes(q) && board[q]) return q;
  if (!name) return null;
  return SLOTS.find((x) => board[x] && sameName(board[x].name, name)) || null;
}
/** 같은 사람인가 — 대소문자·공백·유니코드 표기 차이를 흡수한다 */
function sameName(a, b) {
  const k = (v) => { let s = cleanName(v).toLowerCase().replace(/\s/g, ""); try { s = s.normalize("NFC"); } catch {} return s; };
  const x = k(a);
  return !!x && x === k(b);
}
/** 아직 아무것도 안 한 빈 자리인가 — 잘못 만들어진 자리를 정리할 때 쓴다 */
const isGhost = (r) => !!r && !r.starter && !(r.dex > 0) && !(r.seen > 0) && !(r.mature > 0);

const num = (v, lo, hi, dflt) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : dflt;
};
const str = (v, len) => String(v == null ? "" : v).slice(0, len);
const day = (v) => (DATE.test(String(v || "")) ? String(v) : "");

/** 신뢰할 수 없는 입력을 알려진 모양으로만 정규화한다 */
function sanitize(input) {
  const out = JSON.parse(JSON.stringify(EMPTY));
  if (!input || typeof input !== "object") return out;

  // ── SRS: { id: [b, e, i, due, n, w] } — 배열로 두는 이유는 크기다
  if (input.srs && typeof input.srs === "object") {
    for (const k of Object.keys(input.srs).slice(0, 6000)) {
      if (k.length > 16) continue;
      const v = input.srs[k];
      if (!Array.isArray(v)) continue;
      out.srs[k] = [
        num(v[0], 0, 99, 0),      // b 연속 정답
        num(v[1], 13, 28, 25),    // e ease×10
        num(v[2], 0, 365, 0),     // i 간격(일)
        num(v[3], 0, 99999, 0),   // due epoch day
        num(v[4], 0, 9999, 0),    // n 총 응답
        num(v[5], 0, 9999, 0)     // w 오답 수
      ].map(Math.round);
    }
  }

  if (input.star && typeof input.star === "object") {
    for (const k of Object.keys(input.star).slice(0, 3000)) {
      if (k.length <= 16 && input.star[k]) out.star[k] = 1;
    }
  }
  if (input.cram && typeof input.cram === "object") {
    for (const k of Object.keys(input.cram).slice(0, 1000)) {
      const d = day(input.cram[k]);
      if (k.length <= 16 && d) out.cram[k] = d;
    }
  }
  if (Array.isArray(input.my)) {
    out.my = input.my.slice(0, 4000).map((m) => ({
      i: str(m && m.i, 16), w: str(m && m.w, 60), p: str(m && m.p, 60), s: str(m && m.s, 8),
      k: str(m && m.k, 120), e: str(m && m.e, 240), ek: str(m && m.ek, 240), add: day(m && m.add)
    })).filter((m) => m.i && m.w);
  }

  // 학원 세트 — 하루치 묶음.
  //   i 아이디 · n 이름 · d 만든 날 · w 단어id · r 1·2·3회독 통과 수 · done 복습 편입 완료
  //   모의 시험 — t [맞은 수, 총 수] · x 마지막 시험 날 · m 아직 못 외운 id · ok 한 번이라도 만점 · rd 다시보기 회차
  if (Array.isArray(input.sets)) {
    out.sets = input.sets.slice(0, 400).map((x) => ({
      i: str(x && x.i, 12),
      n: str(x && x.n, 40),
      d: day(x && x.d),
      w: Array.isArray(x && x.w) ? x.w.slice(0, 400).map((v) => str(v, 16)).filter(Boolean) : [],
      r: Array.isArray(x && x.r) ? [0, 1, 2].map((j) => Math.round(num(x.r[j], 0, 400, 0))) : [0, 0, 0],
      done: x && x.done ? 1 : 0,
      t: Array.isArray(x && x.t) ? [0, 1].map((j) => Math.round(num(x.t[j], 0, 400, 0))) : undefined,
      x: x && x.x ? day(x.x) : undefined,
      m: Array.isArray(x && x.m) ? x.m.slice(0, 400).map((v) => str(v, 16)).filter(Boolean) : undefined,
      ok: x && x.ok ? 1 : undefined,
      rd: x && x.rd ? Math.round(num(x.rd, 0, 99, 0)) : undefined,
      // 끊었던 회독을 이어갈 자리 — [회독, 이미 맞힌 단어 번호…]
      rp: Array.isArray(x && x.rp) && x.rp.length
        ? x.rp.slice(0, 401).map((v) => Math.round(num(v, 0, 400, 0))) : undefined,
      // 학원 시험 예정일과, 그날 몇 단계를 끝냈는지 (회독을 날짜로 나눠주는 데 쓴다)
      xd: x && x.xd ? day(x.xd) : undefined,
      lp: Array.isArray(x && x.lp) && x.lp[0]
        ? [day(x.lp[0]), Math.round(num(x.lp[1], 0, 99, 0))] : undefined
    })).filter((x) => x.i && x.w.length)
      // undefined 필드는 JSON.stringify 가 알아서 뺀다 — 안 쓰는 세트가 커지지 않는다
      .map((x) => JSON.parse(JSON.stringify(x)));
  }
  if (input.daily && typeof input.daily === "object") {
    const keys = Object.keys(input.daily).filter((k) => DATE.test(k)).sort().slice(-400);
    for (const k of keys) {
      const v = input.daily[k];
      if (!Array.isArray(v)) continue;
      out.daily[k] = [num(v[0], 0, 9999, 0), num(v[1], 0, 9999, 0), num(v[2], 0, 999, 0)].map(Math.round);
    }
  }

  // ── 게임 상태
  const g = input.game && typeof input.game === "object" ? input.game : {};
  const og = out.game;
  og.partner = str(g.partner, 8);
  og.xp = Math.round(num(g.xp, 0, 99999999, 0));
  /* 포인트 잔액과 이용권. **xp 와 따로 둔다** — xp 는 누적(레벨)이라 줄면 안 되고,
     pt 는 상점에서 줄어든다. 여기서 버리면 산 것이 다른 기기에서 사라진다. */
  og.pt = Math.round(num(g.pt, 0, 99999999, 0));
  og.tick = {};
  if (g.tick && typeof g.tick === "object") {
    for (const k of Object.keys(g.tick).slice(0, 10)) {
      if (k.length <= 8) og.tick[k] = Math.round(num(g.tick[k], 0, 99, 0));
    }
  }
  /* 산 무기와 지금 든 무기. **여기서 버리면 돈 주고 산 것이 다른 기기에서 사라진다.**
     무기는 스탯을 곱하므로 값이 이상하면 전투가 통째로 어긋난다 — id 만 받는다. */
  og.own = {};
  if (g.own && typeof g.own === "object") {
    for (const k of Object.keys(g.own).slice(0, 20)) if (k.length <= 4 && g.own[k]) og.own[k] = 1;
  }
  og.weap = og.own[str(g.weap, 4)] ? str(g.weap, 4) : "";
  /* 모은 칭호와 지금 단 칭호. 순위표에 뜨는 글자라 **길이를 제한한다** —
     칭호는 chars/index.json 의 목록에서만 나오지만 서버는 그 목록을 모르므로
     길이와 개수로만 막는다 (힘이 안 붙는 값이라 이 정도면 충분하다). */
  og.tt = Array.isArray(g.tt) ? g.tt.slice(0, 100).map((x) => str(x, 16)).filter(Boolean) : [];
  og.title = og.tt.indexOf(str(g.title, 16)) >= 0 ? str(g.title, 16) : "";
  og.freeze = Math.round(num(g.freeze, 0, 2, 0));

  if (g.chars && typeof g.chars === "object") {
    for (const k of Object.keys(g.chars).slice(0, 100)) {
      const v = g.chars[k];
      if (k.length > 8 || !Array.isArray(v)) continue;
      og.chars[k] = [Math.round(num(v[0], 0, 9999999, 0)), Math.round(num(v[1], 1, 20, 1))];
    }
  }
  if (g.skills && typeof g.skills === "object") {
    for (const k of Object.keys(g.skills).slice(0, 40)) {
      const d = day(g.skills[k]);
      if (k.length <= 8 && d) og.skills[k] = d;
    }
  }
  if (Array.isArray(g.equip)) og.equip = g.equip.slice(0, 3).map((s) => str(s, 8)).filter(Boolean);
  if (g.boss && typeof g.boss === "object") {
    for (const k of Object.keys(g.boss).slice(0, 60)) {
      const v = g.boss[k];
      if (k.length > 12 || !Array.isArray(v)) continue;
      /* **[이긴 횟수, 도전 횟수]** 다. 예전 [클리어여부, 도전횟수] 시절의
         `v[0] ? 1 : 0` 이 남아 있어서 **이긴 횟수가 1 에서 안 올라갔다** —
         재도전 XP 는 300→150 에서 영영 멈추고, 화면의 「N번 이김」도 늘 1이었다.
         클라이언트만 고치고 여기를 안 고쳐서 동기화 때마다 도로 1이 됐다. */
      og.boss[k] = [Math.round(num(v[0], 0, 999, 0)), Math.round(num(v[1], 0, 999, 0))];
    }
  }
  /* 오늘의 대결 [날짜, 점수, 마지막으로 빼앗은 날] · 빼앗긴 기록 [날짜, 동료, 누가]
     서버가 빼앗기 판정에 쓰는 값이라 **여기서 버리면 규칙이 통째로 무너진다.** */
  if (Array.isArray(g.duel)) {
    /* 상한은 **duelScore 의 실제 최댓값**이라야 한다 — 100(평소만큼) + 나아진 만큼 50
       + 빨라진 만큼 25 = 175. 999 는 근거 없는 숫자였고, 저장 데이터를 손으로 고쳐
       [오늘, 999, ""] 를 넣으면 **매일 확실하게 이겨** 동생 도감이 하루씩 줄었다.
       서버가 점수를 다시 계산하지는 않지만, 천장을 정직한 만점에 맞추면
       우겨도 175 이고 동점이면 지키는 쪽이 이긴다(md[1] <= fd[1]).
       **duelScore 를 고치면 이 숫자도 같이 고쳐야 한다.** */
    og.duel = [day(g.duel[0]) || "", Math.round(num(g.duel[1], 0, 175, 0)), day(g.duel[2]) || ""];
  }
  if (Array.isArray(g.taken) && g.taken[0]) {
    og.taken = [day(g.taken[0]) || "", str(g.taken[1], 8), str(g.taken[2], 12)];
  }
  /* 구간 시험 — { "m1-4": ["0110…", 묶음 수, "2026-08-05"] }
     첫 칸은 **묶음별 통과 표시**다. 한 글자가 한 묶음이라 167단어(14묶음)도 14바이트다.
     묶음이 생기기 전에는 [맞은 개수, 문항 수, 날짜] 였다 — 그 모양도 그대로 통과시켜
     클라이언트의 unitMask() 가 옮기게 둔다. 여기서 버리면 통과한 구간이 되살아난다. */
  if (g.unit && typeof g.unit === "object") {
    og.unit = {};
    // 구간이 40개다 — 넉넉히 60
    for (const k of Object.keys(g.unit).slice(0, 60)) {
      const v = g.unit[k];
      if (k.length > 8 || !Array.isArray(v)) continue;
      const n = Math.round(num(v[1], 0, 999, 0));
      if (!n) continue;
      const head = typeof v[0] === "string"
        ? String(v[0]).replace(/[^01]/g, "").slice(0, 200)     // 묶음 표시
        : Math.round(num(v[0], 0, n, 0));                      // 옛 모양 (맞은 개수)
      if (head === "") continue;
      og.unit[k] = [head, n, day(v[2]) || ""];
    }
  }
  if (g.quests && typeof g.quests === "object") {
    for (const k of Object.keys(g.quests).slice(0, 60)) {
      const d = day(g.quests[k]);
      if (k.length <= 16 && d) og.quests[k] = d;
    }
  }
  // 익힌 어근 — 어근id → 익힌 날. 레벨은 학습 기록에서 다시 계산하므로 날짜만 남긴다.
  if (g.roots && typeof g.roots === "object") {
    for (const k of Object.keys(g.roots).slice(0, 120)) {
      const d = day(g.roots[k]);
      if (k.length <= 16 && d) og.roots[k] = d;
    }
  }
  // 실력 시험에서 만난 캐릭터 — 도감에 회색으로 남는다 (아직 동료는 아니다)
  if (g.met && typeof g.met === "object") {
    for (const k of Object.keys(g.met).slice(0, 60)) {
      const d = day(g.met[k]);
      if (k.length <= 8 && d) og.met[k] = d;
    }
  }
  if (Array.isArray(g.streak)) og.streak = [Math.round(num(g.streak[0], 0, 9999, 0)), day(g.streak[1])];
  if (g.week && typeof g.week === "object") og.week = { w: str(g.week.w, 10), d: Math.round(num(g.week.d, 0, 7, 0)) };
  if (g.ev && typeof g.ev === "object") og.ev = { d: day(g.ev.d), k: str(g.ev.k, 16) };
  if (g.best && typeof g.best === "object") {
    og.best = {
      combo: Math.round(num(g.best.combo, 0, 99999, 0)),
      day: Math.round(num(g.best.day, 0, 99999, 0)),
      clear: Math.round(num(g.best.clear, 0, 9999, 0))
    };
  }

  if (input.base && typeof input.base === "object") {
    out.base = { mc: num(input.base.mc, 0.5, 30, 4.0), type: num(input.base.type, 1, 90, 12.0) };
  }

  const c = input.cfg && typeof input.cfg === "object" ? input.cfg : {};
  out.cfg = {
    name: str(c.name, 12).replace(/[<>&"'\n\r]/g, "").trim(),   // 각자 앱에서 정하는 표시 이름
    start: str(c.start, 8),
    new: Math.round(num(c.new, 0, 100, 20)),
    rev: Math.round(num(c.rev, 20, 200, 200)),
    tts: c.tts ? 1 : 0,
    rate: num(c.rate, 0.5, 1.5, 0.85),
    voice: str(c.voice, 80),
    sfx: c.sfx ? 1 : 0,
    auto: c.auto === 0 ? 0 : 1,
    font: Math.round(num(c.font, 1, 3, 1)),
    motion: c.motion ? 1 : 0,
    v: Math.round(num(c.v, 0, 9, 0))            // 설정 마이그레이션 버전
  };

  // 시계가 앞선 기기 하나가 영원히 이기는 것을 막는다. 미래 시각은 서버 시각으로 깎는다.
  // 클라이언트는 PUT 응답의 updatedAt 을 채택하므로 다음 비교부터는 어긋나지 않는다.
  const now = Date.now();
  const ts = Number(input.updatedAt);
  out.updatedAt = Number.isFinite(ts) && ts > 0 ? Math.min(ts, now) : now;
  return out;
}

/** 순위표에 올릴 요약 — 이것 말고는 남에게 보이지 않는다 */
function summarize(st, mature, prevRow) {
  const g = st.game || {};
  const chars = g.chars || {};
  let lv = 1;
  for (const k of Object.keys(chars)) lv = Math.max(lv, chars[k][1] || 1);
  let tro = 0;
  for (const k of Object.keys(g.boss || {})) if (g.boss[k][0]) tro++;
  return {
    starter: (prevRow && prevRow.starter) || "",  // 선점한 시작 동료 — 여기서는 못 바꾼다
    partner: str(g.partner, 8),                   // 지금 데리고 다니는 동료
    plv: (chars[g.partner] && chars[g.partner][1]) || 1,
    lv,                                           // 가장 높은 동료 레벨
    tro,                                          // 트로피 — 이긴 보스 수
    dex: Object.keys(chars).length,               // 모은 동료 수
    mature: Math.round(num(mature, 0, 99999, 0)), // 완전히 외운 단어
    seen: Object.keys(st.srs || {}).length,
    streak: (g.streak && g.streak[0]) || 0,
    xp: g.xp || 0,
    title: str(g.title, 16),        // 순위표 이름 옆에 뜬다 — 남이 봐야 모은다
    /* 오늘의 대결 점수 [날짜, 점수]. **순위표에 실어 보내야** 서로의 오늘 성적이 보이고
       누구한테 도전할지 고를 수 있다. 점수 자체는 각자 자기 자리에만 쓴다 —
       빼앗기 판정만 서버가 심판을 본다. */
    duel: Array.isArray(g.duel) && g.duel[0]
      ? [day(g.duel[0]) || "", Math.round(num(g.duel[1], 0, 999, 0))] : undefined,
    at: st.updatedAt || 0
  };
}
/* ── 빼앗기 ────────────────────────────────────────────────────────
   이 파일에서 **유일하게 남의 자리를 건드리는 곳**이다. 그래서 규칙을 여기 다 적는다.

   격차가 크다(실측 본 단어 324 vs 117). 순수 실력으로 붙이면 형이 매번 이기고
   동생은 며칠 만에 앱을 안 연다. 그래서 —
     · 점수는 **자기 최근 평균 대비**로 매긴다 (클라이언트 duelScore)
     · 하루 한 번만 빼앗을 수 있다
     · 지금 데리고 다니는 동료(partner)는 못 빼앗는다
     · 상대를 2종 아래로 못 떨어뜨린다
     · 빼앗긴 쪽은 **다시 이겨서 되찾을 수 있다** (같은 규칙으로)
   이 다섯이 없으면 하루 만에 동생 도감이 빈다. */
const STEAL_FLOOR = 2;          // 상대에게 최소 이만큼은 남긴다
function canSteal(mineRow, foeRow, today) {
  if (!mineRow || !foeRow) return "상대를 못 찾았어요.";
  const md = mineRow.duel, fd = foeRow.duel;
  if (!md || md[0] !== today) return "오늘 대결을 먼저 해야 해요.";
  if (!fd || fd[0] !== today) return "상대가 오늘 아직 대결을 안 했어요.";
  if (md[1] <= fd[1]) return "오늘은 상대 점수가 더 높아요.";
  return "";
}

async function readState(env, id) {
  const raw = await env.VOCAB.get(keyOf(id));
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
}
/** 자리별 키를 전부 읽어 순위표를 만든다. 쓰기는 각자 자기 키만 건드리므로 서로 안 덮어쓴다. */
async function readBoard(env) {
  const vals = await Promise.all(SLOTS.map((s) => env.VOCAB.get(rowOf(s))));
  const out = {};
  SLOTS.forEach((s, i) => {
    if (!vals[i]) return;
    try { const r = JSON.parse(vals[i]); if (r) out[s] = r; } catch {}
  });
  return out;
}
const writeRow = (env, id, row) => env.VOCAB.put(rowOf(id), JSON.stringify(row));

/** 같은 시작 동료를 둘이 들고 있으면 **먼저 고른 사람**이 갖는다.
 *  KV 가 최종 일관성이라 순간적으로 겹칠 수 있는데, 읽을 때 이렇게 정리한다. */
function resolveStarters(board) {
  const byChar = {};
  for (const s of Object.keys(board)) {
    const st = board[s] && board[s].starter;
    if (!st) continue;
    const t = board[s].sat || board[s].at || 0;
    if (!byChar[st] || t < byChar[st].t) byChar[st] = { s, t };
  }
  for (const s of Object.keys(board)) {
    const st = board[s] && board[s].starter;
    if (st && byChar[st].s !== s) { board[s].lost = st; board[s].starter = ""; }
  }
  return board;
}

export async function onRequest(context) {
  const { request, env } = context;

  if (!env.VOCAB) return json({ error: "KV binding 'VOCAB' is not configured" }, 500);
  if (!env.APP_TOKEN) return json({ error: "APP_TOKEN is not set" }, 500);

  const url = new URL(request.url);

  /* ── 참가자 목록 · 순위표 — 로그인 전에도 본다 (이름과 점수만) ──── */
  if (request.method === "GET" && url.searchParams.get("board") === "1") {
    const b = resolveStarters(await readBoard(env));
    return json({
      me: slotOf(request) || "",
      max: MAX_USERS,
      rows: SLOTS.filter((s) => b[s]).map((s) => {
        const r = Object.assign({ id: s }, b[s]);
        delete r.pin; delete r.salt; delete r.tok;      // 비밀은 절대 내보내지 않는다
        // hasPin 은 내보내지 않는다 — "비밀번호 없는 계정"이 어느 것인지
        // 알려주는 것은 공격 대상을 짚어주는 것과 같다.
        return r;
      })
    });
  }

  /* ── 회원가입 — 이름 + PIN 4자리. 가입 코드가 있어야 한다 ───────── */
  if (request.method === "POST" && url.searchParams.has("signup")) {
    const name = cleanName(url.searchParams.get("signup"));
    const pin = cleanPin(url.searchParams.get("pin"));
    if (!name) return json({ error: "no name" }, 400);
    if (!pin) return json({ error: "bad pin" }, 400);
    if (!signupCodeOk(env, url.searchParams.get("code"))) return json({ error: "bad code" }, 403);

    const board = await readBoard(env);
    for (const s of SLOTS) if (board[s] && sameName(board[s].name, name)) return json({ error: "name taken", u: s }, 409);
    const free = SLOTS.find((s) => !board[s]);
    if (!free) return json({ error: "full", max: MAX_USERS }, 409);

    const salt = rnd(12), tok = rnd(24);
    await writeRow(env, free, {
      name, salt, tok, pin: await hashPin(pin, salt),
      lv: 0, tro: 0, dex: 0, mature: 0, seen: 0, streak: 0, xp: 0, at: Date.now()
    });
    // 같은 순간에 둘이 같은 자리를 잡았을 수 있다 — 다시 읽어 확인한다
    const chk = await env.VOCAB.get(rowOf(free));
    try { const r = JSON.parse(chk); if (r && !sameName(r.name, name)) return json({ error: "retry" }, 409); } catch {}
    return json({ ok: true, u: free, t: tok, name });
  }

  /* ── 로그인 — 이름 + PIN. 가입 코드는 필요 없다 ─────────────────── */
  if (request.method === "POST" && url.searchParams.has("login")) {
    const name = cleanName(url.searchParams.get("login"));
    const pin = cleanPin(url.searchParams.get("pin"));
    const board = await readBoard(env);
    /* **자리 id 로 찾는다.** 이름은 아이가 언제든 바꾸는 표시용이라 신원이 못 된다.
       같은 이름이 둘이면 SLOTS.find 가 앞엣것을 돌려주는데, 그러면 아이가 자기 카드를
       정확히 눌러도 남의 자리에 PIN 을 넣게 되고 — 틀린 횟수가 그 아이 자리에 쌓여
       **애먼 아이가 잠긴다.** 자리 id 는 이미 목록(board)에 공개돼 있고 관문은 PIN 이라
       이렇게 바꿔도 열리는 문이 늘지 않는다.
       이름 경로는 남긴다 — 브라우저에 옛 app.js 가 캐시된 아이가 못 들어오면 안 된다. */
    const s = pickSlot(board, url.searchParams.get("u"), name);
    if (!s) return json({ error: "no user" }, 404);
    const row = board[s];

    // 전수 대입 차단 — 4자리는 1만 가지뿐이라 제한이 없으면 몇 분이면 뚫린다
    const lock = await lockState(env, s);
    if (lock.locked) {
      return json({ error: "locked", message: `비밀번호를 여러 번 틀렸어요. ${lock.wait}초 뒤에 다시 해보세요.`, wait: lock.wait }, 429);
    }

    // PIN 이 없는 계정 — 초기화 직후이거나 PIN 없이 만든 옛 계정이다.
    // **가입 코드를 요구한다.** 안 그러면 이름만 아는 사람이 계정을 가로챈다.
    if (!row.pin) {
      if (!pin || !signupCodeOk(env, url.searchParams.get("code"))) {
        return json({ error: "set pin", u: s, needCode: true }, 428);
      }
      const salt = rnd(12), tok = rnd(24);
      await writeRow(env, s, Object.assign({}, row, { salt, tok, pin: await hashPin(pin, salt) }));
      await clearFails(env, s);
      return json({ ok: true, u: s, t: tok, name: row.name, newPin: true });
    }
    if (!pin) return json({ error: "need pin" }, 401);
    if (!safeEqual(await hashPin(pin, row.salt), row.pin)) {
      const st = await noteFail(env, s, lock);
      return json({ error: "wrong pin", left: st.left }, 401);
    }

    const tok = row.tok || rnd(24);
    if (!row.tok) await writeRow(env, s, Object.assign({}, row, { tok }));
    await clearFails(env, s);
    return json({ ok: true, u: s, t: tok, name: row.name });
  }

  /* ── PIN 잊었을 때 — 가입 코드를 아는 사람(부모)만 초기화한다 ───── */
  if (request.method === "POST" && url.searchParams.has("resetpin")) {
    if (!signupCodeOk(env, url.searchParams.get("code"))) return json({ error: "bad code" }, 403);
    const name = cleanName(url.searchParams.get("resetpin"));
    const board = await readBoard(env);
    // 이름으로만 찾으면 같은 이름이 둘일 때 **엉뚱한 아이의 비밀번호가 지워진다.**
    const s = pickSlot(board, url.searchParams.get("u"), name);
    if (!s) return json({ error: "no user" }, 404);
    const row = Object.assign({}, board[s]);
    delete row.pin; delete row.salt; delete row.tok;   // 학습 기록은 그대로 둔다
    await writeRow(env, s, row);
    // **잠금도 함께 푼다.** 안 풀면 "PIN 을 잊어서 여러 번 틀림 → 잠김 → 부모가 초기화"
    // 다음에 새 PIN 을 정하려는 로그인이 그 잠금에 막힌다. 복구 경로가 스스로를 막는다.
    await clearFails(env, s);
    return json({ ok: true, u: s, name: row.name });
  }

  /* ── 여기부터는 로그인한 본인만 ─────────────────────────────────── */
  const me = slotOf(request);
  if (!me) return json({ error: "no slot" }, 400);
  const myRow = JSON.parse((await env.VOCAB.get(rowOf(me))) || "null");
  const tokGiven = request.headers.get("x-auth") || url.searchParams.get("t") || "";
  if (!sessionOk(myRow, tokGiven)) return json({ error: "unauthorized" }, 401);

  if (request.method === "GET") {
    const cur = await readState(env, me);
    return json(Object.assign({ _me: me }, cur || EMPTY));
  }

  if (request.method === "PUT") {
    const text = await request.text();
    // 문자 수가 아니라 실제 바이트로 잰다. 한글은 UTF-8 로 3바이트라
    // 길이로 재면 한도의 3배까지 통과한다.
    if (new TextEncoder().encode(text).length > MAX_BYTES) {
      return json({ error: "payload too large" }, 413);
    }

    let parsed;
    try { parsed = JSON.parse(text); }
    catch { return json({ error: "invalid json" }, 400); }

    const clean = sanitize(parsed);
    const prev = await readState(env, me);

    // 급감 거부 — 실수 초기화나 버그로 몇 달치 기록이 날아가는 것을 막는다.
    // 의도적인 초기화는 ?force=1 로 통과시킨다.
    const force = url.searchParams.get("force") === "1";
    if (prev && !force) {
      const before = sizeOf(prev);
      const after = sizeOf(clean);
      if (before >= 20 && after < before * SHRINK_GUARD) {
        return json({
          error: "shrink guard",
          message: `기록이 ${before}개에서 ${after}개로 줄어 저장하지 않았습니다.\n` +
            `이전 — ${partsOf(prev)}\n지금 — ${partsOf(clean)}`,
          before, after
        }, 409);
      }
    }

    // ── 쓰기 횟수 아끼기 ──────────────────────────────────────────
    // 무료 플랜은 하루 1,000 writes 다. 예전엔 PUT 한 번에 3회를 썼는데
    // 그러면 두 명만 써도 한도의 60% 를 태운다. 아래 두 가지로 줄인다.
    let writes = 1;

    // 직전 버전은 **하루 첫 저장** 또는 **기록이 줄어드는 저장** 직전에 남긴다.
    // 예전엔 하루 한 번만 남겼는데, 그러면 같은 날 안에 망가뜨렸을 때 되돌릴 수가 없었다.
    // 줄어들 때만 한 번 더 쓰는 것이라 무료 한도(하루 1,000회)에는 영향이 없다.
    if (prev) {
      const newDay = kstDay(prev.updatedAt) !== kstDay(Date.now());
      const shrinking = sizeOf(clean) < sizeOf(prev);
      if (newDay) { await env.VOCAB.put(prevOf(me), JSON.stringify(prev)); writes++; }
      if (shrinking) {
        // **축소 백업은 날짜 백업과 키를 나눈다.** 한 키에 몰면
        // 100 → 51 → 26 처럼 연달아 줄 때 좋은 백업이 나쁜 백업으로 덮인다
        // (급감 가드는 절반 기준이라 이 사슬을 전부 통과시킨다).
        // 그리고 이미 있는 축소 백업이 더 크면 건드리지 않는다.
        let keep = null;
        try { keep = JSON.parse(await env.VOCAB.get(keepOf(me))); } catch {}
        const have = keep ? sizeOf(keep) : -1;
        if (sizeOf(prev) > have) {
          await env.VOCAB.put(keepOf(me), JSON.stringify(prev));
          writes++;
        }
      }
    }
    await env.VOCAB.put(keyOf(me), JSON.stringify(clean));

    // 순위표는 **보이는 숫자가 실제로 바뀔 때만** 쓴다. 내 자리 키만 읽고 쓴다.
    const mature = Number(url.searchParams.get("mature")) || 0;
    let old = null;
    try { old = JSON.parse(await env.VOCAB.get(rowOf(me))); } catch {}
    const row = Object.assign({ name: displayName(clean, old) }, summarize(clean, mature, old));
    if (old && old.sat) row.sat = old.sat;                 // 선점 시각은 유지한다
    // **로그인 정보를 덮어쓰면 안 된다** — summarize 는 점수만 만든다
    if (old) { for (const k of ["pin", "salt", "tok"]) if (old[k]) row[k] = old[k]; }
    const same = old && old.name === row.name &&
      ["lv", "tro", "dex", "mature", "seen", "streak", "partner", "plv", "starter"]
        .every((k) => old[k] === row[k]);
    if (!same) { await writeRow(env, me, row); writes++; }

    return json({ ok: true, updatedAt: clean.updatedAt, writes });
  }

  if (request.method === "POST") {
    // ── 시작 동료 선점 ────────────────────────────────────────────
    // 먼저 고른 사람이 가져간다. 남은 사람은 스타터로는 못 쓰지만
    // 나중에 보스로 만나 동료로 삼을 수 있다 — "뺏겼다"가 아니라 "나중에 만나자".
    /* ── 빼앗기 — 서버가 심판을 본다 ─────────────────────────────
       클라이언트끼리 합의하게 두면 이긴 척하면 그만이다. 두 사람의 오늘 점수를
       **서버가 직접 읽고** 판정한 뒤에만 동료를 옮긴다. */
    const steal = url.searchParams.get("steal");
    if (steal) {
      const foe = SLOTS.indexOf(steal) >= 0 ? steal : null;
      if (!foe || foe === me) return json({ error: "bad target" }, 400);

      const board = await readBoard(env);
      const today = kstDay(Date.now());
      const why = canSteal(board[me], board[foe], today);
      if (why) return json({ error: "not allowed", message: why }, 409);

      const mine = await readState(env, me);
      const foeSt = await readState(env, foe);
      if (!mine || !foeSt) return json({ error: "no state" }, 409);
      const foeStamp = foeSt.updatedAt || 0;   // 쓰기 직전에 이 값이 그대로인지 본다
      const mg = mine.game || (mine.game = {});
      const fg = foeSt.game || {};
      const fc = fg.chars || {};

      // 하루 한 번. 안 막으면 센 아이가 하루에 상대 도감을 통째로 비운다.
      if (mg.duel && mg.duel[2] === today) {
        return json({ error: "done today", message: "오늘은 이미 한 번 데려왔어요. 내일 또 할 수 있어요." }, 409);
      }
      if (Object.keys(fc).length <= STEAL_FLOOR) {
        return json({ error: "floor", message: "상대에게 동료가 " + STEAL_FLOOR + "종밖에 없어요. 더는 못 데려와요." }, 409);
      }
      /* **누구를 데려갈지는 서버가 고른다.** 클라이언트가 고르게 하려면 남의 도감을
         통째로 내보내야 하는데 그건 이 파일이 지키는 원칙을 깬다.
         함께 다니는 동료는 뺀다 — 진행 중인 파트너를 잃는 건 너무 아프다.
         남은 것 중 **제일 레벨이 낮은 쪽**을 준다. 무작위로 하면 하필 제일 아끼는
         동료가 뽑혀 그 아이가 앱을 닫는다. */
      const pool = Object.keys(fc).filter((k) => k !== fg.partner);
      if (!pool.length) return json({ error: "partner", message: "지금 함께 다니는 동료뿐이라 못 데려와요." }, 409);
      pool.sort((a, b) => ((fc[a] && fc[a][1]) || 1) - ((fc[b] && fc[b][1]) || 1) || (a < b ? -1 : 1));
      const cid = pool[0];

      // **레벨은 안 따라온다.** 남이 키운 Lv.20 을 통째로 물려받으면 이기는 값이 너무 크다.
      const lv = (fc[cid] && fc[cid][1]) || 1;
      delete fc[cid];
      fg.chars = fc;
      mg.chars = mg.chars || {};
      if (!mg.chars[cid]) mg.chars[cid] = [0, 1];
      mg.duel = [(mg.duel && mg.duel[0]) || "", (mg.duel && mg.duel[1]) || 0, today];
      // 빼앗긴 쪽이 **무슨 일이 있었는지 알아야** 다시 찾으러 온다
      fg.taken = [today, cid, (board[me] && board[me].name) || "누군가"];

      /* ── 읽고-고치고-쓰는 사이에 상대가 저장하면 ─────────────────
         KV 에는 트랜잭션이 없다. 상대를 읽고 되쓰는 사이에 그 아이가 저장하면
         **그 저장이 통째로 사라진다** (자동 저장이 10분마다 돌고 화면을 벗어날 때도 나간다).

         **쓰기 전에** 한 번 더 읽어 확인한다. 어긋나면 아무것도 안 쓰고 물러난다 —
         실패가 「아무 일도 없었음」이라야 안전하다.

         쓴 **뒤에** 확인하는 방법은 쓰면 안 된다. KV 읽기는 최종 일관성이라
         방금 쓴 값이 아직 안 보일 수 있는데, 그걸 「상대가 저장했다」로 읽고
         되돌리면 **상대에게선 이미 지워졌고 나한테도 안 들어와** 동료가 증발한다.
         지금 버그(최대 10분치 공부 손실)보다 나쁜 결과다.

         창을 좁힐 뿐 완전히 막지는 못한다. 그래서 쓰는 순서도 **내 것을 먼저** 둔다 —
         뒤엣것이 실패하면 「둘 다 가짐」이 되고, 반대로 두면 「둘 다 없음」이 된다.
         아이한테는 중복이 소멸보다 훨씬 낫다.                                */
      const again = await readState(env, foe);
      if (!again || (again.updatedAt || 0) !== (foeStamp || 0)) {
        return json({
          error: "busy",
          message: "상대가 지금 공부 중이에요. 잠시 뒤에 다시 해보세요."
        }, 409);
      }

      mine.updatedAt = Date.now();
      foeSt.updatedAt = Date.now();
      await env.VOCAB.put(keyOf(me), JSON.stringify(mine));
      await env.VOCAB.put(keyOf(foe), JSON.stringify(foeSt));
      await writeRow(env, me, Object.assign({}, board[me], summarize(mine, board[me].mature || 0, board[me])));
      await writeRow(env, foe, Object.assign({}, board[foe], summarize(foeSt, board[foe].mature || 0, board[foe])));
      return json({ ok: true, char: cid, lv, from: (board[foe] && board[foe].name) || foe });
    }

    const claim = url.searchParams.get("claim");
    if (claim) {
      const id = str(claim, 8);
      if (!id) return json({ error: "bad character" }, 400);
      const board = await readBoard(env);
      const mine = board[me] || {};
      if (mine.starter && mine.starter !== id) {
        return json({ error: "already chosen", starter: mine.starter }, 409);
      }
      for (const uid of Object.keys(board)) {
        if (uid !== me && board[uid] && board[uid].starter === id) {
          return json({ error: "taken", by: board[uid].name || ("플레이어 " + uid.slice(1)), char: id }, 409);
        }
      }
      const fallback = "플레이어 " + me.slice(1);
      const sat = Date.now();
      await writeRow(env, me, Object.assign(
        { name: fallback, lv: 1, tro: 0, dex: 1, mature: 0, seen: 0, streak: 0, xp: 0, at: sat },
        mine,
        { name: mine.name || fallback, starter: id, partner: id, sat }
      ));

      // KV 는 최종 일관성이라 방금 확인한 값이 낡았을 수 있다. 다시 읽어 정리한 뒤
      // 내가 졌으면 알려준다 — 먼저 고른 사람이 갖는다.
      const after = resolveStarters(await readBoard(env));
      if (after[me] && after[me].lost === id) {
        const winner = Object.keys(after).filter((s) => after[s].starter === id)[0];
        return json({ error: "taken", by: (after[winner] && after[winner].name) || "다른 친구", char: id }, 409);
      }
      return json({ ok: true, starter: id });
    }

    /* ── 빈 자리 정리 ──────────────────────────────────────────────
       기기를 두 대로 들어가다 이름이 두 자리에 잡히는 일이 생길 수 있다.
       아무 진행도 없는 자리는 본인이 직접 지울 수 있게 한다. */
    if (url.searchParams.get("tidy") === "1") {
      const board = await readBoard(env);
      const gone = [];
      for (const s of SLOTS) {
        if (s === me || !board[s]) continue;
        if (!isGhost(board[s])) continue;
        // 방금 자리를 잡은 사람은 아직 아무것도 안 했으니 유령과 구분되지 않는다.
        // 이름을 정하고 스타터를 고르는 사이에 지워지면 안 된다.
        if (Date.now() - (Number(board[s].at) || 0) < FRESH_MS) continue;
        await env.VOCAB.delete(rowOf(s));
        await env.VOCAB.delete(keyOf(s));
        // 직전 버전까지 지운다. 남겨두면 이 자리를 새로 받은 사람이
        // rollback 으로 남의 기록을 복원해 버린다.
        await env.VOCAB.delete(prevOf(s));
        await env.VOCAB.delete(keepOf(s));
        await env.VOCAB.delete(failOf(s));
        gone.push(board[s].name || s);
      }
      return json({ ok: true, removed: gone });
    }

    if (url.searchParams.get("rollback") !== "1") return json({ error: "unknown action" }, 400);
    // 백업이 둘이다 — 하루 첫 저장(prev)과 가장 컸던 상태(keep).
    // 되돌리기는 사고 복구용이므로 **단어가 더 많이 남아 있는 쪽**을 준다.
    const cands = [];
    for (const k of [prevOf(me), keepOf(me)]) {
      const raw = await env.VOCAB.get(k);
      if (!raw) continue;
      try { cands.push({ raw, n: Object.keys(JSON.parse(raw).srs || {}).length }); } catch {}
    }
    if (!cands.length) return json({ error: "no previous version" }, 404);
    cands.sort((a, b) => b.n - a.n);
    await env.VOCAB.put(keyOf(me), cands[0].raw);
    let back = EMPTY;
    try { back = JSON.parse(cands[0].raw); } catch {}
    return json({ ok: true, restored: back.updatedAt || 0, words: cands[0].n });
  }

  return json({ error: "method not allowed" }, 405);
}
