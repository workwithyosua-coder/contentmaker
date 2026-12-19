// The Cross-Platform Viral Growth Skill: the hook archetype rotation, the viral brief and its send target, the Viral
// Readiness scorer and its one corrective rewrite in the QA gate, the 4-platform caption pack (Gemini merged field by
// field over the deterministic zero-AI pack), Share % on /insights and in the Pattern Analyst, the SKILL.md that
// mirrors the code, and zero Anthropic / migrations / new secrets. Pure code (git only to read the diff).
// Run: npm run test:unit
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import {
  AROUSAL_EMOTIONS,
  CTA_MAX_SECONDS,
  CTA_MAX_WORDS,
  HARD_CRITERIA,
  HOOK_ARCHETYPES,
  HOOK_CALLOUT_MAX_WORDS,
  HOOK_MAX_WORDS,
  MUTE_READABLE_TARGET,
  OPEN_LOOP_AUDIT_RULE,
  PLATFORM_SIGNALS,
  SEARCH_KEYWORDS_RANGE,
  SPOKEN_WORDS_PER_SECOND,
  VIRAL_CRITERIA,
  ctaFor,
  ctaNamesTarget,
  normalizeBrief,
  pickHookArchetype,
  sendTargetProblem,
  viralLog,
  viralPromptBlock,
  viralReadiness,
  weakCriteria,
  type ViralLine,
} from "../../src/lib/viralGrowthSkill.ts";
import { CTA_LINE, showBiblePrompt, showSchema, SHOW_SCHEMA } from "../../src/lib/showBible.ts";
import { qaProblems, retentionProblems, runQaGate, SHOW_AUDIT_RULES } from "../../src/lib/insights/qa-gate.ts";
import { defaultText, PUBLISH_PLATFORMS, youtubeTitle, YT_TITLE_MAX } from "../../src/lib/publish/captions.ts";
import { HASHTAG_RANGE, IG_HOOK_MAX, PINNED_COMMENT_MAX, debateLine, mergeCaptionPack, packKeywords, packProblems, viralPack, type PackInput } from "../../src/lib/publish/viralCaptions.ts";
import { manualCaptions } from "../../src/lib/publish/manualCaptions.ts";
import { engagementScore, formatSharePct, SHARE_STRONG_PCT, SHARE_VIRAL_PCT, sharePct, shareTier } from "../../src/lib/insights/score.ts";
import { analystPrompt, type Scored } from "../../src/lib/insights/analyst.ts";
import { LESSON_CAP, SHOW_BIBLE_GUARDRAIL, showBibleViolation } from "../../src/lib/insights/playbook.ts";
import { ROOT, pathTo } from "./importGraph.mts";

const read = (f: string) => fs.readFileSync(path.join(ROOT, f), "utf8");

// a 13-line Comedy Debate built to the skill: contrarian hook, held open loop, early silent thought, send-target CTA
type Line = ViralLine & { emotion: string; layout: string };
const L = (speaker: string, text: string, extra: Partial<Line> = {}): Line => ({ speaker, text, emotion: "deadpan", layout: "standard", kinetic_text: null, beat: "escalation", ...extra });
const good: Line[] = [
  L("uco", "Antibiotik bikin flu lo makin lama, bukan cepet!", { emotion: "angry", kinetic_text: "ANTIBIOTIK BUKAN OBAT FLU", beat: "hook" }),
  L("ocu", "Hah, lo serius minum antibiotik buat flu?", { kinetic_text: "BUAT FLU?", beat: "counter" }),
  L("uco", "Serius dong, sisa resep tetangga gue minum tiga hari.", { kinetic_text: "SISA RESEP TETANGGA" }),
  L("ocu", "Bentar, bentar dulu!"),
  L("uco", "Pokoknya badan gue enakan, berarti obatnya kerja kan?", { kinetic_text: "BADAN ENAKAN" }),
  L("ocu", "Flu itu virus, antibiotik cuma bunuh bakteri, bukan virus.", { emotion: "explaining", overlay: "brain-badge", kinetic_text: "FLU ITU VIRUS", beat: "insight" }),
  L("uco", "Gila, terus tiga hari itu buat apa?", { kinetic_text: "BUAT APA?" }),
  L("ocu", "Bakteri baik mati, yang kebal malah tersisa.", { layout: "takeover", stat: "AMR | ANCAMAN KESEHATAN GLOBAL WHO" }),
  L("uco", "Halah, separah apa sih emangnya?", { kinetic_text: "SEPARAH APA?" }),
  L("ocu", "Sebungkus dua puluh ribu, bakteri kebalnya ikut seumur hidup.", { kinetic_text: "KEBAL SEUMUR HIDUP" }),
  L("uco", "Padahal gue udah kasih ke nyokap juga.", { thought_bubble: true, emotion: "thought", kinetic_text: "KASIH KE NYOKAP" }),
  L("ocu", "Flu lo sembuh sendiri, antibiotiknya cuma numpang lewat.", { kinetic_text: "CUMA NUMPANG LEWAT", beat: "button" }),
  L("ocu", "Kirim ke temen yang hobi antibiotik!", { emotion: "cta", kinetic_text: "FOLLOW @UCO.OCU", beat: "button" }),
];
const BRIEF = {
  hookArchetype: "contrarian_open" as const,
  arousalEmotion: "practical_urgency" as const,
  openLoopQuestion: "Kenapa antibiotik malah bikin flu lo lebih lama?",
  sendTarget: "temen yang tiap flu langsung beli antibiotik",
  socialCurrencyAngle: "Flu itu virus, antibiotik cuma bunuh bakteri; WHO menyebut resistensi antimikroba ancaman kesehatan global.",
  searchKeywords: ["antibiotik untuk flu", "beli antibiotik tanpa resep", "resistensi antibiotik"],
};
const TOPIC = "Beli Antibiotik Tanpa Resep Buat Flu: Cepet Sembuh atau Cetak Bakteri Kebal? Taruhannya: flu itu virus, dan resistensi antimikroba (AMR) yang diperingatkan WHO.";

// ------------------------------------------------------------------ 1. the skill engine
test("hook archetypes rotate: never the last one, unused ones first, so 4 episodes use all 4", () => {
  assert.deepEqual([...HOOK_ARCHETYPES], ["contrarian_open", "specific_number_stake", "mid_conflict_accusation", "myth_reversal"]);
  assert.deepEqual([...AROUSAL_EMOTIONS], ["outrage", "awe_surprise", "practical_urgency", "sharp_irony"]);
  const used: string[] = [];
  for (let i = 0; i < 8; i++) used.unshift(pickHookArchetype(used));
  const seq = [...used].reverse();
  assert.equal(new Set(seq.slice(0, 4)).size, 4, `the first 4: ${seq.slice(0, 4).join(", ")}`);
  for (let i = 1; i < seq.length; i++) assert.notEqual(seq[i], seq[i - 1], `episode ${i + 1} repeats the hook archetype`);
  assert.notEqual(pickHookArchetype(["myth_reversal"]), "myth_reversal");
  assert.equal(pickHookArchetype(["contrarian_open", "specific_number_stake", "mid_conflict_accusation"]), "myth_reversal", "the least recently used");
  assert.equal(pickHookArchetype([null, "nonsense", undefined]), "contrarian_open", "older episodes without a brief are ignored");
});

test("the viral brief: the rotation's archetype wins, a vague send target or too few keywords is a critique, fallbacks keep it usable", () => {
  const ok = normalizeBrief({ ...BRIEF, hookArchetype: "myth_reversal" }, { archetype: "contrarian_open", format: "comedy_debate", topic: TOPIC });
  assert.deepEqual(ok.problems, []);
  assert.equal(ok.brief.hookArchetype, "contrarian_open", "the slot's assigned archetype, not the model's");
  assert.deepEqual(ok.brief.searchKeywords, BRIEF.searchKeywords);
  const bad = normalizeBrief({ arousalEmotion: "calm", openLoopQuestion: "antibiotik", sendTarget: "temen lo", socialCurrencyAngle: "", searchKeywords: ["#antibiotik", "flu"] }, { archetype: "myth_reversal", format: "koran_kinetik", topic: TOPIC });
  const p = bad.problems.join("; ");
  assert.match(p, /arousalEmotion must be one of outrage, awe_surprise, practical_urgency, sharp_irony/);
  assert.match(p, /openLoopQuestion must be the unresolved question/);
  assert.match(p, /send target "temen lo" is generic/);
  assert.match(p, /socialCurrencyAngle needs one checkable receipt/);
  assert.match(p, /0 search keyword\(s\) \(needs 3-5/);
  assert.equal(bad.brief.arousalEmotion, "practical_urgency", "Koran Kinetik's default");
  assert.equal(bad.brief.openLoopQuestion, "Cepet Sembuh atau Cetak Bakteri Kebal?", "the topic's own question");
  assert.ok(bad.brief.searchKeywords.length >= SEARCH_KEYWORDS_RANGE[0], bad.brief.searchKeywords.join(" | "));
  // send targets: a recipient plus the situation
  assert.equal(sendTargetProblem("temen yang tiap flu langsung beli antibiotik"), null);
  assert.equal(sendTargetProblem("grup WA keluarga yang gampang ketipu file APK"), null);
  for (const vague of ["temen lo", "keluarga", "semua orang", "orang yang nonton", "yang suka antibiotik banget"]) assert.ok(sendTargetProblem(vague), vague);
  assert.ok(ctaNamesTarget("Kirim ke temen yang hobi antibiotik!", BRIEF.sendTarget));
  assert.ok(!ctaNamesTarget("Kirim ke temen yang masih percaya ini!", BRIEF.sendTarget), "a stock CTA doesn't name this target");
  assert.ok(!ctaNamesTarget("Follow Uco dan Ocu ya!", BRIEF.sendTarget));
  assert.equal(ctaFor("temen yang hobi antibiotik"), "Kirim ke temen yang hobi antibiotik!");
  assert.equal(ctaFor(BRIEF.sendTarget), null, "9 words don't fit 3.5 s");
});

test("Viral Readiness: the blueprint episode scores 100; generic CTAs, slow openers, early payoffs and long outros are hard failures", () => {
  const ready = viralReadiness(good, BRIEF, { format: "comedy_debate" });
  assert.equal(ready.score, 100, viralLog(ready));
  assert.deepEqual(ready.hardProblems, []);
  assert.deepEqual([...VIRAL_CRITERIA], ["hook_stop_power", "open_loop_hold", "send_target_specificity", "zero_slow_outro", "visual_mute_readability"]);
  assert.match(viralLog(ready), /^Viral readiness 100\/100: hook_stop_power pass; .*zero_slow_outro pass \(loops back to line 1\); visual_mute_readability pass \(92% of lines readable on mute\)$/);
  // the same script fits the existing Show Bible checks (QA gate and PR #76 retention)
  assert.deepEqual(qaProblems(good), []);
  assert.deepEqual(retentionProblems(good, { format: "comedy_debate" }), []);
  const r = (lines: Line[], brief: typeof BRIEF | null = BRIEF) => viralReadiness(lines, brief, { format: "comedy_debate" });
  const set = (i: number, patch: Partial<Line>) => good.map((l, k) => (k === i ? { ...l, ...patch } : l));
  // a generic like / comment / subscribe CTA
  const generic = r(set(12, { text: "Jangan lupa like, comment, subscribe ya!" }));
  assert.match(generic.hardProblems.join("; "), /viral zero_slow_outro: generic CTA \("Jangan lupa like"\)/i);
  assert.match(generic.hardProblems.join("; "), /viral send_target_specificity: the CTA doesn't send it to the target/);
  // a slow, long, meta opener
  const slow = r(set(0, { text: "Halo guys, di video ini kita bakal bahas antibiotik dan flu yang sering salah kaprah banget." }));
  const sp = slow.hardProblems.join("; ");
  assert.match(sp, /line 1 is 16 words \(max 8\)/);
  assert.match(sp, /line 1 opens slow \("Halo"\)/);
  // a hook with no conflict, number or contrarian claim, and no on-screen hook
  const flat = r(set(0, { text: "Uco lagi minum teh hangat di teras rumah.", kinetic_text: null, prop_tag: "none" }));
  assert.match(flat.hardProblems.join("; "), /states no conflict, number or contrarian claim/);
  assert.match(flat.hardProblems.join("; "), /no on-screen hook \(a callout of max 4 words or a prop\)/);
  // the wrong archetype is a 5-point note, not a failure
  const off = r(good, { ...BRIEF, hookArchetype: "specific_number_stake" });
  assert.equal(off.score, 95);
  assert.deepEqual(off.hardProblems, []);
  assert.match(viralLog(off), /hook_stop_power weak \(doesn't read as specific_number_stake\)/, "a soft deduction reads weak, not pass");
  // the answer leaked by line 4
  const leak = r(set(3, { beat: "insight", text: "Intinya flu itu virus, bro." }));
  assert.match(leak.hardProblems.join("; "), /line 4 resolves the open loop early \(the insight beat\)/);
  assert.match(r(set(2, { text: "Jawabannya simpel, flu itu virus." })).hardProblems.join("; "), /line 3 resolves the open loop early \("Jawabannya"\)/);
  // an outro longer than 3.5 s at the measured pace
  const long = r(set(12, { text: "Kirim ke temen yang tiap flu langsung beli antibiotik di apotek!" }));
  assert.match(long.hardProblems.join("; "), new RegExp(`the CTA is 11 words, about 5 s at ${SPOKEN_WORDS_PER_SECOND} words / s \\(max ${CTA_MAX_WORDS} words, ${CTA_MAX_SECONDS} s\\)`));
  // mute readability only lowers the score
  const bare = r(good.map((l, i) => (i === 0 ? l : { ...l, kinetic_text: null, layout: "standard", stat: null, overlay: null })));
  assert.ok(bare.score <= 80);
  assert.ok(!bare.hardProblems.some((p) => /mute/.test(p)));
  assert.ok(weakCriteria(bare).includes("visual_mute_readability"));
  assert.deepEqual([...HARD_CRITERIA], ["hook_stop_power", "open_loop_hold", "send_target_specificity", "zero_slow_outro"]);
  // the Affiliate Debate keeps its basket CTA: no send-target or CTA-length failure
  const aff = viralReadiness([...good.slice(0, 12), L("ocu", "Ketuk keranjang kuning di bawah, terus follow @uco.ocu sekarang juga!", { emotion: "cta", kinetic_text: "KERANJANG KUNING" })], null, { format: "affiliate" });
  assert.ok(!aff.hardProblems.some((p) => /send_target|CTA is/.test(p)), aff.hardProblems.join("; "));
});

test("the QA gate rewrites a viral failure exactly once with the critique, logs both passes, and audits the open loop", async () => {
  const bad = { lines: [{ ...good[0], text: "Halo guys, di video ini kita bahas antibiotik dan flu yang sering salah kaprah." }, ...good.slice(1, 12), L("ocu", "Jangan lupa like, comment, subscribe ya!", { emotion: "cta", kinetic_text: "FOLLOW @UCO.OCU" })], brief: BRIEF };
  const fixed = { lines: good, brief: BRIEF };
  const critiques: string[][] = [];
  const audited: string[][] = [];
  const report = await runQaGate({
    draft: bad,
    rules: [],
    showRules: [...SHOW_AUDIT_RULES, OPEN_LOOP_AUDIT_RULE],
    audit: async (_l, rules) => (audited.push(rules), { pass: true, violations: [] }),
    extra: (lines, d) => viralReadiness(lines, d.brief, { format: "comedy_debate" }).hardProblems,
    regenerate: async (c) => (critiques.push(c), fixed),
  });
  assert.equal(critiques.length, 1, "exactly one corrective rewrite");
  const c = critiques[0].join("; ");
  assert.match(c, /viral hook_stop_power: line 1 is 14 words/);
  assert.match(c, /viral zero_slow_outro: generic CTA/);
  assert.match(c, /viral send_target_specificity/);
  assert.equal(report.final, fixed);
  assert.match(report.log[0], /^QA gate pass 1: FAILED: .*viral hook_stop_power/);
  assert.equal(report.log[1], "QA gate pass 2 (repair): passed");
  assert.ok(audited.every((r) => r.includes(OPEN_LOOP_AUDIT_RULE)));
  // still failing after the rewrite: no second rewrite
  let calls = 0;
  await runQaGate({ draft: bad, rules: [], audit: async () => ({ pass: true, violations: [] }), extra: (lines, d) => viralReadiness(lines, d.brief, { format: "comedy_debate" }).hardProblems, regenerate: async () => (calls++, bad) });
  assert.equal(calls, 1);
});

// ------------------------------------------------------------------ 2. wired into the Show Bible and the scheduler
test("the Show Bible carries the viral blueprint for Comedy Debate / Koran Kinetik only, keeps every existing rule, and requires the brief", () => {
  const p = showBiblePrompt({ format: "comedy_debate", label: "Comedy Debate", brief: "b", seed: TOPIC, bankProps: "", viral: "myth_reversal" });
  assert.match(p, /VIRAL BLUEPRINT \(wajib; isi juga objek "viral" di JSON\)/);
  assert.match(p, /Hook archetype episode ini: myth_reversal/);
  assert.match(p, new RegExp(`Baris 1 maksimal ${HOOK_MAX_WORDS} kata.*callout maksimal ${HOOK_CALLOUT_MAX_WORDS} kata atau prop`));
  assert.match(p, /Jangan pakai beat "insight" di baris 1-4/);
  assert.match(p, new RegExp(`MAKSIMAL ${CTA_MAX_WORDS} kata \\(sekitar 3,5 detik\\)`));
  assert.match(p, /DILARANG CTA generik \("jangan lupa like, comment, subscribe"\)/);
  for (const e of AROUSAL_EMOTIONS) assert.ok(p.includes(e), e);
  // PR #76 and earlier rules stay: lengths, callouts, rhythm, thoughts, explaining beats, never "Co"
  assert.match(p, /12-14 baris termasuk outro CTA/);
  assert.match(p, /MAKSIMAL 4 kata, lebih dari itu = gagal/);
  assert.match(p, /DILARANG 3 baris berturut-turut/);
  assert.match(p, /MAKSIMAL 2 baris penjelasan \/ info berturut-turut/);
  assert.match(p, /JANGAN PERNAH disingkat "Co"/);
  assert.match(p, /tidak ada yang menjawab atau bereaksi dengan suara terhadap baris thought/);
  assert.match(showBiblePrompt({ format: "koran_kinetik", label: "Koran Kinetik", brief: "b", seed: TOPIC, bankProps: "", viral: "specific_number_stake" }), /13-15 baris.*[\s\S]*VIRAL BLUEPRINT/);
  assert.doesNotMatch(showBiblePrompt({ format: "affiliate", label: "Affiliate Debate", brief: "b", seed: TOPIC, bankProps: "", viral: "myth_reversal" }), /VIRAL BLUEPRINT/);
  assert.doesNotMatch(showBiblePrompt({ format: "comedy_debate", label: "Comedy Debate", brief: "b", seed: TOPIC, bankProps: "" }), /VIRAL BLUEPRINT/);
  assert.doesNotMatch(viralPromptBlock("contrarian_open"), /—/);
  assert.ok((showSchema(true).required as string[]).includes("viral"));
  assert.ok(!(SHOW_SCHEMA.required as string[]).includes("viral"));
  assert.ok(CTA_LINE.text.split(/\s+/).length <= CTA_MAX_WORDS, "the stock outro fits 3.5 s");
});

test("the scheduler rotates the archetype from stored episodes, gates on the hard viral checks, logs the score and stores the meta in the captions JSON", () => {
  const src = read("src/lib/scheduler-server.ts");
  assert.match(src, /SELECT platform_captions->'viral'->>'hookArchetype' AS a FROM content_projects/);
  assert.match(src, /const archetype = paced \? pickHookArchetype\(recentHooks\) : null;/);
  assert.match(src, /viral: archetype,\s*concepts: \{ target: targetConcepts, recent: recentConcepts \},\s*\}\),\s*showSchema\(paced\),/);
  assert.match(src, /normalizeBrief\(draft\.viral, \{ archetype, format, topic: seed \}\)/);
  assert.match(src, /lines\.at\(-1\) === CTA_LINE \? ctaFor\(vb\.brief\.sendTarget\) : null/, "a stock outro becomes the send-target CTA when it fits");
  assert.match(src, /\.\.\.\(d\.brief \? \[\.\.\.d\.briefProblems, \.\.\.viralReadiness\(lines, d\.brief, \{ format \}\)\.hardProblems\] : \[\]\),/);
  assert.match(src, /showRules: paced \? \[\.\.\.SHOW_AUDIT_RULES, OPEN_LOOP_AUDIT_RULE\] : SHOW_AUDIT_RULES,/);
  assert.match(src, /qa\.push\(viralLog\(readiness\)\);/);
  assert.match(src, /await saveCaptions\(p\.id, viral \? \{ \.\.\.pack\.captions, viral \} : pack\.captions\);/, "stored in content_projects.platform_captions, no new column");
  assert.match(src, /pinnedComment: pack\.captions\.tiktok\.pinned_comment \?\? null, readiness: readiness \? \{ score: readiness\.score, weak: weakCriteria\(readiness\) \} : null/);
  // the TikTok hand-off carries the pinned comment (the Affiliate product's first)
  assert.match(src, /proj\?\.pinned_comment\?\.trim\(\) \|\| proj\?\.platform_captions\?\.tiktok\?\.pinned_comment\?\.trim\(\) \|\| null/);
  assert.match(src, /pinnedComment: pinned,/);
});

// ------------------------------------------------------------------ 3. the 4-platform caption pack
const INPUT: PackInput = { title: "Antibiotik Buat Flu, Sembuh atau Bahaya?", hook: good[0].text, topic: TOPIC, brief: BRIEF };

test("the rule-based pack (zero-AI mode): YouTube <= 60 characters, Instagram DM line above the fold, TikTok keywords + pinned comment, Facebook debate", () => {
  const c = viralPack(INPUT);
  assert.deepEqual(viralPack(INPUT), c, "deterministic");
  assert.deepEqual(packProblems(c, { keywords: BRIEF.searchKeywords, sendTarget: BRIEF.sendTarget }), []);
  assert.equal(youtubeTitle(c.youtube), "Antibiotik Buat Flu, Sembuh atau Bahaya?");
  assert.deepEqual(c.youtube.hashtags, ["Shorts", "AntibiotikUntukFlu", "BeliAntibiotikTanpaResep", "ResistensiAntibiotik", "UcoOcu"]);
  assert.match(defaultText("youtube", c).text, /antibiotik untuk flu.*\n\n#Shorts #AntibiotikUntukFlu/s);
  assert.equal(c.instagram.hook, "Kirim ke temen yang tiap flu langsung beli antibiotik.");
  assert.ok(c.instagram.hook.length <= IG_HOOK_MAX);
  assert.equal(defaultText("instagram", c).text.split("\n")[0], c.instagram.hook, "the DM line is the first line, above …more");
  assert.ok(c.instagram.hashtags.length >= HASHTAG_RANGE[0] && c.instagram.hashtags.length <= HASHTAG_RANGE[1]);
  for (const k of BRIEF.searchKeywords) assert.ok(c.tiktok.caption.toLowerCase().includes(k), k);
  assert.match(c.tiktok.caption, /Lo tim Cepet Sembuh atau tim Cetak Bakteri Kebal\?$/);
  assert.ok(c.tiktok.pinned_comment && c.tiktok.pinned_comment.length <= PINNED_COMMENT_MAX);
  assert.equal(c.facebook.description.split("\n")[0], "Tim Cepet Sembuh atau Tim Cetak Bakteri Kebal?");
  // a long title is cut at a word within 60; every platform within its API limit
  const longTitle = viralPack({ ...INPUT, title: "Kenapa orang Indonesia rela beli antibiotik tanpa resep tiap kali flu padahal itu virus" });
  assert.ok(youtubeTitle(longTitle.youtube).length <= YT_TITLE_MAX);
  assert.equal(debateLine("Mandi malam bikin rematik"), "Tim Uco atau Tim Ocu?", "no binary in the topic: Uco vs Ocu");
  // manual episodes get the same rules without a brief (and without any AI call)
  const manual = manualCaptions({ title: "Mie Pedas Level 10", hook: "Mie pedas level 10 itu kemenangan, bukan siksaan!" });
  assert.deepEqual(packProblems(manual, { keywords: packKeywords({ title: "Mie Pedas Level 10", hook: "Mie pedas level 10 itu kemenangan, bukan siksaan!" }) }), []);
  for (const p of PUBLISH_PLATFORMS) assert.ok(defaultText(p, manual).text.length > 0);
  for (const entry of ["src/lib/publish/manualCaptions.ts", "src/lib/publish/viralCaptions.ts", "src/lib/publish/captions.ts"])
    assert.equal(pathTo(entry, [/gemini/, /src\/lib\/agents\//, /@anthropic-ai\//, /server-only/]), null, `${entry} stays pure (zero-AI, browser-safe)`);
});

test("Gemini's pack is used field by field; a field that breaks its platform rule falls back to the rule-based one, with the reason", () => {
  const great = {
    youtubeTitle: "Antibiotik Buat Flu? Ini Kenapa Malah Lama Sembuh",
    youtubeDescription: "Flu itu virus, terus kenapa lo minum antibiotik?\n\nUco dan Ocu bahas antibiotik untuk flu dan resistensi antibiotik.\n\nLo tim langsung antibiotik atau tim istirahat aja? Tulis di komentar.",
    youtubeHashtags: ["#AntibiotikUntukFlu", "Flu", "ResistensiAntibiotik"],
    instagramHook: "Kirim ke temen yang tiap flu langsung minum antibiotik.",
    instagramTakeaway: "Antibiotik nggak mempan buat virus flu.",
    instagramHashtags: ["Antibiotik", "Flu", "KesehatanIndonesia"],
    tiktokCaption: "Antibiotik untuk flu itu salah kaprah: beli antibiotik tanpa resep bikin resistensi antibiotik. Lo pernah begini?",
    tiktokHashtags: ["AntibiotikUntukFlu", "Flu", "Resistensi"],
    pinnedComment: "WHO: resistensi antimikroba itu ancaman kesehatan global. Lo terakhir minum antibiotik kapan?",
    facebookDebate: "Tim Langsung Antibiotik atau Tim Istirahat Aja?",
    facebookTakeaway: "Flu sembuh sendiri dalam seminggu.",
  };
  const ok = mergeCaptionPack(great, INPUT);
  assert.deepEqual(ok.fixes, []);
  assert.equal(ok.captions.youtube.title, great.youtubeTitle);
  assert.deepEqual(ok.captions.youtube.hashtags, ["Shorts", "AntibiotikUntukFlu", "Flu", "ResistensiAntibiotik"], "#Shorts first, # stripped");
  assert.equal(ok.captions.tiktok.pinned_comment, great.pinnedComment);
  assert.equal(ok.captions.facebook.description.split("\n")[0], great.facebookDebate);
  assert.deepEqual(packProblems(ok.captions, { keywords: BRIEF.searchKeywords, sendTarget: BRIEF.sendTarget }), []);
  assert.equal(ok.captions.youtube.description, great.youtubeDescription, "a complete description is kept word for word");
  const broken = mergeCaptionPack(
    {
      ...great,
      youtubeTitle: "Kenapa Antibiotik Untuk Flu Itu Salah Kaprah Banget dan Bikin Bakteri Jadi Kebal #Shorts",
      instagramHook: "Jangan lupa follow ya, ini penting banget buat kesehatan kamu!",
      tiktokCaption: "Video lucu hari ini",
      pinnedComment: "x".repeat(200),
      facebookDebate: "Flu itu virus.",
      youtubeHashtags: ["!!"],
    },
    INPUT,
  );
  const f = broken.fixes.join("; ");
  assert.match(f, /YouTube title 80 characters \(max 60\): used the rule-based title/);
  assert.match(f, /Instagram first line not a "Kirim ke <send target>" line/);
  assert.match(f, /TikTok caption carries 0 search keyword\(s\) and no question/);
  assert.match(f, /pinned comment 200 characters/);
  assert.match(f, /Facebook line 1 not a binary debate question/);
  assert.match(f, /YouTube hashtags: fewer than 3 topic tags after #Shorts/);
  assert.deepEqual(packProblems(broken.captions, { keywords: BRIEF.searchKeywords, sendTarget: BRIEF.sendTarget }), [], "the merged pack still meets every rule");
  assert.deepEqual(mergeCaptionPack(null, INPUT).captions.instagram, viralPack(INPUT).instagram, "nothing usable: the rule-based pack");
  // the scheduler (and "Approve script & write captions") asks Gemini, and falls back to the rule-based pack when the
  // call fails; both share src/lib/publish/gemini-captions.ts
  const src = read("src/lib/publish/gemini-captions.ts");
  assert.match(read("src/lib/scheduler-server.ts"), /import \{ writeCaptionPack \} from "\.\/publish\/gemini-captions";/);
  assert.match(src, /geminiJson<Record<string, unknown>>\(captionPackPrompt\(\{ \.\.\.input, lines \}\), CAPTION_PACK_SCHEMA, \{ temperature: 0\.7, thinking: "utility", onUsage \}\)/);
  assert.match(src, /return \{ captions: viralPack\(input\), log: `Captions: rule-based 4-platform pack \(Gemini failed/);
});

test("the TikTok hand-off card shows the pinned comment with its own copy button; the episode page shows it for manual episodes", () => {
  const card = read("src/components/scheduler.tsx");
  assert.match(card, /data-pinned-comment>\s*<p className="text-xs font-semibold">Pinned comment<\/p>/);
  assert.match(card, /data-copy-pinned[\s\S]{0,400}writeText\(s\.handoff!\.pinnedComment!\)[\s\S]{0,400}\{pinCopied \? "Copied" : "Copy pinned comment"\}/);
  assert.match(card, /className="btn btn-secondary"\s*data-copy-pinned/, "the same 44 px button as Copy caption");
  // the episode page: the TikTok hand-off (Cleanup PR B) carries the pinned comment and its copy button
  const page = read("src/app/create/[id]/page.tsx");
  assert.match(page, /<TikTokHandOff[\s\S]{0,400}pinnedComment=\{pubProject\.platform_captions\.tiktok\?\.pinned_comment\?\.trim\(\) \|\| null\}/);
  assert.match(read("src/components/tiktok-handoff.tsx"), /data-tiktok-pinned>[\s\S]{0,300}<CopyPinnedComment text=\{pinnedComment\} \/>/);
});

// ------------------------------------------------------------------ 4. /insights Share % and the Pattern Analyst
test("Share %: shares per 100 views, an honest dash with no views or no share count, strong from 1 %, viral from 2 %", () => {
  assert.equal(sharePct({ platform: "instagram", views: 200, shares: 3, avg_view_pct: null }), 1.5);
  assert.equal(sharePct({ platform: "tiktok", views: 0, shares: 0, avg_view_pct: null }), null, "views = 0 never divides");
  assert.equal(sharePct({ platform: "facebook", views: 0, shares: 4, avg_view_pct: null }), null);
  assert.equal(sharePct({ platform: "youtube", views: 900, shares: 0, avg_view_pct: null }), null, "YouTube without Analytics has no share count");
  assert.equal(sharePct({ platform: "youtube", views: 1000, shares: 25, avg_view_pct: 88 }), 2.5);
  assert.equal(sharePct({ platform: "instagram", views: 500, shares: 0, avg_view_pct: null }), 0, "a measured zero is a zero");
  assert.equal(formatSharePct(null), "—");
  assert.equal(formatSharePct(0), "0.0%");
  assert.equal(formatSharePct(0.04), "<0.1%");
  assert.equal(formatSharePct(1.5), "1.5%");
  assert.deepEqual([shareTier(null), shareTier(0.9), shareTier(SHARE_STRONG_PCT), shareTier(1.99), shareTier(SHARE_VIRAL_PCT)], [null, null, "strong", "strong", "viral"]);
  // the engagement score itself is unchanged, so stored scores stay comparable
  // (6·11 + 5·4 + 3·5 + 50) per 1,000 of 2,000 views = 75.5, + 0.5 × 60 % = 30, + 2 × log10(2001) = 6.6
  assert.equal(engagementScore({ views: 2000, likes: 50, comments: 5, shares: 11, saves: 4, avg_view_pct: 60 }), 112.1);
  const page = read("src/app/insights/page.tsx");
  assert.match(page, /const share = sharePct\(r\);/);
  assert.match(page, /data-share-pct=\{share == null \? "" : share\.toFixed\(2\)\}/);
  assert.match(page, /<span className="block text-xl font-semibold">\{formatSharePct\(share\)\}<\/span>/);
  assert.match(page, /flex items-start gap-5 text-sm tabular-nums/);
});

test("the Pattern Analyst compares hook archetype, send target and Share %, with the PR #72 / #76 guardrails and the 12-rule cap intact", () => {
  const row = (title: string, score: number, share: number | null, archetype: string | null, target: string | null): Scored => ({
    episode_id: title,
    title,
    engagement_score: score,
    hook: "Antibiotik bikin flu lo makin lama, bukan makin cepet!",
    lines: 11,
    avg_view_pct: 72,
    share_pct: share,
    saves: 9,
    hook_archetype: archetype,
    arousal_emotion: archetype ? "practical_urgency" : null,
    send_target: target,
  });
  const prompt = analystPrompt([row("Antibiotik", 140, 2.4, "contrarian_open", "temen yang tiap flu beli antibiotik")], [row("Mandi Malam", 20, null, null, null)], ["Open with a number."]);
  assert.match(prompt, /"Antibiotik" score 140, share 2\.4% \(viral\), watched 72%, 9 saves, 11 lines, hook archetype contrarian_open \/ practical_urgency, send target "temen yang tiap flu beli antibiotik"/);
  assert.match(prompt, /"Mandi Malam" score 20, share n\/a, watched 72%/);
  assert.match(prompt, /Share % is shares \(DM sends\) per 100 views: 1% is strong, 2% is viral/);
  assert.match(prompt, /which hook archetypes, emotions and send targets go with a high Share %/);
  assert.ok(prompt.includes(SHOW_BIBLE_GUARDRAIL), "the Show Bible hard rules ride along");
  assert.match(prompt, /12 to 15 lines/, "PR #81 line bounds");
  assert.match(prompt, /Never shorten either name \(no "Cu", "Co"/, "the Cu / Co ban");
  assert.match(prompt, /Only patterns the data supports\. Category: topic, script, pacing, voice or visual\.\n\n/);
  assert.equal(LESSON_CAP, 12);
  assert.equal(showBibleViolation("Use 18 lines to explain the share data."), "line count outside 12-15");
  assert.equal(showBibleViolation("Let Uco call Ocu Cu in the hook."), "shortens Uco / Ocu");
  assert.equal(showBibleViolation("Open with a contrarian claim and a send-target CTA."), null);
  const server = read("src/lib/insights/server.ts");
  assert.match(server, /max\(CASE WHEN em\.views > 0 AND \(em\.platform <> 'youtube' OR em\.avg_view_pct IS NOT NULL\) THEN em\.shares::numeric \* 100 \/ em\.views END\) AS share_pct/, "the SQL mirrors sharePct");
  assert.match(server, /p\.platform_captions->'viral'->>'hookArchetype' AS hook_archetype/);
  assert.match(server, /const bad = metricsRuleProblem\(r\.rule, support, owner\);/);
});

// ------------------------------------------------------------------ the skill file mirrors the code
test("SKILL.md documents the same archetypes, emotions, criteria, platform weights and limits as the code", () => {
  const md = read(".claude/skills/dapur-konten-viral-growth/SKILL.md");
  assert.match(md, /^---\nname: dapur-konten-viral-growth\ndescription: .+\n---\n/);
  for (const a of HOOK_ARCHETYPES) assert.ok(md.includes(`\`${a}\``), a);
  for (const e of AROUSAL_EMOTIONS) assert.ok(md.includes(`\`${e}\``), e);
  for (const c of VIRAL_CRITERIA) assert.ok(md.includes(`\`${c}\``), c);
  for (const [, p] of Object.entries(PLATFORM_SIGNALS)) {
    assert.equal(p.signals.reduce((s, [, w]) => s + w, 0), 100, `${p.label} weights sum to 100`);
    for (const [signal, weight] of p.signals) assert.ok(md.includes(`| ${p.label} | ${signal} | ${weight} |`), `${p.label}: ${signal}`);
  }
  for (const fact of [
    `**${HOOK_MAX_WORDS} words**`,
    `**${HOOK_CALLOUT_MAX_WORDS} words**`,
    `**${CTA_MAX_SECONDS} s**`,
    `**${SPOKEN_WORDS_PER_SECOND} words per second**`,
    `**${CTA_MAX_WORDS} words**`,
    `**${YT_TITLE_MAX} characters**`,
    `**${IG_HOOK_MAX} characters**`,
    `**${PINNED_COMMENT_MAX} characters**`,
    `**${HASHTAG_RANGE[0]}-${HASHTAG_RANGE[1]}**`,
    `**${SEARCH_KEYWORDS_RANGE[0]}-${SEARCH_KEYWORDS_RANGE[1]}**`,
    `${MUTE_READABLE_TARGET * 100}%`,
    `${SHARE_STRONG_PCT}% is strong, ${SHARE_VIRAL_PCT}% is viral`,
  ])
    assert.ok(md.includes(fact), fact);
  assert.doesNotMatch(md, /@anthropic-ai|ANTHROPIC_API_KEY|claude-(opus|sonnet|haiku|fable)/i);
});

// ------------------------------------------------------------------ zero Anthropic, zero migrations, zero new secrets
const git = (args: string[]) => spawnSync("git", args, { cwd: ROOT, encoding: "utf8" });
const base = git(["merge-base", "HEAD", "origin/main"]).stdout?.trim();
test("the diff adds no Anthropic call or import, no migration and no new secret", { skip: base ? false : "no origin/main to diff against" }, () => {
  const AI = [/src\/lib\/agents\//, /@anthropic-ai\//, /^anthropic$/];
  for (const entry of ["src/lib/viralGrowthSkill.ts", "src/lib/publish/viralCaptions.ts", "src/lib/insights/analyst.ts", "src/lib/insights/score.ts", "src/lib/scheduler-server.ts", "src/lib/showBible.ts", "src/app/insights/page.tsx", "src/components/scheduler.tsx"])
    assert.equal(pathTo(entry, AI), null, `${entry} reaches AI via ${pathTo(entry, AI)?.join(" → ")}`);
  const changed = [...git(["diff", "--name-only", base!]).stdout.split("\n"), ...git(["ls-files", "--others", "--exclude-standard"]).stdout.split("\n")].filter(Boolean);
  assert.ok(!changed.some((f) => f.startsWith("db/migrations/")), "no migration");
  const code = changed.filter((f) => /^(src|scripts|video|\.github)\//.test(f) || f === "package.json");
  const added = code.flatMap((f) => {
    if (!fs.existsSync(path.join(ROOT, f))) return [];
    const tracked = git(["cat-file", "-e", `${base}:${f}`]).status === 0;
    const lines = tracked ? git(["diff", base!, "--", f]).stdout.split("\n").filter((l) => l.startsWith("+") && !l.startsWith("+++")) : read(f).split("\n");
    return lines.map((l) => `${f}: ${l}`);
  });
  assert.ok(added.length > 0, "the diff is visible");
  const ai = added.filter((l) => /@anthropic-ai|api\.anthropic\.com|ANTHROPIC_API_KEY|claude-(opus|sonnet|haiku|fable)|from ["'][^"']*agents\//i.test(l));
  assert.deepEqual(ai, [], "no Anthropic in the added code");
  // no new environment variable or secret: every name the added lines read is one the base already reads, or one of
  // the non-secret on / off switches asked for (the Affiliate flag, R2 strict mode) and the optional YouTube default
  // category override (PR #81: a plain number, never a secret; unset means "23")
  const FLAGS = new Set(["NEXT_PUBLIC_ENABLE_AFFILIATE", "ENABLE_AFFILIATE", "R2_STRICT_MODE", "YOUTUBE_DEFAULT_CATEGORY_ID"]);
  const ENV_REF = /(?:process\.env|secrets)\.([A-Z][A-Z0-9_]*)/g;
  const known = new Set([...git(["grep", "-h", "-o", "-E", "(process\\.env|secrets)\\.[A-Z][A-Z0-9_]*", base!, "--", "src", "scripts", "video", ".github"]).stdout.matchAll(ENV_REF)].map((m) => m[1]));
  const fresh = added.flatMap((l) => [...l.matchAll(ENV_REF)].map((m) => m[1])).filter((n) => !known.has(n) && !FLAGS.has(n));
  assert.deepEqual([...new Set(fresh)], [], "no new environment variable or secret");
  // dependencies may be removed (Cleanup PR A dropped the Anthropic SDK), never added
  const deps = (pkg: string) => {
    const j = JSON.parse(pkg) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
    return Object.keys({ ...j.dependencies, ...j.devDependencies });
  };
  for (const file of ["package.json", "video/package.json"]) {
    const before = new Set(deps(git(["show", `${base}:${file}`]).stdout));
    assert.deepEqual(deps(read(file)).filter((d) => !before.has(d)), [], `no new dependency in ${file}`);
  }
});
