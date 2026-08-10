/**
 * public/chars/index.json 을 표에서 생성한다.
 *
 *   node tools/make-chars.mjs --write
 *
 * 38종 = 스타터 8 + 학기말 20 + 학년 마스터 10.
 *
 * **등급(C·B·A·S)은 희귀도 표시일 뿐 성능 차이가 없다.**
 * 공격력은 파트너 레벨과 외운 단어 수로만 정해진다 — 4명이 같이 쓰므로
 * 어떤 스타터를 골랐든 불리하지 않아야 한다.
 */
import { writeFileSync, readFileSync, mkdirSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "public", "chars");
const WRITE = process.argv.indexOf("--write") >= 0;

/* ── 기술 16종 ─────────────────────────────────────────────────────
   이름은 전부 오리지널이다. 효과가 이름에서 바로 읽히게 짓는다 —
   아이가 상점에서 설명을 안 읽고도 무엇을 고르는지 알 수 있어야 한다. */
const skills = [
  { id: "s01", name: "연속 베기", desc: "3연속 정답이면 한 번 더 때려요" },
  { id: "s02", name: "깊은 호흡", desc: "완전히 외운 단어를 맞히면 2배" },
  { id: "s03", name: "신속", desc: "2초 안에 답하면 1.5배" },
  { id: "s04", name: "끝까지", desc: "쓰러질 때 딱 한 번 버텨요" },
  { id: "s05", name: "되돌림", desc: "10연속 정답이면 체력 20 회복" },
  { id: "s06", name: "매의 눈", desc: "첫 공격이 3배" },
  { id: "s07", name: "되받아치기", desc: "틀려도 30%는 되돌려줘요" },
  { id: "s08", name: "벼랑 끝", desc: "체력이 30% 아래면 공격력 1.5배" },
  { id: "s09", name: "연격 확장", desc: "콤보 상한이 10에서 15로" },
  { id: "s10", name: "필살기", desc: "새 단어를 맞히면 2배" },
  { id: "s11", name: "결계 방어", desc: "방어력 +20" },
  { id: "s12", name: "섬광", desc: "콤보 배수가 제곱으로 올라가요" },
  { id: "s13", name: "기억 각인", desc: "이 판에서 틀렸던 단어를 맞히면 3배" },
  { id: "s14", name: "고속 이동", desc: "콤보 5마다 체력 5 회복" },
  { id: "s15", name: "앞읽기", desc: "보기 하나를 지워줘요 (판당 3번)" },
  { id: "s16", name: "각성", desc: "모든 스탯 +15%" }
];

/* ── 세계관 ────────────────────────────────────────────────────────
   학년이 올라가면 세계가 바뀐다. 등급으로 섞으면 세계관이 흐려지므로
   **학년군으로 나눈다.** 각 세계의 계급 체계가 곧 진화 3단계다.

     스타터    숲마을 동물   8   씩씩 → 대장
     초3~초6   수호 학교    12   후보 → 수호자 → 으뜸
     중1~중3   검의 길       9   견습 → 정검 → 검성
     고1~고3   밤의 술사     9   하급 → 상급 → 극

   톤이 학년과 함께 무거워진다 — 학교물에서 시작해 검, 마지막이 가장 어둡다.
   각 세계의 최종 보스가 그 학년군의 마지막 마스터다.

   **이름·용어·그림 전부 오리지널이다.** 특정 작품의 캐릭터나 고유 용어를 쓰지 않는다.
   다른 이름을 쓰고 싶으면 chars/index.json 만 갈아끼우면 된다 (팩 교체).
*/
const RANK = {
  P: (n) => [n, n + "·씩씩", n + "·대장"],        // 숲마을
  H: (n) => [n, n + "·수호자", n + "·으뜸"],      // 수호 학교 — 후보 → 수호자 → 으뜸
  K: (n) => [n, n + "·정검", n + "·검성"],        // 검의 길 — 견습 → 정검 → 검성
  J: (n) => [n, n + "·상급", n + "·극"]           // 밤의 술사 — 하급 → 상급 → 극
};
// 마스터 보스는 처음부터 최고 계급이다. 다시 계급을 올라가면 어색하므로 따로 간다.
const RANKM = {
  H: (n) => [n, n + "·으뜸", n + "·상징"],
  K: (n) => [n, n + "·검성", n + "·최강"],
  J: (n) => [n, n + "·극", n + "·최강"]
};
const BOSSNAME = { P: (n) => "심술난 " + n };

/* ── 스타터 8종 (숲마을) ───────────────────────────────────────────
   4명이 하나씩 선점해도 4종이 남는다. 마지막 사람도 진짜로 고른다.
   남이 가져간 스타터는 alt 조건을 달성하면 나중에 동료로 만난다. */
const starters = [
  ["포포",   "C", "겁은 많지만 한번 외운 단어는 절대 안 잊어요.", "streak30", "30일 연속 학습"],
  ["두두",   "C", "장난꾸러기 아기공룡. 힘은 제일 세요.",        "day200", "하루에 200문항"],
  ["아리",   "C", "발명을 좋아하는 똑똑한 여우.",              "nomiss20", "20연속 정답"],
  ["미르",   "C", "요리를 잘하는 수줍은 비버.",                "dex15", "동료 15명 모으기"],
  ["누리",   "C", "느긋하고 커다란, 마음이 넓은 북극곰.",        "total5000", "누적 5,000문항"],
  ["라라",   "C", "노래하듯 단어를 외우는 재주가 있어요.",       "root10", "어근 10개 정복"],
  ["쌩쌩",   "C", "제일 빨라서 복습을 순식간에 끝내요.",         "mine100", "내 단어 100개 완전 암기"],
  ["로비",   "C", "한번 기록하면 절대 안 지워지는 로봇.",        "dex25", "동료 25명 모으기"]
];

/* ── 학기말 보스 20종 ──────────────────────────────────────────────
   초3~초6 = 수호 학교 · 중1~중3 = 검의 길 · 고1~고3 = 밤의 술사
   [학년, 학기, 세계, 등급, 이름, 특기, 보스이름, 설명, HP, 공격, 기술] */
const terms = [
  ["e3", 1, "H", "B", "이든",   "이어받은 힘",  "폭주한 이든",       "이능 없이 태어났지만 포기하지 않았어요.", 800, 14, "s01"],
  ["e3", 2, "H", "B", "부리",   "무중력",       "떠오른 부리",       "만지면 뭐든 둥둥 뜨게 만들어요.",       850, 15, "s03"],
  ["e4", 1, "H", "B", "강산",   "엔진",         "폭주한 강산",       "다리에 엔진이 달린 반장.",             900, 16, "s05"],
  ["e4", 2, "H", "B", "초록",   "개구리",       "물에 잠긴 초록",     "하고 싶은 말은 다 하는 솔직한 친구.",    950, 17, "s11"],
  ["e5", 1, "H", "B", "바우",   "경화",         "단단해진 바우",      "몸을 돌처럼 단단하게 만들어요.",        1000, 18, "s02"],
  ["e5", 2, "H", "B", "소예",   "창조",         "무한창조 소예",      "필요한 걸 뭐든 만들어내요.",           1050, 19, "s14"],
  ["e6", 1, "H", "B", "한열",   "반빙반화",     "얼어붙은 한열",      "왼쪽은 불, 오른쪽은 얼음.",            1100, 20, "s07"],
  ["e6", 2, "H", "B", "파열",   "폭파",         "분노한 파열",       "지는 걸 세상에서 제일 싫어해요.",        1150, 21, "s10"],
  ["m1", 1, "K", "A", "하람",   "물결류",       "요괴가 된 하람",     "동생을 지키려고 검을 잡았어요.",        1200, 22, "s15"],
  ["m1", 2, "K", "A", "서리",   "요괴술",       "폭주한 서리",       "말은 없지만 누구보다 강해요.",          1250, 23, "s06"],
  ["m2", 1, "K", "A", "벼리",   "번개류",       "잠들지 않는 벼리",   "겁쟁이인데 잠들면 제일 강해져요.",       1300, 24, "s09"],
  ["m2", 2, "K", "A", "뫼",     "들짐승류",     "야생으로 돌아간 뫼",  "생각보다 몸이 먼저 나가요.",           1350, 25, "s13"],
  ["m3", 1, "K", "A", "초하",   "꽃잎류",       "눈을 감은 초하",     "말 대신 동전으로 정하던 아이.",         1400, 26, "s08"],
  ["m3", 2, "K", "A", "무하",   "안개류",       "기억을 잃은 무하",   "안개처럼 잡히지 않는 천재.",           1450, 27, "s04"],
  ["h1", 1, "J", "S", "유진",   "기운",         "겁왕에 삼켜진 유진",  "남을 위해서라면 몸을 아끼지 않아요.",    1700, 31, "s12"],
  ["h1", 2, "J", "S", "그림",   "그림자 소환",   "그림자에 잠긴 그림",  "무뚝뚝하지만 끝까지 책임져요.",         1750, 32, "s16"],
  ["h2", 1, "J", "S", "노아",   "못과 망치",     "저주에 물든 노아",   "지고는 못 사는 성격이에요.",           1800, 33, ""],
  ["h2", 2, "J", "S", "세라",   "육체 각성",     "굴레가 풀린 세라",   "재능이 없어서 몸으로 다 익혔어요.",      1850, 34, ""],
  ["h3", 1, "J", "S", "정오",   "정오의 검",     "정시를 넘긴 정오",   "정시 퇴근을 목숨처럼 지켜요.",          1900, 35, ""],
  ["h3", 2, "J", "S", "태산",   "자리바꿈",     "취향이 어긋난 태산",  "취향이 맞으면 바로 친구가 돼요.",        1950, 36, ""]
];

/* ── 학년 마스터 보스 10종 — 그 학년 90% 완전 암기 ────────────────
   각 학년군의 마지막 마스터가 그 세계의 최종 보스다. */
const masters = [
  ["e3", "H", "B", "무연",   "말소",        "안대를 푼 무연",    "쳐다보기만 해도 이능을 지워요.",         1600, 22, ""],
  ["e4", "H", "B", "화왕",   "업화",        "타오르는 화왕",     "2인자를 못 견디는 불꽃 수호자.",         1650, 23, ""],
  ["e5", "H", "B", "나래",   "깃털",        "날개를 편 나래",    "가장 빠른 날개를 가졌어요.",            1700, 24, ""],
  ["e6", "H", "A", "큰빛",   "평화의 빛",    "전성기의 큰빛",     "웃으며 지키는 평화의 상징.",            1750, 25, ""],
  ["m1", "K", "A", "담",     "물결의 검성",  "고독한 담",        "말수는 적지만 등을 맡길 수 있어요.",      1800, 26, ""],
  ["m2", "K", "A", "홍염",   "불꽃의 검성",  "타오르는 홍염",     "마음을 활활 태우며 나아가요.",           1850, 27, ""],
  ["m3", "K", "A", "야귀",   "요괴의 왕",    "천 년의 야귀",      "모든 요괴의 시작. 중등의 마지막 관문.",   2000, 29, ""],
  ["h1", "J", "S", "혼귀",   "혼 빚기",      "혼을 만지는 혼귀",   "사람의 영혼을 손으로 빚어요.",          2100, 33, ""],
  ["h2", "J", "S", "무한",   "무한 경계",    "봉인이 풀린 무한",   "최강인데 장난기가 넘쳐요.",             2200, 35, ""],
  ["h3", "J", "S", "겁왕",   "양날",        "저주의 왕 겁왕",     "천 년을 산 저주의 왕. 진짜 마지막.",     2400, 38, ""]
];

/* ── 파트너 대사 — 데이터 몇 줄로 애착이 크게 는다 ────────────────── */
const LINES = {
  P: { ok: ["좋았어!", "그거야!", "오~ 잘한다!"], no: ["괜찮아, 다시!", "나도 그거 헷갈려."],
       up: ["나 좀 커진 것 같아!", "힘이 솟는다!"], boss: ["같이 가자!", "무섭지만 해볼래!"] },
  H: { ok: ["나이스!", "그거야!", "지금이야!"], no: ["아직 안 끝났어!", "다시 한 번!"],
       up: ["이능이 강해졌어!", "한 단계 올라갔다!"], boss: ["끝까지 간다!", "내가 간다!"] },
  K: { ok: ["훌륭해!", "제대로 벴다!", "호흡이 안정됐어."], no: ["숨을 고르고 다시.", "한 번 더 간다!"],
       up: ["호흡이 깊어졌어.", "칼날이 가벼워졌다."], boss: ["온 힘을 모은다!", "뒤는 맡겨!"] },
  J: { ok: ["흐름이 보이는군.", "정확해.", "기운이 안정적이야."], no: ["집중이 흐트러졌군.", "다시 세우자."],
       up: ["등급이 올랐어.", "술식이 또렷해졌다."], boss: ["결계를 펼친다.", "시작하지."] }
};

/* ── 조립 ───────────────────────────────────────────────────────── */
const chars = [];
const stg = (world, n, master) =>
  (master ? RANKM[world] : RANK[world])(n).map((name, i) => ({ lv: [1, 5, 10][i], name }));
let n = 0;
const nid = () => "c" + String(++n).padStart(2, "0");

for (const [name, tier, desc, altK, altT] of starters) {
  const id = nid();
  chars.push({
    id, tier, world: "P", img: id + ".webp", desc, skill: "",
    unlock: { t: "start" },
    alt: { t: "chal", k: altK, label: altT },
    boss: { name: BOSSNAME.P(name), hp: 900, atk: 20, reward: "" },
    stages: stg("P", name),
    lines: LINES.P
  });
}
for (const [g, term, world, tier, name, skill, bname, desc, hp, atk, rw] of terms) {
  const id = nid();
  chars.push({
    id, tier, world, img: id + ".webp", desc, skill,
    unlock: { t: "term", g, term },
    boss: { name: bname, hp, atk, reward: rw },
    stages: stg(world, name),
    lines: LINES[world]
  });
}
for (const [g, world, tier, name, skill, bname, desc, hp, atk, rw] of masters) {
  const id = nid();
  chars.push({
    id, tier, world, img: id + ".webp", desc, skill,
    unlock: { t: "master", g },
    boss: { name: bname, hp, atk, reward: rw },
    stages: stg(world, name, true),
    lines: LINES[world]
  });
}

/* 기술 16종이 전부 어딘가에서 나오는지 확인하고, 남은 것은 마스터 보스에 붙인다 */
const given = new Set(chars.map((c) => c.boss && c.boss.reward).filter(Boolean));
const left = skills.filter((s) => !given.has(s.id)).map((s) => s.id);
const slots = chars.filter((c) => c.boss && !c.boss.reward && c.unlock.t !== "start");
left.forEach((sid, i) => { if (slots[i]) slots[i].boss.reward = sid; });

const still = skills.filter((s) => !chars.some((c) => c.boss && c.boss.reward === s.id));

/* ── 손으로 관리하는 필드는 기존 파일에서 그대로 가져온다 ──────────
   win(스타터 도전 조건) · affix(접사) · roots(어근)는 이 표에 없다.
   index.json 에 직접 적어 온 값이고 6개 검사 도구가 그걸 읽는다.
   여기서 안 옮기면 재생성할 때마다 조용히 지워진다 — 실제로 한 번 지웠다. */
const KEEP = ["win", "affix", "roots"];
const prevPath = join(OUT, "index.json");
if (existsSync(prevPath)) {
  const prev = JSON.parse(readFileSync(prevPath, "utf8"));
  const by = new Map((prev.chars || []).map((c) => [c.id, c]));
  let moved = 0;
  for (const c of chars) {
    const old = by.get(c.id);
    if (!old) continue;
    for (const k of KEEP) if (old[k] !== undefined) { c[k] = old[k]; moved++; }
  }
  console.log(`기존 index.json 에서 ${KEEP.join("·")} ${moved}개 승계`);
} else {
  console.log("기존 index.json 이 없다 — win·affix·roots 는 비어서 나간다");
}

/* ── 검사 ───────────────────────────────────────────────────────── */
const errs = [];
const ids = new Set();
const names = new Set();
for (const c of chars) {
  if (ids.has(c.id)) errs.push("id 중복 " + c.id);
  ids.add(c.id);
  if (!c.stages || c.stages.length !== 3) errs.push(c.id + ": 진화 3단계가 아님");
  for (const s of c.stages || []) {
    if (names.has(s.name)) errs.push(c.id + ": 이름 중복 " + s.name);
    names.add(s.name);
  }
  if (!c.boss || !c.boss.name) errs.push(c.id + ": 보스 정보 없음");
}
const tiers = chars.reduce((a, c) => { a[c.tier] = (a[c.tier] || 0) + 1; return a; }, {});

console.log(`캐릭터 ${chars.length}종 · 등급 ${JSON.stringify(tiers)}`);
console.log(`  스타터 ${chars.filter((c) => c.unlock.t === "start").length}` +
  ` · 학기말 ${chars.filter((c) => c.unlock.t === "term").length}` +
  ` · 마스터 ${chars.filter((c) => c.unlock.t === "master").length}`);
console.log(`기술 ${skills.length}종 · 배정 안 된 기술 ${still.length}개` + (still.length ? " → " + still.map((s) => s.name).join(", ") : ""));
if (errs.length) { errs.forEach((e) => console.log("  ✗ " + e)); process.exit(1); }
console.log("검사 통과");

if (WRITE) {
  if (!existsSync(OUT)) mkdirSync(OUT, { recursive: true });
  if (!existsSync(join(OUT, "img"))) mkdirSync(join(OUT, "img"), { recursive: true });
  // titles 는 이 표에 없는 최상위 필드다 — 있으면 그대로 이어붙인다
  const titles = existsSync(prevPath) ? JSON.parse(readFileSync(prevPath, "utf8")).titles : undefined;
  const doc = { v: 1, pack: "기본", chars, skills };
  if (titles) doc.titles = titles;
  writeFileSync(join(OUT, "index.json"), JSON.stringify(doc, null, 1), "utf8");
  console.log("→ public/chars/index.json" + (titles ? ` (titles ${titles.length}개 승계)` : ""));
} else {
  console.log("(미리보기입니다. 실제로 쓰려면 --write)");
}
