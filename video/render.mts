// Renders one Uco & Ocu episode to MP4 and uploads it to the app.
//
//   RENDER_TOKEN=... npx tsx render.mts <episodeId> [--base https://contentmaker-lime.vercel.app] [--no-upload] [--reuse] [--prep] [--no-tighten] [--style editorial-paper-cutout|tactical-vector-hud]
//
// Steps: fetch the script from the app → download each line's selected take → trim silence and even out
// loudness (ffmpeg) → measure loudness per frame for the mouth movement → render with Remotion → upload.
// Needs ffmpeg/ffprobe and a Chromium (CHROME_PATH, or Remotion downloads its own).
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { bundle } from "@remotion/bundler";
import { renderMedia, selectComposition } from "@remotion/renderer";
import { KORAN_COMPOSITION, styleById, themeFor } from "./src/styles/registry.ts";
import { MP4_ENCODING, moovFirst, withTune } from "./src/encoding.ts";
import { cpSync } from "node:fs";
import { writeAssetManifest } from "../scripts/asset-manifest.mts";
import { FPS, cueTotalFrames, type AssetUrls, type EpisodeProps, type ManifestLine } from "./src/types.ts";
import { buildBeats } from "./src/beats.ts";
import { registerLineAssets, registerRemoteAssets } from "./src/assets/index.ts";
import { parseDirection } from "./src/direction.ts";
import { LEAD_IN, PAUSES, THOUGHT_FILTER, TRIM, fades } from "./src/audioChain.ts";
import { BED_CHAIN, BGM_UNDER_DIALOGUE } from "./src/shared/bgm.ts";
import { cutAt, speechTailOf } from "./audio-tail.mts";
import { tailSummary } from "./src/voicedTail.ts";
import { renderProgress } from "../src/lib/slotProgress.ts";
import { slotReporter } from "./slot-progress.mts";

/** An HTTP error with its status (declared before the top-level code that throws and checks it). */
class HttpError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

const args = process.argv.slice(2);
const episodeId = args.find((a) => !a.startsWith("--") && args[args.indexOf(a) - 1] !== "--base");
const base = (args.includes("--base") ? args[args.indexOf("--base") + 1] : process.env.APP_URL) ?? "https://contentmaker-lime.vercel.app";
const upload = !args.includes("--no-upload");
const token = process.env.RENDER_TOKEN?.trim();
if (!episodeId || !token) {
  console.error("Usage: RENDER_TOKEN=... npx tsx render.mts <episodeId> [--base URL] [--no-upload]");
  process.exit(1);
}

const here = path.dirname(new URL(import.meta.url).pathname);
const pub = path.join(here, "public");
const work = path.join(here, "out", episodeId);
const auth = { Authorization: `Bearer ${token}` };
const log = (s: string) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${s}`);

// Progress for the episode page (JOB_ID is set when the app started this render). Overall percentage:
// audio 2–12 %, bundling 13 %, frames 15–92 %, upload 93–99 % (the workflow reports 100 % when it's done).
// Sent at most every 10 s (or on a new stage); a failed report never stops the render.
const jobId = process.env.JOB_ID?.trim();
// a scheduled slot's progress bar on the Schedule page (SLOT_ID set by the autonomous scheduler workflow)
const slotReport = slotReporter(base);
let lastSent = { at: 0, pct: -1, stage: "" };
function progress(pct: number, stage: string) {
  if (!jobId || !/^[0-9a-f-]{36}$/.test(jobId)) return;
  const p = Math.round(pct);
  const now = Date.now();
  if (stage === lastSent.stage && (p === lastSent.pct || now - lastSent.at < 10_000)) return;
  lastSent = { at: now, pct: p, stage };
  fetch(`${base}/api/render/${episodeId}/job`, {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({ jobId, status: "running", progress: p, stage }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => {});
}

/** GET from the app, returning the body bytes; retries a stalled or failed request a few times. */
async function get(url: string): Promise<Buffer> {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(`${base}${url}`, { headers: auth, signal: AbortSignal.timeout(60_000) });
      if (!res.ok) {
        const body = (await res.text()).slice(0, 400);
        const err = new Error(`GET ${url} → ${res.status} ${body || "(empty body)"}`);
        // a 4xx (not found, unauthorized) won't change on a retry
        if (res.status < 500) throw Object.assign(err, { final: true });
        throw err;
      }
      return Buffer.from(await res.arrayBuffer());
    } catch (err) {
      // 5xx / network: up to 6 tries over ~1 min (a deploy that just went live can fail its first requests)
      if (attempt >= 6 || (err as { final?: boolean }).final) throw err;
      log(`retrying ${url} (${err instanceof Error ? err.message : err})`);
      await new Promise((r) => setTimeout(r, attempt * 4000));
    }
  }
}

const manifest = JSON.parse((await get(`/api/render/${episodeId}`)).toString()) as {
  title: string;
  videoStyle?: string;
  version: number;
  lines: ManifestLine[];
  /** custom scripts: direction / pacing notes (parsed by rules, video/src/direction.ts) */
  direction?: string | null;
  custom?: boolean;
  /** uploaded custom props / SFX: name → HTTPS URL (Supabase Storage), loaded directly by Remotion */
  assetUrls?: AssetUrls;
  /** Live Studio Tunables (gaps in s, music under speech, motion multiplier); absent from older app versions */
  tunables?: { gaps: { rapid: number; standard: number; drop: number }; speechBgm: number; motionEnergy: number };
};
log(`"${manifest.title}" v${manifest.version}: ${manifest.lines.length} lines${manifest.custom ? " (custom script, no AI)" : ""}`);
// manual (custom) scripts render exactly what they say: no keyword-guessed props or cards
const direction = { ...parseDirection(manifest.direction), exact: Boolean(manifest.custom), ...(manifest.tunables ?? {}) };
if (manifest.tunables) log(`studio tunables: ${JSON.stringify(manifest.tunables)}`);
if (manifest.direction) log(`direction: ${JSON.stringify({ ...direction, notes: undefined })}`);
// Props and SFX uploaded in the app (public Supabase bucket): Remotion loads them from their HTTPS URLs, saved on the
// beats and listed by the app (nothing is written to public/).
// Studio Assets (Accounts → Studio Assets) arrive as `cast` sprite URLs and SFX (bgm-urgent); they win over repo files.
const assetUrls: AssetUrls = { props: manifest.assetUrls?.props ?? {}, sfx: { ...(manifest.assetUrls?.sfx ?? {}) }, cast: manifest.assetUrls?.cast ?? {} };
// An uploaded music bed that can't be fetched would play as silence (Remotion's <Audio onError> stays quiet): check it
// now and fall back to the repo's public/sfx file instead.
for (const name of ["bgm", "bgm-urgent"]) {
  const url = assetUrls.sfx?.[name];
  if (!url) continue;
  const why = await audioUnreachable(url);
  if (why) {
    delete assetUrls.sfx![name];
    log(`uploaded ${name} unusable (${why}): using public/sfx/${name}.mp3 if the repo has it`);
  }
}
registerRemoteAssets(assetUrls);
registerLineAssets(manifest.lines);
const uploaded = [...Object.keys(assetUrls.props ?? {}), ...Object.keys(assetUrls.sfx ?? {}), ...Object.keys(assetUrls.cast ?? {}).map((c) => `cast/${c}`)];
if (uploaded.length) log(`uploaded assets (loaded by URL): ${uploaded.join(", ")}`);

rmSync(path.join(pub, episodeId), { recursive: true, force: true });
mkdirSync(path.join(pub, episodeId), { recursive: true });
mkdirSync(work, { recursive: true });

const ffmpeg = (...a: string[]) => execFileSync("ffmpeg", ["-nostdin", "-hide_banner", "-loglevel", "error", "-y", ...a], { timeout: 120_000 });

// The music bed, prepared for this episode (BED_CHAIN: leading silence skipped, quiet sections evened out, −16 LUFS)
// so it's heard from 0:00, not only once the track's drums come in. Uploaded beds first (as bgmFile() picks them),
// else the repo's public/sfx; a bed that can't be prepared plays as it is.
const bedFrom: Record<string, string> = {};
if (direction.bgm) {
  for (const name of ["bgm", "bgm-urgent"]) {
    const remote = assetUrls.sfx?.[name];
    const repo = path.join(here, "..", "public", "sfx", `${name}.mp3`);
    if (!remote && !existsSync(repo)) continue;
    try {
      let src = repo;
      if (remote) {
        const res = await fetch(remote, { signal: AbortSignal.timeout(60_000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        src = path.join(work, `${name}.src`);
        writeFileSync(src, Buffer.from(await res.arrayBuffer()));
      }
      ffmpeg("-i", src, "-vn", "-af", BED_CHAIN, "-ar", "48000", "-c:a", "libmp3lame", "-b:a", "192k", path.join(pub, episodeId, `${name}.mp3`));
      assetUrls.sfx![name] = `${episodeId}/${name}.mp3`;
      bedFrom[name] = remote ? `${remote} (uploaded in Studio Assets)` : `public/sfx/${name}.mp3`;
    } catch (e) {
      log(`bgm ${name}: couldn't prepare it (${e instanceof Error ? e.message : e}); it plays as it is`);
    }
  }
  registerRemoteAssets(assetUrls);
}
// Trim silence at both ends (keep a short tail), even out loudness, 48 kHz mono: the chain in src/audioChain.ts
// (gentle onset with a 0.05 s pad, pauses inside a line capped at 0.18 s, 15 / 35 ms fades on every clip).
// Two passes: running loudnorm in the same chain as areverse can stall ffmpeg on some browser recordings.
const TIGHTEN = !args.includes("--no-tighten");
// Pace: legacy cloned-voice takes (source "ai" without a Gemini / Edge / RVC mark, cached from before that provider was
// removed) keep the slight speed-up they were made with, pitch kept (Uco ×1.12, Ocu ×1.05); recorded voices, Gemini TTS and
// Edge TTS play at their natural pace (energy, not speed) (--speed-up applies the same to every take, --no-speed-up to none).
const AI_SPEED: Record<string, number> = { uco: 1.12, ocu: 1.05 };
const speedFor = (speaker: string, source: string | null | undefined) =>
  args.includes("--no-speed-up") ? 1 : args.includes("--speed-up") || source === "ai" ? (AI_SPEED[speaker] ?? 1) : 1;
const LEVEL = "highpass=f=80,acompressor=threshold=-20dB:ratio=3:attack=5:release=80:makeup=2,loudnorm=I=-14:TP=-1.5:LRA=7";
// Inner thoughts: a subtle clean dip (src/audioChain.ts), with the music ducked or muted under them (BackgroundMusic).
const THOUGHT = THOUGHT_FILTER;

const lines: EpisodeProps["lines"] = [];
progress(2, "Preparing the voices");
for (const line of manifest.lines) {
  progress(2 + (10 * line.index) / Math.max(1, manifest.lines.length), "Preparing the voices");
  const n = String(line.index + 1).padStart(2, "0");
  if (!line.hasAudio) {
    // No take yet: silent, for the script's own timestamps (start–end) when it has them, else a speaking-speed
    // length for the Indonesian line (~2.6 words a second, at least 1.5 s).
    const timed = line.start_s != null && line.end_s != null && line.end_s > line.start_s ? line.end_s - line.start_s : null;
    const words = (line.text || line.subtitle).split(/\s+/).filter(Boolean).length;
    const frames = Math.round((timed ?? Math.max(1.5, words / 2.6 + 0.4)) * FPS);
    lines.push({ ...line, audio: null, frames, envelope: [] });
    log(`line ${n} (${line.speaker}): no recording, ${frames} silent frames`);
    continue;
  }
  const raw = path.join(work, `line-${n}.raw`);
  writeFileSync(raw, await get(`/api/render/${episodeId}/audio/${line.index}`));
  const rel = `${episodeId}/line-${n}.wav`;
  const wav = path.join(pub, rel);
  const trimmed = path.join(work, `line-${n}.trim.wav`);
  ffmpeg("-i", raw, "-af", TRIM, "-ar", "48000", "-ac", "1", trimmed);
  const speed = speedFor(line.speaker, (line as { audioSource?: string | null }).audioSource);
  const tighten = (TIGHTEN ? PAUSES : "") + (speed !== 1 ? `atempo=${speed},` : "");
  const leveled = path.join(work, `line-${n}.level.wav`);
  // the tail gate before the level step: a click after the last word (Gemini takes) never reaches the compressor
  // and loudnorm, which used to lift it into a loud "tsk"
  const tail = speechTailOf(trimmed);
  const end = tail.endMs / 1000;
  // the first 3 lines: what the classifier saw at the end of the take (verifiable in the run log)
  if (line.index < 3) log(`line ${n} tail: ${tailSummary(tail)}`);
  ffmpeg("-i", trimmed, "-af", cutAt(end) + tighten + (line.thought_bubble ? THOUGHT : "") + LEVEL + (line.index === 0 ? `,${LEAD_IN.slice(0, -1)}` : ""), "-ar", "48000", "-ac", "1", leveled);
  // the clean edges last, on the final length (after trimming, tightening, speed and the lead-in)
  const secs = Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", leveled]).toString().trim()) || 0;
  ffmpeg("-i", leveled, "-af", fades(secs), "-ar", "48000", "-ac", "1", wav);

  // Loudness per video frame → mouth openness 0..1
  const pcm = execFileSync("ffmpeg", ["-nostdin", "-hide_banner", "-loglevel", "error", "-i", wav, "-f", "s16le", "-ac", "1", "-ar", "48000", "-"], {
    maxBuffer: 1 << 28,
  });
  const samples = new Int16Array(pcm.buffer, pcm.byteOffset, Math.floor(pcm.byteLength / 2));
  const per = 48000 / FPS;
  const rms: number[] = [];
  for (let i = 0; i < samples.length; i += per) {
    let s = 0;
    const end = Math.min(samples.length, i + per);
    for (let j = i; j < end; j++) s += (samples[j] / 32768) ** 2;
    rms.push(Math.sqrt(s / Math.max(1, end - i)));
  }
  const sorted = [...rms].sort((a, b) => a - b);
  const loud = sorted[Math.floor(sorted.length * 0.95)] || 1;
  const floor = sorted[Math.floor(sorted.length * 0.2)] ?? 0;
  const envelope = rms.map((v) => Math.round(Math.min(1, Math.max(0, (v - floor * 1.5) / (loud - floor * 1.5 || 1))) * 100) / 100);
  lines.push({ ...line, audio: rel, frames: envelope.length, envelope });
  log(`line ${n} (${line.speaker}): ${(envelope.length / FPS).toFixed(1)} s after trimming${speed !== 1 ? ` (×${speed})` : ""}${line.thought_bubble ? " (thought)" : ""}`);
}

const props: EpisodeProps = { title: manifest.title, lines, direction, assetUrls };
const total = cueTotalFrames(lines, direction);
log(`timeline: ${(total / FPS).toFixed(1)} s including the outro`);
// Beat sheet: when each line starts and ends in the video (m:ss.ss), its shot, pose and stage, for checking timing
// and props from the run log.
const clock = (f: number) => `${Math.floor(f / FPS / 60)}:${((f / FPS) % 60).toFixed(2).padStart(5, "0")}`;
for (const b of buildBeats(props.lines, direction)) {
  const l = b.line === null ? null : props.lines[b.line];
  const stage = [b.propImage ?? (b.propTag !== "none" ? b.propTag : null), b.overlay?.kind, b.thought ? "thought" : null, b.kinetic ? `"${b.kinetic}"` : null].filter(Boolean).join(" ");
  log(`beat ${b.id.padEnd(4)} ${clock(b.startFrame)}–${clock(b.startFrame + b.durationInFrames)} ${b.speaker.padEnd(4)} ${b.cameraShot} ${b.emotion}${stage ? ` · ${stage}` : ""}${l ? ` · ${l.text.slice(0, 48)}` : ""}`);
}
writeFileSync(path.join(work, "props.json"), JSON.stringify(props));
if (args.includes("--prep")) {
  // --prep: stop after the audio and props.json (for previews: npx remotion still … --props=out/<id>/props.json)
  log(`prepared ${path.join(work, "props.json")}`);
  process.exit(0);
}

// Optional puppet sprites, SFX and props (public/cast, public/sfx, public/props at the repo root): refresh the list of what exists and
// copy them next to the episode audio so the bundle can serve them. Missing ones fall back (SVG cast, no SFX).
const assets = writeAssetManifest();
for (const dir of ["cast", "sfx", "props", "scenes"]) {
  const src = path.join(here, "..", "public", dir);
  if (existsSync(src)) cpSync(src, path.join(pub, dir), { recursive: true });
}
log(`assets: ${assets.cast.length} cast sprites, ${assets.sfx.length} sound effects, ${assets.props.length} props, ${assets.scenes.length} scene backdrops${direction.scene ? ` (this episode: ${direction.scene}${assets.scenes.some((f) => f.startsWith(`${direction.scene}.`)) ? "" : ", file missing: paper texture"})` : ""}`);
if (direction.bgm) {
  // the music bed the video will load (same order as bgmFile(): uploaded urgent, repo urgent, uploaded bed, repo bed),
  // from the manifest just written (the imported one is from the last commit)
  const urgent = Boolean(direction.urgentBgm);
  const pick = (name: string) => bedFrom[name] ? `${bedFrom[name]}, prepared (even level from 0:00)` : assetUrls.sfx?.[name] ? `${assetUrls.sfx[name]} (uploaded in Studio Assets)` : assets.sfx.includes(`${name}.mp3`) ? `public/sfx/${name}.mp3` : null;
  const bgm = (urgent ? pick("bgm-urgent") : null) ?? pick("bgm");
  log(`bgm: ${bgm ?? "NONE (add public/sfx/bgm.mp3): this episode has no music"} at ${Math.round(direction.bgmVolume * 100)}%, ${Math.round((direction.speechBgm ?? BGM_UNDER_DIALOGUE) * 100)}% under dialogue`);
}
log("bundling…");
progress(13, "Getting the animation ready");
const serveUrl = await bundle({ entryPoint: path.join(here, "src/index.ts"), publicDir: pub });
const browserExecutable = process.env.CHROME_PATH ?? (existsSync("/opt/pw-browsers") ? findChrome() : null);
// one composition (Koran Kinetik); the style picks its theme: newsprint, or Diagram Taktis' dark grid. --style <id>
// overrides the episode's setting; a legacy style (Classic, the 2D comic) renders as Koran Kinetik.
const style = styleById(args.includes("--style") ? args[args.indexOf("--style") + 1] : manifest.videoStyle);
const theme = themeFor(style.id);
const compositionId = KORAN_COMPOSITION;
log(`style: ${style.label} (${compositionId}, ${theme} theme)`);
const renderProps = { ...props, theme };
const composition = await selectComposition({ serveUrl, id: compositionId, inputProps: renderProps, browserExecutable });
const out = path.join(work, `episode-v${manifest.version}.mp4`);
log(`rendering ${composition.durationInFrames} frames at ${composition.width}x${composition.height}…`);
let last = -1;
await slotReport("rendering", 75, "Rendering video (0%)", { force: true });
// --reuse: upload the MP4 from a previous run instead of rendering again
// H.264 at CRF 23 capped at 3.5 Mbps, tuned for animation, AAC 128k (src/encoding.ts): ~3.5 Mbps instead of ~4.6,
// with the moov index first ("fast start") for the platform uploads
if (!(args.includes("--reuse") && existsSync(out))) await renderMedia({
  composition,
  serveUrl,
  codec: MP4_ENCODING.codec,
  crf: MP4_ENCODING.crf,
  encodingMaxRate: MP4_ENCODING.encodingMaxRate,
  encodingBufferSize: MP4_ENCODING.encodingBufferSize,
  x264Preset: MP4_ENCODING.x264Preset,
  ffmpegOverride: ({ args: ff }) => withTune(ff),
  audioBitrate: MP4_ENCODING.audioBitrate,
  outputLocation: out,
  inputProps: renderProps,
  browserExecutable,
  concurrency: Number(process.env.CONCURRENCY) || null,
  onProgress: ({ progress: done }) => {
    const pct = Math.floor(done * 10) * 10;
    if (pct !== last) {
      log(`  ${pct}%`);
      last = pct;
    }
    progress(15 + done * 77, "Rendering frames");
    // a scheduled slot's card: Remotion's real progress mapped into 75-95 % (throttled: 4 s or 5 points)
    const r = renderProgress(done);
    void slotReport("rendering", r.percent, r.detail);
  },
});
// fast start: Remotion writes it; checked here anyway (a file with the index at the end is remuxed, no re-encode)
const head = readFileSync(out).subarray(0, 1 << 20);
if (moovFirst(head) !== true) {
  const moved = `${out}.faststart.mp4`;
  ffmpeg("-i", out, "-c", "copy", "-movflags", "+faststart", moved);
  renameSync(moved, out);
  log("fast start: moved the MP4 index to the front");
}
const size = statSync(out).size;
const durationMs = Math.round((composition.durationInFrames / FPS) * 1000);
log(`done: ${out} (${(size / 1e6).toFixed(1)} MB, ${(durationMs / 1000).toFixed(1)} s)`);

if (upload) {
  await slotReport("uploading", 95, "Uploading MP4 & queueing posts...", { force: true });
  const bytes = readFileSync(out);
  // ask the app how: straight to R2 (multipart, presigned part URLs) or, without R2, through the app in 4 MB parts
  // (Vercel caps request bodies at 4.5 MB; ≤ 49 MB). An older app without /video/start answers 404: the app path.
  let plan: { mode: "r2"; path: string; uploadId: string; partBytes: number; urls: string[] } | { mode: "app"; reason?: string };
  try {
    plan = JSON.parse(await post(`/api/render/${episodeId}/video/start`, JSON.stringify({ size: bytes.length }), "application/json"));
  } catch (err) {
    if (!(err instanceof HttpError && err.status === 404)) throw err;
    plan = { mode: "app", reason: "the app has no /video/start yet" };
  }
  if (plan.mode === "r2") {
    log(`uploading straight to R2 (${plan.urls.length} part${plan.urls.length === 1 ? "" : "s"} of ${(plan.partBytes / 1048576).toFixed(0)} MB)…`);
    const etags: string[] = [];
    for (const [n, url] of plan.urls.entries()) {
      progress(93 + (6 * n) / plan.urls.length, "Uploading the video");
      etags.push(await putPart(url, bytes.subarray(n * plan.partBytes, (n + 1) * plan.partBytes), n + 1));
      log(`  part ${n + 1}/${plan.urls.length}`);
    }
    const done = await post(`/api/render/${episodeId}/video/complete`, JSON.stringify({ mode: "r2", path: plan.path, uploadId: plan.uploadId, etags, size: bytes.length, durationMs }), "application/json");
    log(`uploaded: ${done}`);
  } else {
    log(`uploading to the app${plan.reason ? ` (${plan.reason})` : ""}…`);
    const id = crypto.randomUUID();
    const PART = 4 * 1024 * 1024;
    const parts = Math.ceil(bytes.length / PART);
    for (let n = 0; n < parts; n++) {
      progress(93 + (6 * n) / parts, "Uploading the video");
      await post(`/api/render/${episodeId}/video/part?upload=${id}&n=${n}`, bytes.subarray(n * PART, (n + 1) * PART), "application/octet-stream");
      log(`  part ${n + 1}/${parts}`);
    }
    const done = await post(`/api/render/${episodeId}/video/complete`, JSON.stringify({ upload: id, parts, durationMs }), "application/json");
    log(`uploaded: ${done}`);
  }
}

/** Worth another try: no answer at all, a timeout, a 5xx, 408 or 429. A 4xx (a refused upload, a bad request) is final. */
const retryable = (err: unknown) => !(err instanceof HttpError) || err.status >= 500 || err.status === 408 || err.status === 429;

async function post(url: string, body: Buffer | string, type: string) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(`${base}${url}`, { method: "POST", headers: { ...auth, "Content-Type": type }, body: typeof body === "string" ? body : new Uint8Array(body), signal: AbortSignal.timeout(120_000) });
      if (!res.ok) throw new HttpError(`POST ${url} → ${res.status} ${(await res.text()).slice(0, 300)}`, res.status);
      return res.text();
    } catch (err) {
      if (attempt >= 4 || !retryable(err)) throw err;
      log(`retrying ${url} (${err instanceof Error ? err.message : err})`);
      await new Promise((r) => setTimeout(r, attempt * 2000));
    }
  }
}

/** PUTs one part of an R2 multipart upload to its presigned URL; returns the part's ETag (retried like post()). */
async function putPart(url: string, body: Buffer, n: number): Promise<string> {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { method: "PUT", body: new Uint8Array(body), signal: AbortSignal.timeout(300_000) });
      if (!res.ok) throw new HttpError(`PUT part ${n} → ${res.status} ${(await res.text()).slice(0, 300)}`, res.status);
      const etag = res.headers.get("etag");
      if (!etag) throw new Error(`PUT part ${n}: R2 sent no ETag (check the bucket's CORS "ExposeHeaders: ETag" if this runs in a browser)`);
      return etag;
    } catch (err) {
      if (attempt >= 4 || !retryable(err)) throw err;
      log(`retrying part ${n} (${err instanceof Error ? err.message : err})`);
      await new Promise((r) => setTimeout(r, attempt * 3000));
    }
  }
}

/** Why an uploaded audio URL can't be used (HTTP error, not audio, unreachable), or null when it's fine. */
async function audioUnreachable(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, { headers: { Range: "bytes=0-1023" }, signal: AbortSignal.timeout(20_000) });
    await res.body?.cancel();
    if (!res.ok) return `HTTP ${res.status}`;
    const type = res.headers.get("content-type") ?? "";
    return /^audio\/|octet-stream/.test(type) ? null : `content-type ${type || "missing"}`;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

function findChrome() {
  const dir = "/opt/pw-browsers";
  for (const d of execFileSync("ls", [dir]).toString().split("\n")) {
    const p = path.join(dir, d, "chrome-headless-shell-linux64", "chrome-headless-shell");
    if (d.startsWith("chromium_headless_shell") && existsSync(p)) return p;
  }
  return null;
}
