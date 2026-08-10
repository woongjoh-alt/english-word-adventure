/**
 * public/*.js 가 **ES5 문법만 쓰는지** 검사한다.
 *
 *   node tools/es5-check.mjs
 *
 * 왜 필요한가 — 정규식 lookbehind `(?<=...)` 하나가 들어갔던 적이 있다.
 * 정규식 리터럴의 문법 오류는 실행이 아니라 **파싱 시점** 오류라,
 * 지원하지 않는 브라우저는 app.js 를 통째로 못 읽고 **화면이 백지가 된다.**
 * iOS 16.3 이하(물려받은 아이패드에 흔하다)가 전부 여기에 걸렸다.
 * 콘솔 에러도 안 남아서 "왜 안 열리지" 로만 보인다.
 *
 * 줄 단위 grep 으로는 못 잡는다 — 주석과 문자열 안의 `=>` `??` 가 전부 걸린다.
 * 그래서 **주석·문자열·정규식 리터럴을 먼저 걷어내고** 남은 코드만 본다.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const FILES = ["public/app.js", "public/game.js"];

/** 주석·문자열·정규식 리터럴을 같은 길이의 공백으로 바꾼다 (줄·열 번호가 보존된다).
 *  **정규식은 지우면서 따로 모아 둔다** — 정규식 안의 lookbehind 가 바로 우리가 찾는 것이라,
 *  통째로 지워버리면 정작 이 검사기를 만든 이유를 못 잡는다. */
function blank(src, regs) {
  const out = src.split("");
  const keep = (i) => { if (out[i] !== "\n") out[i] = " "; };
  let i = 0, prev = "";                      // prev = 직전의 의미 있는 글자
  while (i < src.length) {
    const c = src[i], d = src[i + 1];
    if (c === "/" && d === "/") { while (i < src.length && src[i] !== "\n") keep(i++); continue; }
    if (c === "/" && d === "*") {
      keep(i++); keep(i++);
      while (i < src.length && !(src[i] === "*" && src[i + 1] === "/")) keep(i++);
      keep(i++); keep(i++); continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      const q = c; keep(i++);
      while (i < src.length && src[i] !== q) { if (src[i] === "\\") keep(i++); keep(i++); }
      keep(i++); prev = "x"; continue;
    }
    // 정규식 리터럴 — 직전 글자가 피연산자면 나눗셈이다
    if (c === "/" && !/[\w)\]]/.test(prev)) {
      let j = i + 1, cls = false, okRe = false;
      while (j < src.length) {
        const e = src[j];
        if (e === "\\") { j += 2; continue; }
        if (e === "\n") break;
        if (e === "[") cls = true;
        else if (e === "]") cls = false;
        else if (e === "/" && !cls) { okRe = true; break; }
        j++;
      }
      if (okRe) {
        if (regs) regs.push({ line: src.slice(0, i).split("\n").length, body: src.slice(i, j + 1) });
        while (i <= j) keep(i++);
        while (i < src.length && /[a-z]/.test(src[i])) keep(i++);   // 플래그
        prev = "x"; continue;
      }
    }
    if (!/\s/.test(c)) prev = c;
    i++;
  }
  return out.join("");
}

/* 찾아낼 것 — 전부 ES6+ 이고 **파싱 시점에 죽는다** */
const RULES = [
  [/=>/, "화살표 함수 — ES6"],
  [/(^|[^.\w$])const[\s([]/, "const — ES6"],
  [/(^|[^.\w$])let[\s([]/, "let — ES6"],
  [/(^|[^.\w$])class[\s{]/, "class — ES6"],
  [/`/, "템플릿 리터럴 — ES6"],
  [/\.\.\./, "스프레드/나머지 — ES6"],
  [/\?\./, "옵셔널 체이닝 — ES2020"],
  [/\?\?/, "널 병합 — ES2020"],
  [/\*\*/, "거듭제곱 연산자 — ES2016"],
  [/(^|[^.\w$])async[\s(]/, "async — ES2017"],
  [/(^|[^.\w$])await[\s(]/, "await — ES2017"],
  [/\bfor\s*\(\s*(var|const|let)?\s*\w+\s+of\s/, "for...of — ES6"],
  [/[{,]\s*\.\.\./, "객체 스프레드 — ES2018"],
  [/=\s*\{[^}]*\}\s*=/, "구조 분해 대입 — ES6"],
  [/\d_\d/, "숫자 구분자 — ES2021"]
];

/* 정규식 리터럴 안에서만 찾을 것 */
const RE_RULES = [
  [/\(\?<[=!]/, "정규식 lookbehind (?<=) — ES2018 · iOS 16.3 이하 백지"],
  [/\(\?<[A-Za-z_$]/, "정규식 named group (?<name>) — ES2018"],
  [/\\p\{/, "정규식 유니코드 속성 \\p{...} — ES2018"]
];

let bad = 0, scanned = 0;
for (const rel of FILES) {
  const src = readFileSync(join(ROOT, rel), "utf8");
  const regs = [];
  const code = blank(src, regs);
  // 정규식 리터럴은 따로 본다 — 여기 든 문법은 **파싱 시점**에 죽는다
  for (const r of regs) {
    for (const [re, name] of RE_RULES) {
      if (re.test(r.body)) {
        bad++;
        console.log(`  ✗ ${rel}:${r.line}  ${name}`);
        console.log(`      ${r.body.slice(0, 90)}`);
      }
    }
  }
  const lines = code.split(/\r?\n/);
  const raw = src.split(/\r?\n/);
  scanned += lines.length;
  for (let i = 0; i < lines.length; i++) {
    for (const [re, name] of RULES) {
      if (re.test(lines[i])) {
        bad++;
        console.log(`  ✗ ${rel}:${i + 1}  ${name}`);
        console.log(`      ${raw[i].trim().slice(0, 90)}`);
      }
    }
  }
}
console.log(bad
  ? `\nES5 위반 ${bad}건 — 옛 기기에서 화면이 안 뜹니다\n`
  : `\n${FILES.join(" · ")} ${scanned}줄 — ES5 만 씁니다\n`);
process.exit(bad ? 1 : 0);
