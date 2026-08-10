/**
 * 캐릭터 38종의 그림 생성 프롬프트를 만든다.
 *
 *   node tools/art-prompts.mjs          목록만 출력
 *   node tools/art-prompts.mjs --json   생성기에 넘길 JSON
 *
 * **전부 오리지널 디자인이다.** 특정 작품의 캐릭터를 재현하지 않는다 —
 * 장르의 일반적인 요소(망토·검·하오리·마법진)만 쓰고, 특정 캐릭터를 식별할 수 있는
 * 머리색·복장·문양 조합은 피한다.
 * 마음에 안 들면 public/chars/img/ 에 직접 넣으면 코드 수정 없이 바뀐다.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CH = JSON.parse(readFileSync(join(ROOT, "public", "chars", "index.json"), "utf8"));

/* 38장이 한 세트로 보이려면 이 문장이 모든 프롬프트에 똑같이 들어가야 한다 */
const STYLE = "Flat vector illustration for a children's app. Clean bold dark outlines, " +
  "bright saturated colors, simple cel shading, no gradients, no photorealism. " +
  "Full body, centered, standing, facing the viewer, friendly readable silhouette. " +
  "Plain flat white background, generous even margin. " +
  "No text, no letters, no numbers, no watermark, no logo, no border.";

/* 세계관별 골격 — 장르의 일반 요소만으로 오리지널 캐릭터를 그린다 */
const WORLD = {
  P: {
    base: "An original cute chibi animal mascot. Oversized round head, huge sparkling eyes with " +
      "white highlights, tiny limbs, soft rounded body, warm friendly smile, cheerful bouncy pose.",
    kinds: [
      "a baby penguin with tiny flippers and a small knitted scarf",
      "a baby dinosaur with three soft rounded back spikes and a stubby tail",
      "a baby fox with big fluffy tail and round eyeglasses",
      "a baby beaver with a flat paddle tail and a small cooking apron",
      "a big fluffy polar bear cub with round ears and a knitted scarf",
      "a small round songbird with a ribbon bow on its head and a tiny music note charm",
      "a tiny hummingbird with blurred fast wings and a headband",
      "a small friendly round robot with a bobbing antenna and a glowing screen face"
    ],
    palette: ["sky blue and cream", "leaf green and yellow", "orange and white", "warm pink and tan",
      "snow white and pale blue", "sunny yellow and mint", "lime green and teal", "silver and electric blue"]
  },
  H: {
    base: "An original young guardian-academy student, teenage, wearing a colorful modern uniform " +
      "with a utility belt and short cape or shoulder guards. Confident stance, one fist raised.",
    kinds: [
      "with short messy hair and glowing energy around both fists",
      "with a floating pose and small gravity orbs circling the hands",
      "with armored greaves and vents on the calves",
      "with a sleek swimmer's suit and webbed gloves",
      "with rocky hardened forearms and a short bristly haircut",
      "with a long ponytail and geometric constructs forming beside one arm",
      "with frost on one arm and embers on the other",
      "with cropped hair and large gauntlets venting sparks",
      "with a long dark scarf coiling in the air and tinted goggles",
      "as a tall veteran guardian wrapped in a mantle of flame",
      "with wide feathered wings spread behind the shoulders",
      "as a broad-shouldered senior guardian with a beaming confident smile"
    ],
    palette: ["emerald and white", "rose pink and cream", "cobalt and silver", "sea green and black",
      "crimson and grey", "charcoal and gold", "scarlet and ice white", "amber and black",
      "black and pale yellow", "deep orange and ash", "gold and crimson", "royal blue and gold"]
  },
  K: {
    base: "An original young swordsman in traditional East Asian dress: a plain haori over a dark " +
      "uniform, hakama trousers, straw sandals, a single sword at the hip. " +
      "Calm determined expression, one hand resting on the sword hilt.",
    kinds: [
      "with a plain haori and a small ear ornament, mist swirling low at the feet",
      "in a flowing robe with a bamboo guard, gentle protective stance",
      "with bright hair and a striped haori, sparks crackling at the feet",
      "wearing a fur cloak over one shoulder, twin short blades",
      "with a flower hairpin and a soft plain haori, blade held low",
      "with pale wind-blown hair and a haori dissolving into mist at the hem",
      "with a two-tone haori, water ripples underfoot",
      "with swept-back hair and a warm gradient haori, blazing aura",
      "as a pale imposing figure in a long dark coat"
    ],
    palette: ["dark green and charcoal check", "soft pink and cream", "gold and orange triangles",
      "indigo and beige fur", "lavender and butterfly pastels", "misty teal and white",
      "deep red and slate geometric", "flame orange and yellow", "black and blood red"]
  },
  J: {
    base: "An original young sorcerer in a dark high-collared uniform, glowing runes drifting " +
      "around the hands, faint mystical sigil on the ground. " +
      "Cool composed expression, ready combat stance.",
    kinds: [
      "with short bright hair and both fists wrapped in crackling energy",
      "with spiky dark hair and shadow shapes rising at the feet",
      "with a straw-hued bob and a hammer and nails held ready",
      "with a long ponytail, narrow glasses and a polearm across the back",
      "in a tailored suit and tie, blade in hand",
      "as a broad muscular figure mid clap, shockwave rings in the air",
      "with pale cracked-porcelain skin and an unsettling calm smile",
      "with white hair and a dark cloth over the eyes, glowing orbs orbiting",
      "as an ancient sorcerer king covered in dark markings"
    ],
    palette: ["pink and black", "navy and shadow grey", "orange and cream", "moss green and black",
      "sand beige and navy", "olive and tan", "ash grey and sickly blue",
      "white and deep indigo", "charcoal and crimson tattoos"]
  }
};

const out = [];
const seen = {};
for (const c of CH.chars) {
  const W = WORLD[c.world];
  const i = (seen[c.world] = (seen[c.world] || 0)); seen[c.world]++;
  const kind = W.kinds[i % W.kinds.length];
  const pal = W.palette[i % W.palette.length];
  const tierNote = c.tier === "S" ? " A faint radiant aura ring behind the character."
    : c.tier === "A" ? " A small glowing emblem floating above the head." : "";
  out.push({
    id: c.id,
    name: c.stages[0].name,
    world: c.world,
    tier: c.tier,
    prompt: [W.base, kind + ".", "Color scheme: " + pal + ".", tierNote, STYLE].filter(Boolean).join(" ")
  });
}

if (process.argv.includes("--json")) {
  writeFileSync(join(ROOT, "tools", "_raw", "art.json"), JSON.stringify(out, null, 1), "utf8");
  console.log("→ tools/_raw/art.json  (" + out.length + "장)");
} else {
  const by = {};
  out.forEach((o) => { (by[o.world] = by[o.world] || []).push(o); });
  const WN = { P: "숲마을", H: "수호 학교", K: "검의 길", J: "밤의 술사" };
  for (const w of ["P", "H", "K", "J"]) {
    console.log("\n══ " + WN[w] + " " + by[w].length + "장 ══");
    by[w].forEach((o) => console.log("  " + o.id + " " + o.name.padEnd(8) + " [" + o.tier + "]"));
  }
  console.log("\n총 " + out.length + "장 · 모두 오리지널 디자인");
}
