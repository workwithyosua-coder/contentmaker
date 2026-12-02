// H.264 settings for the 1080x1920 episode MP4 (video/render.mts). Pure code: the renderer and the tests share it.
//
// Measured on a 12-line, 52 s Koran Kinetik episode (scored against a near-lossless render of the same frames):
//   CRF 23 alone (the old setting): 4.6 Mbps video, 33.3 MB, SSIM 0.986
//   CRF 23, maxrate 3.5M, bufsize 7M, tune animation: 3.5 Mbps, SSIM 0.985 (flat cel colours and sharp outlines keep
//   their edges; the cap only bites on the paper grain and the camera moves)
// "-tune animation" raises deblocking and reference frames for flat-shaded art, so the capped stream looks better
// than the same cap without it (PSNR 41.7 vs 41.0 dB). Audio: AAC 128k (dialogue plus a music bed).

export const MP4_ENCODING = {
  codec: "h264",
  crf: 23,
  /** capped CRF: the encoder never spends more than this, even on the grain and camera moves */
  encodingMaxRate: "3.5M",
  /** two seconds of the cap */
  encodingBufferSize: "7M",
  x264Preset: "medium",
  tune: "animation",
  audioBitrate: "128k",
} as const;

/**
 * Remotion's ffmpegOverride: adds `-tune animation` to the ffmpeg call that runs libx264 (the pre-stitcher with
 * parallel encoding, or the stitcher otherwise), right before its output. A call that only copies streams is
 * untouched, and a tune already there is kept.
 */
export function withTune(args: string[], tune: string = MP4_ENCODING.tune): string[] {
  if (!args.includes("libx264") || args.includes("-tune")) return args;
  const y = args.lastIndexOf("-y");
  const at = y >= 0 ? y : args.length - 1;
  return [...args.slice(0, at), "-tune", tune, ...args.slice(at)];
}

/**
 * Whether an MP4's index (moov) comes before its media (mdat): "fast start", so YouTube, Instagram and Facebook can
 * read it while it uploads and a browser can play it before the whole file arrives. Walks the top-level boxes only.
 */
export function moovFirst(head: Uint8Array): boolean | null {
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
  let at = 0;
  while (at + 8 <= head.byteLength) {
    let size = view.getUint32(at);
    const type = String.fromCharCode(head[at + 4], head[at + 5], head[at + 6], head[at + 7]);
    if (type === "moov") return true;
    if (type === "mdat") return false;
    if (size === 1) {
      if (at + 16 > head.byteLength) return null;
      size = Number(view.getBigUint64(at + 8));
    } else if (size === 0) return null; // the box runs to the end of the file
    if (size < 8) return null;
    at += size;
  }
  return null; // neither box in the bytes given
}
