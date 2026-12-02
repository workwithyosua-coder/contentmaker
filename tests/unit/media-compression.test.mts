// Media size: the episode MP4's H.264 settings (capped CRF, tune animation, fast start) and the cached worker takes
// as 128 kbps MP3, with every read path still taking an older .wav take. Encodes real audio and video with the
// system ffmpeg (as the GitHub workers do); no network, no AI. Run: npm run test:unit
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { MP4_ENCODING, moovFirst, withTune } from "../../video/src/encoding.ts";
import { TAKE_MIME, TAKE_MP3_KBPS, WORKER_TAKE_TAIL, asTakeExt, mp3EncodeArgs, takeExtOf, takeMimeOf } from "../../src/lib/takeFormat.ts";
import { ROOT } from "./importGraph.mts";

const read = (f: string) => fs.readFileSync(path.join(ROOT, f), "utf8");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "media-"));
const ff = (...a: string[]) => execFileSync("ffmpeg", ["-nostdin", "-hide_banner", "-loglevel", "error", "-y", ...a]);
const pcmBytes = (f: string) => execFileSync("ffmpeg", ["-nostdin", "-loglevel", "error", "-i", f, "-f", "s16le", "-ac", "1", "-ar", "48000", "-"], { maxBuffer: 1 << 26 }).length;

// ------------------------------------------------------------------ MP4
test("MP4: CRF 23 capped at 3.5 Mbps (7 MB buffer), x264 medium tuned for animation, AAC 128k", () => {
  assert.deepEqual({ ...MP4_ENCODING }, { codec: "h264", crf: 23, encodingMaxRate: "3.5M", encodingBufferSize: "7M", x264Preset: "medium", tune: "animation", audioBitrate: "128k" });
  const render = read("video/render.mts");
  for (const k of ["codec", "crf", "encodingMaxRate", "encodingBufferSize", "x264Preset", "audioBitrate"]) assert.match(render, new RegExp(`${k}: MP4_ENCODING\\.${k},`), k);
  assert.match(render, /ffmpegOverride: \(\{ args: ff \}\) => withTune\(ff\),/);
  assert.doesNotMatch(render, /crf: 23,|audioBitrate: "192k"/, "no stray old setting");
});

test("-tune animation goes into the libx264 call only, before its output; a stream copy or an existing tune is left alone", () => {
  const encode = ["-f", "image2pipe", "-i", "-", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "23", "-maxrate", "3.5M", "-bufsize", "7M", "-y", "/out/pre.mp4"];
  assert.deepEqual(withTune(encode).slice(-4), ["-tune", "animation", "-y", "/out/pre.mp4"]);
  const copy = ["-i", "/out/pre.mp4", "-i", "audio.aac", "-c:v", "copy", "-c:a", "aac", "-movflags", "faststart", "-y", "/out/final.mp4"];
  assert.deepEqual(withTune(copy), copy);
  const tuned = [...encode.slice(0, -2), "-tune", "film", "-y", "/out/pre.mp4"];
  assert.deepEqual(withTune(tuned), tuned);
  assert.deepEqual(withTune(["-c:v", "libx264", "/out/x.mp4"]).slice(-3), ["-tune", "animation", "/out/x.mp4"], "no -y: right before the output");
});

test("fast start: moov before mdat is detected, an index at the end is caught (render.mts remuxes it, no re-encode)", () => {
  const src = path.join(tmp, "src.mp4");
  ff("-f", "lavfi", "-i", "testsrc2=s=320x568:d=2:r=30", "-c:v", "libx264", "-preset", "ultrafast", "-movflags", "+faststart", src);
  const late = path.join(tmp, "late.mp4");
  ff("-i", src, "-c", "copy", late); // ffmpeg's default: moov at the end
  assert.equal(moovFirst(fs.readFileSync(src)), true);
  assert.equal(moovFirst(fs.readFileSync(late)), false);
  assert.equal(moovFirst(new Uint8Array(4)), null, "too short to tell");
  const render = read("video/render.mts");
  assert.match(render, /if \(moovFirst\(head\) !== true\) \{[\s\S]{0,200}ffmpeg\("-i", out, "-c", "copy", "-movflags", "\+faststart", moved\);/);
});

test("a 2 s clip at the new settings: H.264 High, yuv420p, the moov first, under the 3.5 Mbps cap", () => {
  const f = path.join(tmp, "capped.mp4");
  ff("-f", "lavfi", "-i", "testsrc2=s=540x960:d=2:r=30", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", MP4_ENCODING.x264Preset, "-tune", MP4_ENCODING.tune, "-crf", String(MP4_ENCODING.crf), "-maxrate", MP4_ENCODING.encodingMaxRate, "-bufsize", MP4_ENCODING.encodingBufferSize, "-movflags", "+faststart", f);
  const probe = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_name,profile,pix_fmt:format=bit_rate", "-of", "json", f]).toString());
  assert.equal(probe.streams[0].codec_name, "h264");
  assert.equal(probe.streams[0].pix_fmt, "yuv420p");
  assert.ok(Number(probe.format.bit_rate) <= 3_600_000, `${probe.format.bit_rate} bps`);
  assert.equal(moovFirst(fs.readFileSync(f)), true);
});

// ------------------------------------------------------------------ takes
test("take format: a worker asks for mp3; an older worker (no ext) still gets wav; paths and MIME types follow the file", () => {
  assert.equal(TAKE_MP3_KBPS, 128);
  assert.equal(asTakeExt("mp3"), "mp3");
  for (const v of [undefined, null, "", "wav", "ogg", "MP3"]) assert.equal(asTakeExt(v), "wav", String(v));
  assert.ok(WORKER_TAKE_TAIL.test("1733130000000.mp3"));
  assert.ok(WORKER_TAKE_TAIL.test("1733130000000.wav"), "a legacy WAV upload is still accepted");
  for (const bad of ["x.mp3", "1733.mp3.exe", "1733.ogg", "../1733.mp3"]) assert.equal(WORKER_TAKE_TAIL.test(bad), false, bad);
  assert.equal(takeExtOf("ep/sc/line-01-uco-edge-1733.mp3"), "mp3");
  assert.equal(takeMimeOf("ep/sc/line-01-uco-edge-1733.mp3"), "audio/mpeg");
  assert.equal(takeMimeOf("ep/sc/line-01-uco-rvc-1733.wav"), "audio/wav");
  assert.deepEqual(TAKE_MIME, { mp3: "audio/mpeg", wav: "audio/wav" });
});

test("a 4.5 s line: the 128 kbps MP3 is ~83% smaller than its 48 kHz WAV and decodes to exactly the same length (gapless)", () => {
  const wav = path.join(tmp, "line.wav");
  // a speech-like take: a voiced tone with syllable bursts, 48 kHz mono 16-bit (what the Edge worker leveled)
  ff("-f", "lavfi", "-i", "sine=f=180:r=48000:d=4.5", "-af", "volume='0.6*(0.5+0.5*sin(2*PI*4*t))':eval=frame", "-ac", "1", "-ar", "48000", "-c:a", "pcm_s16le", wav);
  const mp3 = path.join(tmp, "line.mp3");
  ff(...mp3EncodeArgs(wav, mp3));
  const [w, m] = [fs.statSync(wav).size, fs.statSync(mp3).size];
  assert.ok(m < w * 0.2, `${m} vs ${w} bytes`);
  assert.equal(pcmBytes(mp3), pcmBytes(wav), "the LAME header's padding is trimmed on decode: same sample count");
  const codec = execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_name,channels,bit_rate", "-of", "csv=p=0", mp3]).toString().trim();
  assert.match(codec, /^mp3,1,128000$/);
});

test("the workers encode the finished take (after the tail trim and the loudness envelope) and fall back to WAV for an older app", () => {
  const edge = read("video/edge-stage.mts");
  const env = edge.indexOf("const env = envelopeOf(wav);");
  const encode = edge.indexOf("if (ext === \"mp3\") ffmpeg(...mp3EncodeArgs(wav, file));");
  assert.ok(env > 0 && encode > env, "envelope measured on the WAV first");
  assert.match(edge, /`slots\/\$\{p\.slotId\}\/edge-upload`, \{ lineIndex: j\.lineIndex, ext: "mp3" \}/);
  assert.match(edge, /const ext = takeExtOf\(up\.path\);/);
  assert.match(edge, /"Content-Type": TAKE_MIME\[ext\]/);
  const rvc = read("video/rvc-stage.mts");
  assert.ok(rvc.indexOf("const seconds = speechEnd(j.output);") < rvc.indexOf("mp3EncodeArgs(clean, file)"), "tail gate and fades first");
  assert.match(rvc, /voices\/upload`, \{ method: "POST", body: JSON\.stringify\(\{ lineIndex: j\.lineIndex, ext: "mp3" \}\) \}/);
  // the app hands out a path with the asked extension and registers the MIME type from the stored path
  assert.match(read("src/app/api/render/[id]/voices/upload/route.ts"), /-rvc-\$\{Date\.now\(\)\}\.\$\{asTakeExt\(b\.ext\)\}`/);
  assert.match(read("src/app/api/render/[id]/voices/finish/route.ts"), /\$\{takeMimeOf\(b\.path!\)\}/);
  const srv = read("src/lib/scheduler-server.ts");
  assert.match(srv, /\$\{Date\.now\(\)\}\.\$\{asTakeExt\(ext\)\}`/);
  assert.match(srv, /\$\{b\.path\}, \$\{takeMimeOf\(b\.path\)\}, \$\{size\}/);
});

test("older .wav takes keep working everywhere a take is read: renderer, RVC, the media route, the booth's audio route", () => {
  // the renderer and RVC decode whatever the take is through ffmpeg
  assert.match(read("video/render.mts"), /ffmpeg\("-i", raw, "-af", TRIM, "-ar", "48000", "-ac", "1", trimmed\);/);
  assert.match(read("video/rvc-stage.mts"), /execFileSync\("ffmpeg", \["-nostdin", "-loglevel", "error", "-y", "-i", raw,/);
  // the stored MIME type goes out with the bytes, and the local media route knows both containers
  assert.match(read("src/app/api/render/[id]/audio/[line]/route.ts"), /"Content-Type": take\.mime_type/);
  const media = read("src/app/api/media/[...path]/route.ts");
  assert.match(media, /ext === "mp3" \? "audio\/mpeg"/);
  assert.match(media, /ext === "wav" \? "audio\/wav"/);
  // a legacy WAV and a new MP3 of the same line decode to the same samples, so a re-render times them the same
  const wav = path.join(tmp, "legacy.wav");
  ff("-f", "lavfi", "-i", "sine=f=220:r=44100:d=2", "-ac", "1", "-c:a", "pcm_s16le", wav);
  const mp3 = path.join(tmp, "legacy.mp3");
  ff(...mp3EncodeArgs(wav, mp3));
  assert.equal(pcmBytes(wav), pcmBytes(mp3));
});
