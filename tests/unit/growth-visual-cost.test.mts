// PR #81: Gemini cost hardening (thinking caps, image-only props, the 2-prop cap and prop reuse, the usage line),
// the 8 illustrated scene backdrops, bold Indonesian subtitles and the frame-1 hook, the #shorts title sanitizer,
// the wider Show Bible line ranges with the Pattern Analyst's 5-episode gate, and the 50-episode topic de-duplicator
// with its 40+ topic bank.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import {
  SCRIPT_THINKING_BUDGET,
  THINKING,
  imageRequestBody,
  isThinkingConfigError,
  textRequestBody,
  thinkingChain,
  usageOf,
  usageTally,
} from "../../src/lib/gemini-core.ts";
import { FORMAT_SPEC, MAX_EPISODE_PROPS, PILLAR_SCENE, SHOW_SCHEMA, lineRange, parsePropSpecs, propNamesFor, reusableProps, sceneFor, sceneOfDirection, showBiblePrompt, showDirection, episodePropName } from "../../src/lib/showBible.ts";
import { SCENES, SCENE_BLUR_PX, SCENE_SCALE, SCENE_SCRIM, asScene, sceneFileIn, sceneScaleAt } from "../../video/src/scenes.ts";
import { parseDirection } from "../../video/src/direction.ts";
import { buildBeats, subtitleOf } from "../../video/src/beats.ts";
import { SUBTITLE_BAND, subtitleLayout } from "../../video/src/shared/motion.ts";
import { kineticAt } from "../../video/src/shared/sfxCues.ts";
import { MOUTH_MAX_Y } from "../../video/src/shared/castLayout.ts";
import { sceneShows } from "../../video/src/scenes.ts";
import { repeatsOutro } from "../../video/src/shared/outro.ts";
import { shortsTitle, youtubeTitle, YT_TITLE_MAX } from "../../src/lib/publish/captions.ts";
import { ytTitleText } from "../../src/lib/publish/viralCaptions.ts";
import { retentionProblems, substanceProblems, type QaLine } from "../../src/lib/insights/qa-gate.ts";
import { MIN_PATTERN_EPISODES, SHOW_BIBLE_GUARDRAIL, metricsRuleProblem, planLesson, showBibleViolation, type Lesson } from "../../src/lib/insights/playbook.ts";
import { analystPrompt } from "../../src/lib/insights/analyst.ts";
import { HOOK_MAX_WORDS } from "../../src/lib/viralGrowthSkill.ts";
import { PILLAR_IDS, RECENT_LOOKBACK, TOPIC_BANK, bankTopics, recentSubjects, sameSubject, subjectKeys, topicPrompt, topicProblems } from "../../src/lib/topics.ts";
import { ttsText } from "../../src/lib/voice/phonetic.ts";
import type { EpisodeLine } from "../../video/src/types.ts";
import { ROOT } from "./importGraph.mts";

const read = (f: string) => fs.readFileSync(path.join(ROOT, f), "utf8");

// ------------------------------------------------------------------ 1. Gemini cost hardening
test("thinking caps: utility calls at the floor gemini-3.8-flash accepts, Show Bible scripts at a bounded 1024 budget, props minimal", () => {
  assert.deepEqual(THINKING.utility, { thinkingLevel: "low", includeThoughts: false }, "gemini-3.8-flash refuses minimal / 0, so low is the floor");
  assert.equal(SCRIPT_THINKING_BUDGET, 1024);
  assert.ok(SCRIPT_THINKING_BUDGET >= 512 && SCRIPT_THINKING_BUDGET <= 1024);
  assert.deepEqual(THINKING.script, { thinkingBudget: 1024, includeThoughts: false });
  assert.deepEqual(THINKING.image, { thinkingLevel: "minimal", includeThoughts: false });
  // a refused thinking setting steps down, never up: own → low → none
  assert.deepEqual(thinkingChain("script"), [THINKING.script, THINKING.utility, null]);
  assert.deepEqual(thinkingChain("utility"), [THINKING.utility, null]);
  assert.deepEqual(thinkingChain("image"), [THINKING.image, THINKING.utility, null]);
  assert.equal(isThinkingConfigError(400, "INVALID_ARGUMENT: thinking level MINIMAL is not supported for this model"), true);
  assert.equal(isThinkingConfigError(400, "INVALID_ARGUMENT: Budget 0 is invalid. This model only works in thinking mode."), true);
  assert.equal(isThinkingConfigError(400, "INVALID_ARGUMENT: responseSchema is malformed"), false, "any other 400 goes to the normal error path");
  assert.equal(isThinkingConfigError(429, "thinking quota"), false);
  // the request body carries the cap inside generationConfig
  const body = textRequestBody("p", { schema: { type: "OBJECT" }, temperature: 0.3, thinking: THINKING.utility });
  assert.deepEqual(body.generationConfig, { temperature: 0.3, responseMimeType: "application/json", responseSchema: { type: "OBJECT" }, thinkingConfig: THINKING.utility });
  assert.equal("thinkingConfig" in textRequestBody("p", { thinking: null }).generationConfig, false, "the last fallback sends none");
});

test("every gemini-3.8-flash call names its thinking cap: topic, script, QA audit, captions, Pattern Analyst, review distiller", () => {
  const srv = read("src/lib/scheduler-server.ts");
  assert.match(srv, /geminiText\(topicPrompt\([^)]*\)[^)]*\), \{ schema: SEED_SCHEMA, temperature: 0\.95, thinking: "utility" \}\)/, "topic suggester");
  assert.match(srv, /showSchema\(paced\),[\s\S]{0,140}\{ temperature, thinking: "script", onUsage: usage\.add \}/, "Show Bible script (with its viral brief)");
  assert.match(srv, /auditPrompt\(lines, r\), AUDIT_SCHEMA, \{ temperature: 0\.1, thinking: "utility", onUsage: usage\.add \}/, "Pre-Render QA JSON checker");
  assert.match(read("src/lib/publish/gemini-captions.ts"), /CAPTION_PACK_SCHEMA, \{ temperature: 0\.7, thinking: "utility", onUsage \}/, "4-platform caption pack");
  const ins = read("src/lib/insights/server.ts");
  assert.match(ins, /INSIGHT_SCHEMA, \{ temperature: 0\.3, thinking: "utility" \}/, "Pattern Analyst");
  assert.match(ins, /RULE_SCHEMA, \{ temperature: 0\.3, thinking: "utility" \}/, "review distiller");
  // the text client defaults to the floor and walks the chain on a thinking 400
  const txt = read("src/lib/gemini-text.ts");
  assert.match(txt, /const thinkings = thinkingChain\(opts\.thinking \?\? "utility"\);/);
  assert.match(txt, /if \(isThinkingConfigError\(res\.status, detail\) && t < thinkings\.length - 1\) continue;/);
  assert.match(txt, /filter\(\(p\) => !p\.thought\)/, "thought parts never end up in the answer");
  // no Anthropic or ElevenLabs anywhere in what this PR touches
  for (const f of ["src/lib/gemini-core.ts", "src/lib/gemini-text.ts", "src/lib/showBible.ts", "src/lib/topics.ts", "video/src/scenes.ts", "video/src/shared/SceneBackdrop.tsx"]) assert.doesNotMatch(read(f), /anthropic|elevenlabs/i, f);
});

test("prop images: IMAGE output only (no TEXT modality), minimal thinking, max 2 custom props, reused on retries", () => {
  const body = imageRequestBody("a serum bottle");
  assert.deepEqual(body.generationConfig.responseModalities, ["IMAGE"]);
  assert.ok(!JSON.stringify(body).includes('"TEXT"'), "no TEXT output to pay for");
  assert.deepEqual(body.generationConfig.thinkingConfig, THINKING.image);
  assert.equal("thinkingConfig" in imageRequestBody("x", [], null).generationConfig, false);
  // the cap
  assert.equal(MAX_EPISODE_PROPS, 2);
  const specs = parsePropSpecs([1, 2, 3, 4].map((i) => ({ slug: `prop-${"abc"[i % 3]}${i}`, prompt: `object number ${i}` })), 9);
  assert.equal(specs.length, 2);
  assert.match(String((SHOW_SCHEMA.properties.propSpecs as { description: string }).description), /maksimal 2/);
  assert.match(showBiblePrompt({ format: "comedy_debate", label: "Comedy Debate", brief: "b", seed: "s" }), /propSpecs: 1-2 objek KHUSUS episode ini \(MAKSIMAL 2\)/);
  // reuse: an unchanged slug keeps the image an earlier run made; failed / pending ones are generated again
  const prev = [
    { slug: "serum-mahal", name: "serum-mahal-aaaaaa", status: "done" },
    { slug: "struk-belanja", name: "struk-belanja-aaaaaa", status: "failed" },
    { slug: "kalkulator", name: "kalkulator-aaaaaa", status: "pending" },
  ];
  const reuse = reusableProps(prev);
  assert.deepEqual([...reuse], [["serum-mahal", "serum-mahal-aaaaaa"]]);
  const names = propNamesFor([{ slug: "serum-mahal", prompt: "x" }, { slug: "struk-belanja", prompt: "y" }], "bbbbbb00-0000-0000-0000-000000000000", reuse);
  assert.deepEqual(names, { "serum-mahal": "serum-mahal-aaaaaa", "struk-belanja": episodePropName("struk-belanja", "bbbbbb00-0000-0000-0000-000000000000") });
  assert.deepEqual(reusableProps(null).size, 0);
  // the scheduler wires it: names from the reuse map, reused props start done, Regenerate keeps the done ones
  const srv = read("src/lib/scheduler-server.ts");
  assert.match(srv, /const names = propNamesFor\(props, episodeId, reuse\);/);
  assert.match(srv, /status: reusedNames\.has\(name\) \? "done" : "pending"/);
  assert.match(srv, /jsonb_build_object\('reuseProps', COALESCE\(\(SELECT jsonb_agg\(p\) FROM jsonb_array_elements\(handoff->'props'\) p WHERE p->>'status' = 'done'\), '\[\]'::jsonb\)\)/);
  // propPlan only hands the worker pending props, so a reused (done) one is never sent to the image model
  assert.match(srv, /props: props\.filter\(\(p\) => p\.status === "pending"\)/);
});

test("usage: token counts from usageMetadata, one concise line in the slot run log (input / output / thinking + props)", () => {
  assert.deepEqual(usageOf("gemini-3.8-flash", { promptTokenCount: 1200, candidatesTokenCount: 800, thoughtsTokenCount: 512 }), { model: "gemini-3.8-flash", input: 1200, output: 800, thinking: 512 });
  assert.deepEqual(usageOf("m", null), { model: "m", input: 0, output: 0, thinking: 0 });
  const t = usageTally();
  t.add(usageOf("m", { promptTokenCount: 1000, candidatesTokenCount: 500, thoughtsTokenCount: 300 }));
  t.add(usageOf("m", { promptTokenCount: 200, candidatesTokenCount: 100 }));
  assert.equal(t.line({ made: 1, reused: 1 }), "Gemini usage: 2 text call(s), 1200 input / 600 output / 300 thinking tokens; props: 1 to generate, 1 reused");
  const srv = read("src/lib/scheduler-server.ts");
  assert.match(srv, /qa\.push\(usage\.line\(\{ made: freshProps\.length - reusedCount, reused: reusedCount \}\)\);/);
  assert.match(srv, /tokens \$\{img\.usage\.input\} input \/ \$\{img\.usage\.output\} output \/ \$\{img\.usage\.thinking\} thinking/, "each prop image logs its tokens too");
});

// ------------------------------------------------------------------ 2. the 8 illustrated scene backdrops
test("scene: the 8-slug enum in the schema, parsed tolerantly, with the deterministic pillar fallback", () => {
  assert.deepEqual([...SCENES], ["warkop", "kantor", "minimarket", "klinik", "jalanan", "kos_ruang_tamu", "meja_keuangan", "redaksi_koran"]);
  assert.deepEqual((SHOW_SCHEMA.properties as Record<string, { enum?: string[] }>).scene.enum, [...SCENES]);
  assert.ok(!SHOW_SCHEMA.required.includes("scene"), "optional: Gemini may leave it out");
  assert.equal(asScene("Kos Ruang Tamu"), "kos_ruang_tamu");
  assert.equal(asScene("meja-keuangan"), "meja_keuangan");
  assert.equal(asScene("pantai"), null);
  // Gemini's pick wins when it's one of the 8
  assert.equal(sceneFor({ scene: "klinik", pillar: "career", topic: "x" }), "klinik");
  // an unknown or missing value: the pillar's scene
  const want = { career: "kantor", consumer: "minimarket", health: "klinik", environment: "jalanan", tech: "kos_ruang_tamu", society: "kos_ruang_tamu", economy: "meja_keuangan", civic: "redaksi_koran" };
  assert.deepEqual(PILLAR_SCENE, want);
  for (const p of PILLAR_IDS) assert.equal(sceneFor({ scene: "rooftop", pillar: p }), want[p], p);
  // no pillar (a typed seed): the topic's words, food / hangout habits first
  assert.equal(sceneFor({ topic: "Ngopi tiap pagi di warung: hemat atau boros?" }), "warkop");
  assert.equal(sceneFor({ topic: "Promo diskon belanja bulanan" }), "minimarket");
  assert.equal(sceneFor({ topic: "Sesuatu yang sama sekali lain" }), "redaksi_koran");
  // the scene rides on the direction notes (no migration): written, parsed back, kept at render time
  const d = showDirection("editorial-paper-cutout", "warkop");
  assert.match(d, /\nScene: warkop$/);
  assert.equal(sceneOfDirection(d), "warkop");
  assert.equal(parseDirection(d).scene, "warkop");
  assert.equal(parseDirection(showDirection()).scene, undefined, "no scene line: the paper texture");
  assert.equal(parseDirection("Scene: pantai").scene, null);
  const srv = read("src/lib/scheduler-server.ts");
  assert.match(srv, /const scene = sceneFor\(\{ scene: draft\.scene, pillar: pillarOfSource\(s\.topic_source\), topic: seed \}\);/);
  assert.match(srv, /showDirection\(style, sceneOfDirection\(cur\?\.direction\)\)/, "the render-time direction upgrade keeps the scene");
});

test("scene backdrop: public/scenes via the asset manifest, graceful fallback to the paper when a file is missing", () => {
  assert.equal(sceneFileIn(["warkop.jpg", "kantor.webp"], "warkop"), "scenes/warkop.jpg");
  assert.equal(sceneFileIn(["kantor.png", "kantor.webp"], "kantor"), "scenes/kantor.webp", ".jpg, then .webp, then .png");
  assert.equal(sceneFileIn([], "klinik"), null, "missing on disk: no backdrop, the Koran Kinetik paper stays");
  assert.equal(sceneFileIn(["klinik.jpg"], null), null);
  assert.match(read("scripts/asset-manifest.mts"), /scenes: list\("scenes", \/\\\.\(jpe\?g\|webp\|png\)\$\/i\)/);
  const manifest = JSON.parse(read("video/src/assets/assetManifest.json")) as { scenes?: string[] };
  assert.ok(Array.isArray(manifest.scenes), "the manifest lists scenes (empty until the 8 files are committed)");
  assert.match(read("video/render.mts"), /for \(const dir of \["cast", "sfx", "props", "scenes"\]\)/);
  // framing: 1.06 at the cut (the comic border crops off), Ken Burns to 1.10, a 2-3 px blur and a 0.30-0.40 scrim
  assert.deepEqual(SCENE_SCALE, [1.06, 1.1]);
  assert.equal(sceneScaleAt(0, 90), 1.06);
  assert.ok(Math.abs(sceneScaleAt(89, 90) - 1.1) < 1e-9);
  assert.ok(sceneScaleAt(45, 90) > 1.06 && sceneScaleAt(45, 90) < 1.1);
  assert.ok(SCENE_BLUR_PX >= 2 && SCENE_BLUR_PX <= 3);
  assert.ok(SCENE_SCRIM.opacity >= 0.3 && SCENE_SCRIM.opacity <= 0.4);
  const backdrop = read("video/src/shared/SceneBackdrop.tsx");
  assert.match(backdrop, /width: 1080, height: 1920, objectFit: "cover"/);
  assert.match(backdrop, /onError=\{\(\) => setFailed\(true\)\}/);
  // takeover stat cards and the outro keep their own treatment; thought rooms keep the scene (dimmed on top)
  assert.equal(sceneShows({ layout: "standard", thought: false, cameraShot: "solo-uco" }), true);
  assert.equal(sceneShows({ layout: "standard", thought: true, cameraShot: "two-shot" }), true);
  assert.equal(sceneShows({ layout: "takeover", thought: false, cameraShot: "solo-ocu" }), false);
  assert.equal(sceneShows({ layout: "standard", thought: false, cameraShot: "cta-stinger" }), false);
  const kk = read("video/src/koran/KoranKinetik.tsx");
  assert.match(kk, /const scene = theme === "paper" \? sceneFile\(direction\?\.scene\) : null;/, "Koran Kinetik only; Diagram Taktis keeps its grid");
  assert.match(kk, /scene=\{scene && sceneShows\(b\) \? scene : null\}/);
  assert.match(read("video/src/shared/Director.tsx"), /\{beat\.thought && <AbsoluteFill style=\{\{ backgroundColor: "rgba\(20,22,25,0\.55\)" \}\} \/>\}/, "the thought room still dims");
  // the plan job's sparse checkout only needs scheduler-step.mts; produce checks out the whole repo, public/scenes included
  const wf = read(".github/workflows/autonomous-scheduler.yml");
  const produce = wf.slice(wf.indexOf("  produce:"));
  assert.doesNotMatch(produce.slice(0, produce.indexOf("- uses: actions/setup-node")), /sparse-checkout/);
});

// ------------------------------------------------------------------ 3. subtitles, the frame-1 hook, #shorts titles
const line = (o: Partial<EpisodeLine> & Pick<EpisodeLine, "speaker" | "text">, i = 0): EpisodeLine =>
  ({ index: i, beat: "escalation", subtitle: "", expression: "neutral", hasAudio: true, audio: null, frames: 90, envelope: [], ...o }) as EpisodeLine;

test("subtitles: bold Indonesian by default (English only on request), in y 1480-1620 below every mouth", () => {
  const l = { text: "Antibiotik  buat flu itu salah kaprah, bro!", subtitle: "Antibiotics for the flu are a myth, bro!" };
  assert.equal(subtitleOf(l), "Antibiotik buat flu itu salah kaprah, bro!");
  assert.equal(subtitleOf(l, "en"), "Antibiotics for the flu are a myth, bro!");
  assert.equal(subtitleOf({ text: "Follow uco titik ocu ya!", subtitle: "" }), "Follow @uco.ocu ya!", "the handle is written, never spelled");
  const [b] = buildBeats([line({ speaker: "uco", ...l })]);
  assert.equal(b.subtitleChunks.map((c) => c.text).join(" "), "Antibiotik buat flu itu salah kaprah, bro!");
  const [en] = buildBeats([line({ speaker: "uco", ...l })], parseDirection("Subtitles: English"));
  assert.match(en.subtitleChunks.map((c) => c.text).join(" "), /^Antibiotics/);
  assert.equal(parseDirection("subtitles: indonesia").subtitles, "id");
  assert.deepEqual([SUBTITLE_BAND.top, SUBTITLE_BAND.bottom], [1480, 1620]);
  assert.ok(MOUTH_MAX_Y < SUBTITLE_BAND.top, "strictly below the characters' mouths");
  for (const t of ["Hah?", "Antibiotik buat flu", "Kirim ke temen yang hobi antibiotik"]) {
    const { pill } = subtitleLayout(t);
    assert.ok(pill.y >= 1480 && pill.y + pill.h <= 1620, t);
  }
  const sub = read("video/src/shared/MovieSubtitle.tsx");
  assert.match(sub, /fontWeight: 900/);
  assert.match(sub, /WebkitTextStroke: "2px rgba\(8, 12, 24, 0\.9\)"/, "a dark outline as well as the pill");
});

test("frame 1: beat 1 shows a crisp <= 4-word callout from frame 0, no slam-in", () => {
  const lines = [line({ speaker: "uco", beat: "hook", text: "Lowongan ini minta umur maksimal dua puluh lima tahun!", envelope: [0, 0, 0, 0, 0.5, 0.6, 0.6, 0.5], important_message: { kicker: "FAKTA", headline: "MAKS 25 TAHUN BUAT KERJA", stamp: null } as never }), line({ speaker: "ocu", text: "Itu diskriminasi usia." }, 1)];
  const [hook, next] = buildBeats(lines);
  assert.equal(hook.hookAnchor, true);
  assert.ok(hook.kinetic && hook.kinetic.split(" ").length <= 4, String(hook.kinetic));
  assert.equal(kineticAt(hook), 0, "on screen from frame 0, before the voice starts");
  assert.ok(!next.hookAnchor);
  // a hook's own long callout is cut to 4 words
  const [own] = buildBeats([line({ speaker: "uco", beat: "hook", text: "x y z", kinetic_text: "ANTIBIOTIK BUKAN OBAT FLU SAMA SEKALI" })]);
  assert.equal(own.kinetic, "ANTIBIOTIK BUKAN OBAT FLU");
  const vs = read("video/src/shared/VisualStage.tsx");
  assert.match(vs, /const slam = instant \? 1 :/, "no fade or scale-in on the anchor");
  assert.match(read("video/src/shared/Director.tsx"), /instant=\{Boolean\(beat\.hookAnchor\)\}/);
  assert.equal(HOOK_MAX_WORDS, 8, "line 1 is a mid-argument hook of at most 8 words");
});

test("#shorts never reaches a YouTube title: stripped in generation, hand edits and the final upload; <= 60 characters", () => {
  assert.equal(shortsTitle("Antibiotik Buat Flu? #Shorts"), "Antibiotik Buat Flu?");
  assert.equal(shortsTitle("#shorts Antibiotik | #SHORTS"), "Antibiotik");
  assert.equal(shortsTitle("Uco & Ocu #Shorts"), "Uco & Ocu");
  assert.equal(shortsTitle("# Shorts"), "Uco & Ocu", "nothing left: the show's name");
  assert.equal(shortsTitle(null), "Uco & Ocu");
  const long = shortsTitle(`${"Kenapa antibiotik buat flu malah bikin bakteri kebal di badan kita semua ".repeat(2)}#shorts`);
  assert.ok(long.length <= YT_TITLE_MAX && !/#/.test(long), long);
  assert.equal(youtubeTitle({ title: "Gaji UMR #Shorts #fyp", description: "", tags: [] } as never), "Gaji UMR");
  assert.equal(ytTitleText("Judol #shorts"), "Judol");
  assert.equal(ytTitleText("#shorts"), "");
  assert.match(read("src/lib/publish/engine.ts"), /title: platform === "youtube" \? shortsTitle\(s\.title\?\.trim\(\) \|\| d\.title\)/, "a hand-edited title goes through it too");
  const adapters = read("src/lib/publish/adapters.ts");
  assert.match(adapters, /meta: \{ title: shortsTitle\(p\.caption\.title\),/, "the upload's own fallback no longer adds #Shorts");
  assert.doesNotMatch(adapters, /"Uco & Ocu #Shorts"/);
});

test("outro: one consistently written handle on screen, spoken naturally as \"Uco dan Ocu\"", () => {
  for (const t of ["FOLLOW +", "FOLLOW @UCO.OCU", "@uco.ocu", "follow uco ocu"]) assert.equal(repeatsOutro(t), true, t);
  assert.equal(repeatsOutro("FOLLOW BUAT PART 2"), false, "a real custom stamp still shows");
  assert.match(read("video/src/shared/Director.tsx"), /\{kinetic && !repeatsOutro\(kinetic\) && \(/);
  assert.equal(ttsText("Follow @uco.ocu!", "edge"), "Follow Uco dan Ocu!");
  for (const s of ["follow uco titik ocu", "follow uco dot ocu", "follow @uco.ocu"]) assert.doesNotMatch(ttsText(s, "gemini"), /titik|dot|\./, s);
});

// ------------------------------------------------------------------ 4. episode substance and the Pattern Analyst gate
test("line ranges: Comedy Debate 12-14, Koran Kinetik 13-15 in the Show Bible, the QA gate and the analyst guardrail", () => {
  assert.deepEqual(lineRange("comedy_debate"), [12, 14]);
  assert.deepEqual(lineRange("koran_kinetik"), [13, 15]);
  assert.equal(FORMAT_SPEC.comedy_debate.seconds, "48-56");
  assert.equal(FORMAT_SPEC.koran_kinetik.seconds, "55-65");
  const L = (speaker: string, text: string, extra: Partial<QaLine> = {}): QaLine => ({ speaker, text, emotion: "deadpan", layout: "standard", kinetic_text: null, ...extra });
  const n = (k: number) => Array.from({ length: k }, (_, i) => L(i % 2 ? "ocu" : "uco", "Baris biasa yang lumayan panjang buat dihitung."));
  assert.match(retentionProblems(n(11), { format: "comedy_debate" }).join("; "), /11 lines \(Comedy Debate needs 12-14\)/);
  assert.doesNotMatch(retentionProblems(n(13), { format: "comedy_debate" }).join("; "), /lines \(Comedy/);
  assert.match(retentionProblems(n(12), { format: "koran_kinetik" }).join("; "), /12 lines \(Koran Kinetik needs 13-15\)/);
  // the substantive middle: Rupiah math, a named study, real stakes
  const rich = [L("uco", "Hook!"), L("ocu", "Hah?"), L("uco", "Sebulan 750 ribu buat kopi!"), L("ocu", "Riset Harvard bilang begitu."), L("uco", "Data BPS juga sama."), L("ocu", "x"), L("uco", "y"), L("ocu", "z")];
  assert.deepEqual(substanceProblems(rich), []);
  assert.match(substanceProblems(n(13)).join(""), /only 0 substantive middle beat/);
  const prompt = showBiblePrompt({ format: "koran_kinetik", label: "Koran Kinetik", brief: "b", seed: "s" });
  assert.match(prompt, /WAJIB 3-4 beat ISI yang substantif/);
  assert.match(prompt, /MAKSIMAL 8 kata/);
  assert.match(SHOW_BIBLE_GUARDRAIL, /12 to 15 lines/);
  assert.match(SHOW_BIBLE_GUARDRAIL, /never recommend shrinking scripts/);
  assert.equal(showBibleViolation("Keep Koran Kinetik at 14 lines."), null);
  assert.equal(showBibleViolation("Shrink scripts to 10 lines for retention."), "line count outside 12-15");
  assert.equal(showBibleViolation("Trim the middle explanations to keep viewers."), "shrinks the script");
});

test("Pattern Analyst: a Metrics rule needs >= 5 settled episodes, never overrides an Owner rule, never narrows a pillar or asks for impossible poses", () => {
  assert.equal(MIN_PATTERN_EPISODES, 5);
  const rule = "Open with a specific Rupiah number in the first line.";
  assert.match(String(metricsRuleProblem(rule, 1, [])), /supported by 1 episode\(s\), needs 5/, "one outlier video is never a pattern");
  assert.match(String(metricsRuleProblem(rule, 4, [])), /needs 5/);
  assert.equal(metricsRuleProblem(rule, 5, []), null);
  assert.match(String(metricsRuleProblem("Never open with a Rupiah number in the first line.", 6, [rule])), /contradicts or overwrites the Owner rule/);
  assert.match(String(metricsRuleProblem("Show Uco lying in bed scrolling at night.", 7, [])), /can't perform/);
  assert.match(String(metricsRuleProblem("Stop making health pillar episodes about medicine topics.", 7, [])), /narrows an editorial pillar/);
  assert.match(String(metricsRuleProblem("Write 10 lines per episode.", 7, [])), /line count outside 12-15/);
  // a full playbook: a Metrics rule never pauses an Owner rule
  const full: Lesson[] = Array.from({ length: 12 }, (_, i) => ({ id: `o${i}`, category: "script", rule_text: `Owner rule number ${i} about topic ${"abcdefghijkl"[i]}`, source: "owner_feedback", status: "active", evidence_count: 1, updated_at: new Date(0) }));
  assert.equal(planLesson(full, "A brand new metrics pattern about hooks", "metrics_insight").kind, "skip");
  assert.equal(planLesson(full, "A brand new owner pattern about hooks", "owner_feedback").kind, "insert");
  // the prompt asks for support counts, names the minimum, and lists the Owner rules
  const p = analystPrompt([], [], [], { owner: ["Keep Uco loud."], settled: 7 });
  assert.match(p, /7 settled episodes are listed\. A rule needs a pattern shared by at least 5 of them; never write a rule from one outlier video/);
  assert.match(p, /OWNER RULES \(the owner wrote these; never contradict, replace or weaken one\): "Keep Uco loud\."/);
  assert.match(p, /"support": 5/);
  const srv = read("src/lib/insights/server.ts");
  assert.match(srv, /if \(scored\.length < Math\.max\(ANALYSIS_MIN_NEW, MIN_PATTERN_EPISODES\)\) return null;/);
  assert.match(srv, /const support = Math\.min\(Number\(r\.support \?\? 0\), scored\.length\);/, "never more support than episodes analysed");
  assert.match(srv, /required: \["category", "rule", "support"\]/);
});

// ------------------------------------------------------------------ 5. topics: 50-episode de-dup, 40+ topic bank
test("de-dup: 50 episodes back, by concept (antibiotik, jalan tol, dunning-kruger, usia 25, hoaks wa, kelas cepat kaya, mandi malam, kopi susu)", () => {
  assert.equal(RECENT_LOOKBACK, 50);
  const pairs: [string, string][] = [
    ["Antibiotik buat pilek: perlu nggak?", "Resistensi antimikroba makin parah di Indonesia"],
    ["Tol baru malah bikin macet", "Kenapa lajur tol tambahan nggak pernah cukup"],
    ["Efek Dunning-Kruger di kolom komentar", "Baru nonton satu video langsung merasa paling ahli"],
    ["Lowongan maks 25 tahun", "Batas usia 25 tahun di loker itu diskriminasi"],
    ["Hoaks di grup keluarga", "Kenapa pesan berantai lebih dipercaya"],
    ["Kelas cepat kaya di Instagram", "Seminar cara kaya mendadak: survivorship bias"],
    ["Mandi malam bikin rematik?", "Mitos mandi malam dan paru-paru basah"],
    ["Kopi susu literan tiap hari", "Harga kopisusu kekinian sebulan"],
  ];
  for (const [a, b] of pairs) assert.ok(sameSubject(a, b), `${a} / ${b}`);
  assert.ok(!sameSubject("Antibiotik buat pilek", "Jalan tol makin macet"));
  assert.deepEqual(subjectKeys("Hoaks antibiotik di grup WA"), ["antibiotik", "hoaks wa"]);
  // the prompt's negative list: concise subjects, de-duplicated, at most 40
  const sy = ["ba", "ki", "lu", "mo", "ne", "pa", "ri", "so", "tu", "we"];
  const word = (i: number) => `${sy[i % 10]}${sy[Math.floor(i / 10) % 10]}${sy[(i + 3) % 10]}ng`;
  const recent = Array.from({ length: 60 }, (_, i) => `${word(i)} ${word(i + 60)}? Taruhannya: hitungan panjang yang tidak perlu masuk prompt.`);
  const subjects = recentSubjects(recent);
  assert.ok(subjects.length <= 40 && subjects.length >= 30, String(subjects.length));
  assert.ok(subjects.every((s) => !/Taruhannya/.test(s)), "only the tension, never the stake sentence");
  assert.deepEqual(recentSubjects(["Antibiotik buat flu? Taruhannya: AMR.", "Resistensi antimikroba", "Jalan tol macet"]), ["antibiotik: Antibiotik buat flu?", "jalan tol: Jalan tol macet"]);
  assert.match(topicPrompt({ slots: [{ format: "comedy_debate", pillar: "health", formatLabel: "Comedy Debate" }], recent: subjects }), /DILARANG mengulang subjek \/ konsep yang sama dengan \d+ topik terbaru ini/);
  const srv = read("src/lib/scheduler-server.ts");
  assert.match(srv, /ORDER BY created_at DESC LIMIT \$\{RECENT_LOOKBACK\}/);
  assert.match(srv, /AND \(status = 'queued' OR id IN \(SELECT id FROM episode_queue WHERE user_id = \$\{s\.user_id\} AND topic_seed IS NOT NULL AND status <> 'queued' ORDER BY scheduled_for DESC LIMIT \$\{RECENT_LOOKBACK\}\)\)/, "every queued seed plus the last 50 used");
  assert.match(srv, /recent: recentSubjects\(recent\)/);
});

test("the topic bank: 40+ curated topics, >= 5 per pillar, all distinct, cycling cleanly past the 50-episode lookback", () => {
  assert.ok(TOPIC_BANK.length >= 40, String(TOPIC_BANK.length));
  for (const p of PILLAR_IDS) assert.ok(TOPIC_BANK.filter((t) => t.pillar === p).length >= 5, p);
  for (const t of TOPIC_BANK) {
    assert.match(t.topic, /: .*\?.*Taruhannya: /, t.topic);
    assert.deepEqual(topicProblems(t.topic, []), [], t.topic);
  }
  for (let i = 0; i < TOPIC_BANK.length; i++) for (let j = 0; j < i; j++) assert.ok(!sameSubject(TOPIC_BANK[i].topic, TOPIC_BANK[j].topic), `${TOPIC_BANK[i].topic.slice(0, 40)} / ${TOPIC_BANK[j].topic.slice(0, 40)}`);
  // filling slot after slot with the bank's own picks as history: every topic is used once before any repeats
  const used: string[] = [];
  for (let k = 0; k < TOPIC_BANK.length; k++) {
    const pillar = PILLAR_IDS.find((p) => TOPIC_BANK.some((t) => t.pillar === p && !used.includes(t.topic)))!;
    const [b] = bankTopics([{ format: "koran_kinetik", pillar }], used.slice(-RECENT_LOOKBACK));
    assert.ok(b, `slot ${k + 1}: the bank still has a fresh topic`);
    assert.ok(!used.includes(b!.topic), `slot ${k + 1} repeated "${b!.topic.slice(0, 40)}"`);
    used.push(b!.topic);
  }
  assert.equal(new Set(used).size, TOPIC_BANK.length, "the whole bank cycles before any repeat");
});
