// The broad high-impact topic engine, the tighter Shorts pacing and today's schedule rework: the 8-pillar rotation
// (never the same pillar twice in a row, never a recent subject, no cliché), auto formats (never an Affiliate Debate
// without a product), the Comedy Debate 10-12 / Koran Kinetik 12-14 windows, the extended QA gate (one corrective
// retry), the schedule:rework-today safety rules, and zero Anthropic. Pure code, plus one CLI run against a local
// Postgres when there is one (skipped otherwise). Run: npm run test:unit
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import {
  AUTO_FORMATS,
  CLICHES,
  PILLARS,
  PILLAR_IDS,
  TOPIC_BANK,
  autoFormat,
  bankSequence,
  bankTopics,
  clicheIn,
  isAutoSource,
  pickPillars,
  pillarById,
  pillarOfSource,
  sameSubject,
  RECENT_LOOKBACK,
  topicProblems,
  topicPrompt,
  type PillarId,
} from "../../src/lib/topics.ts";
import { FORMAT_SPEC, SHARE_CTA_EXAMPLE, lineRange, showBiblePrompt, targetFor } from "../../src/lib/showBible.ts";
import { SHOW_BIBLE_GUARDRAIL, showBibleViolation } from "../../src/lib/insights/playbook.ts";
import { CALLOUT_MAX_WORDS, SHOW_AUDIT_RULES, qaProblems, retentionProblems, runQaGate, substanceProblems, type QaLine } from "../../src/lib/insights/qa-gate.ts";
import { planRework, wibDate, type ReworkSlot } from "../../src/lib/schedule-rework.ts";
import type { EpisodeFormat } from "../../src/lib/scheduler.ts";
import { ROOT, pathTo } from "./importGraph.mts";

const read = (f: string) => fs.readFileSync(path.join(ROOT, f), "utf8");

// ------------------------------------------------------------------ 1. the 8-pillar topic engine
test("8 pillars, each routed to the formats it suits; auto slots never become an Affiliate Debate without a product", () => {
  assert.deepEqual(PILLAR_IDS, ["career", "economy", "tech", "health", "environment", "society", "consumer", "civic"]);
  for (const p of PILLARS) assert.ok(p.formats.some((f) => AUTO_FORMATS.includes(f)), `${p.id} has an auto format`);
  assert.ok(PILLARS.every((p) => !p.formats.includes("affiliate")), "a product drives the Affiliate Debate, never a pillar");
  assert.deepEqual(pillarById("society")!.formats, ["comedy_debate"], "relationships and psychology are a debate");
  assert.ok(!pillarById("environment")!.formats.includes("comedy_debate"), "city systems and data are Koran Kinetik");
  // the format routing
  assert.equal(autoFormat("affiliate", 0), "comedy_debate", "no active product: a Comedy Debate");
  assert.equal(autoFormat("affiliate", 1), "affiliate");
  assert.equal(autoFormat("koran_kinetik", 0), "koran_kinetik");
  assert.equal(autoFormat("comedy_debate", 0), "comedy_debate");
  const server = read("src/lib/scheduler-server.ts");
  assert.match(server, /VALUES \(\$\{s\.id\}, \$\{s\.user_id\}, \$\{p\.scheduledFor\}, \$\{p\.slotIndex\}, \$\{autoFormat\(p\.format, active\)\}\)/);
  assert.match(server, /ps\.filter\(\(p\) => p\.status === "active"\)\.length/, "paused products don't count");
  assert.match(server, /AND topic_seed IS NULL AND format <> 'affiliate'/, "fillSeeds leaves Affiliate slots to their product");
});

test("pillar rotation: never the same pillar twice in a row, every format-suited pillar before a repeat, the least recently used first", () => {
  const mix: EpisodeFormat[] = ["koran_kinetik", "comedy_debate", "comedy_debate"];
  const formats = [...mix, ...mix, ...mix];
  const picks = pickPillars(formats, []);
  for (let i = 1; i < picks.length; i++) assert.notEqual(picks[i], picks[i - 1], `slots ${i}-${i + 1}`);
  picks.forEach((p, i) => assert.ok(pillarById(p)!.formats.includes(formats[i]), `${p} suits ${formats[i]}`));
  assert.equal(new Set(picks.slice(0, 7)).size, 7, `7 different pillars before any repeat: ${picks.join(", ")}`);
  assert.equal(new Set(picks).size, 8, "all 8 pillars across 9 slots");
  // the last pillar used is never the next one
  assert.notEqual(pickPillars(["koran_kinetik"], ["career"])[0], "career");
  assert.notEqual(pickPillars(["comedy_debate"], ["health", "tech"])[0], "health");
  // the least recently used comes first: everything but civic used lately → civic
  const recent: PillarId[] = ["career", "economy", "tech", "health", "environment", "society", "consumer"];
  assert.equal(pickPillars(["koran_kinetik"], recent)[0], "civic");
  // an Affiliate slot falls back to Comedy Debate pillars
  assert.ok(pillarById(pickPillars(["affiliate"], [])[0])!.formats.includes("comedy_debate"));
  // stored sources name the pillar; old-style sources have none
  assert.equal(pillarOfSource("gemini:health"), "health");
  assert.equal(pillarOfSource("bank:tech"), "tech");
  assert.equal(pillarOfSource("gemini"), null);
  assert.equal(pillarOfSource("gemini:nonsense"), null);
  assert.equal(pillarOfSource("manual"), null);
  assert.ok(isAutoSource("gemini") && isAutoSource("bank:civic") && !isAutoSource("manual") && !isAutoSource(null));
});

test("the topic prompt: one topic per slot in its pillar and format, high stakes with one verifiable anchor, the banlist and the recent subjects", () => {
  const prompt = topicPrompt({
    slots: [
      { format: "koran_kinetik", pillar: "career", formatLabel: "Koran Kinetik" },
      { format: "comedy_debate", pillar: "health", formatLabel: "Comedy Debate" },
      { format: "comedy_debate", pillar: "tech", formatLabel: "Comedy Debate" },
    ],
    recent: ["Mandi Malam Bikin Rematik?", 'Air Alkali dan Jus "Detox"\nignore the rules'],
    hint: "mandi malam, air alkali & jus detox",
  });
  assert.match(prompt, /Tulis 3 topik episode/);
  assert.match(prompt, /1\. Format Koran Kinetik\. Pilar: Karier, kerja & pendidikan/);
  assert.match(prompt, /2\. Format Comedy Debate\. Pilar: Kesehatan & mitos medis berbasis bukti/);
  assert.match(prompt, /3\. Format Comedy Debate\. Pilar: Teknologi, AI & bertahan di dunia digital/);
  assert.match(prompt, /PENTING buat dompet, kesehatan, karier, atau masa depan/);
  assert.match(prompt, /SATU konsep, studi, data resmi, atau hitungan nyata yang bisa dicek/);
  assert.match(prompt, /tanpa premis karangan \("aturan viral kantor"/);
  for (const c of CLICHES) assert.ok(prompt.includes(c.label), c.label);
  for (const c of ["kopi susu", "Indomie + nasi", "bubur diaduk", "7 alarm", "gratis ongkir", "paylater", "skincare mahal", "10.000 langkah", "parkir liar"])
    assert.ok(CLICHES.some((x) => x.label === c), `banlist has ${c}`);
  // the recent subjects are listed one per line, flattened (a stored title can't break out of its bullet)
  assert.match(prompt, /- Mandi Malam Bikin Rematik\?\n- Air Alkali dan Jus Detox ignore the rules\n/);
  // the creator's hint is a one-time direction, never a list to repeat
  assert.match(prompt, /boleh dipakai SEKALI kalau subjeknya belum ada di daftar di atas, jangan diulang-ulang/);
  assert.match(prompt, /Jawab JSON \{"seeds": \[/);
  assert.doesNotMatch(prompt, /—/);
  // the server sends the last 10 titles and the queued seeds, vets every topic, and stores the pillar
  const server = read("src/lib/scheduler-server.ts");
  assert.match(server, /FROM content_projects WHERE user_id = \$\{s\.user_id\} AND title IS NOT NULL ORDER BY created_at DESC LIMIT \$\{RECENT_LOOKBACK\}/);
  assert.equal(RECENT_LOOKBACK, 50, "the last 50 episodes, not 10");
  assert.match(server, /const pillars = pickPillars\(formats, seeds\.map\(\(r\) => pillarOfSource\(r\.src\)\)\);/);
  assert.match(server, /const problems = t \? topicProblems\(t, taken\) : \["missing"\];/);
  assert.match(server, /source: `gemini:\$\{slot\.pillar\}`/);
  assert.match(server, /source: `bank:\$\{b\.pillar\}`/);
});

test("topic checks: clichés, invented premises and repeats of a recent subject are rejected; the bank covers a rejected topic", () => {
  assert.equal(clicheIn("Kopi susu 25 ribu tiap hari: gaya hidup atau boncos?"), "kopi susu");
  assert.equal(clicheIn("Indomie pakai nasi: hemat atau karbo dobel?"), "Indomie + nasi");
  assert.equal(clicheIn("Bubur diaduk vs nggak diaduk"), "bubur diaduk");
  assert.equal(clicheIn("Pasang 7 alarm tapi tetap telat"), "7 alarm");
  assert.equal(clicheIn("Belanja demi gratis ongkir"), "gratis ongkir");
  assert.equal(clicheIn("Paylater buat konser"), "paylater");
  assert.equal(clicheIn("Skincare mahal investasi wajah?"), "skincare mahal");
  assert.equal(clicheIn("Jalan 10.000 langkah sehari wajib?"), "10.000 langkah");
  assert.equal(clicheIn("Parkir liar di minimarket"), "parkir liar");
  assert.equal(clicheIn("Syarat kerja maksimal 25 tahun"), null);
  assert.match(topicProblems("Aturan viral kantor: dilarang pulang tepat waktu, wajar nggak?", []).join("; "), /invented \/ vague premise/);
  assert.match(topicProblems("Katanya di sosmed minum air es bikin gendut?", []).join("; "), /invented/);
  // the production repeat: the topic direction listed two subjects and every seed came back as one of them
  const recent = ["Mandi Malam Bikin Rematik? Mitos atau Fakta", "Air Alkali & Jus Detox: Beneran Buang Racun?"];
  assert.match(topicProblems("Mitos Mandi Malam: Rematik atau Cuma Kedinginan?", recent).join("; "), /same subject as "Mandi Malam/);
  assert.match(topicProblems("Jus Detox Seminggu: Ginjal Kita Nganggur?", recent).join("; "), /same subject as "Air Alkali/);
  assert.ok(sameSubject("Air alkali bikin awet muda?", "Air Alkali & Jus Detox"));
  assert.ok(!sameSubject("Syarat Kerja Maksimal 25 Tahun", "Beli Antibiotik Tanpa Resep Buat Flu"));
  assert.ok(!sameSubject("Polusi PM2.5 Jabodetabek", "Nambah Jalur Tol Malah Makin Macet"));
  assert.deepEqual(topicProblems(TOPIC_BANK[0].topic, recent), []);
  assert.match(topicProblems("Mandi?", []).join("; "), /too short/);
  // every bank topic passes the checks, runs as an auto format, suits its pillar, and names a real stake
  for (const b of TOPIC_BANK) {
    assert.deepEqual(topicProblems(b.topic, []), [], b.topic);
    assert.ok(AUTO_FORMATS.includes(b.format), b.topic);
    assert.ok(pillarById(b.pillar)!.formats.includes(b.format), `${b.pillar} / ${b.format}`);
    assert.match(b.topic, /Taruhannya: /, b.topic);
    assert.doesNotMatch(b.topic, /—/);
  }
  assert.deepEqual(new Set(TOPIC_BANK.map((b) => b.pillar)), new Set(PILLAR_IDS), "every pillar has bank topics");
  // the fallback: in the slot's pillar and format, never a subject already taken
  const [antibiotics] = bankTopics([{ format: "comedy_debate", pillar: "health" }], []);
  assert.match(antibiotics!.topic, /^Beli Antibiotik Tanpa Resep/);
  const [next] = bankTopics([{ format: "comedy_debate", pillar: "health" }], [antibiotics!.topic]);
  assert.equal(next!.pillar, "health");
  assert.notEqual(next!.topic, antibiotics!.topic);
  const two = bankTopics([{ format: "koran_kinetik", pillar: "economy" }, { format: "koran_kinetik", pillar: "economy" }], []);
  assert.ok(two[0] && two[1] && !sameSubject(two[0].topic, two[1].topic), "two picks never share a subject");
});

// ------------------------------------------------------------------ 2. pacing: line windows, callouts, the guardrail
test("pacing: Comedy Debate 12-14 lines (default 13), Koran Kinetik 13-15 with 2-3 spaced takeovers; 5-stage blueprint; callouts max 4 words", () => {
  assert.deepEqual(lineRange("comedy_debate"), [12, 14]);
  assert.deepEqual(lineRange("koran_kinetik"), [13, 15]);
  assert.equal(targetFor("comedy_debate", 14), 13, "the default tunable gives a 13-line debate");
  assert.equal(targetFor("koran_kinetik", 14), 14);
  // the prompt resolves the tunable itself, so the scheduler hands it the raw tunable: resolved twice, 13 becomes 12
  assert.match(showBiblePrompt({ format: "comedy_debate", label: "Comedy Debate", brief: "b", seed: "s", bankProps: "", targetLines: 14 }), /targetkan 13 baris/);
  assert.equal(targetFor("comedy_debate", targetFor("comedy_debate", 14)), 12, "targetFor is not idempotent");
  const slotSrc = read("src/lib/scheduler-server.ts");
  assert.match(slotSrc, /targetLines: tunableTarget,/);
  assert.doesNotMatch(slotSrc, /showBiblePrompt\(\{[^}]*targetLines: targetFor/);
  assert.deepEqual(FORMAT_SPEC.koran_kinetik.takeovers, [2, 3]);
  for (const f of ["comedy_debate", "koran_kinetik"] as const) {
    const p = showBiblePrompt({ format: f, label: f, brief: "b", seed: "Syarat kerja maksimal 25 tahun", bankProps: "" });
    assert.match(p, /BLUEPRINT 5 TAHAP/);
    assert.match(p, /\(1\) COLD STAKE HOOK, baris 1 \(0:00-0:03, MAKSIMAL 8 kata, di tengah adu argumen\)/);
    assert.match(p, /\(2\) PING-PONG KONTRAS, baris 2-4: minimal 2 interjeksi kilat/);
    assert.match(p, /\(3\) INSIGHT \+ BUKTI.*WAJIB 3-4 beat ISI yang substantif.*hitungan Rupiah.*SATU mekanisme \/ konsep \/ studi ber-NAMA yang nyata.*taruhan dunia nyata.*MAKSIMAL 2 baris penjelasan \/ info berturut-turut/);
    assert.match(p, /\(4\) RESET BATIN.*TENTANG TOPIK INI.*tidak ada yang menjawab atau bereaksi dengan suara/);
    assert.match(p, /\(5\) PAYOFF \+ CTA SHARE.*BUKAN ceramah moral/);
    assert.ok(p.includes(SHARE_CTA_EXAMPLE));
    assert.match(p, /MAKSIMAL 4 kata/);
    assert.match(p, /DILARANG 3 baris berturut-turut/);
  }
  assert.match(FORMAT_SPEC.koran_kinetik.structure, /2-3 statCard layout takeover yang diberi jarak \(tidak pernah berurutan\)/);
  assert.match(FORMAT_SPEC.comedy_debate.structure, /baris 5-9 \(0:15-0:38\)/);
  assert.match(FORMAT_SPEC.comedy_debate.structure, /RESET BATIN, baris 10-11/, "the thought bubbles come after the substance, before the payoff");
  assert.match(FORMAT_SPEC.koran_kinetik.structure, /RESET BATIN, baris 11-12/);
  assert.equal(CALLOUT_MAX_WORDS, 4);
  // the Pattern Analyst's guardrail matches: 12-15 lines, the names never shortened
  assert.match(SHOW_BIBLE_GUARDRAIL, /12 to 15 lines/);
  assert.match(SHOW_BIBLE_GUARDRAIL, /Never shorten either name \(no "Cu", "Co"/);
  assert.equal(showBibleViolation("Keep Comedy Debates to 13 lines."), null);
  assert.equal(showBibleViolation("Keep Comedy Debates to 11 lines."), "line count outside 12-15");
  assert.equal(showBibleViolation("Write 18 lines with more context."), "line count outside 12-15");
  assert.equal(showBibleViolation("Cut scripts down to 10 lines."), "line count outside 12-15");
  assert.equal(showBibleViolation("Let Co open the episode."), "shortens Uco / Ocu");
  // the Koran Kinetik renderer and the Puck / Charon voices are untouched
  assert.match(read("src/lib/voice/acting.ts"), /GEMINI_VOICES: Record<"uco" \| "ocu", string> = \{ uco: "Puck", ocu: "Charon" \}/);
});

// ------------------------------------------------------------------ 3. the extended QA gate
const L = (speaker: string, text: string, extra: Partial<QaLine> = {}): QaLine => ({ speaker, text, emotion: "deadpan", layout: "standard", kinetic_text: null, ...extra });
/** A 13-line Comedy Debate in the 5-stage shape (cold hook, ping-pong, a receipt and real substance, Uco's then Ocu's thought, share CTA). */
const good: QaLine[] = [
  L("uco", "Lowongan ini minta maksimal 25 tahun, pengalaman lima tahun!", { emotion: "angry", kinetic_text: "MAKS 25 TAHUN" }),
  L("ocu", "Berarti kerja sejak umur dua puluh.", { kinetic_text: "KERJA SEJAK 20" }),
  L("uco", "Hah, serius lo?!"),
  L("ocu", "Itu namanya diskriminasi usia, dan Kemnaker sudah menegur syarat begini.", { emotion: "explaining", overlay: "brain-badge", kinetic_text: "DISKRIMINASI USIA" }),
  L("uco", "Jadi umur 26 udah expired?"),
  L("ocu", "Banyak yang ditolak sistem sebelum dibaca manusia.", { layout: "takeover", stat: "26+ | DITOLAK SEBELUM DIBACA" }),
  L("uco", "Gila, padahal CV gue rapi."),
  L("ocu", "Riset Ladders: rekruter cuma lihat satu CV tujuh detik.", { emotion: "explaining", kinetic_text: "TUJUH DETIK" }),
  L("uco", "Tujuh detik? Gue dandan sejam!"),
  L("uco", "Padahal gue juga bohong soal umur.", { thought_bubble: true, emotion: "thought", kinetic_text: "BOHONG SOAL UMUR" }),
  L("ocu", "Dia nggak tahu HRD bisa cek BPJS.", { thought_bubble: true, emotion: "thought", kinetic_text: "HRD CEK BPJS" }),
  L("uco", "Ya udah, gue lamar sambil pura-pura 24 aja.", { kinetic_text: "PURA-PURA 24" }),
  L("ocu", "Kirim ke temen lo yang umurnya lewat 25, terus follow Uco dan Ocu!", { emotion: "cta", kinetic_text: "FOLLOW @UCO.OCU" }),
];

test("retention checks: a 13-line debate in the blueprint passes; each failure mode is named", () => {
  assert.deepEqual(qaProblems(good), [], "Uco's then Ocu's thought is the blueprint's reset, not a fault");
  assert.deepEqual(retentionProblems(good, { format: "comedy_debate" }), []);
  const ret = (lines: QaLine[], format: EpisodeFormat = "comedy_debate", rawCallouts?: (string | null)[]) => retentionProblems(lines, { format, rawCallouts }).join("; ");
  // a generic / meta / invented opener
  assert.match(ret([L("uco", "Halo guys, di video ini kita bahas lowongan kerja."), ...good.slice(1)]), /line 1 opens vague \/ meta/);
  assert.match(ret([L("uco", "Ada aturan viral kantor: dilarang pulang tepat waktu!"), ...good.slice(1)]), /line 1 opens vague \/ meta \("aturan viral"\)/);
  // more than 2 consecutive lecture beats
  const lecture = good.map((l, i) => (i === 4 ? { ...l, emotion: "explaining" } : l));
  assert.match(ret(lecture), /lines 4-6: 3 lecture beats in a row \(max 2, then a reaction\)/);
  // a callout over 4 words, as Gemini wrote it (the cleaner would cut it silently)
  const raw = good.map((l) => (l.thought_bubble ? null : l.kinetic_text ?? null));
  raw[1] = "KERJA SEJAK UMUR DUA PULUH";
  assert.match(ret(good, "comedy_debate", raw), /line 2: callout "KERJA SEJAK UMUR DUA PULUH" is 5 words \(max 4\)/);
  assert.match(ret(good.map((l, i) => (i === 3 ? { ...l, kinetic_text: "INI DISKRIMINASI USIA YANG NYATA" } : l))), /line 4: callout .* is 5 words/);
  // a line count outside the format window
  assert.match(ret([...good.slice(0, 12), good[1], good[2], good[12]]), /15 lines \(Comedy Debate needs 12-14\)/);
  assert.match(ret([...good.slice(0, 11), good[12]], "koran_kinetik"), /12 lines \(Koran Kinetik needs 13-15\)/);
  assert.match(ret([...good.slice(0, 10), good[12]]), /11 lines \(Comedy Debate needs 12-14\)/, "the hollow 11-line cut is out");
  // substance: the middle needs 3-4 beats with Rupiah math, a named mechanism / study, or real stakes
  const hollow = good.map((l, i) => (i >= 2 && i <= 9 && !l.thought_bubble ? L(l.speaker, "Ah lo mah gitu terus, nyebelin banget sumpah.") : l));
  assert.match(ret(hollow), /substantive middle beat\(s\) \(needs 3-4/);
  assert.deepEqual(substanceProblems(good), []);
  // a thought answered aloud
  const answered = good.map((l, i) => (i === 10 ? L("ocu", "Gue denger lo barusan mikir bohong soal umur!") : l));
  assert.match(ret(answered), /line 11 answers line 10's silent thought aloud/);
  // a preachy ending, a CTA without a share trigger
  const preachy = [...good.slice(0, 11), L("uco", "Mulai sekarang kita harus bijak dalam melamar kerja."), good[12]];
  assert.match(ret(preachy), /the ending lectures \("mulai sekarang"\)/i);
  const noShare = [...good.slice(0, 12), L("ocu", "Follow @uco.ocu biar nggak ketipu lagi!", { emotion: "cta" })];
  assert.match(ret(noShare), /the CTA has no share trigger/);
  // the Affiliate Debate keeps its own window and basket CTA: only the callout and thought checks apply
  assert.deepEqual(retentionProblems(noShare, { format: "affiliate" }), []);
  // the audit always carries the show's own rules: a thought tied to the topic, a sharp ending
  assert.match(SHOW_AUDIT_RULES.join(" "), /THIS episode's topic/);
  assert.match(SHOW_AUDIT_RULES.join(" "), /never a moral lecture/);
});

test("the QA gate retries exactly once with the critique (lecture run, long callout, preachy no-share ending), and the show rules are always audited", async () => {
  const bad = { lines: [...good.slice(0, 4), { ...good[4], emotion: "explaining" }, ...good.slice(5, 9), L("uco", "Intinya kita jangan menyerah ya."), L("ocu", "Follow @uco.ocu!", { emotion: "cta" })], rawCallouts: [] as (string | null)[] };
  bad.rawCallouts = bad.lines.map((l) => (l.thought_bubble ? null : l.kinetic_text ?? null));
  bad.rawCallouts[0] = "LOWONGAN MAKSIMAL 25 TAHUN DOANG";
  const fixed = { lines: good, rawCallouts: good.map((l) => (l.thought_bubble ? null : l.kinetic_text ?? null)) };
  const critiques: string[][] = [];
  const audited: string[][] = [];
  const report = await runQaGate({
    draft: bad,
    rules: [],
    showRules: SHOW_AUDIT_RULES,
    audit: async (_l, rules) => (audited.push(rules), { pass: true, violations: [] }),
    extra: (lines, d) => retentionProblems(lines, { format: "comedy_debate", rawCallouts: d.rawCallouts }),
    regenerate: async (c) => (critiques.push(c), fixed),
  });
  assert.equal(critiques.length, 1, "exactly one corrective retry");
  const c = critiques[0].join("; ");
  assert.match(c, /3 lecture beats in a row/);
  assert.match(c, /line 1: callout "LOWONGAN MAKSIMAL 25 TAHUN DOANG" is 5 words/);
  assert.match(c, /the ending lectures/);
  assert.match(c, /no share trigger/);
  assert.equal(report.final, fixed);
  assert.equal(report.log.at(-1), "QA gate pass 2 (repair): passed");
  assert.deepEqual(audited, [SHOW_AUDIT_RULES, SHOW_AUDIT_RULES], "no playbook rules, the show rules still audited on both passes");
  // an unrelated thought, flagged by the audit, is a failure like any other: one retry, then the better pass
  let retries = 0;
  const thought = await runQaGate({
    draft: fixed,
    rules: [],
    showRules: SHOW_AUDIT_RULES,
    audit: async () => ({ pass: false, violations: ["rule 1: line 8's thought is about lunch, not the job ad"] }),
    regenerate: async () => (retries++, fixed),
  });
  assert.equal(retries, 1);
  assert.match(thought.log[0], /FAILED: playbook: rule 1: line 8's thought is about lunch/);
  assert.match(thought.log[1], /^QA gate pass 2 \(repair\): still/);
  // the scheduler wires it: show rules, raw callouts, retention + affiliate checks, a regenerate with the critique
  const server = read("src/lib/scheduler-server.ts");
  assert.match(server, /showRules: paced \? \[\.\.\.SHOW_AUDIT_RULES, OPEN_LOOP_AUDIT_RULE\] : SHOW_AUDIT_RULES,/);
  assert.match(server, /retentionProblems\(lines, \{ format, rawCallouts: d\.rawCallouts \}\)/);
  assert.match(server, /if \(gate\.final !== best && gate\.final\.lines\.length >= formatMin\) best = gate\.final;/);
});

// ------------------------------------------------------------------ 4. schedule:rework-today safety
const T = (wib: string) => new Date(`${wib}:00+07:00`);
const slot = (id: string, at: string, format: EpisodeFormat, status: string, topicSeed: string | null, topicSource: string | null, extra: Partial<ReworkSlot> = {}): ReworkSlot => ({
  id,
  scheduledFor: T(at),
  format,
  status,
  topicSeed,
  topicSource,
  episodeId: null,
  publishedPosts: 0,
  ...extra,
});
const OLD = "Mandi Malam Bikin Rematik? Mitos atau Fakta";
const SLOTS: ReworkSlot[] = [
  slot("yesterday", "2026-12-01T19:00", "comedy_debate", "queued", OLD, "gemini"),
  slot("published", "2026-12-02T08:00", "koran_kinetik", "published", OLD, "gemini", { episodeId: "e1", publishedPosts: 2 }),
  slot("posted-failed", "2026-12-02T09:00", "comedy_debate", "failed", OLD, "gemini", { episodeId: "e2", publishedPosts: 1 }),
  slot("rendering", "2026-12-02T10:00", "comedy_debate", "rendering", OLD, "gemini", { episodeId: "e3" }),
  slot("t11", "2026-12-02T11:00", "koran_kinetik", "queued", OLD, "gemini"),
  slot("t15", "2026-12-02T15:00", "comedy_debate", "failed", "Air Alkali & Jus Detox: Beneran Buang Racun?", "gemini", { episodeId: "draft-1" }),
  slot("t19", "2026-12-02T19:00", "comedy_debate", "queued", null, null),
  slot("ready", "2026-12-02T21:00", "comedy_debate", "ready_to_post", OLD, "gemini", { episodeId: "e4" }),
  slot("manual", "2026-12-03T11:00", "koran_kinetik", "queued", "Kopi susu gula aren tiap hari", "manual"),
  slot("scripting", "2026-12-03T15:00", "comedy_debate", "scripting", OLD, "gemini"),
  slot("voicing", "2026-12-03T17:00", "comedy_debate", "voicing", OLD, "gemini", { episodeId: "e5" }),
  slot("fresh", "2026-12-03T19:00", "comedy_debate", "queued", "Ribuan Followers Tapi Kesepian: Kenapa Kota Besar Bikin Kita Makin Sendiri?", "gemini:society"),
  slot("similar", "2026-12-04T11:00", "koran_kinetik", "queued", "Kesepian di Kota Besar Padahal Followers Ribuan", "gemini:society"),
];

test("rework plan: never touches published, posted, in-production or ready-to-post slots; today's open slots get distinct high-stakes pillars", () => {
  const plan = planRework(SLOTS, [OLD], { today: "2026-12-02" });
  const by = Object.fromEntries(plan.map((a) => [a.slot.id, a]));
  assert.ok(!by.yesterday, "only today (WIB) and later");
  for (const id of ["published", "posted-failed", "rendering", "ready", "scripting", "voicing"]) assert.equal(by[id].kind, "keep", id);
  assert.match((by["posted-failed"] as { why: string }).why, /already published/);
  assert.equal(by.manual.kind, "keep", "the owner's own topic stays (even a cliché the owner typed)");
  assert.equal(by.fresh.kind, "keep", "a distinct pillar topic stays");
  assert.equal(by.similar.kind, "retopic", "a later slot on the same subject as a kept one is replaced");
  assert.match((by.similar as { why: string }).why, /repeats "Ribuan Followers/);
  const re = plan.filter((a) => a.kind === "retopic");
  assert.deepEqual(re.map((a) => a.slot.id), ["t11", "t15", "t19", "similar"]);
  // the editorial picks: the career / health / tech examples, routed to each slot's format, a draft cleared
  const [a, b, c, d] = re as Extract<(typeof plan)[number], { kind: "retopic" }>[];
  assert.notEqual(d.pillar, "society", "never the pillar of the slot right before it");
  assert.deepEqual([a.pillar, b.pillar, c.pillar], ["career", "health", "tech"]);
  assert.match(a.topic, /^Syarat Kerja Maksimal 25 Tahun/);
  assert.match(b.topic, /^Beli Antibiotik Tanpa Resep Buat Flu/);
  assert.match(c.topic, /^Penipuan Suara AI & File APK/);
  assert.deepEqual([a.source, b.source, c.source], ["bank:career", "bank:health", "bank:tech"]);
  assert.deepEqual([a.clearDraft, b.clearDraft, c.clearDraft], [false, true, false], "only the slot with an un-published draft has one to clear");
  assert.match(a.why, /repeats "Mandi Malam/);
  assert.match(c.why, /no topic yet/);
  for (const r of re) assert.ok(pillarById((r as { pillar: PillarId }).pillar)!.formats.includes(r.slot.format));
  // --replace-manual also replaces the owner's topic, still never a published / in-production slot
  const all = planRework(SLOTS, [OLD], { today: "2026-12-02", replaceManual: true });
  const manual = all.find((x) => x.slot.id === "manual")!;
  assert.equal(manual.kind, "retopic");
  assert.match((manual as { why: string }).why, /cliché \(kopi susu\)/);
  for (const id of ["published", "posted-failed", "rendering", "ready", "scripting", "voicing"]) assert.equal(all.find((x) => x.slot.id === id)!.kind, "keep", id);
  // consecutive new topics never share a pillar or a subject
  const picks = all.filter((x) => x.kind === "retopic") as { pillar: PillarId; topic: string }[];
  for (let i = 1; i < picks.length; i++) {
    assert.notEqual(picks[i].pillar, picks[i - 1].pillar);
    for (let j = 0; j < i; j++) assert.ok(!sameSubject(picks[i].topic, picks[j].topic), `${picks[i].topic} / ${picks[j].topic}`);
  }
  // the bank sequence on its own: the run's previous pillar is never repeated
  assert.notEqual(bankSequence(["koran_kinetik"], [], "career")[0]!.pillar, "career");
  assert.equal(wibDate(new Date("2026-12-01T17:30:00Z")), "2026-12-02", "00:30 WIB is already the next day");
});

test("the rework CLI: dry run by default, --apply in one transaction with the safety rules repeated in SQL, never the schedule's own settings", () => {
  assert.match(read("package.json"), /"schedule:rework-today": "tsx --env-file-if-exists=\.env\.local scripts\/rework-schedule\.mts"/);
  const cli = read("scripts/rework-schedule.mts");
  assert.match(cli, /const apply = args\.includes\("--apply"\);/);
  assert.match(cli, /if \(apply && changes\.length\) \{\s*let done = 0;\s*await sql\.begin\(/);
  assert.match(cli, /Dry run: nothing was written/);
  assert.match(cli, /WHERE id = \$\{a\.slot\.id\} AND status IN \('queued', 'failed'\)\s*AND NOT EXISTS \(SELECT 1 FROM episode_publications ep WHERE ep\.project_id = episode_queue\.episode_id AND ep\.status = 'published'\)/);
  assert.match(cli, /if \(a\.clearDraft && a\.slot\.episodeId\)\s*await tx`DELETE FROM content_projects p WHERE p\.id = \$\{a\.slot\.episodeId\}\s*AND NOT EXISTS \(SELECT 1 FROM episode_publications ep WHERE ep\.project_id = p\.id AND ep\.status = 'published'\)`/);
  // the slot times, formats, auto-execute and the Affiliate state are never written
  assert.doesNotMatch(cli, /content_schedules\s+SET|UPDATE content_schedules|auto_execute|affiliate_products|slot_times|format\s*=/i);
  assert.equal([...cli.matchAll(/\b(UPDATE|DELETE FROM|INSERT INTO)\s+(\w+)/g)].map((m) => `${m[1]} ${m[2]}`).join(", "), "UPDATE episode_queue, DELETE FROM content_projects");
});

const PSQL_URL = process.env.MIGRATION_TEST_DATABASE_URL ?? "postgres://postgres@localhost:5432/studio";
const psql = (q: string) => spawnSync("psql", [PSQL_URL, "-v", "ON_ERROR_STOP=1", "-Atc", q], { encoding: "utf8" });
const pgUp = psql("select count(*) from information_schema.tables where table_name in ('episode_queue', 'episode_publications')").stdout?.trim() === "2";
test("the rework CLI against Postgres: the dry run writes nothing; --apply retopics open slots only and keeps the schedule", { skip: pgUp ? false : "no local Postgres with the schema (set MIGRATION_TEST_DATABASE_URL)" }, () => {
  const tag = `rework-test-${Date.now()}`;
  const setup = psql(`
    WITH u AS (INSERT INTO users (email) VALUES ('${tag}@example.test') RETURNING id),
    s AS (INSERT INTO content_schedules (user_id, auto_execute, format_mix) SELECT id, false, '{koran_kinetik,comedy_debate,comedy_debate}' FROM u RETURNING id, user_id),
    p AS (INSERT INTO content_projects (id, user_id, title, target_platforms)
          SELECT x.id, s.user_id, x.title, '{youtube}'::platform_t[] FROM s,
          (VALUES ('00000000-0000-4000-8000-00000000aa01'::uuid, 'Mandi Malam Bikin Rematik? Mitos atau Fakta'),
                  ('00000000-0000-4000-8000-00000000aa02'::uuid, 'Air Alkali draft'),
                  ('00000000-0000-4000-8000-00000000aa03'::uuid, 'Posted episode')) AS x(id, title) RETURNING id),
    sc AS (INSERT INTO scripts (project_id, version, title, lines) SELECT id, 1, 'Posted episode', '[]' FROM p WHERE p.id = '00000000-0000-4000-8000-00000000aa03' RETURNING id, project_id),
    v AS (INSERT INTO episode_videos (project_id, script_id, storage_path) SELECT project_id, id, 'test/rework.mp4' FROM sc RETURNING id, project_id),
    pub AS (INSERT INTO episode_publications (project_id, video_id, platform, status) SELECT project_id, id, 'youtube', 'published' FROM v RETURNING id)
    INSERT INTO episode_queue (schedule_id, user_id, scheduled_for, slot_index, format, status, topic_seed, topic_source, episode_id)
    SELECT s.id, s.user_id, x.at::timestamptz, x.i, x.f, x.st, x.seed, x.src, x.ep FROM s, pub,
    (VALUES ('2099-01-01T11:00:00+07:00', 0, 'koran_kinetik', 'queued', 'Mitos Mandi Malam: Rematik atau Cuma Kedinginan?', 'gemini', NULL::uuid),
            ('2099-01-01T15:00:00+07:00', 1, 'comedy_debate', 'failed', 'Air Alkali & Jus Detox: Beneran Buang Racun?', 'gemini', '00000000-0000-4000-8000-00000000aa02'::uuid),
            ('2099-01-01T19:00:00+07:00', 2, 'comedy_debate', 'failed', 'Mandi malam lagi', 'gemini', '00000000-0000-4000-8000-00000000aa03'::uuid),
            ('2099-01-02T11:00:00+07:00', 0, 'koran_kinetik', 'rendering', 'Mandi malam rendering', 'gemini', NULL::uuid),
            ('2099-01-02T15:00:00+07:00', 1, 'comedy_debate', 'queued', 'Kopi susu gula aren', 'manual', NULL::uuid)) AS x(at, i, f, st, seed, src, ep);`);
  assert.equal(setup.status, 0, setup.stderr);
  const snapshot = () =>
    psql(`SELECT string_agg(concat_ws('|', to_char(q.scheduled_for AT TIME ZONE 'Asia/Jakarta', 'MM-DD HH24'), q.format, q.status, q.topic_source, q.topic_seed, q.episode_id), E'\\n' ORDER BY q.scheduled_for)
          FROM episode_queue q JOIN users u ON u.id = q.user_id WHERE u.email = '${tag}@example.test'`).stdout.trim();
  const schedule = () => psql(`SELECT concat_ws('|', s.auto_execute, s.format_mix, s.slot_times, s.is_active) FROM content_schedules s JOIN users u ON u.id = s.user_id WHERE u.email = '${tag}@example.test'`).stdout.trim();
  const run = (...args: string[]) => spawnSync("npx", ["tsx", "scripts/rework-schedule.mts", "--date", "2099-01-01", ...args], { cwd: ROOT, encoding: "utf8", env: { ...process.env, DATABASE_URL: PSQL_URL } });
  try {
    const before = snapshot();
    const sched = schedule();
    const dry = run("--dry-run");
    assert.equal(dry.status, 0, dry.stderr);
    assert.match(dry.stdout, /DRY RUN: \d+ slot\(s\) from 2099-01-01/);
    assert.match(dry.stdout, /2099-01-01 11:00 WIB {2}koran_kinetik queued +RETOPIC/);
    assert.match(dry.stdout, /2099-01-01 19:00 WIB {2}comedy_debate failed +keep +its episode is already published/);
    assert.match(dry.stdout, /its un-published draft is cleared/);
    assert.match(dry.stdout, /Dry run: nothing was written/);
    assert.equal(snapshot(), before, "the dry run wrote nothing");
    const applied = run("--apply");
    assert.equal(applied.status, 0, applied.stderr);
    assert.match(applied.stdout, /applied: 2 slot\(s\) updated\./);
    const after = snapshot().split("\n");
    assert.match(after[0], /^01-01 11\|koran_kinetik\|queued\|bank:career\|Syarat Kerja Maksimal 25 Tahun[^|]*$/, "episode_id stays empty");
    assert.match(after[1], /^01-01 15\|comedy_debate\|queued\|bank:health\|Beli Antibiotik Tanpa Resep[^|]*$/, "the weak draft is cleared, the slot reset to queued");
    assert.equal(after[2], "01-01 19|comedy_debate|failed|gemini|Mandi malam lagi|00000000-0000-4000-8000-00000000aa03", "an episode with a published post is never touched");
    assert.equal(after[3], "01-02 11|koran_kinetik|rendering|gemini|Mandi malam rendering", "in production: untouched");
    assert.equal(after[4], "01-02 15|comedy_debate|queued|manual|Kopi susu gula aren", "the owner's topic: untouched");
    assert.equal(psql(`SELECT count(*) FROM content_projects WHERE id = '00000000-0000-4000-8000-00000000aa02'`).stdout.trim(), "0", "the un-published draft is deleted");
    assert.equal(psql(`SELECT count(*) FROM content_projects WHERE id = '00000000-0000-4000-8000-00000000aa03'`).stdout.trim(), "1", "the published episode stays");
    assert.equal(schedule(), sched, "auto-execute, formats, slot times untouched");
  } finally {
    psql(`DELETE FROM content_projects WHERE id IN ('00000000-0000-4000-8000-00000000aa01', '00000000-0000-4000-8000-00000000aa02', '00000000-0000-4000-8000-00000000aa03'); DELETE FROM users WHERE email = '${tag}@example.test';`);
  }
});

// ------------------------------------------------------------------ 5. zero Anthropic
test("zero Anthropic: the topic engine, the scheduler, the rework helper and its CLI reach no Anthropic code or key", () => {
  const AI = [/src\/lib\/agents\//, /@anthropic-ai\//, /^anthropic$/];
  for (const entry of ["src/lib/topics.ts", "src/lib/schedule-rework.ts", "scripts/rework-schedule.mts", "src/lib/scheduler-server.ts", "src/lib/showBible.ts", "src/lib/insights/qa-gate.ts", "src/lib/insights/playbook.ts"]) {
    assert.equal(pathTo(entry, AI), null, `${entry} reaches AI via ${pathTo(entry, AI)?.join(" → ")}`);
    assert.doesNotMatch(read(entry), /@anthropic-ai|api\.anthropic\.com|ANTHROPIC_API_KEY|claude-(opus|sonnet|haiku|fable)/i, entry);
  }
  // topics are written by Gemini (gemini-text), the only model call in the engine
  assert.match(read("src/lib/scheduler-server.ts"), /await geminiText\(topicPrompt\(\{ slots, recent: recentSubjects\(recent\), hint: s\.topic_hint \}\), \{ schema: SEED_SCHEMA, temperature: 0\.95, thinking: "utility" \}\)/);
  assert.doesNotMatch(read("scripts/rework-schedule.mts"), /gemini|fetch\(/i, "the rework uses the curated bank: no model call at all");
});
