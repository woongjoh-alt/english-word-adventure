/**
 * Cloudflare Pages Function — 사진에서 단어 목록 읽기
 *
 *   POST /api/ocr?u=u1&t=<세션토큰>
 *   body: { img: "data:image/jpeg;base64,..." }
 *   →     { ok:true, text:"abandon | 버리다\nancient | 고대의\n…", model:"…" }
 *
 * 학원에서 받은 종이를 찍으면 **영단어와 뜻을 줄 단위로** 돌려준다.
 * 돌려주는 것은 그냥 텍스트다 — 붙여넣기와 완전히 같은 길로 흘러가
 * 클라이언트의 parseWords 하나가 둘 다 처리한다.
 *
 * 왜 Tesseract.js 가 아니라 서버인가:
 *   - 한국어 traineddata 만 5MB 다. 폰에서 첫 로딩이 무겁고 한글 정확도도 낮다.
 *   - 비전 모델은 **2단 인쇄·번호·줄 갈림을 이해해서** 짝을 맞춰준다. OCR 은 못 한다.
 *   - Workers AI 는 같은 클라우드플레어 계정 안이라 키를 새로 만들 필요가 없다.
 *
 * 필요한 바인딩:
 *   VOCAB  KV namespace  (로그인 확인 + 하루 호출 수 세기)
 *   AI     Workers AI    (wrangler.toml 의 [ai])
 */

const SLOTS = Array.from({ length: 8 }, (_, i) => "u" + (i + 1));
const rowOf = (id) => "vocab:row:" + id;

// 사진 한 장 ≈ 수천 뉴런. 무료 한도와 버그로 인한 폭주를 함께 막는다.
const DAY_CAP = 60;
const MAX_IMG = 6 * 1024 * 1024;          // base64 기준. 1600px JPEG 이면 한참 남는다

const KST_OFFSET = 9 * 60 * 60 * 1000;
const kstDay = (t) => new Date((Number(t) || 0) + KST_OFFSET).toISOString().slice(0, 10);

/* 모델은 하나만 쓴다.
   실측(2026-08-04, 학원 배포물 40단어) —
     깨끗한 스캔                          40/40 정확, 7.0초
     기울임·그림자·흐림·노이즈 + JPEG 압축  40/40 (`뒤쫓다`→`쫓다` 한 글자만), 5.5초
   llama-3.2-11b-vision 은 라이선스 동의가 따로 필요해 5016 으로 거부되고,
   llava·moondream 은 한글을 사실상 못 읽는다.
   **틀린 글자를 그럴듯하게 돌려주는 예비 모델은 오히려 해롭다** — 차라리
   실패를 알리고 폰의 글자 인식으로 안내한다. */
const MODEL = "@cf/mistralai/mistral-small-3.1-24b-instruct";

const PROMPT =
  "이 사진은 한국 영어학원에서 나눠준 영단어 암기 목록이다. " +
  "적혀 있는 영단어와 한국어 뜻을 **하나도 빠뜨리지 말고** 전부 읽어라.\n\n" +
  "규칙:\n" +
  "1. 한 줄에 하나씩, `영단어 | 한국어뜻` 형식으로만 출력한다.\n" +
  "2. 종이가 2단·3단으로 인쇄되어 있으면 왼쪽 단을 전부 읽고 그 다음 단을 읽는다.\n" +
  "3. 앞의 번호(1. 2. 3.)는 빼고 영단어만 적는다.\n" +
  "4. 뜻이 안 보이면 `영단어 |` 까지만 적는다. 뜻을 지어내지 않는다.\n" +
  "5. 제목·이름·날짜·안내문은 단어가 아니므로 출력하지 않는다.\n" +
  "6. 설명·인사·머리말을 붙이지 말고 목록만 출력한다.";

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
  });
}

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/** 모델이 무슨 소리를 덧붙이든 단어 줄만 남긴다 */
function tidy(raw) {
  return String(raw || "")
    .replace(/```[a-z]*\n?/gi, "")
    .split(/\r?\n/)
    .map((l) => l.trim().replace(/^[-*•]\s*/, ""))
    .filter((l) => l && /[A-Za-z]/.test(l))
    .join("\n")
    .slice(0, 20000);
}

/** 미스트랄은 일반 채팅 형식에 이미지를 끼워 넣는다 */
async function runModel(env, dataUrl) {
  const r = await env.AI.run(MODEL, {
    messages: [{
      role: "user",
      content: [
        { type: "text", text: PROMPT },
        { type: "image_url", image_url: { url: dataUrl } }
      ]
    }],
    max_tokens: 3000
  });
  return r && (r.response ||
    (r.choices && r.choices[0] && r.choices[0].message && r.choices[0].message.content) || "");
}

/** 실패한 호출은 한 칸 돌려준다. 동시 요청이 겹치면 한 칸쯤 어긋날 수 있지만
 *  이것은 정산이 아니라 폭주 방지용 눈금이라 그 정도는 상관없다. */
async function refund(env, capKey) {
  try {
    const n = +(await env.VOCAB.get(capKey)) || 0;
    if (n > 0) await env.VOCAB.put(capKey, String(n - 1), { expirationTtl: 172800 });
  } catch {}
}

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method !== "POST") return json({ error: "method" }, 405);
  if (!env.AI) return json({ error: "no ai binding" }, 503);

  const url = new URL(request.url);
  const u = url.searchParams.get("u") || "";
  if (SLOTS.indexOf(u) < 0) return json({ error: "no slot" }, 400);

  const row = JSON.parse((await env.VOCAB.get(rowOf(u))) || "null");
  const tok = request.headers.get("x-auth") || url.searchParams.get("t") || "";
  if (!row || !row.tok || !safeEqual(String(tok), row.tok)) return json({ error: "unauthorized" }, 401);

  let body;
  try { body = await request.json(); } catch { return json({ error: "invalid json" }, 400); }
  const img = String(body && body.img || "");
  if (!/^data:image\/(jpeg|png|webp);base64,/.test(img)) return json({ error: "bad image" }, 400);
  if (img.length > MAX_IMG) return json({ error: "image too large" }, 413);

  // 하루 상한 — 모두가 함께 쓰는 무료 한도를 지킨다.
  // **부르기 전에** 올린다. 폭주하는 클라이언트는 응답을 안 기다리므로
  // 성공했을 때만 올리면 아무것도 막지 못한다.
  const capKey = "vocab:ocr:" + kstDay(Date.now());
  const used = +(await env.VOCAB.get(capKey)) || 0;
  if (used >= DAY_CAP) return json({ error: "오늘 사진 읽기를 다 썼어요. 내일 다시 하거나 붙여넣기를 쓰세요." }, 429);
  await env.VOCAB.put(capKey, String(used + 1), { expirationTtl: 172800 });

  try {
    const text = tidy(await runModel(env, img));
    if (!text) {
      await refund(env, capKey);
      return json({ error: "사진에서 단어를 찾지 못했어요. 더 밝은 곳에서 반듯하게 찍어보세요." }, 422);
    }
    return json({ ok: true, text, left: DAY_CAP - used - 1 });
  } catch (e) {
    // 모델이 죽은 날 60회가 순식간에 날아가는 것은 막는다. 실패는 한 칸 돌려준다.
    await refund(env, capKey);
    return json({ error: "사진을 읽지 못했어요: " + String((e && e.message) || e).slice(0, 160) }, 502);
  }
}
