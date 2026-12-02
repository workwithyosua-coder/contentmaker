import { styleById, type ShotLayout, type VideoStylePreset } from "../../video/src/styles/registry";

// Shot-by-shot prompts for an image-to-video model (Gemini / Veo), built from the script and the selected style preset.
// Each prompt stands alone (video models don't remember the previous clip), describes picture only and asks for a
// silent clip: voices, captions, banners and SFX are added by the app afterwards.

export type PromptLine = {
  index: number;
  speaker: "uco" | "ocu";
  beat: string;
  expression: string;
  subtitle: string;
  visual?: string | null;
  thought_bubble?: boolean;
};

export type ShotPrompt = { index: number; layout: ShotLayout; refAsset: string; seconds: number; prompt: string };

const MOOD: Record<string, string> = {
  angry: "visibly angry, brows down, jaw tight",
  furious: "furious, red face, fists up",
  excited: "excited, eyes wide, leaning in",
  shocked: "shocked, mouth open, eyes huge",
  smug: "smug half-smile",
  thinking: "thinking, hand on chin",
  deadpan: "deadpan, half-lidded eyes, no smile",
  calm: "calm and relaxed",
  worried: "worried, brows raised",
  neutral: "neutral",
};

// Koran Kinetik (and its Diagram Taktis theme) keeps both characters on one canvas; the clip only needs the cast acting
// on that canvas, the app adds the cards, headlines and diagrams.
const LAYOUT_TEXT: Record<ShotLayout, (s: VideoStylePreset, who: "uco" | "ocu") => string> = {
  "uco-solo": (s) => `Uco centred on the flat ${s.palette.canvas} canvas, Ocu out of frame.`,
  "ocu-solo": (s) => `Ocu centred on the flat ${s.palette.canvas} canvas, Uco out of frame.`,
  "two-shot": (s, who) => `Uco on the left and Ocu on the right of the flat ${s.palette.canvas} canvas; ${who === "uco" ? "Uco" : "Ocu"} is speaking, the other listens.`,
  thought: (s, who) => `Uco and Ocu side by side on the flat ${s.palette.canvas} canvas, ${who === "uco" ? "Uco" : "Ocu"} lost in thought, lips closed.`,
};

/** Which layout a line's shot uses: an inner thought, both on screen (the button, a split, a concession), or a solo. */
export function layoutFor(l: Pick<PromptLine, "speaker" | "beat" | "visual" | "thought_bubble">, i: number): ShotLayout {
  const visual = l.visual ?? "";
  if (l.thought_bubble) return "thought";
  if (l.beat === "button" || l.beat === "concession" || (l.beat === "counter" && i > 0) || /two.?shot|both|together|split/i.test(visual)) return "two-shot";
  return l.speaker === "uco" ? "uco-solo" : "ocu-solo";
}

export function shotPrompts(lines: PromptLine[], styleId: string): ShotPrompt[] {
  const s = styleById(styleId);
  return lines.map((l, i) => {
    const layout = layoutFor(l, i);
    const both = layout === "two-shot" || layout === "thought";
    const who = s.characters[l.speaker];
    const words = l.subtitle.split(/\s+/).filter(Boolean).length;
    const seconds = Math.min(8, Math.max(4, Math.round(words / 2.6) + 1));
    const prompt = [
      `${s.aspectRatio} vertical video, ${s.resolution.width}x${s.resolution.height}, ${seconds} seconds, ${s.fps} fps.`,
      `Style: ${s.visualRules.linework} ${s.visualRules.elevation}`,
      LAYOUT_TEXT[layout](s, l.speaker),
      both
        ? `Uco: ${s.characters.uco.appearance} Ocu: ${s.characters.ocu.appearance}`
        : `${l.speaker === "uco" ? "Uco" : "Ocu"}: ${who.appearance}`,
      layout === "thought" ? "" : `Camera and motion: ${who.framingAndMotion}`,
      `Acting: ${l.speaker === "uco" ? "Uco" : "Ocu"} is ${MOOD[l.expression] ?? l.expression}${layout === "thought" ? ", lips closed" : ", mouth moving as if talking"}.${l.visual ? ` Action: ${l.visual}.` : ""}`,
      `Match the characters exactly to the attached reference image (${both ? "ref-both.png" : who.refAsset}).`,
      `${s.visualRules.forbiddenEffects} No voices, no music, no text, no letters, no logos, no subtitles.`,
    ]
      .filter(Boolean)
      .join("\n");
    return { index: l.index, layout, refAsset: both ? "ref-both.png" : who.refAsset, seconds, prompt };
  });
}
