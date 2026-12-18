// Gemini API cost hardening: thinking caps on every gemini-3.8-flash call, IMAGE-only prop requests, at most 2 props
// per episode with generated props reused on Regenerate / retry, and the per-slot token summary.
// Pure code: no network, no AI (the request loop runs against a fake POST). Run: npm run test:unit
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { extractImage, imageRequestBody, textRequestBody, THINKING, usageOf, usageTally } from "../../src/lib/gemini-core.ts";
import { parsePropSpecs, SHOW_SCHEMA } from "../../src/lib/showBible.ts";
import { alreadyGenerated, freshPropsFor, handoffAfterRegenerate, MAX_EPISODE_PROPS, propNamesFor, reusableProps, type StoredProp } from "../../src/lib/prop-reuse.ts";
import { ROOT } from "./importGraph.mts";

const read = (f: string) => fs.readFileSync(path.join(ROOT, f), "utf8");

// ------------------------------------------------------------------ 1. thinking caps (thinkingLevel only)
test("gemini-3.8-flash: thinkingLevel LOW on utility calls and the Show Bible script, never a thinkingBudget", () => {
  assert.deepEqual(THINKING.utility, { thinkingLevel: "LOW" });
  assert.deepEqual(THINKING.script, { thinkingLevel: "LOW" });
  for (const kind of ["utility", "script"] as const) {
    const body = textRequestBody("p", { schema: { type: "OBJECT" }, temperature: 0.1, thinking: THINKING[kind] });
    assert.deepEqual(body.generationConfig, { temperature: 0.1, responseMimeType: "application/json", responseSchema: { type: "OBJECT" }, thinkingConfig: { thinkingLevel: "LOW" } });
    assert.ok(!JSON.stringify(body).includes("thinkingBudget"), kind);
  }
  // Flash supports LOW / MEDIUM / HIGH only: MINIMAL (a 400 there) is never sent to it
  assert.notEqual(THINKING.utility.thinkingLevel, "MINIMAL");
  assert.notEqual(THINKING.script.thinkingLevel, "MINIMAL");
});

test("every gemini-3.8-flash call site names its thinking kind, and no source sends a thinkingBudget or a retry chain", () => {
  const sched = read("src/lib/scheduler-server.ts");
  assert.match(sched, /geminiText\(topicPrompt\([\s\S]*?thinking: "utility"/, "topic suggester");
  assert.match(sched, /showSchema\(paced\),[\s\S]*?\{ temperature, thinking: "script", onUsage: usage\.add \}/, "Show Bible script + viral brief + QA rewrite");
  assert.match(sched, /auditPrompt\(lines, r\), AUDIT_SCHEMA, \{ temperature: 0\.1, thinking: "utility", onUsage: usage\.add \}/, "Pre-Render QA");
  assert.match(read("src/lib/publish/gemini-captions.ts"), /CAPTION_PACK_SCHEMA, \{ temperature: 0\.7, thinking: "utility", onUsage \}/, "caption pack");
  const ins = read("src/lib/insights/server.ts");
  assert.match(ins, /distillPrompt\([\s\S]*?RULE_SCHEMA, \{ temperature: 0\.3, thinking: "utility" \}/, "Director's Review distiller");
  assert.match(ins, /analystPrompt\([\s\S]*?INSIGHT_SCHEMA, \{ temperature: 0\.3, thinking: "utility" \}/, "Pattern Analyst");
  const text = read("src/lib/gemini-text.ts");
  assert.match(text, /textRequestBody\(prompt, \{ schema: opts\.schema, temperature: opts\.temperature, thinking: THINKING\[opts\.thinking \?\? "utility"\] \}\)/, "the default is LOW too");
  assert.match(text, /imageRequestBody\(prompt, refs, THINKING\.image\)/);
  for (const f of ["src/lib/gemini-core.ts", "src/lib/gemini-text.ts", "src/lib/scheduler-server.ts", "src/lib/publish/gemini-captions.ts", "src/lib/insights/server.ts"]) {
    assert.doesNotMatch(read(f).replace(/^\s*\/\/.*$/gm, ""), /thinkingBudget|postWithThinking|isThinkingConfigError/, f);
  }
});

// ------------------------------------------------------------------ 2. IMAGE-only prop requests
test("the prop image request: IMAGE only, thinkingLevel MINIMAL with includeThoughts false, and inlineData still comes out", () => {
  const body = imageRequestBody("A serum bottle");
  assert.deepEqual(body.generationConfig.responseModalities, ["IMAGE"]);
  assert.ok(!JSON.stringify(body).includes('"TEXT"'));
  assert.deepEqual(body.generationConfig.thinkingConfig, { thinkingLevel: "MINIMAL", includeThoughts: false });
  assert.deepEqual(THINKING.image, { thinkingLevel: "MINIMAL", includeThoughts: false });
  assert.ok(!JSON.stringify(body).includes("thinkingBudget"));
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7]).toString("base64");
  const img = extractImage({ candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: png } }] } }], usageMetadata: { promptTokenCount: 300, candidatesTokenCount: 1290 } });
  assert.ok("data" in img && img.mime === "image/png" && img.data[0] === 0x89);
});

// ------------------------------------------------------------------ 3. at most 2 props, reused on Regenerate / retry
test("an episode gets at most 2 custom props (parser, schema and prompt)", () => {
  assert.equal(MAX_EPISODE_PROPS, 2);
  const specs = parsePropSpecs([1, 2, 3, 4].map((i) => ({ slug: `prop-nomor-${i}`, prompt: `object number ${i}` })));
  assert.equal(specs.length, 2);
  assert.equal((SHOW_SCHEMA.properties.propSpecs as { maxItems?: number }).maxItems, 2);
  assert.match(read("src/lib/showBible.ts"), /propSpecs: 1-2 objek KHUSUS episode ini, MAKSIMAL 2/);
  const names = { a: "a-111111", b: "b-111111", c: "c-111111" };
  const three = ["a", "b", "c"].map((slug) => ({ slug, prompt: "x" }));
  assert.equal(freshPropsFor(three, names, new Map()).length, 2, "the handoff never carries a third prop");
});

test("Regenerate keeps generated props; an unchanged slug reuses its PNG, so zero duplicate image calls", () => {
  const before: StoredProp[] = [
    { slug: "serum-mahal", name: "serum-mahal-aaaaaa", prompt: "serum", status: "done" },
    { slug: "struk-belanja", name: "struk-belanja-aaaaaa", prompt: "receipt", status: "failed", error: "x" },
  ];
  const kept = handoffAfterRegenerate({ props: before });
  assert.deepEqual(kept, { reuseProps: [before[0]] }, "only the done prop survives");
  assert.equal(handoffAfterRegenerate({ props: [before[1]] }), null);
  assert.equal(handoffAfterRegenerate(null), null);
  // the new script asks for the same serum and a new mirror
  const reuse = reusableProps(kept!.reuseProps, ["serum-mahal-aaaaaa.png", "other.png"]);
  const specs = [
    { slug: "serum-mahal", prompt: "serum again" },
    { slug: "cermin-retak", prompt: "a cracked mirror" },
  ];
  const names = propNamesFor(specs, "bbbbbbbb-0000-0000-0000-000000000000", reuse);
  assert.deepEqual(names, { "serum-mahal": "serum-mahal-aaaaaa", "cermin-retak": "cermin-retak-bbbbbb" });
  const fresh = freshPropsFor(specs, names, reuse);
  assert.deepEqual(fresh.map((p) => [p.name, p.status]), [["serum-mahal-aaaaaa", "done"], ["cermin-retak-bbbbbb", "pending"]]);
  // only pending props reach the image model (propPlan): the reused one is never generated twice
  assert.deepEqual(fresh.filter((p) => p.status === "pending").map((p) => p.slug), ["cermin-retak"]);
  // a done prop whose PNG is gone is generated again instead of pointing at nothing
  assert.equal(reusableProps(kept!.reuseProps, []).size, 0);
  const src = read("src/lib/scheduler-server.ts");
  assert.match(src, /const keep = handoffAfterRegenerate\(s\.handoff as Handoff \| null\);[\s\S]*?handoff = \$\{keep \? sql\.json\(keep as never\) : null\}/);
  assert.match(src, /const names = propNamesFor\(props, episodeId, reuse\);/);
});

test("a retried slot never regenerates a prop whose PNG already arrived", () => {
  const props: StoredProp[] = [
    { slug: "a", name: "a-123456", prompt: "x", status: "pending" },
    { slug: "b", name: "b-123456", prompt: "y", status: "pending" },
    { slug: "c", name: "c-123456", prompt: "z", status: "done" },
  ];
  assert.deepEqual(alreadyGenerated(props, ["a-123456.png", "c-123456.png"]), ["a-123456"]);
  assert.match(read("src/lib/scheduler-server.ts"), /export async function propPlan[\s\S]*?alreadyGenerated\(props,[\s\S]*?setProp\(id, name, \{ status: "done" \}\)[\s\S]*?props\.filter\(\(p\) => p\.status === "pending"\)/);
});

// ------------------------------------------------------------------ 4. per-slot usage summary
test("usage metadata becomes one clean summary line, also when thoughtsTokenCount is missing", () => {
  assert.deepEqual(usageOf("gemini-3.8-flash", { promptTokenCount: 1200, candidatesTokenCount: 800, thoughtsTokenCount: 512 }), { model: "gemini-3.8-flash", input: 1200, output: 800, thoughts: 512 });
  assert.deepEqual(usageOf("gemini-3.8-flash", { promptTokenCount: 900, candidatesTokenCount: 300 }), { model: "gemini-3.8-flash", input: 900, output: 300, thoughts: 0 });
  assert.deepEqual(usageOf("m", undefined), { model: "m", input: 0, output: 0, thoughts: 0 });
  assert.deepEqual(usageOf("m", { promptTokenCount: Number.NaN, candidatesTokenCount: "x" as never }), { model: "m", input: 0, output: 0, thoughts: 0 });
  const t = usageTally();
  t.add(usageOf("gemini-3.8-flash", { promptTokenCount: 1200, candidatesTokenCount: 800, thoughtsTokenCount: 512 }));
  t.add(usageOf("gemini-3.8-flash", { promptTokenCount: 900, candidatesTokenCount: 300 }));
  const line = t.line({ generated: 1, reused: 1 });
  assert.equal(line, "Gemini usage: 2 Flash call(s), 2100 input / 1100 output / 512 thoughts tokens; props generated: 1, reused: 1");
  assert.ok(!line.includes("\n") && !/NaN|undefined/.test(line));
  assert.equal(usageTally().line(), "Gemini usage: 0 Flash call(s), 0 input / 0 output / 0 thoughts tokens");
  // the line goes into the slot's qa list, which the worker prints in the run log
  assert.match(read("src/lib/scheduler-server.ts"), /qa\.push\(usage\.line\(\{ generated: freshProps\.length - reusedCount, reused: reusedCount \}\)\);/);
  assert.match(read("video/scheduler-step.mts"), /for \(const q of s\.qa \?\? \[\]\) log\(q\);/);
});

// ------------------------------------------------------------------ guardrails
test("cost hardening stays Gemini only: no Anthropic or ElevenLabs in the touched files", () => {
  for (const f of ["src/lib/gemini-core.ts", "src/lib/gemini-text.ts", "src/lib/prop-reuse.ts", "src/lib/scheduler-server.ts", "src/lib/publish/gemini-captions.ts", "src/lib/insights/server.ts"]) {
    assert.doesNotMatch(read(f), /anthropic|elevenlabs/i, f);
  }
});
