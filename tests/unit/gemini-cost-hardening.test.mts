// Gemini API cost hardening: thinking caps on every gemini-3.8-flash call, IMAGE-only prop requests, at most 2 props
// per episode with generated props reused on Regenerate / retry, and the per-slot token summary.
// Pure code: no network, no AI (the request loop runs against a fake POST). Run: npm run test:unit
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import {
  extractImage,
  imageRequestBody,
  postWithThinking,
  resetThinkingMemo,
  SCRIPT_THINKING_BUDGET,
  textRequestBody,
  THINKING,
  usageOf,
  usageTally,
  type ThinkingConfig,
} from "../../src/lib/gemini-core.ts";
import { parsePropSpecs, SHOW_SCHEMA } from "../../src/lib/showBible.ts";
import { alreadyGenerated, freshPropsFor, handoffAfterRegenerate, MAX_EPISODE_PROPS, propNamesFor, reusableProps, type StoredProp } from "../../src/lib/prop-reuse.ts";
import { ROOT } from "./importGraph.mts";

const read = (f: string) => fs.readFileSync(path.join(ROOT, f), "utf8");
type Body = { generationConfig: { thinkingConfig?: ThinkingConfig; responseModalities?: string[] } };

/** A fake generateContent endpoint: answers each request from `answers` in turn and records every body. */
function fakePost(answers: { status: number; body: unknown }[]) {
  const bodies: Body[] = [];
  const post = async (b: unknown) => {
    bodies.push(b as Body);
    const a = answers[Math.min(bodies.length - 1, answers.length - 1)];
    return { ok: a.status < 300, status: a.status, text: async () => JSON.stringify(a.body), json: async () => a.body };
  };
  return { bodies, post };
}
const quiet = () => {};

// ------------------------------------------------------------------ 1. thinking caps
test("utility calls ask for thinkingBudget 0 first; the Show Bible script for a bounded budget (<= 1024)", () => {
  assert.deepEqual(THINKING.utility[0], { thinkingBudget: 0 });
  assert.deepEqual(THINKING.script[0], { thinkingBudget: SCRIPT_THINKING_BUDGET });
  assert.ok(SCRIPT_THINKING_BUDGET > 0 && SCRIPT_THINKING_BUDGET <= 1024);
  // never both fields in one config (a 400), and every fallback is still bounded before the last resort (none)
  for (const chain of Object.values(THINKING)) {
    for (const c of chain) if (c) assert.ok(!("thinkingBudget" in c && "thinkingLevel" in c));
    assert.equal(chain.at(-1), null);
    for (const c of chain.slice(0, -1)) assert.ok(c && ("thinkingBudget" in c ? c.thinkingBudget <= 1024 : ["minimal", "low"].includes(c.thinkingLevel)));
  }
  const body = textRequestBody("p", { schema: { type: "OBJECT" }, temperature: 0.1, thinking: THINKING.utility[0] });
  assert.deepEqual(body.generationConfig, { temperature: 0.1, responseMimeType: "application/json", responseSchema: { type: "OBJECT" }, thinkingConfig: { thinkingBudget: 0 } });
  assert.equal("thinkingConfig" in textRequestBody("p", { thinking: null }).generationConfig, false);
});

test("every gemini-3.8-flash call site names its thinking cap: utility = off, the script = bounded", () => {
  const sched = read("src/lib/scheduler-server.ts");
  assert.match(sched, /geminiText\(topicPrompt\([\s\S]*?thinking: "utility"/, "topic suggester");
  assert.match(sched, /showSchema\(paced\),[\s\S]*?\{ temperature, thinking: "script", onUsage: usage\.add \}/, "Show Bible script + viral brief + QA rewrite");
  assert.match(sched, /auditPrompt\(lines, r\), AUDIT_SCHEMA, \{ temperature: 0\.1, thinking: "utility", onUsage: usage\.add \}/, "Pre-Render QA");
  assert.match(read("src/lib/publish/gemini-captions.ts"), /CAPTION_PACK_SCHEMA, \{ temperature: 0\.7, thinking: "utility", onUsage \}/, "caption pack");
  const ins = read("src/lib/insights/server.ts");
  assert.match(ins, /distillPrompt\([\s\S]*?RULE_SCHEMA, \{ temperature: 0\.3, thinking: "utility" \}/, "Director's Review distiller");
  assert.match(ins, /analystPrompt\([\s\S]*?INSIGHT_SCHEMA, \{ temperature: 0\.3, thinking: "utility" \}/, "Pattern Analyst");
  // no geminiText / geminiJson call anywhere goes without the cap: the default is "utility"
  assert.match(read("src/lib/gemini-text.ts"), /opts\.thinking \?\? "utility"/);
});

test("a thinking 400 steps down the chain (never breaks the slot) and the accepted step is remembered", async () => {
  resetThinkingMemo();
  const refuse = { status: 400, body: { error: { status: "INVALID_ARGUMENT", message: "Thinking budget 0 is not supported for this model." } } };
  const ok = { status: 200, body: { candidates: [{ content: { parts: [{ text: "{}" }] } }] } };
  const f = fakePost([refuse, ok]);
  const got = await postWithThinking("gemini-3.8-flash", "utility", (t) => textRequestBody("p", { thinking: t }), f.post, quiet);
  assert.equal(got.ok, true);
  assert.deepEqual(f.bodies.map((b) => b.generationConfig.thinkingConfig), [{ thinkingBudget: 0 }, { thinkingLevel: "minimal" }]);
  // the next call on that model starts at the accepted step: no second 400
  const g = fakePost([ok]);
  await postWithThinking("gemini-3.8-flash", "utility", (t) => textRequestBody("p", { thinking: t }), g.post, quiet);
  assert.deepEqual(g.bodies.map((b) => b.generationConfig.thinkingConfig), [{ thinkingLevel: "minimal" }]);
  // a 400 about something else (the prompt, the key) is not retried
  resetThinkingMemo();
  const h = fakePost([{ status: 400, body: { error: { message: "Invalid JSON payload" } } }]);
  const bad = await postWithThinking("gemini-3.8-flash", "script", (t) => textRequestBody("p", { thinking: t }), h.post, quiet);
  assert.equal(bad.ok, false);
  assert.equal(h.bodies.length, 1);
  assert.deepEqual(h.bodies[0].generationConfig.thinkingConfig, { thinkingBudget: 1024 });
  resetThinkingMemo();
});

// ------------------------------------------------------------------ 2. IMAGE-only prop requests
test("the prop image request is IMAGE only with minimal thinking, and inlineData still comes out cleanly", async () => {
  const body = imageRequestBody("A serum bottle");
  assert.deepEqual(body.generationConfig.responseModalities, ["IMAGE"]);
  assert.ok(!JSON.stringify(body).includes('"TEXT"'));
  assert.deepEqual(body.generationConfig.thinkingConfig, { thinkingLevel: "minimal" });
  assert.equal("thinkingConfig" in imageRequestBody("A serum bottle", [], null).generationConfig, false);
  // an image model that refuses the thinking setting gets the request again without it
  resetThinkingMemo();
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7]).toString("base64");
  const answer = { candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: png } }] } }], usageMetadata: { promptTokenCount: 300, candidatesTokenCount: 1290 } };
  const f = fakePost([{ status: 400, body: { error: { message: "thinking_level is not supported by this model" } } }, { status: 200, body: answer }]);
  const got = await postWithThinking("gemini-nano-banana-2.1", "image", (t) => imageRequestBody("A serum bottle", [], t), f.post, quiet);
  assert.ok(got.ok);
  assert.deepEqual(f.bodies.map((b) => b.generationConfig.thinkingConfig ?? null), [{ thinkingLevel: "minimal" }, null]);
  for (const b of f.bodies) assert.deepEqual(b.generationConfig.responseModalities, ["IMAGE"]);
  const img = extractImage(got.ok ? (got.json as Parameters<typeof extractImage>[0]) : {});
  assert.ok("data" in img && img.mime === "image/png" && img.data[0] === 0x89);
  resetThinkingMemo();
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
