// The shapes of a saved episode script (scripts.lines) and of an older AI concept outline (concepts.outline). Pure
// types: written by the Manual / Exact Import parser and the Gemini scheduler, read by the booth, the renderer and the
// episode page.
import type { BEATS, EXPRESSIONS } from "./script-parse";

/** An episode idea's outline (concepts.outline): kept for episodes made before the AI ideas flow was retired. */
export type ConceptOutline = {
  topic: string;
  hook_speaker: "uco" | "ocu";
  uco_take: string;
  ocu_take: string;
  enlightening_fact: string;
  needs_fact_check: boolean;
};

/** The on-screen cue of a line in Koran Kinetik: a kicker, a headline, an optional red stamp. */
export type ImportantMessage = { kicker: string; headline: string; stamp: string | null };

export type ScriptLine = {
  beat: (typeof BEATS)[number];
  speaker: "uco" | "ocu";
  /** the spoken Indonesian line */
  text: string;
  /** the English subtitle */
  subtitle: string;
  expression: (typeof EXPRESSIONS)[number];
  thought_bubble: boolean;
  visual: string;
  on_screen_text: string | null;
  delivery: string | null;
  important_message: ImportantMessage;
  camera_shot: string;
  emotion: string;
  prop_tag: string;
};

export type Script = {
  title: string;
  target_duration_s: number;
  lines: ScriptLine[];
  sources: { claim: string; url: string }[];
};
