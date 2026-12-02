// Cleanup PR A guards: Anthropic and ElevenLabs are gone, Koran Kinetik is the one renderer (Diagram Taktis is its
// colour theme), the Prop Bank UI and keyword recycling are gone, legacy rows are coerced on read, the workflows set up
// RVC only for Own Voice, and the Affiliate UI sits behind its flag. Pure code: no database, no network, no AI.
// Run: npm run test:unit
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { affiliateEnabled } from "../../src/lib/flags.ts";
import { dispatchPayload, voiceStage } from "../../src/lib/renderWorker.ts";
import * as scheduler from "../../src/lib/scheduler.ts";
import { asScheduleStyle } from "../../src/lib/scheduler.ts";
import { asProvider } from "../../src/lib/voice/acting.ts";
import {
  COMPOSITION_FOR,
  DEFAULT_STYLE_ID,
  KORAN_COMPOSITION,
  TACTICAL_VECTOR_HUD_STYLE,
  VIDEO_STYLES,
  styleById,
  themeFor,
} from "../../video/src/styles/registry.ts";
import { ROOT, pathTo } from "./importGraph.mts";

const read = (f: string) => fs.readFileSync(path.join(ROOT, f), "utf8");
const exists = (f: string) => fs.existsSync(path.join(ROOT, f));

/** Every source file under these folders (no node_modules, no build output). */
function sources(dirs: string[]): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
      const rel = path.join(d, e.name);
      if (e.isDirectory()) {
        if (!["node_modules", "out", ".remotion", "public"].includes(e.name)) walk(rel);
      } else if (/\.(ts|tsx|mts|cjs|yml|py)$/.test(e.name)) out.push(rel);
    }
  };
  dirs.forEach(walk);
  return out;
}

// ------------------------------------------------------------------ 1. Anthropic
test("Anthropic is gone: no SDK, no client, no key lookup, no Claude routes or credit-error card", () => {
  const pkg = JSON.parse(read("package.json")) as { dependencies: Record<string, string>; devDependencies: Record<string, string> };
  assert.equal(Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).some((d) => d.startsWith("@anthropic-ai/")), false);
  assert.equal(exists("node_modules/@anthropic-ai/sdk"), false, "uninstalled, not just unlisted");
  for (const gone of [
    "src/lib/agents",
    "src/app/actions.ts",
    "src/components/run-analyst.tsx",
    "src/app/api/cron/selftest/route.ts",
    "src/app/api/episodes/[id]/import-script/route.ts",
  ])
    assert.equal(exists(gone), false, gone);
  const hits = sources(["src", "video", ".github", "scripts", "worker"]).filter((f) =>
    /@anthropic-ai|ANTHROPIC_API_KEY|api\.anthropic\.com|claude-(opus|sonnet|haiku)|aiCreditError|credit balance/i.test(read(f)),
  );
  assert.deepEqual(hits, []);
  // the AI that stays is Gemini: scripts and captions on gemini-3.8-flash
  assert.match(read("src/lib/gemini-text.ts"), /gemini-3\.8-flash/);
  assert.equal(pathTo("src/app/create/actions.ts", [/@anthropic-ai\//, /src\/lib\/agents\//]), null);
});

test("Manual / Exact Import and Approve without AI stay AI-free", () => {
  const AI = [/@anthropic-ai\//, /src\/lib\/gemini-(text|core)\.ts$/, /src\/lib\/publish\/gemini-captions\.ts$/];
  for (const entry of ["src/app/create/studio-actions.ts", "src/app/create/publish-actions.ts", "src/lib/manualScriptParser.ts", "src/components/manual-import.tsx"])
    assert.equal(pathTo(entry, AI), null, `${entry} reaches AI via ${pathTo(entry, AI)?.join(" → ")}`);
  const page = read("src/app/create/[id]/page.tsx");
  assert.match(page, /label="Approve without AI \(write captions myself\)"/);
  assert.match(page, /label="Approve script & write captions with Gemini"/);
});

// ------------------------------------------------------------------ 2. ElevenLabs
test("ElevenLabs is gone: no API calls, no key, no voice-energy presets, no dropdown option", () => {
  for (const gone of ["src/lib/voice/elevenlabs.ts", "src/lib/voice/profiles.ts", "src/lib/voice/direction.ts", "src/components/voices-card.tsx", "src/components/voice-ui.tsx"])
    assert.equal(exists(gone), false, gone);
  const hits = sources(["src", "video", ".github", "scripts", "worker"]).filter((f) => /ELEVENLABS_API_KEY|api\.elevenlabs\.io|eleven_v3|cloneVoiceAction|setVoiceIdAction/.test(read(f)));
  assert.deepEqual(hits, []);
  assert.doesNotMatch(read("src/components/voice-provider.tsx"), /elevenlabs|ElevenLabs/);
  assert.doesNotMatch(read(".env.example"), /ELEVENLABS|ANTHROPIC/);
});

test("legacy coercion on read: elevenlabs → gemini_tts, classic and 2D comic → Koran Kinetik", () => {
  assert.equal(asProvider("elevenlabs"), "gemini_tts");
  assert.equal(asProvider("gemini_tts_rvc"), "gemini_tts_rvc");
  for (const id of ["classic", "uco-ocu-2d-comic", "lipstick", "", null, undefined, "nope"]) {
    assert.equal(styleById(id).id, DEFAULT_STYLE_ID, String(id));
    assert.equal(themeFor(id), "paper", String(id));
    assert.equal(asScheduleStyle(id), "editorial-paper-cutout", String(id));
  }
  // Diagram Taktis stays selectable and backward-compatible: the same id, now a theme of Koran Kinetik
  assert.equal(styleById("tactical-vector-hud").id, "tactical-vector-hud");
  assert.equal(themeFor("tactical-vector-hud"), "taktis");
  assert.equal(asScheduleStyle("tactical-vector-hud"), "tactical-vector-hud");
});

// ------------------------------------------------------------------ 3. one renderer
test("one Remotion renderer: Koran Kinetik; Diagram Taktis is a dark palette on it, never its own tree", () => {
  assert.equal(DEFAULT_STYLE_ID, "editorial-paper-cutout");
  assert.deepEqual(VIDEO_STYLES.map((s) => s.id), ["editorial-paper-cutout", "tactical-vector-hud"]);
  assert.deepEqual(new Set(Object.values(COMPOSITION_FOR)), new Set([KORAN_COMPOSITION]));
  const root = read("video/src/Root.tsx");
  assert.equal([...root.matchAll(/<Composition\b/g)].length, 1, "a single composition");
  assert.match(root, /id=\{KORAN_COMPOSITION\}\s+component=\{KoranKinetik\}/);
  for (const gone of ["video/src/comic", "video/src/taktis", "video/src/lipstick", "video/src/Episode.tsx", "video/src/Character.tsx", "video/src/Props.tsx"])
    assert.equal(exists(gone), false, gone);
  // the theme changes colours only: one layout / camera / subtitle tree
  const kk = read("video/src/koran/KoranKinetik.tsx");
  assert.match(kk, /const THEMES: Record<KoranTheme, Theme> = \{\s*paper: \{[\s\S]*taktis: \{/);
  assert.equal([...kk.matchAll(/<DirectorStage\b/g)].length, 1);
  assert.equal([...kk.matchAll(/<BeatSubtitle\b/g)].length, 1);
  assert.equal(TACTICAL_VECTOR_HUD_STYLE.palette.canvas, "#11161D", "the dark canvas");
  const shared = ["video/src/shared/Director.tsx", "video/src/shared/VisualStage.tsx", "video/src/shared/PropStage.tsx", "video/src/cast/CastSvg.tsx"].map(read).join("\n");
  assert.doesNotMatch(shared, /\bhud\b|HudViewport|CastVariant|PropSkin/, "no duplicate HUD branches left");
  // the renderer and the in-app preview pass the theme through
  assert.match(read("video/render.mts"), /const renderProps = \{ \.\.\.props, theme \}/);
  assert.match(read("src/components/episode-preview.tsx"), /theme/);
  // the comic fonts went with it
  const vpkg = read("video/package.json");
  assert.doesNotMatch(vpkg, /@fontsource\/(bangers|luckiest-guy|nunito)/);
});

// ------------------------------------------------------------------ 4. Prop Bank
test("no Prop Bank UI or keyword recycling: per-episode fresh props are the only prop path", () => {
  for (const name of ["parseKeywords", "usableProps", "propMenu"]) assert.equal(name in scheduler, false, name);
  assert.equal(scheduler.resolveProp("bubur-kerupuk", []), "none", "a repo / bank prop is never recycled");
  assert.equal(scheduler.resolveProp("kopi-sachet-a1b2c3", ["kopi-sachet-a1b2c3"]), "kopi-sachet-a1b2c3");
  assert.doesNotMatch(read("src/app/schedule/page.tsx"), /Prop Bank|PropBankList/);
  assert.doesNotMatch(read("src/components/scheduler.tsx"), /PropBankList|PropView|savePropAction/);
  assert.doesNotMatch(read("src/app/schedule/actions.ts"), /savePropAction/);
  const server = read("src/lib/scheduler-server.ts");
  assert.doesNotMatch(server, /propBank\(|savePropTags|repoKeywords|FROM prop_bank/);
  assert.doesNotMatch(read("src/lib/showBible.ts"), /bankProps/);
  // the props come from the episode's Gemini image model (gemini-nano-banana-2.1), cut out per episode
  assert.match(read("src/lib/gemini-text.ts"), /gemini-nano-banana-2\.1/);
  // the table stays: no migration drops it, Studio Assets is untouched
  const migrations = fs.readdirSync(path.join(ROOT, "db/migrations")).map((f) => read(`db/migrations/${f}`)).join("\n");
  assert.doesNotMatch(migrations, /DROP\s+TABLE[^;]*prop_bank/i);
  assert.ok(exists("src/components/studio-assets.tsx"));
});

// ------------------------------------------------------------------ 5. RVC gating
/** The steps of a workflow: each `- name:` / `- uses:` block at the steps indent. */
function steps(file: string): string[] {
  const text = read(file);
  return text.split(/\n(?= {6}- )/).filter((b) => /^ {6}- /.test(b));
}
const RVC_STEP = /\.venv-rvc|rvc-stage\.mts|rvc_python|worker\/rvc\//;

test("RVC runs only for Own Voice: gemini_tts skips the Python setup, the RVC virtualenv and checkpoint downloads", () => {
  // the stage comes from voice_provider
  assert.equal(voiceStage("gemini_tts", 9), "none");
  assert.equal(voiceStage("elevenlabs", 9), "none", "a legacy row is Gemini TTS");
  assert.equal(voiceStage(null, 9), "none");
  assert.equal(voiceStage("gemini_tts_rvc", 0), "none", "nothing left to convert");
  assert.equal(voiceStage("gemini_tts_rvc", 2), "rvc");
  const id = "00000000-0000-4000-8000-000000000000";
  assert.equal(dispatchPayload({ projectId: id, jobId: id, voice: voiceStage("gemini_tts", 3) }).inputs.voice, "none");
  assert.match(read("src/lib/render-jobs.ts"), /voice: voice\.stage \}/);
  assert.match(read("src/lib/render-jobs.ts"), /stage: voiceStage\(provider, plan\.convert\.length\)/);
  assert.match(read("src/lib/scheduler-server.ts"), /voice: plan\.stage,\s*voiceProvider: plan\.provider,/);
  assert.match(read("video/scheduler-step.mts"), /output\("voice_provider", provider\);/);

  // render worker: the dispatch's `voice` input gates Python and every RVC step
  const worker = steps(".github/workflows/render-worker.yml");
  const rvcWorker = worker.filter((b) => RVC_STEP.test(b) || /actions\/setup-python/.test(b));
  assert.equal(rvcWorker.length, 4, "setup-python, the cache, the install and the conversion");
  for (const b of rvcWorker) assert.match(b, /\n {8}if: env\.VOICE == 'rvc'/, b.split("\n")[0]);

  // scheduler: the prepare step's voice_provider and voice outputs gate every RVC step
  const sched = steps(".github/workflows/autonomous-scheduler.yml");
  const rvcSched = sched.filter((b) => RVC_STEP.test(b));
  assert.equal(rvcSched.length, 3, "the cache, the install and the conversion");
  for (const b of rvcSched) assert.match(b, /\n {8}if: steps\.prep\.outputs\.voice_provider == 'gemini_tts_rvc' && steps\.prep\.outputs\.voice == 'rvc'/, b.split("\n")[0]);
  // the checkpoint download is inside the gated install step only
  const downloads = sched.concat(worker).filter((b) => /download_rvc_models/.test(b));
  assert.equal(downloads.length, 2);
  for (const b of downloads) assert.match(b, /name: Install RVC/);
  // the scheduler's own Python (Edge TTS fallback, Pillow prop cut-out) is needed by every slot
  assert.ok(sched.some((b) => /actions\/setup-python/.test(b) && !/\n {8}if:/.test(b)));
});

// ------------------------------------------------------------------ 5. Affiliate flag
function withEnv(env: Record<string, string | undefined>, fn: () => void) {
  const keys = ["NEXT_PUBLIC_ENABLE_AFFILIATE", "ENABLE_AFFILIATE"];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  try {
    for (const k of keys) delete process.env[k];
    for (const [k, v] of Object.entries(env)) if (v !== undefined) process.env[k] = v;
    fn();
  } finally {
    for (const k of keys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
}

test("the Affiliate flag: off by default; NEXT_PUBLIC_ENABLE_AFFILIATE or ENABLE_AFFILIATE turns it on", () => {
  withEnv({}, () => assert.equal(affiliateEnabled(), false));
  for (const v of ["true", "1", "on", "yes", "TRUE", " true "]) {
    withEnv({ ENABLE_AFFILIATE: v }, () => assert.equal(affiliateEnabled(), true, `ENABLE_AFFILIATE=${v}`));
    withEnv({ NEXT_PUBLIC_ENABLE_AFFILIATE: v }, () => assert.equal(affiliateEnabled(), true, `NEXT_PUBLIC_ENABLE_AFFILIATE=${v}`));
  }
  for (const v of ["false", "0", "off", "", "maybe"]) withEnv({ ENABLE_AFFILIATE: v, NEXT_PUBLIC_ENABLE_AFFILIATE: v }, () => assert.equal(affiliateEnabled(), false, v));
});

test("flag off hides the Product Bank, Affiliate Debate in the slot and Create selectors, and Affiliate Conversions", () => {
  const schedule = read("src/app/schedule/page.tsx");
  assert.match(schedule, /const affiliate = affiliateEnabled\(\);/);
  assert.match(schedule, /\{affiliate && \(\s*<Card title="Affiliate Product Bank"/);
  assert.match(schedule, /<RuleEditor[^>]*affiliate=\{affiliate\}/);
  assert.match(schedule, /setSlotProduct=\{affiliate \? setSlotProductAction : undefined\}/);
  assert.match(schedule, /format: !affiliate && q\.format === "affiliate" && q\.status === "queued" \? "comedy_debate" : q\.format,/);
  const editor = read("src/components/scheduler.tsx");
  assert.match(editor, /const formats = affiliate \? FORMAT_IDS : FORMAT_IDS\.filter\(\(f\) => f !== "affiliate"\);/);
  assert.match(editor, /\{formats\.map\(\(f\) => \(/, "the slot format selector lists the filtered formats");
  // read at request time (a gate after connection()), never in the prerendered shell where it would be the build's value
  assert.match(read("src/app/create/page.tsx"), /<Suspense fallback=\{null\}>\s*<AffiliateGate>\s*<Card title="Affiliate Debate">/);
  assert.match(read("src/app/insights/page.tsx"), /<Suspense fallback=\{null\}>\s*<AffiliateGate>\s*<Section id="affiliate" title="Affiliate Conversions">/);
  assert.match(read("src/components/affiliate-gate.tsx"), /await connection\(\);\s*return affiliateEnabled\(\) \? children : null;/);
  assert.match(read("src/app/schedule/page.tsx"), /await connection\(\);[\s\S]*const affiliate = affiliateEnabled\(\);/, "Schedule reads it after connection()");
  // the scheduler never makes, nor runs, an Affiliate Debate with the flag off
  const server = read("src/lib/scheduler-server.ts");
  assert.match(server, /plan\.some\(\(p\) => p\.format === "affiliate"\) && affiliateEnabled\(\)/);
  assert.match(server, /if \(format === "affiliate" && !affiliateEnabled\(\)\) \{\s*[\s\S]{0,300}format = "comedy_debate";/);
  assert.match(read("src/app/schedule/affiliate-actions.ts"), /if \(!affiliateEnabled\(\)\) throw new Error/);
  // kept regardless: migration 022's tables, the API routes and the episode's Affiliate Hand-Off
  assert.ok(exists("db/migrations/022_affiliate_engine.sql") || fs.readdirSync(path.join(ROOT, "db/migrations")).some((f) => f.startsWith("022")));
  assert.doesNotMatch(read("src/app/api/insights/affiliate-conversions/route.ts"), /affiliateEnabled/);
  const episode = read("src/app/create/[id]/page.tsx");
  assert.match(episode, /<AffiliateHandOff projectId=\{project\.id\} \/>/);
  assert.doesNotMatch(episode, /affiliateEnabled/);
});
