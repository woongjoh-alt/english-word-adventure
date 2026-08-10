/**
 * 어휘 데이터 무결성 검증
 *
 *   node tools/check-words.mjs           전체 검사
 *   node tools/check-words.mjs el        한 트랙만
 *
 * 배포 전 반드시 통과시킨다. 여기서 잡는 것들:
 *   - id 형식·중복·번호 연속성          (학습 이력이 id 에 붙으므로 치명적)
 *   - 필수 필드 누락, 특히 예문
 *   - 예문에 표제어가 없음               (4단계 빈칸 출제가 예문을 그대로 쓴다)
 *   - 예문 길이 초과                     (학년별 상한)
 *   - 뜻에 쉼표 나열                     (k 는 주뜻 하나, 나머지는 k2)
 *   - 구간별 개수가 index.json 과 불일치
 *   - 트랙·구간을 넘는 표제어 중복
 */
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const WORDS = join(ROOT, "public", "words");

const only = process.argv[2] || "";
const errs = [];
const warns = [];
const err = (m) => errs.push(m);
const warn = (m) => warns.push(m);

const ix = JSON.parse(readFileSync(join(WORDS, "index.json"), "utf8"));

// ── index.json 자체 검증 ─────────────────────────────────────────────
const MONTHS = ix.months.join(",");
const gradeMap = new Map();
for (const g of ix.grades) {
  gradeMap.set(g.g, g);
  const sum = g.units.reduce((a, u) => a + u.n, 0);
  if (sum !== g.n) err(`index: ${g.g} 유닛 합 ${sum} ≠ 선언 ${g.n}`);
  if (g.units.map((u) => u.mo).join(",") !== MONTHS) err(`index: ${g.g} 월 구성이 다름`);
}
for (const t of ix.tracks) {
  if (!t.n) continue;
  const sum = ix.grades.filter((g) => g.track === t.id).reduce((a, g) => a + g.n, 0);
  if (sum !== t.n) err(`index: 트랙 ${t.id} 합 ${sum} ≠ 선언 ${t.n}`);
}

// 예문 단어 수 상한 — 저학년일수록 짧아야 읽는다
const MAXWORDS = { el: 6, ms: 10, hs: 14, sn: 16, ai: 16 };
const POS = new Set(["n", "v", "adj", "adv", "prep", "conj", "pron", "phr", "int", "det"]);
// IPA 로 실제 쓰는 문자만 허용. 슬래시·대괄호는 넣지 않는다.
const IPA_OK = /^[a-zæɑɒɔɛəɚɜɝɐɪɨʊʉʌøœθðʃʒçŋɡɹɻɾɫʎɲʔʧʤˠʰjwhːˑˈˌ'.,() ̩̃͡-]+$/i;

/** 불규칙 동사 — 예문에 과거·과거분사로 나오는 경우가 많다 */
const IRREG = {
  be: "am is are was were been being", have: "has had having", do: "does did done doing",
  go: "goes went gone going", come: "came coming", see: "saw seen seeing", make: "made making",
  take: "took taken taking", get: "got gotten getting", give: "gave given giving",
  find: "found finding", think: "thought thinking", know: "knew known knowing",
  say: "said saying", tell: "told telling", speak: "spoke spoken speaking",
  eat: "ate eaten eating", drink: "drank drunk drinking", run: "ran running",
  write: "wrote written writing", read: "read reading", buy: "bought buying",
  bring: "brought bringing", catch: "caught catching", teach: "taught teaching",
  fight: "fought fighting", seek: "sought seeking", steal: "stole stolen stealing",
  shoot: "shot shooting", flee: "fled fleeing", overcome: "overcame overcoming",
  undergo: "underwent undergone undergoing", become: "became becoming",
  begin: "began begun beginning", break: "broke broken breaking", choose: "chose chosen choosing",
  drive: "drove driven driving", fall: "fell fallen falling", feel: "felt feeling",
  fly: "flew flown flying", forget: "forgot forgotten forgetting", grow: "grew grown growing",
  hold: "held holding", keep: "kept keeping", leave: "left leaving", lose: "lost losing",
  meet: "met meeting", pay: "paid paying", put: "putting", rise: "rose risen rising",
  sell: "sold selling", send: "sent sending", set: "setting", sing: "sang sung singing",
  sit: "sat sitting", sleep: "slept sleeping", spend: "spent spending", stand: "stood standing",
  swim: "swam swum swimming", throw: "threw thrown throwing", understand: "understood understanding",
  wear: "wore worn wearing", win: "won winning", lie: "lay lain lying", lay: "laid laying",
  hide: "hid hidden hiding", bite: "bit bitten biting", build: "built building",
  burn: "burnt burning", deal: "dealt dealing", dig: "dug digging", draw: "drew drawn drawing",
  feed: "fed feeding", hear: "heard hearing", hurt: "hurting", lead: "led leading",
  lend: "lent lending", let: "letting", mean: "meant meaning", ride: "rode ridden riding",
  ring: "rang rung ringing", shake: "shook shaken shaking", shine: "shone shining",
  show: "showed shown showing", shut: "shutting", strike: "struck striking",
  swear: "swore sworn swearing", sweep: "swept sweeping", tear: "tore torn tearing",
  wake: "woke woken waking", withdraw: "withdrew withdrawn withdrawing",
  arise: "arose arisen arising", bear: "bore borne born bearing", beat: "beaten beating",
  bind: "bound binding", cast: "casting", cost: "costing", cut: "cutting",
  forbid: "forbade forbidden forbidding", forgive: "forgave forgiven forgiving",
  freeze: "froze frozen freezing", hang: "hung hanging", hit: "hitting",
  hold_on: "", quit: "quitting", seek_out: "", spread: "spreading",
  stick: "stuck sticking", sting: "stung stinging", strive: "strove striven striving",
  weave: "wove woven weaving", weep: "wept weeping", bend: "bent bending",
  spin: "spun spinning", split: "splitting", swell: "swelled swollen swelling",
  cling: "clung clinging", creep: "crept creeping", flow: "flowed flowing",
  grind: "ground grinding", kneel: "knelt kneeling", leap: "leapt leaping",
  slide: "slid sliding", sow: "sowed sown sowing", swing: "swung swinging",
  thrust: "thrusting", tread: "trod trodden treading", uphold: "upheld upholding",
  foresee: "foresaw foreseen foreseeing", mislead: "misled misleading",
  outgrow: "outgrew outgrown outgrowing", overtake: "overtook overtaken overtaking",
  undertake: "undertook undertaken undertaking", withstand: "withstood withstanding",
  forsake: "forsook forsaken forsaking", awake: "awoke awoken awaking",
  shrink: "shrank shrunk shrinking", sink: "sank sunk sinking",
  // 불규칙 복수 — 예문에는 복수형으로 나오는 일이 잦다
  tooth: "teeth", foot: "feet", child: "children", man: "men", woman: "women",
  mouse: "mice", goose: "geese", person: "people", ox: "oxen",
  leaf: "leaves", knife: "knives", life: "lives", wife: "wives", half: "halves",
  shelf: "shelves", wolf: "wolves", thief: "thieves", loaf: "loaves",
  datum: "data", medium: "media", crisis: "crises", analysis: "analyses",
  basis: "bases", thesis: "theses", phenomenon: "phenomena", criterion: "criteria"
};

/** 표제어의 흔한 굴절형 — 예문에 원형이 없어도 통과시키기 위한 것 */
function forms(w) {
  const s = new Set([w]);
  const add = (x) => s.add(x);
  (IRREG[w] || "").split(" ").filter(Boolean).forEach(add);
  if (/[^aeiou]y$/.test(w)) { const b = w.slice(0, -1); add(b + "ies"); add(b + "ied"); add(b + "ier"); add(b + "iest"); }
  add(w + "s"); add(w + "es"); add(w + "ed"); add(w + "ing"); add(w + "d");
  add(w + "er"); add(w + "est"); add(w + "'s"); add(w + "ly");
  if (/e$/.test(w)) { const b = w.slice(0, -1); add(b + "ing"); add(b + "ed"); add(b + "er"); add(b + "est"); }
  if (/[^aeiou][aeiou][^aeiouwxy]$/.test(w)) { const d = w + w.slice(-1); add(d + "ing"); add(d + "ed"); add(d + "er"); add(d + "est"); }
  return s;
}

/** 예문에 표제어가 (굴절형 포함) 들어 있는가.
 *  구동사·숙어는 첫 낱말만 활용되므로(be born → was born, carry out → carried out)
 *  첫 낱말은 굴절형으로, 나머지는 그대로 찾는다. */
function inExample(head, sent) {
  const toks = String(sent).toLowerCase().replace(/[^a-z' -]/g, " ").split(/\s+/).filter(Boolean)
    .map((t) => t.replace(/^-|-$/g, ""));
  const parts = head.toLowerCase().split(/\s+/).filter(Boolean);
  if (parts.length === 1) return toks.some((t) => forms(parts[0]).has(t));
  // 첫 낱말이 어디 있든, 나머지 낱말들이 그 뒤 가까이에 순서대로 나오면 통과
  const f = forms(parts[0]);
  for (let i = 0; i < toks.length; i++) {
    if (!f.has(toks[i])) continue;
    let at = i + 1, ok = true;
    for (let j = 1; j < parts.length; j++) {
      let found = -1;
      for (let k = at; k < Math.min(toks.length, at + 4); k++) {
        if (toks[k] === parts[j] || forms(parts[j]).has(toks[k])) { found = k; break; }
      }
      if (found < 0) { ok = false; break; }
      at = found + 1;
    }
    if (ok) return true;
  }
  // 마지막 수단 — 원형 그대로 포함
  return String(sent).toLowerCase().includes(head.toLowerCase());
}

const seenWord = new Map();  // 표제어 → 첫 등장 id
const allIds = new Set();
let total = 0;

for (const track of ix.tracks) {
  if (only && track.id !== only) continue;
  const file = join(WORDS, track.file);
  if (!existsSync(file)) {
    if (track.n) err(`${track.file} 이 없습니다`);
    continue;
  }

  let data;
  try { data = JSON.parse(readFileSync(file, "utf8")); }
  catch (e) { err(`${track.file} JSON 파싱 실패: ${e.message}`); continue; }

  const list = data.words || [];
  if (!track.n) { if (list.length) warn(`${track.file}: 아직 채우지 않기로 한 트랙에 ${list.length}개가 있습니다`); continue; }

  const maxw = MAXWORDS[track.id] || 14;
  const perUnit = new Map();

  list.forEach((w, idx) => {
    const at = `${track.id}[${idx}] ${w && w.w ? w.w : "?"}`;

    // id — 학습 이력이 여기 붙는다. 형식·중복·연속성을 모두 본다.
    const wantId = track.id + String(idx + 1).padStart(4, "0");
    if (w.i !== wantId) err(`${at}: id 가 ${w.i} 입니다. 배열 순서상 ${wantId} 여야 합니다`);
    if (allIds.has(w.i)) err(`${at}: id 중복 ${w.i}`);
    allIds.add(w.i);

    // 필수 필드
    for (const f of ["w", "p", "s", "g", "k", "e", "ek"]) {
      if (!w[f] || !String(w[f]).trim()) err(`${at}: 필수 필드 '${f}' 가 비었습니다`);
    }
    if (typeof w.mo !== "number") err(`${at}: mo 가 숫자가 아닙니다`);

    if (w.s && !POS.has(w.s)) err(`${at}: 품사 '${w.s}' 는 허용 목록에 없습니다`);
    if (w.p && !IPA_OK.test(w.p)) err(`${at}: 발음기호에 허용되지 않은 문자 — '${w.p}'`);
    if (/[/[\]]/.test(w.p || "")) err(`${at}: 발음기호에 슬래시·대괄호를 넣지 않습니다`);

    // 뜻 — k 는 주뜻 하나. 쉼표 나열은 k2 로 쪼갠다.
    if (/[,、]/.test(w.k || "")) err(`${at}: k 에 쉼표가 있습니다. 주뜻 하나만 두고 나머지는 k2 로 옮기세요 — '${w.k}'`);
    if (w.k2 != null && !Array.isArray(w.k2)) err(`${at}: k2 는 배열이어야 합니다`);

    // 학년·월이 index.json 에 있는가
    const g = gradeMap.get(w.g);
    if (!g) err(`${at}: 학년 '${w.g}' 가 index.json 에 없습니다`);
    else {
      if (g.track !== track.id) err(`${at}: 학년 ${w.g} 는 ${g.track} 트랙인데 ${track.id}.json 에 있습니다`);
      if (!g.units.some((u) => u.mo === w.mo)) err(`${at}: ${w.g} 에 ${w.mo}월 구간이 없습니다`);
      const key = w.g + "|" + w.mo;
      perUnit.set(key, (perUnit.get(key) || 0) + 1);
    }

    // 예문 — 4단계 빈칸 출제가 이걸 그대로 쓴다
    if (w.e) {
      if (!inExample(String(w.w), w.e)) err(`${at}: 예문에 표제어가 없습니다 — "${w.e}"`);

      const n = String(w.e).trim().split(/\s+/).length;
      if (n > maxw) err(`${at}: 예문이 ${n}단어입니다. ${track.id} 상한은 ${maxw}단어 — "${w.e}"`);
      if (!/[.!?]$/.test(String(w.e).trim())) warn(`${at}: 예문이 문장부호로 끝나지 않습니다`);
    }
    if (w.ek && !/[가-힣]/.test(w.ek)) err(`${at}: 예문 번역에 한글이 없습니다 — "${w.ek}"`);

    // 표제어 중복 — 한 단어는 한 구간에만 있어야 한다
    const lw = String(w.w).toLowerCase().trim();
    if (seenWord.has(lw)) err(`${at}: 표제어 중복 '${lw}' — 이미 ${seenWord.get(lw)} 에 있습니다`);
    else seenWord.set(lw, w.i);

    total++;
  });

  // 구간별 개수가 index.json 과 맞는가
  const gs = ix.grades.filter((g) => g.track === track.id);
  for (const g of gs) {
    for (const u of g.units) {
      const got = perUnit.get(g.g + "|" + u.mo) || 0;
      if (got !== u.n) err(`${track.id}: ${g.g} ${u.mo}월 이 ${got}개입니다. index.json 은 ${u.n}개 — ${u.name}`);
    }
  }
  if (list.length !== track.n) err(`${track.file}: ${list.length}개입니다. index.json 은 ${track.n}개`);
}

/* ── roots.json ──────────────────────────────────────────────────────
   어근·접사 데이터가 단어 데이터와 어긋나면 화면에 빈 설명이 뜬다.
   **접사 예시는 손으로 확정한 것**이라 자동 추출로 되살리면 안 된다 —
   문자열 매칭이면 un- 에 uniform·universe, -ly 에 family·early·fly 가 걸린다.
   그래서 여기서는 "적힌 예시가 실재하는가"만 본다. */
const rootsFile = join(ROOT, "public", "roots.json");
if (!only && existsSync(rootsFile)) {
  const RT = JSON.parse(readFileSync(rootsFile, "utf8"));
  const byStem = new Map();
  const words = new Set();
  const posOf = new Map();
  for (const track of ix.tracks) {
    const f = join(WORDS, track.file);
    if (!existsSync(f)) continue;
    for (const w of (JSON.parse(readFileSync(f, "utf8")).words || [])) {
      words.add(String(w.w).toLowerCase());
      posOf.set(String(w.w).toLowerCase(), w.s);
      if (w.r) byStem.set(w.r, (byStem.get(w.r) || 0) + 1);
    }
  }
  const seenStem = new Set();
  for (const g of RT.groups || []) {
    for (const st of g.stems || []) {
      if (!byStem.has(st)) err(`roots.json ${g.id}: 단어 데이터에 없는 어간 "${st}"`);
      if (seenStem.has(st)) err(`roots.json: 어간 "${st}" 이 여러 그룹에 있습니다`);
      seenStem.add(st);
    }
    const real = (g.stems || []).reduce((a, st) => a + (byStem.get(st) || 0), 0);
    if (g.n !== real) err(`roots.json ${g.id}: n 이 ${g.n} 인데 실제 ${real}개`);
  }
  for (const a of RT.affixes || []) {
    for (const x of a.inList || []) {
      if (!words.has(String(x).toLowerCase())) err(`roots.json ${a.id}: inList 의 "${x}" 가 단어 목록에 없습니다`);
    }
    if (!(a.inList || []).length) warn(`roots.json ${a.id}-: 3,560단어 안에 예시가 하나도 없습니다`);
  }
  /* 접미사 품사 신호가 아직도 맞는가 — 단어가 늘면 조용히 썩는다.
     "-tion 이면 명사" 를 화면에서 가르치는데 실제로 90% 면 10%의 아이가 틀리게 배운다.
     acc·sigN 은 3,560단어 시점의 실측값이고, sigRule 이 그때의 측정 조건이다.
     조건을 안 지키면 값이 재현되지 않는다 — -ize 는 어간 3자 미만을 넣으면 100%→89%. */
  const SR = RT.sigRule || { minStem: 3, skipPhrase: true };
  for (const a of RT.affixes || []) {
    if (a.acc === undefined || a.type !== "suf" || a.sig === "off") continue;
    let hit = 0; const miss = [];
    for (const lw of words) {
      if (SR.skipPhrase && lw.indexOf(" ") >= 0) continue;
      if (!lw.endsWith(a.id)) continue;
      const base = lw.slice(0, -a.id.length);
      if (base.length < (SR.minStem || 0)) continue;
      if (a.sig === "stem" &&
          !(words.has(base) || words.has(base + "e") || words.has(base.replace(/i$/, "y")))) continue;
      if (posOf.get(lw) === a.posCode) hit++; else miss.push(lw);
    }
    const n = hit + miss.length;
    if (!n) { warn(`roots.json -${a.id}: sig 대상 단어가 0개입니다`); continue; }
    const acc = Math.round((hit / n) * 100);
    if (acc < a.acc - 3) {
      err(`roots.json -${a.id}: acc 가 ${a.acc}% 로 적혔는데 지금 ${acc}% (${n}개 중 ${miss.length}개 어긋남 — ${miss.slice(0, 4).join(", ")})`);
    } else if (n !== a.sigN) {
      warn(`roots.json -${a.id}: sigN 이 ${a.sigN} 인데 지금 ${n}개 (acc ${acc}%) — 값을 갱신하세요`);
    }
  }
  // 캐릭터에 붙은 roots·affix 가 roots.json 을 가리키는지 (오타 하나면 화면이 빈다)
  const charFile = join(ROOT, "public", "chars", "index.json");
  if (existsSync(charFile)) {
    const CH = JSON.parse(readFileSync(charFile, "utf8"));
    const gid = new Set((RT.groups || []).map((g) => g.id));
    const stem = new Set();
    (RT.groups || []).forEach((g) => (g.stems || []).forEach((x) => stem.add(x)));
    const aid = new Set((RT.affixes || []).map((a) => a.id));
    for (const c of CH.chars || []) {
      for (const r of c.roots || []) {
        if (!gid.has(r) && !stem.has(r)) err(`chars ${c.id}: roots 의 "${r}" 가 roots.json 에 없습니다`);
      }
      if (c.affix && !aid.has(c.affix)) err(`chars ${c.id}: affix 의 "${c.affix}" 가 roots.json 에 없습니다`);
    }
    const withR = (CH.chars || []).filter((c) => c.roots || c.affix).length;
    console.log(`어근 ${(RT.groups || []).length}그룹 · 접사 ${(RT.affixes || []).length}종 · 연결된 캐릭터 ${withR}종 검사`);
  } else {
    console.log(`어근 ${(RT.groups || []).length}그룹 · 접사 ${(RT.affixes || []).length}종 검사`);
  }
}

// ── 결과 ─────────────────────────────────────────────────────────────
const cap = (a, n) => (a.length > n ? a.slice(0, n).concat([`… 외 ${a.length - n}건`]) : a);

if (warns.length) {
  console.log(`\n경고 ${warns.length}건`);
  for (const w of cap(warns, 20)) console.log("  · " + w);
}
if (errs.length) {
  console.log(`\n오류 ${errs.length}건`);
  for (const e of cap(errs, 40)) console.log("  ✗ " + e);
  console.log(`\n검사한 단어 ${total}개 — 실패\n`);
  process.exit(1);
}
console.log(`\n검사한 단어 ${total}개 — 통과${warns.length ? ` (경고 ${warns.length}건)` : ""}\n`);
