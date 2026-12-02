import "server-only";
import { db } from "./db";
import { EXPRESSIONS, estimateSeconds } from "./script-parse";
import type { Script } from "./script-types";

export { estimateSeconds, formatDuration, parsePastedScript, type ParsedLine } from "./script-parse";

// Editing a saved script line in place (no AI). New scripts come in through Manual / Exact Import
// (manualScriptParser.ts) or the Gemini scheduler.

/** One line edited in place (no new version): Indonesian text, English subtitle, expression, visual, on-screen text. */
export async function updateScriptLine(p: {
  ownerId: string;
  projectId: string;
  scriptId: string;
  index: number;
  patch: { text: string; subtitle: string; expression: string; visual: string; on_screen_text: string | null; thought_bubble: boolean };
}) {
  if (!(EXPRESSIONS as readonly string[]).includes(p.patch.expression)) throw new Error("Unknown expression.");
  if (!p.patch.text.trim()) throw new Error("The Indonesian line can't be empty.");
  const sql = db();
  const [row] = await sql<{ lines: Script["lines"] }[]>`
    SELECT s.lines FROM scripts s JOIN content_projects c ON c.id = s.project_id
    WHERE s.id = ${p.scriptId} AND s.project_id = ${p.projectId} AND c.user_id = ${p.ownerId}`;
  if (!row || !row.lines[p.index]) throw new Error("That line doesn't exist anymore. Reload the page.");
  const lines = row.lines.map((l, i) =>
    i === p.index
      ? {
          ...l,
          text: p.patch.text.trim(),
          subtitle: p.patch.subtitle.trim(),
          expression: p.patch.expression as Script["lines"][number]["expression"],
          visual: p.patch.visual.trim(),
          on_screen_text: p.patch.on_screen_text?.trim() || null,
          thought_bubble: p.patch.thought_bubble,
        }
      : l,
  );
  await sql`UPDATE scripts SET lines = ${sql.json(lines as never)}, target_duration_s = ${estimateSeconds(lines)} WHERE id = ${p.scriptId}`;
}
