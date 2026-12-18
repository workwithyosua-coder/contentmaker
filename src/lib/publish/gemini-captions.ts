import "server-only";
import { db } from "../db";
import { geminiJson } from "../gemini-text";
import type { GeminiUsage } from "../gemini-core";
import { hookLine } from "./manualCaptions";
import { saveCaptions } from "./approval";
import type { PlatformCaptions } from "./captions";
import { topicConcepts } from "../concepts";
import { CAPTION_PACK_SCHEMA, captionPackPrompt, mergeCaptionPack, viralPack, type PackInput } from "./viralCaptions";

// AI captions with gemini-3.8-flash: the 4-platform viral caption pack (viralCaptions.ts). Gemini writes it, every
// field is checked against its platform rule, and a field that breaks one (or the whole pack, when Gemini fails) comes
// from the rule-based pack, so this never leaves an episode without captions. Used by the scheduler and by the
// episode page's "Write captions with Gemini".

/** The caption pack for a script, and one run-log line saying where each part came from. */
export async function writeCaptionPack(input: PackInput, lines: { speaker: string; text: string }[], onUsage?: (u: GeminiUsage) => void): Promise<{ captions: PlatformCaptions; log: string }> {
  try {
    // a structured utility call: the lowest thinking setting (gemini-core.ts THINKING.utility)
    const raw = await geminiJson<Record<string, unknown>>(captionPackPrompt({ ...input, lines }), CAPTION_PACK_SCHEMA, { temperature: 0.7, thinking: "utility", onUsage });
    const { captions, fixes } = mergeCaptionPack(raw, input);
    return { captions, log: `Captions: Gemini 4-platform pack${fixes.length ? `; ${fixes.length} field(s) from the rules (${fixes.join("; ")})` : ", every field within its platform rule"}` };
  } catch (e) {
    return { captions: viralPack(input), log: `Captions: rule-based 4-platform pack (Gemini failed: ${(e instanceof Error ? e.message : String(e)).slice(0, 160)})` };
  }
}

/** Writes an episode's captions with Gemini from its latest script (keeps the viral meta a scheduled episode has). */
export async function writeEpisodeCaptions(projectId: string): Promise<string> {
  const sql = db();
  const [s] = await sql<{ title: string; lines: { speaker: string; text: string }[]; topic: string | null; existing: PlatformCaptions | null }[]>`
    SELECT s.title, s.lines, d.prompt AS topic, p.platform_captions AS existing
    FROM scripts s JOIN content_projects p ON p.id = s.project_id LEFT JOIN content_directions d ON d.id = p.direction_id
    WHERE s.project_id = ${projectId} ORDER BY s.version DESC LIMIT 1`;
  if (!s) throw new Error("No script yet.");
  const viral = s.existing?.viral ?? null;
  const { captions, log } = await writeCaptionPack({ title: s.title, hook: hookLine(s.lines), topic: s.topic, brief: viral, concept: topicConcepts(s.topic, viral)[0]?.term ?? null }, s.lines);
  await saveCaptions(projectId, viral ? { ...captions, viral } : captions);
  return log;
}
