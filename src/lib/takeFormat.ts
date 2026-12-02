// The file format of a cached AI take. Pure code (no server-only imports): the app's upload routes, the GitHub workers
// (video/edge-stage.mts, video/rvc-stage.mts) and the tests share it.
//
// New worker takes (Edge TTS fallback, Own Voice RVC) are 128 kbps MP3, encoded after the tail trim and the loudness
// envelope: the 16-bit mono WAV they replace runs 706 kbps (RVC, 44.1 kHz) or 768 kbps (Edge, 48 kHz), so a take is
// ~82% smaller. Older cached takes stay .wav and keep working: everything that reads a take (the renderer, RVC, the
// booth, the preview) decodes it through ffmpeg or the browser, whatever the container.

export type TakeExt = "mp3" | "wav";

export const TAKE_MIME: Record<TakeExt, string> = { mp3: "audio/mpeg", wav: "audio/wav" };

/** The bitrate of an encoded take: speech and a little room tone at 24-48 kHz mono, no audible loss. */
export const TAKE_MP3_KBPS = 128;

/** What a worker asks to upload: "mp3" when it says so, else "wav" (a worker from before MP3 takes sends nothing). */
export const asTakeExt = (v: unknown): TakeExt => (v === "mp3" ? "mp3" : "wav");

/** The unique tail of a worker upload's object path: `<timestamp>.mp3` or `<timestamp>.wav`. */
export const WORKER_TAKE_TAIL = /^\d+\.(mp3|wav)$/;

/** The extension of an uploaded take's path (validated with WORKER_TAKE_TAIL first), "wav" for anything else. */
export const takeExtOf = (path: string): TakeExt => (/\.mp3$/i.test(path) ? "mp3" : "wav");

/** The MIME type stored on the recordings row for an uploaded take. */
export const takeMimeOf = (path: string) => TAKE_MIME[takeExtOf(path)];

/**
 * ffmpeg arguments that encode a finished take (any input ffmpeg reads) as a mono 128 kbps CBR MP3 at its own sample
 * rate. libmp3lame writes the LAME header with the encoder delay, which ffmpeg and browsers use to trim the padding,
 * so the take still starts on its first word.
 */
export const mp3EncodeArgs = (input: string, output: string) => ["-i", input, "-ac", "1", "-c:a", "libmp3lame", "-b:a", `${TAKE_MP3_KBPS}k`, output];
