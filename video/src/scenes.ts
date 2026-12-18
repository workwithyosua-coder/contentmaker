// The 8 illustrated scene backdrops behind Koran Kinetik beats (public/scenes/<slug>.jpg, .webp or .png), shared by
// the app (the script schema, the pillar fallback) and the renderer (which file to draw). Pure.

export const SCENES = ["warkop", "kantor", "minimarket", "klinik", "jalanan", "kos_ruang_tamu", "meja_keuangan", "redaksi_koran"] as const;
export type SceneId = (typeof SCENES)[number];

export const SCENE_LABEL: Record<SceneId, string> = {
  warkop: "warung kopi / tempat nongkrong",
  kantor: "kantor / ruang kerja",
  minimarket: "minimarket / kasir",
  klinik: "klinik / ruang periksa",
  jalanan: "jalanan kota",
  kos_ruang_tamu: "kamar kos / ruang tamu",
  meja_keuangan: "meja keuangan (tagihan, kalkulator)",
  redaksi_koran: "ruang redaksi koran",
};

/** A known scene slug ("Kos Ruang Tamu", "kos-ruang-tamu" → "kos_ruang_tamu"), or null. */
export function asScene(raw: unknown): SceneId | null {
  const s = String(raw ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  return (SCENES as readonly string[]).includes(s) ? (s as SceneId) : null;
}

/** The image extensions a scene may be committed as, in the order they're preferred. */
export const SCENE_EXTENSIONS = ["jpg", "jpeg", "webp", "png"] as const;

/** The scene's file in the asset manifest's list ("scenes/warkop.jpg"), else null (the paper texture stays). */
export function sceneFileIn(available: readonly string[], scene: SceneId | null | undefined): string | null {
  if (!scene) return null;
  for (const ext of SCENE_EXTENSIONS) if (available.includes(`${scene}.${ext}`)) return `scenes/${scene}.${ext}`;
  return null;
}

/** The backdrop's framing: 1.06 at the cut (the illustrations' thin comic border sits off-frame), drifting to 1.10. */
export const SCENE_SCALE: [number, number] = [1.06, 1.1];
/** Depth of field: a soft blur and a warm paper scrim, so the cast, props, callouts and subtitles stay crisp. */
export const SCENE_BLUR_PX = 2.5;
export const SCENE_SCRIM = { color: "rgba(244, 236, 220, 1)", opacity: 0.34 } as const;

/** The backdrop's scale `frame` frames into a beat of `duration` frames (a linear Ken Burns drift). */
export function sceneScaleAt(frame: number, duration: number): number {
  const t = duration > 1 ? Math.min(1, Math.max(0, frame / (duration - 1))) : 0;
  return SCENE_SCALE[0] + (SCENE_SCALE[1] - SCENE_SCALE[0]) * t;
}

/** Beats that keep their own high-contrast treatment over the plain paper: takeover stat cards and the outro CTA. */
export function sceneShows(b: { layout: string; thought: boolean; cameraShot: string }): boolean {
  return !(b.layout === "takeover" && !b.thought) && b.cameraShot !== "cta-stinger";
}
