// Video style registry: the one renderer (Koran Kinetik) and its themes. Read by the app (picker, preview, shot prompts)
// and by the renderer. Pure data, no React, so both Next.js and Remotion can import it.
//
// Koran Kinetik (editorial-paper-cutout) is the only Remotion composition. Diagram Taktis (tactical-vector-hud) stays
// selectable, and saved episodes keep it, as a theme of the same composition: a dark grid canvas with amber / cyan
// accents, the same layout, camera, cast framing and subtitles. Older ids ("classic", the "uco-ocu-2d-comic" 2D
// Vertical Comic, "comic") and unknown ones read as Koran Kinetik (styleById), so a legacy episode renders, never crashes.

// Koran Kinetik, from the Uco & Ocu Style Lab reference (PR #28). The headline is each beat's important message
// (kicker ≤ 2 words, headline ≤ 5 words), plus the line's English subtitle under the cast (never Indonesian). Beat timeline: video/src/beats.ts.
export const EDITORIAL_PAPER_CUTOUT_STYLE = {
  id: "editorial-paper-cutout",
  label: "Koran Kinetik",
  shortDescription: "Editorial paper cut-out: newsprint canvas, highlighter sweeps, red stamps, big cast, 5-word headlines and English subtitles.",
  aspectRatio: "9:16",
  resolution: { width: 1080, height: 1920 },
  fps: 30,
  cues: "important-message",
  palette: {
    canvas: "#F4EFE6",
    ink: "#141619",
    primary: "#D9381E",
    accent: "#FFE600",
    surface: "#FFFFFF",
    ucoBg: "#F5A623",
    ocuBg: "#3A5859",
  },
  editingGrammar: { transitionFrames: 6, transitionType: "paper-slide", pushInScale: [1.0, 1.04], messageMaxWords: 5 },
  visualRules: {
    linework: "Flat paper cut-out collage on warm newsprint (#F4EFE6) with fine halftone dots; characters as white-bordered cut-outs with a hard ink drop shadow.",
    elevation: "Hard offset ink shadows (5px 5px 0 #141619), sharp rectangular paper cards, a yellow highlighter sweep behind headlines and a tilted red stamp.",
    forbiddenEffects: "Flat paper colour only; the only soft effects are the edge vignette and 4% paper grain. No glow, no blur, no Indonesian subtitles (English movie subtitles only), no baked-in text, voices, or music in raw generated video clips.",
  },
  characters: {
    uco: {
      refAsset: "ref-uco.png",
      appearance: "Young man with messy copper-ginger hair, thick black rectangular glasses, mustard-orange sweater over a pale yellow collared shirt, cut out of paper with a white border.",
      framingAndMotion: "Paper cut-out bust that scales up and tilts -2deg when speaking; paper-slide entrance; slow 1.00 to 1.04 push-in per beat.",
    },
    ocu: {
      refAsset: "ref-ocu.png",
      appearance: "Calm young man with grey-blue skin, smooth dark swept-back quiff, thin rectangular glasses, half-lidded eyes, dark teal turtleneck under a slate-teal blazer, cut out of paper with a white border.",
      framingAndMotion: "Paper cut-out bust, upright and deadpan, tilts 1.5deg when speaking; points right toward the Follow button in the closing beat.",
    },
  },
  shotLayouts: ["paper-two-shot"],
} as const;

/** Diagram Taktis: Koran Kinetik on a dark grid, amber / cyan accents (a theme, not a separate composition). */
export const TACTICAL_VECTOR_HUD_STYLE = {
  ...EDITORIAL_PAPER_CUTOUT_STYLE,
  id: "tactical-vector-hud",
  label: "Diagram Taktis",
  shortDescription: "Koran Kinetik on a dark navy grid with amber and cyan accents: the same cast, cards, headlines and English subtitles.",
  palette: {
    canvas: "#11161D",
    ink: "#F8FAFC",
    primary: "#1D4ED8",
    accent: "#F59E0B",
    cyan: "#38BDF8",
    surface: "#1E293B",
    ucoBg: "#F5A623",
    ocuBg: "#3A5859",
  },
  visualRules: {
    linework: "Paper cut-out cast and cards (as Koran Kinetik) on a dark navy grid (#11161D) with amber and cyan accent lines.",
    elevation: "The Koran Kinetik paper cards and stamps over a dark grid; amber accents for arrows and whip streaks.",
    forbiddenEffects: "No neon bloom, no blur, no Indonesian subtitles (English movie subtitles only), no baked-in text, voices, or music in raw generated video clips.",
  },
} as const;

/** The shot layouts the Koran Kinetik canvas uses in shot prompts: one speaker, both, or an inner thought. */
export const SHOT_LAYOUTS = ["uco-solo", "ocu-solo", "two-shot", "thought"] as const;
export type ShotLayout = (typeof SHOT_LAYOUTS)[number];

type CastMember = { readonly refAsset: string; readonly appearance: string; readonly framingAndMotion: string };
export type VideoStylePreset = {
  readonly id: string;
  readonly label: string;
  readonly shortDescription: string;
  readonly aspectRatio: string;
  readonly resolution: { readonly width: number; readonly height: number };
  readonly fps: number;
  /** "important-message": on-screen text is each beat's kicker + ≤5-word headline, plus the English subtitle */
  readonly cues?: "important-message";
  readonly palette: Readonly<Record<string, string>>;
  readonly visualRules: { readonly linework: string; readonly elevation: string; readonly forbiddenEffects: string };
  readonly characters: { readonly uco: CastMember; readonly ocu: CastMember };
  readonly shotLayouts: readonly string[];
};

export const VIDEO_STYLES: readonly VideoStylePreset[] = [EDITORIAL_PAPER_CUTOUT_STYLE, TACTICAL_VECTOR_HUD_STYLE];

/** Styles whose on-screen text comes from each line's important_message cue (every style now). */
export const usesImportantMessages = (id: string | null | undefined) => styleById(id).cues === "important-message";
export type VideoStyleId = (typeof VIDEO_STYLES)[number]["id"];
export const DEFAULT_STYLE_ID = EDITORIAL_PAPER_CUTOUT_STYLE.id;

/** The one Remotion composition (video/src/Root.tsx). */
export const KORAN_COMPOSITION = "EpisodeKoran";
/** Remotion composition for each style: always Koran Kinetik (kept as a map for older callers). */
export const COMPOSITION_FOR: Record<string, string> = Object.fromEntries(VIDEO_STYLES.map((s) => [s.id, KORAN_COMPOSITION]));

/** Koran Kinetik's colour themes: the warm newsprint, or Diagram Taktis' dark grid. */
export type KoranTheme = "paper" | "taktis";
export const themeFor = (id: string | null | undefined): KoranTheme => (styleById(id).id === TACTICAL_VECTOR_HUD_STYLE.id ? "taktis" : "paper");

/** The style for a saved id: Koran Kinetik or Diagram Taktis; anything else (classic, the 2D comic, unknown) is Koran Kinetik. */
export function styleById(id: string | null | undefined): VideoStylePreset {
  return VIDEO_STYLES.find((s) => s.id === id) ?? EDITORIAL_PAPER_CUTOUT_STYLE;
}
