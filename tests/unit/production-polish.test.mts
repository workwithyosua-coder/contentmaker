// PR #80: live production polish. Text-only thought bubbles, text-free props and two-shot prop clearance, concept
// consistency and category cards, the Gemini TTS name pronunciation, and complete YouTube Shorts descriptions.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { THOUGHT_TEXT, fitThoughtText, textThoughtBubble, SOLO_LENS_PROP, lensPropBox } from "../../video/src/shared/motion.ts";
import { FACE_GAP, FRAME_BOTTOM, INSPECT_PAIR_X, PAIR_H, STAGE_TOP, faceBox, headFracFor, lensOnCanvas, pairPropBox } from "../../video/src/shared/castLayout.ts";
import { headBoxFor } from "../../video/src/cast/spriteCalibration.ts";
import { CARD_CATEGORIES, CATEGORY_ACCENT, CATEGORY_LABEL, inferCardCategory } from "../../video/src/conceptCards.ts";
import { buildBeats, cardHeader, overlayFor, type EpisodeLine } from "../../video/src/beats.ts";
import { PROP_STYLE, SHOW_SCHEMA, showBiblePrompt, textFreePropPrompt } from "../../src/lib/showBible.ts";
import { sanitizeScript } from "../../src/lib/scheduler.ts";
import { conceptProblems, namedConcepts, recentConceptTerms, recentConceptsBlock, topicConcepts } from "../../src/lib/concepts.ts";
import { NAME_RULES, geminiSpeech, ttsRequestBody } from "../../src/lib/voice/acting.ts";
import { ttsText } from "../../src/lib/voice/phonetic.ts";
import { YT_HOOK_MAX, captionPackPrompt, mergeCaptionPack, packKeywords, packProblems, repairYtDescription, viralPack, ytDescriptionProblems } from "../../src/lib/publish/viralCaptions.ts";
import { YT_TITLE_MAX, defaultText, youtubeTitle } from "../../src/lib/publish/captions.ts";

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const words = (s: string) => s.split(/\s+/).filter(Boolean).length;

// ------------------------------------------------------------------ 1. text-only thought bubbles
const SOLO_BOX = { x: 600, y: 274, w: 340, h: 323 };
const CAPTIONS = ["ADA BENARNYA", "SIAL, MASUK AKAL", "JANGAN SAMPAI DIA TAHU", "DOMPET GUE MENANGIS LAGI", "GUE SALAH BESAR SELAMA INI", "UANG JAJAN GUE HABIS LAGI"];

test("1. a text-only thought bubble sets its 2-6 word caption at 46-56 px, 1-3 lines, line-height 1.12", () => {
  assert.deepEqual([THOUGHT_TEXT.minSize, THOUGHT_TEXT.maxSize, THOUGHT_TEXT.lineHeight, THOUGHT_TEXT.maxLines], [46, 56, 1.12, 3]);
  for (const c of CAPTIONS) {
    assert.ok(words(c) >= 2 && words(c) <= 6);
    for (const [box, face] of [[SOLO_BOX, 350], [{ ...SOLO_BOX, x: 60 }, 740]] as const) {
      const t = textThoughtBubble(box, c, face);
      assert.ok(t.size >= 46 && t.size <= 56, `${c}: ${t.size} px`);
      assert.ok(t.lines.length >= 1 && t.lines.length <= 3, `${c}: ${t.lines.length} lines`);
      assert.equal(t.lines.join(" "), c, "every word shown, none cut");
      assert.ok(t.box.x >= 60 && t.box.x + t.box.w <= 940, "inside the safe columns");
      assert.ok(t.box.h >= t.lines.length * t.size * THOUGHT_TEXT.lineHeight, "the lines fit the cloud");
    }
    // a two-shot thought (wider cloud, no taller than the space above the heads)
    const pair = textThoughtBubble({ x: 520, y: 274, w: 360, h: 313 }, c, 700, { maxH: 313, maxW: 600 });
    assert.ok(pair.size >= 46, `two-shot ${c}: ${pair.size} px`);
    assert.ok(pair.box.h <= 313);
  }
  // shorter captions set larger, never above 56
  assert.ok(textThoughtBubble(SOLO_BOX, "ADA BENARNYA", 350).size >= textThoughtBubble(SOLO_BOX, "GUE SALAH BESAR SELAMA INI", 350).size);
  assert.equal(fitThoughtText("HMM", 600, 540)?.size, 56);
});

test("1. the renderer draws the caption bold italic in dark ink, centred; a prop bubble keeps its prop", () => {
  const stage = read("video/src/shared/VisualStage.tsx");
  assert.match(stage, /data-thought-caption/);
  assert.match(stage, /fontStyle: "italic"/);
  assert.match(stage, /lineHeight: THOUGHT_TEXT\.lineHeight/);
  const dir = read("video/src/shared/Director.tsx");
  // only a thought without any prop / scene image gets the text layout; the prop bubble path is unchanged
  assert.match(dir, /const textOnlyThought = beat\.thought && !\(beat\.propImage \|\| beat\.sceneImageUrl \|\| beat\.propTag !== "none"\);/);
  assert.match(dir, /text=\{thoughtText\}/);
});

// ------------------------------------------------------------------ 2. props: no text, two-shot clearance
test("2A. prop images are pure iconic objects: the prompt forbids text, numbers, logos, worded receipts and labelled charts", () => {
  for (const ban of [/NO TEXT/, /no letters/, /no numbers/, /no logos/, /Receipts[^.]*blank lines/, /charts are plain bars[^.]*no axis labels or numbers/]) assert.match(PROP_STYLE, ban);
  assert.match(SHOW_SCHEMA.properties.propSpecs.items.properties.prompt.description, /satu objek/i);
  const prompt = showBiblePrompt({ format: "koran_kinetik", label: "Koran Kinetik", brief: "b", seed: "s" });
  assert.match(prompt, /TANPA tulisan sama sekali: tanpa huruf, angka, logo, label, struk\/kuitansi bertulisan, atau grafik berlabel/);
  assert.match(prompt, /Angka dan teks hanya boleh di statCard dan callout/);
  // the writer's own text requests are stripped before the image model sees them
  const cleaned = textFreePropPrompt('a long paper receipt showing "Rp 35.000" total, crumpled, with the words SALE printed on it');
  assert.doesNotMatch(cleaned, /35\.000|Rp|SALE|showing|printed/i);
  assert.match(cleaned, /receipt/);
  assert.match(cleaned, /crumpled/);
  assert.equal(textFreePropPrompt("a jar with a lid"), "a jar with a lid", "ordinary 'with' phrases stay");
  assert.match(textFreePropPrompt("a bar chart labelled with percentages, rising"), /bar chart/);
  assert.doesNotMatch(textFreePropPrompt("a bar chart labelled with percentages, rising"), /percent|labell/i);
  assert.match(read("src/lib/scheduler-server.ts"), /const propPrompt = `\$\{textFreePropPrompt\(prop\.prompt\)/);
});

/** A figure as Director.place() puts it (frame bottom on the video's bottom). */
function figure(who: "uco" | "ocu", emotion: string, H: number, faceX: number) {
  const { frac, lens } = headFracFor(who, emotion);
  const s = H / 340;
  const w = 180 * s;
  const top = FRAME_BOTTOM - H;
  const left = faceX - frac.faceX * w;
  const fig = { cx: left + w / 2, top, s };
  const hb = headBoxFor(who, emotion);
  const eyes = (hb.eyes ?? []).map((e) => ({ x: left + (e.cx / 900) * w, y: top + (e.cy / 1700) * H, rx: (e.rx / 900) * w, ry: (e.ry / 1700) * H }));
  return { fig, lens: lensOnCanvas(fig, lens), eyes, head: { cx: faceX, top: top + frac.hair * H, chin: top + frac.chin * H, height: (frac.chin - frac.hair) * H } };
}
const overlaps = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

test("2B. a two-shot inspecting prop sits above both heads and eyes, in the upper stage, clear of the icon rail", () => {
  const ocu = figure("ocu", "inspecting", PAIR_H, INSPECT_PAIR_X.ocu);
  assert.ok(ocu.eyes.length === 2 && ocu.lens, "Ocu's inspecting sprite is calibrated (eyes, lens)");
  for (const ucoPose of ["shocked", "defensive", "triumphant", "phone"]) {
    const uco = figure("uco", ucoPose, PAIR_H, INSPECT_PAIR_X.uco);
    for (const ceiling of [STAGE_TOP, STAGE_TOP + 40, STAGE_TOP + 120]) {
      const b = pairPropBox(ocu.lens!.x, [uco.head, ocu.head], ceiling);
      assert.ok(b, `a prop fits above the heads (ceiling ${ceiling})`);
      assert.ok(b!.y >= ceiling && b!.y >= STAGE_TOP, "inside the upper stage");
      assert.ok(b!.x >= 60 && b!.x + b!.w <= 940, "clear of the right icon rail (x <= 940)");
      for (const h of [uco.head, ocu.head]) assert.ok(!overlaps(b!, faceBox(h)), `${ucoPose}: no face under the prop`);
      for (const e of [...ocu.eyes, ...uco.eyes]) assert.ok(b!.y + b!.h <= e.y - e.ry, "both characters' eyes stay visible");
      assert.ok(b!.y + b!.h <= Math.min(uco.head.top, ocu.head.top) - FACE_GAP + 1, `${FACE_GAP} px above the highest hair`);
    }
  }
  // the old layout (lens-anchored 260 px box) covered Ocu's right eye; the fix keeps the prop off it
  const old = lensPropBox(ocu.lens!, 260, STAGE_TOP);
  assert.ok(ocu.eyes.some((e) => e.y > old.y && e.y < old.y + old.h && e.x > old.x && e.x < old.x + old.w), "regression: the old box hid an eye");
});

test("2B. the solo inspecting clearance from PR #64 is unchanged", () => {
  assert.deepEqual(SOLO_LENS_PROP, { size: 240, dx: 70, dy: -40 });
  const dir = read("video/src/shared/Director.tsx");
  assert.match(dir, /lensPropBox\(lens, SOLO_LENS_PROP\.size, STAGE_TOP, SOLO_LENS_PROP\)/);
  const base = execFileSync("git", ["show", "origin/main:video/src/shared/motion.ts"], { encoding: "utf8" });
  const fn = (s: string) => s.slice(s.indexOf("export function lensPropBox"), s.indexOf("export function lensHover"));
  assert.equal(fn(read("video/src/shared/motion.ts")), fn(base), "lensPropBox and SOLO_LENS_PROP byte for byte as on main");
});

// ------------------------------------------------------------------ 3. concept consistency
const SEED = "Langganan streaming: cancel atau lanjut? Sunk cost fallacy";

test("3. the topic's named concept must be the one Ocu says; a swapped concept is a QA problem", () => {
  assert.deepEqual(namedConcepts("Itu bias konfirmasi, mirip efek Dunning-Kruger. Efek samping obat."), [
    { term: "bias konfirmasi", key: "bias konfirmasi" },
    { term: "efek Dunning-Kruger", key: "efek dunning kruger" },
  ]);
  const target = topicConcepts(SEED);
  assert.deepEqual(target.map((c) => c.term), ["sunk cost fallacy"]);
  const swapped = [
    { speaker: "uco", text: "Gue udah bayar setahun, sayang kalau berhenti!" },
    { speaker: "ocu", text: "Itu namanya loss aversion, otak lo takut rugi." },
  ];
  const p = conceptProblems(target, swapped);
  assert.ok(p.some((x) => /Ocu never says "sunk cost fallacy"/.test(x)));
  assert.ok(p.some((x) => /names "loss aversion" instead of the topic's "sunk cost fallacy"/.test(x)));
  assert.deepEqual(conceptProblems(target, [{ speaker: "ocu", text: "Itu sunk cost fallacy, duit yang udah keluar nggak balik." }]), []);
  assert.deepEqual(conceptProblems(topicConcepts("Mandi malam bikin rematik?"), swapped), [], "a topic without a named concept passes");
  // the brief's concept counts when the seed names none
  assert.deepEqual(topicConcepts("Kenapa kita gampang percaya hoaks", { openLoopQuestion: "Kenapa otak suka bias konfirmasi?" }).map((c) => c.term), ["bias konfirmasi"]);
});

test("3. the scheduler rejects a mismatch through the single Show Bible retry and the QA gate, and tells the prompt", () => {
  const srv = read("src/lib/scheduler-server.ts");
  assert.match(srv, /problems: \[\.\.\.showBibleProblems\(lines, format\), \.\.\.conceptProblems\(topicConcepts\(seed, vb\?\.brief\), lines\)\]/);
  assert.match(srv, /\.\.\.conceptProblems\(topicConcepts\(seed, d\.brief\), lines\),/);
  assert.match(srv, /concepts: \{ target: targetConcepts, recent: recentConcepts \}/);
  assert.match(srv, /concept: topicConcepts\(seed, best\.brief\)\[0\]\?\.term \?\? null/, "captions carry the same term");
  const prompt = showBiblePrompt({ format: "comedy_debate", label: "Comedy Debate", brief: "b", seed: SEED, concepts: { target: topicConcepts(SEED), recent: ["FOMO", "dopamin"] } });
  assert.match(prompt, /KONSEP WAJIB: topik ini tentang "sunk cost fallacy"\. Ocu WAJIB menyebut "sunk cost fallacy" persis/);
  assert.match(prompt, /KONSEP EPISODE TERAKHIR \(jangan diulang\): FOMO, dopamin\./);
});

test("3. recent concepts come from the last 5 episodes (no migration) and never include this episode's own", () => {
  const srv = read("src/lib/scheduler-server.ts");
  assert.match(srv, /FROM content_projects p\s+LEFT JOIN content_directions d ON d\.id = p\.direction_id\s+LEFT JOIN LATERAL \(SELECT title, lines FROM scripts/);
  assert.match(srv, /ORDER BY p\.created_at DESC\s+LIMIT 5`/);
  const recent = recentConceptTerms([
    { title: "Dopamin Scroll Tengah Malam", topic: "Doomscrolling sebelum tidur", text: "Itu dopamin, bro." },
    { title: "Beli Saham Karena Rame", topic: "FOMO investasi", text: "FOMO bikin lo beli di pucuk." },
    { title: "Langganan", topic: SEED, text: "sunk cost fallacy" },
  ]);
  assert.deepEqual(recent, ["doomscrolling", "dopamin", "FOMO", "sunk cost fallacy"], "newest episode first, its topic before its title");
  const block = recentConceptsBlock(recent, topicConcepts(SEED));
  assert.match(block, /doomscrolling, dopamin, FOMO\./);
  assert.doesNotMatch(block, /jangan diulang\): [^.]*sunk cost/, "the topic's own concept is not on the do-not-repeat list");
  assert.equal(recentConceptsBlock([]), "");
});

test("3. explainer cards match their category: brain only for psychology", () => {
  assert.deepEqual([...CARD_CATEGORIES], ["psychology", "finance", "data", "health", "law_work", "tech_scam"]);
  assert.equal(new Set(Object.values(CATEGORY_ACCENT)).size, 6, "one accent per category");
  const cases: [string, string, string][] = [
    ["Cicilan paylater lo numpuk, gaji abis buat bayar utang.", "finance", "KEUANGAN"],
    ["Survei bilang 7 dari 10 orang begini, datanya jelas.", "data", "DATA"],
    ["Kurang tidur bikin gula darah dan jantung lo kerja keras.", "health", "KESEHATAN"],
    ["Kontrak kerja lo bilang lembur dibayar, itu hukum.", "law_work", "HUKUM & KERJA"],
    ["Jangan kasih kode OTP, itu penipuan phishing!", "tech_scam", "AWAS PENIPUAN"],
    ["Itu dopamin yang bikin lo nagih.", "psychology", "PSIKOLOGI"],
  ];
  for (const [text, cat, label] of cases) {
    assert.equal(inferCardCategory(text), cat, text);
    const o = overlayFor({ text, subtitle: "", overlay: "brain-badge" }, "INTI BARIS")!;
    assert.equal(o.category, cat);
    assert.equal(o.graphic, true, "every category draws its own icon");
    assert.equal(cardHeader(o.kind, o.title, o.graphic, o.category)[0], label);
    assert.equal(CATEGORY_LABEL[cat as keyof typeof CATEGORY_LABEL], label);
  }
  // the script's category wins over inference; a graph stays a graph
  assert.equal(overlayFor({ text: "Itu dopamin.", subtitle: "", overlay: "brain-badge", card_category: "finance" })!.category, "finance");
  assert.equal(overlayFor({ text: "Cicilan naik terus.", subtitle: "", overlay: "wave-graph" }, "CICILAN")!.category, "data");
  // AI scripts store the category; the renderer draws one icon per category
  const { lines } = sanitizeScript({ lines: [{ speaker: "ocu", text: "Bunga pinjol itu nyekik.", explainerCard: "brain-badge", cardCategory: "finance" }, { speaker: "uco", text: "Gue cuma pinjem dikit!", explainerCard: "brain-badge" }] } as never, { fresh: [] }, "t", 1);
  assert.equal(lines[0].card_category, "finance");
  assert.equal(lines[1].card_category, "psychology", "no category and no topic words: the classic brain");
  assert.ok("cardCategory" in SHOW_SCHEMA.properties.lines.items.properties);
  const stage = read("video/src/shared/VisualStage.tsx");
  for (const c of ["finance", "data", "health", "law_work", "tech_scam"]) assert.match(stage, new RegExp(`category === "${c}"|// ${c}:`));
  assert.match(stage, /category === "psychology" \? \(\s*<BrainBadge/);
  // the header stays on the card: one-line label, a title that shrinks to fit or gives way, no camera drift off-frame
  assert.match(stage, /data-card-label style=\{\{[^}]*whiteSpace: "nowrap"/);
  assert.match(stage, /const header = fitted >= 20 \? full : full\.slice\(0, 1\);/);
  assert.match(read("video/src/shared/Director.tsx"), /<Uncamera camera=\{camera\}>\s*<ExplainerCard/);
  // a beat carries the category to the card; an exact (manual) "card: brain" line stays a brain unless it sets one
  const line = (o: Record<string, unknown>) => ({ index: 0, beat: "insight", speaker: "ocu", text: "x", subtitle: "", expression: "calm", thought_bubble: false, visual: "", on_screen_text: null, hasAudio: false, audio: null, frames: 90, envelope: [], ...o }) as EpisodeLine;
  const ai = buildBeats([line({ overlay: "brain-badge", text: "Cicilan paylater bikin gaji lo habis.", card_category: "finance" })]);
  assert.equal(ai[0].overlay?.category, "finance");
  const manual = buildBeats([line({ overlay: "brain-badge", text: "Cicilan paylater bikin gaji lo habis." })], { exact: true } as never);
  assert.equal(manual[0].overlay?.category, "psychology");
});

// ------------------------------------------------------------------ 4. Gemini TTS pronunciation
test("4. Gemini TTS: the Uco / Ocu pronunciation rule rides in speechMetadata.style only; the text is the line", () => {
  const g = geminiSpeech({ speaker: "ocu", text: "Uco, Ocunya udah bilang!", emotion: "deadpan" } as never);
  assert.equal(g.text, "Ucho, Ochunya udah bilang!", "names spelled for Gemini (suffix included), nothing added");
  assert.ok(g.style.endsWith(`${NAME_RULES.uco}; ${NAME_RULES.ocu}`));
  assert.match(NAME_RULES.uco, /clean open final "o" \(never "Ucok"\)/);
  assert.match(NAME_RULES.ocu, /soft Indonesian "O-cu", one word \(never "Oh cuk"\)/);
  assert.doesNotMatch(g.text, /Ucok|O-cu|never|style/i);
  const body = ttsRequestBody(g.text, g.style, "ocu");
  assert.equal(body.contents[0].parts[0].text, g.text);
  assert.equal(body.contents[0].parts[0].speechMetadata.style, g.style);
  // only the names the line says get their rule; a line without names has none
  assert.ok(!geminiSpeech({ speaker: "uco", text: "Ocu bohong!", emotion: "angry" } as never).style.includes(NAME_RULES.uco));
  assert.ok(!geminiSpeech({ speaker: "uco", text: "Gue capek.", emotion: "defensive" } as never).style.includes("Ucok"));
  // the rule is never cut off by the 400-character delivery cap
  const long = geminiSpeech({ speaker: "ocu", text: "Follow @uco.ocu!", emotion: "cta" } as never, "angry", "x".repeat(160));
  assert.ok(long.style.endsWith(NAME_RULES.ocu));
});

test("4. pronunciation overrides always win; subtitles, titles and Edge TTS are untouched", () => {
  const overrides = [{ term: "uco", spoken_as: "Uuco" }, { term: "qris", spoken_as: "QRIS Indonesia" }];
  assert.equal(ttsText("Uco bayar pakai QRIS", "gemini", overrides), "Uuco bayar pakai QRIS Indonesia", "an override's output is never rewritten by a built-in rule");
  const g = geminiSpeech({ speaker: "ocu", text: "Uco bayar pakai QRIS", emotion: "deadpan" } as never, "standard", null, { overrides });
  assert.ok(!g.style.includes(NAME_RULES.uco), "no Uco rule when the owner's override replaced the name");
  // Edge TTS: same text as before this PR
  assert.equal(ttsText("Uco & Ocu, Uconya", "edge"), "Uco dan Ocu, Uconya");
  const edge = read("src/lib/voice/edge.ts");
  assert.doesNotMatch(edge, /NAME_RULES|namePronunciation/);
  const base = execFileSync("git", ["diff", "origin/main", "--", "src/lib/voice/edge.ts", "src/lib/manualScriptParser.ts"], { encoding: "utf8" });
  assert.doesNotMatch(base, /^[-+](?![-+]).*\b(subtitle|text)\b.*=/m, "no change to how subtitles or line text are stored");
});

// ------------------------------------------------------------------ 5. YouTube Shorts descriptions
const BRIEF = { sendTarget: "temen yang langganan 5 aplikasi", searchKeywords: ["langganan streaming", "sunk cost", "hemat uang"], socialCurrencyAngle: "Rata-rata orang lupa 2 langganan aktif.", openLoopQuestion: "Kenapa berhenti langganan rasanya kayak rugi?" };
const INPUT = { title: "Susah Cancel Langganan Streaming? #viral", hook: "Uco, lo masih bayar Netflix padahal nggak pernah nonton?", topic: SEED, brief: BRIEF, concept: "sunk cost fallacy" };

function assertShortsDescription(desc: string, concept?: string) {
  const parts = desc.split("\n\n");
  assert.equal(parts.length, 3, "hook, body, question");
  assert.ok(parts[0].length <= YT_HOOK_MAX && !parts[0].includes("\n"), "a one-line hook");
  assert.match(parts[2], /\?/, "a debate / comment question last");
  assert.doesNotMatch(desc, /#/, "no hashtags inside the text");
  if (concept) assert.ok(desc.includes(concept));
  assert.deepEqual(ytDescriptionProblems(desc, { concept }), []);
}

test("5. the rule-based pack: title <= 60 with no hashtags; hook, body with the concept, debate question; #Shorts + 3-5 topic tags last", () => {
  const c = viralPack(INPUT);
  assert.equal(c.youtube.title, "Susah Cancel Langganan Streaming?");
  assert.ok(youtubeTitle(c.youtube).length <= YT_TITLE_MAX && !youtubeTitle(c.youtube).includes("#"));
  assertShortsDescription(c.youtube.description, "sunk cost fallacy");
  assert.match(c.youtube.description, /Lo tim Cancel atau tim Lanjut\? Tulis alasan lo di komentar\.$/);
  const tags = c.youtube.hashtags!;
  assert.equal(tags[0], "Shorts");
  assert.ok(tags.length - 1 >= 3 && tags.length - 1 <= 5, `${tags.length - 1} topic tags`);
  assert.deepEqual(packProblems(c, { keywords: packKeywords(INPUT), sendTarget: BRIEF.sendTarget, concept: "sunk cost fallacy" }), []);
  const text = defaultText("youtube", c).text;
  assert.match(text, /\n\n#Shorts( #[\p{L}\p{N}]+){3,5}$/u, "#Shorts leads the hashtags at the very end");
  assert.ok(c.tiktok.caption.includes("sunk cost fallacy"), "the TikTok caption names the concept too");
  // without a brief or concept (manual episodes, zero AI) it is still complete
  const manual = viralPack({ title: "Mie Pedas Level 10", hook: "Mie pedas level 10 itu kemenangan, bukan siksaan!" });
  assertShortsDescription(manual.youtube.description);
  assert.ok(manual.youtube.hashtags!.length - 1 >= 3);
  // a title over 60 characters is cut at a word, hashtags removed first
  assert.ok(youtubeTitle({ title: "#fyp Kenapa orang rela beli antibiotik tanpa resep tiap kali flu padahal itu virus #Shorts", description: "", tags: [] }).length <= YT_TITLE_MAX);
  assert.doesNotMatch(youtubeTitle({ title: "Antibiotik buat flu #fyp #Shorts", description: "", tags: [] }), /#/);
});

test("5. Gemini's description is repaired deterministically: one-line hook, question, concept, hashtags out", () => {
  const raw = {
    youtubeTitle: "#Shorts Sunk cost bikin lo nggak bisa cancel langganan",
    youtubeDescription: "Lo bayar terus karena udah keluar duit banyak, itu jebakan yang bikin dompet bocor tiap bulan tanpa sadar sama sekali. Uco dan Ocu bahas langganan streaming. #hemat #fyp",
    youtubeHashtags: ["Shorts", "SunkCost", "HematUang", "LanggananStreaming"],
  };
  const { captions, fixes } = mergeCaptionPack(raw, INPUT);
  assert.equal(captions.youtube.title, "Sunk cost bikin lo nggak bisa cancel langganan", "hashtags dropped from the title");
  assertShortsDescription(captions.youtube.description, "sunk cost fallacy");
  assert.ok(fixes.some((f) => /YouTube description repaired/.test(f)));
  assert.deepEqual(captions.youtube.hashtags, ["Shorts", "SunkCost", "HematUang", "LanggananStreaming"]);
  // repair is stable: a repaired description comes back unchanged
  assert.equal(repairYtDescription(captions.youtube.description, INPUT), captions.youtube.description);
  // the Gemini prompt asks for the same layout and the exact concept term
  const prompt = captionPackPrompt({ ...INPUT, lines: [{ speaker: "ocu", text: "Itu sunk cost fallacy." }] });
  assert.match(prompt, /Deskripsi 3 baris: \(1\) hook rasa penasaran satu baris/);
  assert.match(prompt, /pertanyaan debat yang natural untuk dijawab di komentar/);
  assert.match(prompt, /Shorts paling depan lalu 3-5 hashtag topik bahasa Indonesia/);
  assert.match(prompt, /Konsep utama \(tulis persis istilah ini di deskripsi YouTube dan caption TikTok\): sunk cost fallacy/);
  assert.match(prompt, /TANPA hashtag/);
});
