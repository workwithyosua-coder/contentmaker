// Rework today's (WIB) and the upcoming schedule slots onto the broad, high-stakes topic engine.
//
//   npm run schedule:rework-today -- --dry-run          what would change (the default; nothing is written)
//   npm run schedule:rework-today -- --apply            write it
//   options: --date 2026-12-02 (WIB day to start from; default today in WIB), --replace-manual (also replace topics
//            the owner typed)
//
// Never touches a published slot, an episode with a published post, a slot in production (scripting / voicing /
// rendering) or one rendered and waiting to post. Keeps the slot times, formats, auto-execute and the Affiliate state.
// For an open slot (queued / failed) whose topic is missing, a cliché, a repeat, or from the old narrow engine: a new
// topic from the curated bank (distinct pillars, routed by format) and, if it had an un-published draft, the draft is
// deleted and the slot reset to queued so the upgraded Show Bible writes it again. Needs DATABASE_URL.
import postgres from "postgres";
import { planRework, wibDate, type ReworkSlot } from "../src/lib/schedule-rework";
import type { EpisodeFormat } from "../src/lib/scheduler";

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const replaceManual = args.includes("--replace-manual");
const today = args.includes("--date") ? args[args.indexOf("--date") + 1] : wibDate(new Date());
if (!/^\d{4}-\d{2}-\d{2}$/.test(today ?? "")) throw new Error("--date must be YYYY-MM-DD (WIB).");
if (!process.env.DATABASE_URL) throw new Error("Set DATABASE_URL.");
const sql = postgres(process.env.DATABASE_URL, { prepare: false, max: 1, onnotice: () => {} });

const rows = await sql<{ id: string; scheduled_for: Date; format: EpisodeFormat; status: string; topic_seed: string | null; topic_source: string | null; episode_id: string | null; published: number; user_id: string }[]>`
  SELECT q.id, q.scheduled_for, q.format, q.status, q.topic_seed, q.topic_source, q.episode_id, q.user_id,
         (SELECT count(*)::int FROM episode_publications ep WHERE ep.project_id = q.episode_id AND ep.status = 'published') AS published
  FROM episode_queue q JOIN content_schedules s ON s.id = q.schedule_id
  WHERE s.is_active AND q.scheduled_for >= ${`${today}T00:00:00+07:00`}::timestamptz
  ORDER BY q.scheduled_for`;
const users = [...new Set(rows.map((r) => r.user_id))];
const recent = users.length
  ? (await sql<{ t: string }[]>`SELECT title AS t FROM content_projects WHERE user_id = ANY(${users}::uuid[]) AND title IS NOT NULL ORDER BY created_at DESC LIMIT 10`).map((r) => r.t)
  : [];
const slots: ReworkSlot[] = rows.map((r) => ({
  id: r.id,
  scheduledFor: new Date(r.scheduled_for),
  format: r.format,
  status: r.status,
  topicSeed: r.topic_seed,
  topicSource: r.topic_source,
  episodeId: r.episode_id,
  publishedPosts: r.published,
}));
const plan = planRework(slots, recent, { today, replaceManual });

const wib = (d: Date) => new Date(d.getTime() + 7 * 3_600_000).toISOString().slice(0, 16).replace("T", " ");
console.log(`${apply ? "APPLY" : "DRY RUN"}: ${plan.length} slot(s) from ${today} (WIB)${replaceManual ? ", replacing manual topics too" : ""}\n`);
for (const a of plan) {
  const head = `${wib(a.slot.scheduledFor)} WIB  ${a.slot.format.padEnd(13)} ${a.slot.status.padEnd(13)}`;
  if (a.kind === "keep") console.log(`${head} keep     ${a.why}${a.slot.topicSeed ? `\n${" ".repeat(46)}"${a.slot.topicSeed.slice(0, 110)}"` : ""}`);
  else
    console.log(
      `${head} RETOPIC  ${a.why}${a.clearDraft ? "; its un-published draft is cleared" : ""}\n${" ".repeat(46)}old: ${a.slot.topicSeed ? `"${a.slot.topicSeed.slice(0, 110)}"` : "(none)"}\n${" ".repeat(46)}new: [${a.pillar}] "${a.topic}"`,
    );
}
const changes = plan.filter((a) => a.kind === "retopic");
console.log(`\n${changes.length} slot(s) to retopic, ${changes.filter((a) => a.kind === "retopic" && a.clearDraft).length} draft(s) to clear, ${plan.length - changes.length} kept.`);

if (apply && changes.length) {
  let done = 0;
  await sql.begin(async (tx) => {
    for (const a of changes) {
      if (a.kind !== "retopic") continue;
      // guarded again in SQL: only an open slot whose episode has no published post
      const [slot] = await tx<{ id: string }[]>`
        UPDATE episode_queue SET topic_seed = ${a.topic}, topic_source = ${a.source}, status = 'queued', episode_id = NULL, render_job_id = NULL,
               handoff = NULL, error_message = NULL, run_url = NULL, progress_percent = NULL, progress_stage = NULL, progress_detail = NULL,
               progress_updated_at = NULL, updated_at = now()
        WHERE id = ${a.slot.id} AND status IN ('queued', 'failed')
          AND NOT EXISTS (SELECT 1 FROM episode_publications ep WHERE ep.project_id = episode_queue.episode_id AND ep.status = 'published')
        RETURNING id`;
      if (!slot) continue;
      if (a.clearDraft && a.slot.episodeId)
        await tx`DELETE FROM content_projects p WHERE p.id = ${a.slot.episodeId}
                 AND NOT EXISTS (SELECT 1 FROM episode_publications ep WHERE ep.project_id = p.id AND ep.status = 'published')`;
      done++;
    }
  });
  console.log(`applied: ${done} slot(s) updated.`);
} else if (!apply) console.log("Dry run: nothing was written. Re-run with --apply to write it.");
await sql.end();
