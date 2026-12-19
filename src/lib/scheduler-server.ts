import "server-only";
import { randomUUID } from "node:crypto";
import type { ManualLine } from "./manualScriptParser";
import type { ProgressUpdate } from "./slotProgress";
import { CTA_LINE, LEGACY_SHOW_DIRECTION, lineRange, PROP_STYLE, textFreePropPrompt, targetFor, showSchema, showDirection, dropProp, betterAttempt, mapPropSlugs, parsePropSpecs, sceneFor, sceneOfDirection, showBibleProblems, showBiblePrompt, withCta, type PropSpec } from "./showBible";
import manifest from "../../video/src/assets/assetManifest.json";
import { db } from "./db";
import { parseSeeds, usageTally } from "./gemini-core";
import { alreadyGenerated, freshPropsFor, handoffAfterRegenerate, propNamesFor, reusableProps } from "./prop-reuse";
import { autoFormat, bankTopics, pickPillars, pillarOfSource, RECENT_LOOKBACK, recentSubjects, topicPrompt, topicProblems, type PillarId } from "./topics";
import { geminiImage, geminiJson, geminiText } from "./gemini-text";
import { hookLine } from "./publish/manualCaptions";
import { saveCaptions } from "./publish/approval";
import type { PlatformCaptions } from "./publish/captions";
import { writeCaptionPack } from "./publish/gemini-captions";
import { conceptProblems, recentConceptTerms, topicConcepts } from "./concepts";
import { affiliateEnabled } from "./flags";
import type { SceneId } from "../../video/src/scenes";
import type { VoiceProvider } from "./voice/acting";
import {
  ctaFor,
  normalizeBrief,
  OPEN_LOOP_AUDIT_RULE,
  pickHookArchetype,
  viralLog,
  viralReadiness,
  weakCriteria,
  type ViralBrief,
  type ViralMeta,
  type ViralReadiness,
} from "./viralGrowthSkill";
import {
  AUTO_TARGETS,
  DEFAULT_RULE,
  FORMATS,
  LEAD_MINUTES,
  QUEUE_DAYS,
  STALE_HOURS,
  assignSeeds,
  asFormat,
  canAdvance,
  handoffCaption,
  missingProps,
  normalizeRule,
  plannedSlots,
  bumpPlan,
  freeWindows,
  overdueSlots,
  SKIPPED_MESSAGE,
  fillDeadAir,
  sanitizeScript,
  slotDue,
  statusAfterPublishing,
  type DraftScript,
  type EpisodeFormat,
  type QueueStatus,
  type ScheduleRule,
  type Target,
} from "./scheduler";

// The autonomous scheduler's server side: schedule rules, the episode queue, the Prop Bank, and each production step
// the GitHub Actions cron (.github/workflows/autonomous-scheduler.yml) calls through /api/scheduler/*. Scripts and
// topic seeds come from Gemini (free tier); voices from the episode's provider (Gemini TTS, or Gemini + RVC; Edge TTS
// as the free fallback).

export type ScheduleRow = ScheduleRule & {
  id: string;
  user_id: string;
  updated_at: Date;
};
export type QueueRow = {
  id: string;
  schedule_id: string;
  scheduled_for: Date;
  slot_index: number;
  format: EpisodeFormat;
  topic_seed: string | null;
  topic_source: string | null;
  status: QueueStatus;
  episode_id: string | null;
  render_job_id: string | null;
  error_message: string | null;
  run_url: string | null;
  handoff: Handoff | null;
  attempts: number;
  updated_at: Date;
  episode_title?: string | null;
  progress_percent: number | null;
  progress_stage: string | null;
  progress_detail: string | null;
  progress_updated_at: Date | null;
};
export type Handoff = {
  tiktokCaption: string | null;
  /** the comment to pin under the TikTok post: the Affiliate Debate's product comment, else the viral pack's */
  pinnedComment?: string | null;
  queued: string[];
  postAt: string;
  notConnected: string[];
  /** the episode's freshly generated props (set when the script is written, kept through the finish) */
  props?: FreshProp[];
  /** why some of them failed, in short (the card shows it; the render still finishes) */
  propWarning?: string | null;
  /** props an earlier script of this slot generated, kept by Regenerate so an unchanged slug is never generated twice */
  reuseProps?: FreshProp[];
};
/** "2 of 3 props failed: Gemini 400 (gemini-nano-banana-2.1): …" (null when none failed). */
export function propWarningFor(props: FreshProp[]): string | null {
  const failed = props.filter((p) => p.status === "failed");
  if (!failed.length) return null;
  return `${failed.length} of ${props.length} prop${props.length > 1 ? "s" : ""} failed: ${(failed[0].error ?? "unknown error").slice(0, 200)}`;
}

export type FreshProp = { slug: string; name: string; prompt: string; status: "pending" | "done" | "failed"; error?: string };

/** A step called on a slot in another state (a late or duplicate worker call): refused, the slot is left alone. */
export class SlotStateError extends Error {
  name = "SlotStateError";
}

const SLOT_COLS =
  "q.id, q.schedule_id, q.scheduled_for, q.slot_index, q.format, q.topic_seed, q.topic_source, q.status, q.episode_id, q.render_job_id, q.error_message, q.run_url, q.handoff, q.attempts, q.updated_at, q.progress_percent, q.progress_stage, q.progress_detail, q.progress_updated_at";

// ------------------------------------------------------------------ schedule rules
export async function getSchedule(userId: string): Promise<ScheduleRow | null> {
  const [s] = await db()<
    ScheduleRow[]
  >`SELECT * FROM content_schedules WHERE user_id = ${userId} ORDER BY created_at LIMIT 1`;
  return s ? { ...s, ...normalizeRule(s) } : null;
}

/** Saves the rule (creating it the first time), drops open slots the new rule no longer has, and refills 3 days. */
export async function saveSchedule(
  userId: string,
  input: Partial<Record<keyof ScheduleRule, unknown>>,
): Promise<ScheduleRow> {
  const r = normalizeRule(input);
  const sql = db();
  const cur = await getSchedule(userId);
  const vals = sql`${r.cadence}, ${r.days_of_week}, ${r.days_of_month}, ${r.slots_per_day}, ${r.slot_times}, ${r.format_mix}, ${r.voice_provider}, ${r.target_platforms}, ${r.topic_hint}, ${r.auto_execute}, ${r.is_active}`;
  const [row] = cur
    ? await sql<ScheduleRow[]>`
        UPDATE content_schedules SET (cadence, days_of_week, days_of_month, slots_per_day, slot_times, format_mix, voice_provider, target_platforms, topic_hint, auto_execute, is_active, updated_at)
          = (${vals}, now()) WHERE id = ${cur.id} RETURNING *`
    : await sql<ScheduleRow[]>`
        INSERT INTO content_schedules (user_id, cadence, days_of_week, days_of_month, slots_per_day, slot_times, format_mix, voice_provider, target_platforms, topic_hint, auto_execute, is_active)
        VALUES (${userId}, ${vals}) RETURNING *`;
  // the visual style (migration 020): saved on its own, so a missing column is a clear message, not a broken save
  await sql`UPDATE content_schedules SET visual_style = ${r.visual_style} WHERE id = ${row.id}`.catch((e) => {
    throw new Error(/visual_style/.test(String(e)) ? "The visual style needs database migration 020 (schedule visual style). Apply it, then save again." : String(e));
  });
  const plan = r.is_active ? plannedSlots(r, new Date()) : [];
  const keep = plan.map((p) => p.scheduledFor.toISOString());
  // open (queued, nothing made yet) future slots that the new rule doesn't have; manual seeds move to the new slots
  const dropped = await sql<
    { topic_seed: string | null; topic_source: string | null }[]
  >`
    DELETE FROM episode_queue WHERE schedule_id = ${row.id} AND status = 'queued' AND episode_id IS NULL AND scheduled_for > now()
      AND NOT (scheduled_for = ANY(${keep}::timestamptz[])) RETURNING topic_seed, topic_source`;
  await topUp({ ...row, ...r });
  // the format of an open slot follows the rule's mix
  for (const p of plan) {
    await sql`UPDATE episode_queue SET format = ${p.format}, slot_index = ${p.slotIndex}, updated_at = now()
              WHERE schedule_id = ${row.id} AND scheduled_for = ${p.scheduledFor} AND status = 'queued' AND episode_id IS NULL AND format <> ${p.format}`;
  }
  const manual = dropped
    .filter((d) => d.topic_source === "manual" && d.topic_seed)
    .map((d) => d.topic_seed!);
  if (manual.length) await setSeeds(userId, manual.join("\n"));
  return { ...row, ...r };
}

/** Inserts every planned slot of the next 3 days that isn't queued yet. Returns how many were added. */
export async function topUp(
  s: Pick<ScheduleRow, "id" | "user_id"> & ScheduleRule,
  now = new Date(),
): Promise<number> {
  if (!s.is_active) return 0;
  const plan = plannedSlots(s, now, QUEUE_DAYS + 1);
  // never an auto Affiliate Debate slot while the product bank has no active product: a Comedy Debate instead
  // (and never while the Affiliate feature flag is off: src/lib/flags.ts)
  const active = plan.some((p) => p.format === "affiliate") && affiliateEnabled()
    ? await import("./affiliate/server").then((m) => m.listProducts()).then((ps) => ps.filter((p) => p.status === "active").length).catch(() => 0)
    : 0;
  let added = 0;
  for (const p of plan) {
    const r = await db()`
      INSERT INTO episode_queue (schedule_id, user_id, scheduled_for, slot_index, format)
      VALUES (${s.id}, ${s.user_id}, ${p.scheduledFor}, ${p.slotIndex}, ${autoFormat(p.format, active)})
      ON CONFLICT (schedule_id, scheduled_for) DO NOTHING`;
    added += r.count;
  }
  return added;
}

// ------------------------------------------------------------------ the queue
export async function listQueue(userId: string): Promise<QueueRow[]> {
  await refreshStatuses(userId);
  return db().unsafe<QueueRow[]>(
    `SELECT ${SLOT_COLS}, p.title AS episode_title FROM episode_queue q LEFT JOIN content_projects p ON p.id = q.episode_id
     WHERE q.user_id = $1 AND (q.scheduled_for > now() - interval '2 days' OR q.status NOT IN ('published', 'failed'))
     ORDER BY q.scheduled_for LIMIT 60`,
    [userId],
  );
}

async function slot(
  id: string,
): Promise<QueueRow & { user_id: string; started_at: Date | null }> {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error("Bad slot id.");
  const [s] = await db().unsafe<
    (QueueRow & { user_id: string; started_at: Date | null })[]
  >(
    `SELECT ${SLOT_COLS}, q.user_id, q.started_at FROM episode_queue q WHERE q.id = $1`,
    [id],
  );
  if (!s) throw new Error("Unknown slot.");
  return s;
}

async function move(
  id: string,
  from: QueueStatus,
  to: QueueStatus,
  extra: { error?: string | null; runUrl?: string | null } = {},
) {
  if (!canAdvance(from, to))
    throw new Error(`A ${from} slot can't become ${to}.`);
  const final = to === "published" || to === "failed" || to === "ready_to_post";
  const r = await db()`
    UPDATE episode_queue SET status = ${to}, error_message = ${to === "failed" ? (extra.error ?? "Failed.").slice(0, 1000) : null},
      run_url = COALESCE(${extra.runUrl ?? null}, run_url), finished_at = CASE WHEN ${final} THEN now() ELSE finished_at END, updated_at = now()
    WHERE id = ${id} AND status = ${from}`;
  if (!r.count) throw new SlotStateError(`The slot is no longer ${from}.`);
}

/** Stale active slots become failed; ready_to_post slots whose posts all went live become published. */
export async function refreshStatuses(userId?: string) {
  const sql = db();
  const who = userId ? sql`AND user_id = ${userId}` : sql``;
  await sql`
    UPDATE episode_queue SET status = 'failed', error_message = COALESCE(error_message, 'The worker stopped without reporting back. Retry the slot.'), updated_at = now()
    WHERE status IN ('scripting', 'voicing', 'rendering') AND updated_at < now() - make_interval(hours => ${STALE_HOURS}) ${who}`;
  const ready = await sql<
    {
      id: string;
      episode_id: string;
      targets: Target[];
      handoff: Handoff | null;
    }[]
  >`
    SELECT q.id, q.episode_id, s.target_platforms AS targets, q.handoff FROM episode_queue q JOIN content_schedules s ON s.id = q.schedule_id
    WHERE q.status = 'ready_to_post' AND q.episode_id IS NOT NULL ${userId ? sql`AND q.user_id = ${userId}` : sql``}`;
  for (const r of ready) {
    const pubs = await sql<
      { platform: string; status: string; error: string | null }[]
    >`
      SELECT DISTINCT ON (platform) platform, status, error FROM episode_publications WHERE project_id = ${r.episode_id} ORDER BY platform, created_at DESC`;
    const queued = r.handoff?.queued ?? [];
    const next = statusAfterPublishing({
      targets: r.targets,
      queued,
      published: pubs
        .filter((p) => p.status === "published")
        .map((p) => p.platform),
      failed: pubs
        .filter((p) => p.status === "failed" && queued.includes(p.platform))
        .map((p) => p.platform),
    });
    if (next === "published")
      await sql`UPDATE episode_queue SET status = 'published', updated_at = now() WHERE id = ${r.id} AND status = 'ready_to_post'`;
    if (next === "failed") {
      const f = pubs.find((p) => p.status === "failed");
      await sql`UPDATE episode_queue SET status = 'failed', error_message = ${`${f?.platform ?? "A platform"}: ${f?.error ?? "posting failed"}`.slice(0, 1000)}, updated_at = now()
                WHERE id = ${r.id} AND status = 'ready_to_post'`;
    }
  }
}

/** Manual topic seeds, one per line, for the next open slots (slots with a manual seed keep theirs). */
export async function setSeeds(userId: string, text: string): Promise<number> {
  const open = await db()<
    { id: string; topic_source: string | null; status: string }[]
  >`
    SELECT id, topic_source, status FROM episode_queue WHERE user_id = ${userId} AND status = 'queued' AND scheduled_for > now() ORDER BY scheduled_for`;
  const pairs = assignSeeds(open, text);
  for (const p of pairs)
    await db()`UPDATE episode_queue SET topic_seed = ${p.seed}, topic_source = 'manual', updated_at = now() WHERE id = ${p.id} AND status = 'queued'`;
  return pairs.length;
}

export async function setSeed(userId: string, id: string, seed: string) {
  const s = seed.trim().slice(0, 300);
  await db()`UPDATE episode_queue SET topic_seed = ${s || null}, topic_source = ${s ? "manual" : null}, updated_at = now()
             WHERE id = ${id} AND user_id = ${userId} AND status = 'queued'`;
}

// ------------------------------------------------------------------ guardrails: topic direction, overdue slots
/** Clears the schedule's topic direction (content_schedules.topic_hint): Gemini's seeds follow the pillar rotation again. */
export async function clearTopicDirection(userId: string): Promise<number> {
  const r = await db()`UPDATE content_schedules SET topic_hint = NULL, updated_at = now() WHERE user_id = ${userId} AND topic_hint IS NOT NULL`;
  return r.count;
}

type OverdueRow = { id: string; schedule_id: string; scheduled_for: Date; progress_stage: string | null };

async function overdueRows(sql: ReturnType<typeof db>, userId: string, now: Date): Promise<OverdueRow[]> {
  const rows = await sql<OverdueRow[]>`
    SELECT id, schedule_id, scheduled_for, progress_stage FROM episode_queue
    WHERE user_id = ${userId} AND status = 'queued' AND scheduled_for < ${now} ORDER BY scheduled_for FOR UPDATE`;
  return overdueSlots(rows.map((r) => ({ ...r, status: "queued", scheduledFor: r.scheduled_for, progressStage: r.progress_stage })), now);
}

/**
 * Bump: every overdue queued slot moves to the schedule's next free window (more than the tick's lead time away, not
 * held by any slot), keeping its topic, format and seed. Published, running and future queued slots are never touched.
 */
export async function bumpOverdue(userId: string, now = new Date()): Promise<{ moved: number; leftOver: number }> {
  let moved = 0;
  let leftOver = 0;
  await db().begin(async (tx) => {
    const sql = tx as unknown as ReturnType<typeof db>;
    const overdue = await overdueRows(sql, userId, now);
    for (const scheduleId of [...new Set(overdue.map((o) => o.schedule_id))]) {
      const [rule] = await sql<ScheduleRow[]>`SELECT * FROM content_schedules WHERE id = ${scheduleId}`;
      const taken = await sql<{ t: Date }[]>`SELECT scheduled_for AS t FROM episode_queue WHERE schedule_id = ${scheduleId} AND scheduled_for >= ${now}`;
      const mine = overdue.filter((o) => o.schedule_id === scheduleId).map((o) => ({ id: o.id, scheduledFor: o.scheduled_for }));
      const plan = bumpPlan(mine, freeWindows(normalizeRule(rule ?? DEFAULT_RULE), taken.map((x) => x.t), now));
      for (const m of plan.moves) {
        const r = await sql`UPDATE episode_queue SET scheduled_for = ${m.scheduledFor}, slot_index = ${m.slotIndex}, error_message = NULL, updated_at = now()
                            WHERE id = ${m.id} AND user_id = ${userId} AND status = 'queued'`;
        moved += r.count;
      }
      leftOver += plan.leftOver.length;
    }
  });
  return { moved, leftOver };
}

/** How many queued slots are past their time (the database clock; the same rule as overdueSlots). */
export async function overdueCount(userId: string): Promise<number> {
  const [r] = await db()<{ n: number }[]>`
    SELECT count(*)::int AS n FROM episode_queue
    WHERE user_id = ${userId} AND status = 'queued' AND scheduled_for < now() AND progress_stage IS DISTINCT FROM 'starting'`;
  return r?.n ?? 0;
}

/** Skip: every overdue queued slot is marked skipped (status failed, "Skipped: …"), so a tick never makes it. */
export async function skipOverdue(userId: string, now = new Date()): Promise<number> {
  let skipped = 0;
  await db().begin(async (tx) => {
    const sql = tx as unknown as ReturnType<typeof db>;
    const overdue = await overdueRows(sql, userId, now);
    if (!overdue.length) return;
    const r = await sql`
      UPDATE episode_queue SET status = 'failed', error_message = ${SKIPPED_MESSAGE}, progress_percent = NULL, progress_stage = NULL, progress_detail = NULL, progress_updated_at = NULL, updated_at = now()
      WHERE id = ANY(${overdue.map((o) => o.id)}::uuid[]) AND user_id = ${userId} AND status = 'queued'`;
    skipped = r.count;
  });
  return skipped;
}

/** Retry a failed slot: posting again when its video exists, otherwise the whole slot from where it stopped. */
export async function retrySlot(
  userId: string,
  id: string,
): Promise<"posting" | "queued"> {
  const s = await slot(id);
  if (s.user_id !== userId) throw new Error("Unknown slot.");
  if (s.status !== "failed")
    throw new Error("Only a failed slot can be retried.");
  const [video] = s.episode_id
    ? await db()<
        { id: string }[]
      >`SELECT id FROM episode_videos WHERE project_id = ${s.episode_id} LIMIT 1`
    : [];
  if (video && s.handoff?.queued) {
    const { queuePublish, drain } = await import("./publish/engine");
    await queuePublish({ userId, projectId: s.episode_id!, onlyFailed: true });
    await move(id, "failed", "ready_to_post");
    const { after } = await import("next/server");
    after(() => drain().catch(() => {}));
    return "posting";
  }
  await db()`UPDATE episode_queue SET status = 'queued', error_message = NULL, progress_percent = NULL, progress_stage = NULL, progress_detail = NULL, progress_updated_at = NULL, updated_at = now() WHERE id = ${id} AND status = 'failed'`;
  return "queued";
}

/**
 * "Regenerate script & run": throws the slot's draft episode away (script, takes, render; the cascade removes them) and
 * puts the slot back in the queue with its topic, so the next run writes a fresh Show Bible script. Only for a slot that
 * isn't being made or posted right now.
 */
export async function regenerateSlot(userId: string, id: string): Promise<void> {
  const s = await slot(id);
  if (s.user_id !== userId) throw new Error("Unknown slot.");
  if (s.status !== "queued" && s.status !== "failed") throw new Error("Only a queued or failed slot can be regenerated.");
  const sql = db();
  await sql.begin(async (tx) => {
    // the generated props survive as handoff.reuseProps (prop-reuse.ts): a new script with the same slug reuses the PNG
    const keep = handoffAfterRegenerate(s.handoff as Handoff | null);
    await tx`UPDATE episode_queue SET status = 'queued', episode_id = NULL, render_job_id = NULL, handoff = ${keep ? sql.json(keep as never) : null}, error_message = NULL, run_url = NULL, progress_percent = NULL, progress_stage = NULL, progress_detail = NULL, progress_updated_at = NULL, updated_at = now()
             WHERE id = ${id} AND status IN ('queued', 'failed')`;
    if (s.episode_id) await tx`DELETE FROM content_projects WHERE id = ${s.episode_id} AND user_id = ${userId}`;
  });
}

// ------------------------------------------------------------------ Gemini topic seeds
const SEED_SCHEMA = {
  type: "OBJECT",
  properties: { seeds: { type: "ARRAY", items: { type: "STRING" } } },
  required: ["seeds"],
};

/**
 * New topics, one per format given (same order), from the 8-pillar editorial rotation (lib/topics.ts): each slot gets
 * a pillar suited to its format (never the same pillar twice in a row, the least recently used first), Gemini writes
 * a high-stakes, debate-worthy topic for it (the last 50 subjects listed as off-limits), and a topic that is a banned
 * cliché, an invented premise or a repeat (by concept, not just title) of the last 50 episode titles / every queued
 * seed is replaced from the curated 40+ topic bank. Throws with the real reason when
 * Gemini fails (HTTP status, model, message, or what came back when nothing usable did). Stored sources name the
 * pillar: "gemini:<pillar>" or "bank:<pillar>".
 */
export async function suggestTopics(s: Pick<ScheduleRow, "user_id" | "topic_hint">, formats: EpisodeFormat[]): Promise<{ topic: string; source: string; pillar: PillarId }[]> {
  const sql = db();
  const [titles, seeds] = await Promise.all([
    sql<{ t: string }[]>`SELECT title AS t FROM content_projects WHERE user_id = ${s.user_id} AND title IS NOT NULL ORDER BY created_at DESC LIMIT ${RECENT_LOOKBACK}`,
    // every queued seed, then the last 50 used ones (newest first)
    sql<{ t: string; src: string | null }[]>`
      SELECT topic_seed AS t, topic_source AS src FROM episode_queue WHERE user_id = ${s.user_id} AND topic_seed IS NOT NULL
        AND (status = 'queued' OR id IN (SELECT id FROM episode_queue WHERE user_id = ${s.user_id} AND topic_seed IS NOT NULL AND status <> 'queued' ORDER BY scheduled_for DESC LIMIT ${RECENT_LOOKBACK}))
      ORDER BY (status = 'queued' AND scheduled_for > now()) DESC, scheduled_for DESC`,
  ]);
  const recent = [...titles.map((r) => r.t), ...seeds.map((r) => r.t)];
  const pillars = pickPillars(formats, seeds.map((r) => pillarOfSource(r.src)));
  const slots = formats.map((f, i) => ({ format: f, pillar: pillars[i], formatLabel: FORMATS[f === "affiliate" ? "comedy_debate" : f].label }));
  // a structured utility call: thinkingLevel LOW (gemini-core.ts THINKING.utility)
  const { text, model, usage } = await geminiText(topicPrompt({ slots, recent: recentSubjects(recent), hint: s.topic_hint }), { schema: SEED_SCHEMA, temperature: 0.95, thinking: "utility" });
  console.log(`[scheduler] topic suggester (${model}): ${usage.input} input / ${usage.output} output / ${usage.thoughts} thoughts tokens`);
  const suggested = parseSeeds(text, formats.length);
  if (!suggested.length) throw new Error(`Gemini (${model}) returned no usable topic: "${text.replace(/\s+/g, " ").slice(0, 160)}"`);
  const out: { topic: string; source: string; pillar: PillarId }[] = [];
  const taken = [...recent];
  for (const [i, slot] of slots.entries()) {
    const t = suggested[i]?.replace(/\s*[—–]\s*/g, ", ").trim();
    const problems = t ? topicProblems(t, taken) : ["missing"];
    if (t && !problems.length) {
      out.push({ topic: t, source: `gemini:${slot.pillar}`, pillar: slot.pillar });
      taken.push(t);
      continue;
    }
    const [b] = bankTopics([{ format: slot.format, pillar: slot.pillar }], taken);
    console.log(`[scheduler] topic for slot ${i + 1} (${slot.pillar}) rejected: ${problems.join("; ")}${b ? `; using the topic bank (${b.pillar})` : "; nothing left in the bank"}`);
    if (b) {
      out.push({ topic: b.topic, source: `bank:${b.pillar}`, pillar: b.pillar });
      taken.push(b.topic);
    }
  }
  return out;
}

/** Topic seeds for queued slots of the next 3 days that have none. Best effort: a failure is reported, not thrown.
 *  Affiliate Debate slots are skipped: their product's problem angle is their topic. */
export async function fillSeeds(s: ScheduleRow): Promise<{ filled: number; error: string | null }> {
  const sql = db();
  const open = await sql<{ id: string; format: EpisodeFormat }[]>`
    SELECT id, format FROM episode_queue WHERE schedule_id = ${s.id} AND status = 'queued' AND topic_seed IS NULL AND format <> 'affiliate'
      AND scheduled_for < now() + make_interval(days => ${QUEUE_DAYS + 1}) ORDER BY scheduled_for LIMIT 12`;
  if (!open.length) return { filled: 0, error: null };
  try {
    const topics = await suggestTopics(s, open.map((o) => o.format));
    let filled = 0;
    for (const [i, o] of open.entries()) {
      if (!topics[i]) break;
      const r = await sql`UPDATE episode_queue SET topic_seed = ${topics[i].topic}, topic_source = ${topics[i].source}, updated_at = now() WHERE id = ${o.id} AND topic_seed IS NULL`;
      filled += r.count;
    }
    return { filled, error: null };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    console.error(`[scheduler] topic seeds failed: ${error}`);
    return { filled: 0, error };
  }
}

// ------------------------------------------------------------------ the cron's tick
/**
 * One cron run: refill every active schedule's queue, give open slots Gemini topic seeds, mark long-missed slots, and
 * claim the slots to produce now (only for schedules with auto_execute on). `slotId` (Run slot now) claims that slot
 * whatever the schedule says. Returns the claimed slot ids.
 */
export async function tick(
  p: { slotId?: string | null; runUrl?: string | null; now?: Date } = {},
): Promise<{ slots: string[]; notes: string[] }> {
  const now = p.now ?? new Date();
  const sql = db();
  const notes: string[] = [];
  await refreshStatuses();
  const schedules = (
    await sql<ScheduleRow[]>`SELECT * FROM content_schedules WHERE is_active`
  ).map((s) => ({ ...s, ...normalizeRule(s) }));
  for (const s of schedules) {
    const added = await topUp(s, now);
    if (added) notes.push(`${added} slot(s) added`);
    const seeds = await fillSeeds(s);
    if (seeds.filled) notes.push(`${seeds.filled} topic seed(s) from Gemini`);
    if (seeds.error) notes.push(`topic seeds: ${seeds.error}`);
  }
  if (p.slotId) {
    const [c] = await sql<{ id: string }[]>`
      UPDATE episode_queue SET status = 'scripting', attempts = attempts + 1, started_at = now(), error_message = NULL, progress_percent = NULL, progress_stage = 'starting', progress_detail = 'Starting GitHub worker...', progress_updated_at = now(),
        run_url = ${p.runUrl ?? null}, updated_at = now()
      WHERE id = ${p.slotId} AND status = 'queued' RETURNING id`;
    if (!c)
      throw new Error("That slot isn't queued (it may be running already).");
    return { slots: [c.id], notes };
  }
  const queued = await sql<
    { id: string; status: string; scheduled_for: Date; auto: boolean }[]
  >`
    SELECT q.id, q.status, q.scheduled_for, s.auto_execute AS auto FROM episode_queue q JOIN content_schedules s ON s.id = q.schedule_id
    WHERE q.status = 'queued' AND s.is_active AND q.scheduled_for < ${new Date(now.getTime() + LEAD_MINUTES * 60_000)} ORDER BY q.scheduled_for`;
  const claimed: string[] = [];
  for (const q of queued) {
    const due = slotDue(q, now);
    if (due === "missed") {
      await sql`UPDATE episode_queue SET status = 'failed', error_message = 'Missed: the worker didn''t run in time. Retry to make it now.', updated_at = now()
                WHERE id = ${q.id} AND status = 'queued'`;
    } else if (due === "produce" && q.auto && claimed.length < 4) {
      const [c] = await sql<{ id: string }[]>`
        UPDATE episode_queue SET status = 'scripting', attempts = attempts + 1, started_at = now(), run_url = ${p.runUrl ?? null}, progress_percent = NULL, progress_stage = 'starting', progress_detail = 'Starting GitHub worker...', progress_updated_at = now(), updated_at = now()
        WHERE id = ${q.id} AND status = 'queued' RETURNING id`;
      if (c) claimed.push(c.id);
    }
  }
  return { slots: claimed, notes };
}

// ------------------------------------------------------------------ step 1: the script (Gemini, the Uco & Ocu Show Bible)
/** Step 1: Gemini writes the script; the episode is created with it (approved, default captions, the schedule's voice). */
/** The user's last 5 episodes as text for recentConceptTerms: topic, title and Ocu's lines (newest first). */
async function recentEpisodeTexts(userId: string): Promise<{ title: string | null; topic: string | null; text: string | null }[]> {
  return db()<{ title: string | null; topic: string | null; text: string | null }[]>`
    SELECT s.title, d.prompt AS topic,
      (SELECT string_agg(x->>'text', ' ') FROM jsonb_array_elements(CASE WHEN jsonb_typeof(s.lines) = 'array' THEN s.lines ELSE '[]'::jsonb END) x
        WHERE x->>'speaker' = 'ocu') AS text
    FROM content_projects p
    LEFT JOIN content_directions d ON d.id = p.direction_id
    LEFT JOIN LATERAL (SELECT title, lines FROM scripts WHERE project_id = p.id ORDER BY version DESC LIMIT 1) s ON true
    WHERE p.user_id = ${userId}
    ORDER BY p.created_at DESC
    LIMIT 5`;
}

export async function scriptSlot(
  id: string,
  runUrl?: string | null,
): Promise<{ episodeId: string; title: string; reused: boolean; lines: number; qa: string[] }> {
  const s = await slot(id);
  if (s.status !== "scripting")
    throw new SlotStateError(`The slot is ${s.status}, not scripting.`);
  const sql = db();
  if (runUrl)
    await sql`UPDATE episode_queue SET run_url = ${runUrl}, updated_at = now() WHERE id = ${id}`;
  // a retried slot whose episode already has a script: keep it (and its takes)
  if (s.episode_id) {
    const [has] = await sql<{ title: string; n: number }[]>`
      SELECT title, jsonb_array_length(lines) AS n FROM scripts WHERE project_id = ${s.episode_id} ORDER BY version DESC LIMIT 1`;
    if (has) {
      await move(id, "scripting", "voicing");
      return { episodeId: s.episode_id, title: has.title, reused: true, lines: has.n, qa: [] };
    }
  }
  const [rule] = await sql<
    ScheduleRow[]
  >`SELECT * FROM content_schedules WHERE id = ${s.schedule_id}`;
  const r = normalizeRule(rule ?? DEFAULT_RULE);
  let format = asFormat(s.format);
  // Affiliate Debate: the slot's own product, else the least recently used active one; none at all (or no migration
  // 022 yet) runs the slot as a regular Comedy Debate instead of failing it
  const affiliateLog: string[] = [];
  let product: import("./affiliate/affiliate").AffiliateProduct | null = null;
  if (format === "affiliate" && !affiliateEnabled()) {
    // the Affiliate UI is switched off (ENABLE_AFFILIATE / NEXT_PUBLIC_ENABLE_AFFILIATE): an older queued Affiliate slot
    // runs as a regular Comedy Debate
    format = "comedy_debate";
    affiliateLog.push("Affiliate is switched off: ran as a regular Comedy Debate.");
    await sql`UPDATE episode_queue SET format = 'comedy_debate', updated_at = now() WHERE id = ${id}`;
  }
  if (format === "affiliate") {
    const { listProducts, slotProductId } = await import("./affiliate/server");
    const { pickProduct, NO_PRODUCT_NOTE } = await import("./affiliate/affiliate");
    product = pickProduct(await listProducts(), await slotProductId(id));
    if (product) affiliateLog.push(`Affiliate Debate: selling "${product.name}" (${product.category})`);
    else {
      format = "comedy_debate";
      affiliateLog.push(NO_PRODUCT_NOTE);
      console.log(`[scheduler] slot ${id}: ${NO_PRODUCT_NOTE}`);
      await sql`UPDATE episode_queue SET format = 'comedy_debate', updated_at = now() WHERE id = ${id}`;
    }
  }
  let seed = s.topic_seed ?? (product ? product.problem_angle : null);
  if (!seed) {
    // this slot is already claimed (scripting), so ask Gemini for its own topic; a failure names the real cause
    let picked: { topic: string; source: string } | undefined;
    try {
      [picked] = await suggestTopics({ user_id: s.user_id, topic_hint: r.topic_hint }, [format]);
    } catch (e) {
      throw new Error(`No topic seed for this slot, and topic suggestion failed: ${(e instanceof Error ? e.message : String(e)).replace(/\.+$/, "")}. Add a topic to the slot, or fix the cause, then retry.`);
    }
    if (!picked) throw new Error("No topic seed for this slot, and no suggested topic passed the topic checks. Add a topic to the slot, then retry.");
    seed = picked.topic;
    await sql`UPDATE episode_queue SET topic_seed = ${seed}, topic_source = ${picked.source}, updated_at = now() WHERE id = ${id}`;
  }
  const episodeId = randomUUID();
  // every Gemini text call of this slot, for the run log's one-line cost summary
  const usage = usageTally();
  // props an earlier run of this slot already generated (Regenerate keeps them): reused when the slug comes back, only
  // when their PNG is still in the bucket
  const earlier = [...((s.handoff?.props ?? []) as FreshProp[]), ...((s.handoff?.reuseProps ?? []) as FreshProp[])].filter((p) => p.status === "done");
  const reuse = earlier.length
    ? reusableProps(earlier, await import("./attached-assets").then((m) => m.listAttachedAssets()).then((a) => a.props).catch(() => []))
    : new Map<string, string>();
  // the Showrunner Playbook (active rules, winning hooks, recent review complaints, the target line count)
  const { getPlaybook } = await import("./insights/server");
  const { playbookBlock } = await import("./insights/playbook");
  const { runQaGate, auditPrompt, AUDIT_SCHEMA, retentionProblems, SHOW_AUDIT_RULES } = await import("./insights/qa-gate");
  const { affiliateQaProblems, handoffNote, pinnedComment } = await import("./affiliate/affiliate");
  const playbook = await getPlaybook().catch((e) => {
    console.error(`[scheduler] slot ${id}: playbook unavailable (${e instanceof Error ? e.message : String(e)}); writing without it`);
    return null;
  });
  // the tunable target (12-16) is per format: Koran Kinetik inside 12-14, Comedy Debate 3 fewer inside 10-12 (default
  // 11). The prompt resolves it itself (targetFor), so it gets the raw tunable; the playbook block gets the result.
  const tunableTarget = playbook?.targetLines ?? null;
  const playbookText = playbook ? playbookBlock({ ...playbook, targetLines: targetFor(format, tunableTarget) }) : "";
  const formatMin = lineRange(format)[0];
  // the viral brief (Comedy Debate, Koran Kinetik): the hook archetype rotates across the user's recent episodes (stored
  // with their captions), never the one the last episode used
  const paced = format === "comedy_debate" || format === "koran_kinetik";
  const recentHooks = paced
    ? (
        await sql<{ a: string | null }[]>`
          SELECT platform_captions->'viral'->>'hookArchetype' AS a FROM content_projects
          WHERE user_id = ${s.user_id} AND platform_captions ? 'viral' ORDER BY created_at DESC LIMIT 8`
      ).map((x) => x.a)
    : [];
  const archetype = paced ? pickHookArchetype(recentHooks) : null;
  // concept consistency: the term the topic names is the one Ocu says (checked by the QA gate below), and the last
  // 5 episodes' concepts (their topic, title and Ocu's lines) are listed in the prompt so this one picks a fresh angle
  const targetConcepts = topicConcepts(seed);
  const recentConcepts = recentConceptTerms(await recentEpisodeTexts(s.user_id).catch(() => []));
  // the Show Bible script; a short or flat one is retried once with the problems spelled out, then the better kept
  type Attempt = {
    title: string;
    lines: ManualLine[];
    problems: string[];
    props: PropSpec[];
    names: Record<string, string>;
    rawCallouts: (string | null)[];
    brief: ViralBrief | null;
    briefProblems: string[];
    /** the illustrated backdrop (Gemini's pick, else the pillar's, else the topic's words) */
    scene: SceneId;
  };
  const write = async (strict: string[] | undefined, temperature: number): Promise<Attempt> => {
    const draft = await geminiJson<DraftScript>(
      showBiblePrompt({
        format,
        label: FORMATS[format].label,
        brief: FORMATS[format].brief,
        seed,
        strict,
        playbook: playbookText,
        targetLines: tunableTarget,
        product,
        viral: archetype,
        concepts: { target: targetConcepts, recent: recentConcepts },
      }),
      showSchema(paced),
      // the Show Bible script (and its single QA rewrite) thinks at thinkingLevel LOW (gemini-core.ts THINKING.script)
      { temperature, thinking: "script", onUsage: usage.add },
    );
    const props = parsePropSpecs(draft.propSpecs); // at most 2 (MAX_EPISODE_PROPS)
    // an unchanged slug from an earlier run of this slot keeps its generated prop (no second image call)
    const names = propNamesFor(props, episodeId, reuse);
    const clean = sanitizeScript({ ...draft, lines: mapPropSlugs(draft.lines ?? [], names) }, { fresh: Object.values(names) }, seed.slice(0, 80), 1);
    const vb = archetype ? normalizeBrief(draft.viral, { archetype, format, topic: seed }) : null;
    let lines = withCta(clean.lines, format);
    // an appended stock outro becomes the brief's send-target CTA when that fits 3.5 s
    const send = vb && lines.at(-1) === CTA_LINE ? ctaFor(vb.brief.sendTarget) : null;
    if (send) lines = [...lines.slice(0, -1), { ...CTA_LINE, text: send, subtitle: "Send this to someone who needs it!" }];
    const used = props.filter((p) => lines.some((l) => l.prop_tag === names[p.slug]));
    // the callouts as Gemini wrote them (the cleaner cuts them to 4 words; the QA gate must see the long ones), lined
    // up with the cleaned lines (the same lines sanitizeScript keeps, then null for an appended CTA)
    const rawCallouts = (draft.lines ?? [])
      .slice(0, 20)
      .filter((d) => (d.speaker === "uco" || d.speaker === "ocu") && String(d.text ?? "").trim())
      .map((d) => (d.thought === true || d.thought_bubble === true || String(d.pose ?? d.emotion ?? "").toLowerCase() === "thought" ? null : (d.callout ?? null)));
    while (rawCallouts.length < lines.length) rawCallouts.push(null);
    const scene = sceneFor({ scene: draft.scene, pillar: pillarOfSource(s.topic_source), topic: seed });
    return { scene, title: clean.title, lines, problems: [...showBibleProblems(lines, format), ...conceptProblems(topicConcepts(seed, vb?.brief), lines)], props: used, names, rawCallouts, brief: vb?.brief ?? null, briefProblems: vb?.problems ?? [] };
  };
  let best: Attempt | null = null;
  let lastError = "";
  for (const strict of [false, true]) {
    if (strict && best && !best.problems.length) break;
    try {
      const prev: Attempt | null = best;
      const kept: Attempt = betterAttempt(prev, await write(strict ? (prev?.problems ?? [lastError || "the script was unusable"]) : undefined, strict ? 0.6 : 0.85));
      best = kept;
      console.log(`[scheduler] slot ${id} script attempt ${strict ? 2 : 1}: ${kept.lines.length} lines${kept.problems.length ? `, problems: ${kept.problems.join("; ")}` : ", accepted"}`);
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e);
      console.error(`[scheduler] slot ${id} script attempt ${strict ? 2 : 1} failed: ${lastError}`);
    }
  }
  // the pre-render QA gate: deterministic checks + the playbook audit; a failing script is regenerated ONCE with the
  // critique, and both passes go in the slot's run log
  let qa: string[] = [...affiliateLog];
  if (best) {
    const rules = playbook?.lessons.map((l) => l.rule_text) ?? [];
    const gate = await runQaGate({
      draft: best,
      rules,
      showRules: paced ? [...SHOW_AUDIT_RULES, OPEN_LOOP_AUDIT_RULE] : SHOW_AUDIT_RULES,
      audit: (lines, r) => geminiJson<{ pass: boolean; violations: string[] }>(auditPrompt(lines, r), AUDIT_SCHEMA, { temperature: 0.1, thinking: "utility", onUsage: usage.add }),
      // retention (line window, cold hook, ≤ 2 lecture beats in a row, ≤ 4-word callouts, silent thoughts, a sharp
      // payoff + share CTA); the Affiliate Debate also: no pitch in lines 1-2, a real problem setup, a basket CTA; the
      // viral brief and the hard Viral Readiness checks (stop-power hook, held open loop, send-target CTA, no slow outro)
      extra: (lines, d) => [
        ...retentionProblems(lines, { format, rawCallouts: d.rawCallouts }),
        ...(product ? affiliateQaProblems(lines, product) : []),
        ...(d.brief ? [...d.briefProblems, ...viralReadiness(lines, d.brief, { format }).hardProblems] : []),
        // the topic's (or the brief's) named concept, said by Ocu word for word, never swapped for another one
        ...conceptProblems(topicConcepts(seed, d.brief), lines),
      ],
      regenerate: (critique) => write([...critique.map((c) => `QA: ${c}`), ...best!.problems], 0.6),
    });
    qa = [...qa, ...gate.log];
    // the repair still has to be a usable Show Bible script: keep it only when it isn't shorter than the minimum
    if (gate.final !== best && gate.final.lines.length >= formatMin) best = gate.final;
  }
  // the final script's Viral Readiness score (all 5 criteria), for the run log and the stored meta
  let readiness: ViralReadiness | null = null;
  if (best?.brief) {
    readiness = viralReadiness(best.lines, best.brief, { format });
    qa.push(viralLog(readiness));
  }
  if (!best) throw new Error(lastError || "Gemini returned no script.");
  if (best.lines.length < formatMin) throw new Error(`Gemini wrote only ${best.lines.length} lines twice (a scheduled ${FORMATS[format].label} needs at least ${formatMin}). Retry or regenerate the slot.`);
  const script = { title: best.title, lines: best.lines };
  const missing = missingProps(script.lines, Object.values(best.names));
  if (missing.length) throw new Error(`The script names props that don't exist: ${missing.join(", ")}.`); // never happens: sanitizeScript resolves every tag
  const title = script.title;
  // the 4-platform viral caption pack: Gemini writes it, every field is checked against its platform rule, and a
  // field that breaks one (or the whole pack, when Gemini fails) comes from the rule-based pack
  const pack = await writeCaptionPack({ title, hook: hookLine(script.lines), topic: seed, brief: best.brief, concept: topicConcepts(seed, best.brief)[0]?.term ?? null }, script.lines, usage.add);
  qa.push(pack.log);
  // the episode's fresh props: reused ones are already done, the rest go to the image model next (worker prop steps)
  const freshProps = freshPropsFor(best.props, best.names, reuse);
  const reusedCount = freshProps.filter((x) => x.status === "done").length;
  qa.push(`Scene: ${best.scene}`);
  qa.push(usage.line({ generated: freshProps.length - reusedCount, reused: reusedCount }));
  for (const l of qa) console.log(`[scheduler] slot ${id} ${l}`);
  const viral: ViralMeta | null = best.brief
    ? { ...best.brief, pinnedComment: pack.captions.tiktok.pinned_comment ?? null, readiness: readiness ? { score: readiness.score, weak: weakCriteria(readiness) } : null }
    : null;
  const [d] = await sql<{ id: string }[]>`
    INSERT INTO content_directions (user_id, title, prompt, platforms, formats)
    VALUES (${s.user_id}, ${title.slice(0, 80)}, ${seed}, '{tiktok,instagram,youtube,facebook}'::platform_t[], '{short_video}') RETURNING id`;
  const settings = {
    tiktok: { enabled: false }, // TikTok is a hand-off (caption + download): the app doesn't post it unattended
    youtube: {
      enabled: r.target_platforms.includes("youtube"),
      privacy: "public",
    },
    instagram: { enabled: r.target_platforms.includes("instagram") },
    facebook: { enabled: r.target_platforms.includes("facebook") },
  };
  const [p] = await sql<{ id: string }[]>`
    INSERT INTO content_projects (id, user_id, direction_id, title, format, target_platforms, status, video_style, voice_provider, publish_settings)
    VALUES (${episodeId}, ${s.user_id}, ${d.id}, ${title.slice(0, 80)}, 'short_video', '{tiktok,instagram,youtube,facebook}'::platform_t[], 'awaiting_recording',
            ${r.visual_style}, ${r.voice_provider}, ${sql.json(settings as never)}) RETURNING id`;
  const seconds = Math.max(20, Math.min(95, Math.round(script.lines.reduce((n, l) => n + l.text.split(/\s+/).length, 0) / 2.6)));
  await sql`
    INSERT INTO scripts (project_id, version, title, target_duration_s, lines, sources, feedback, direction, custom, approved_at)
    VALUES (${p.id}, 1, ${title}, ${seconds}, ${sql.json(script.lines as never)}, '[]',
            ${`Autonomous scheduler: ${FORMATS[format].label}, Uco & Ocu Show Bible, written by Gemini from the topic seed "${seed}".${best.problems.length ? ` Still short of the Show Bible after one retry: ${best.problems.join("; ")}.` : ""}${qa.length ? ` ${qa.join(" | ")}.` : ""}`},
            ${showDirection(r.visual_style, best.scene)}, true, now())`;
  await saveCaptions(p.id, viral ? { ...pack.captions, viral } : pack.captions);
  // the Affiliate Debate's distribution copy (real links or explicit placeholders), and the product marked used once
  if (product) {
    const { saveEpisodeAffiliate } = await import("./affiliate/server");
    await saveEpisodeAffiliate(p.id, product.id, pinnedComment(product, product.problem_angle), handoffNote(product));
  }
  // the episode's fresh props (above), generated by the worker next (prop-plan / prop-generate / prop-finish)
  await sql`UPDATE episode_queue SET episode_id = ${p.id}, handoff = ${sql.json({ props: freshProps } as never)}, updated_at = now() WHERE id = ${id}`;
  await move(id, "scripting", "voicing");
  return { episodeId: p.id, title, reused: false, lines: script.lines.length, qa };
}

// ------------------------------------------------------------------ step 2: voices (a few lines per call)
/**
 * Step 2, voices. Both Gemini providers voice up to `max` lines per call with gemini-3.8-flash-tts, one at a time,
 * paced at ≤ 9 requests a minute with a 429 retried 3 times (voice/tts-pacing.ts), so an episode stays on one
 * expressive engine from line 1 to the last (Own Voice: the acted base takes then go to RVC). Only a 429 that
 * survives its retries hands the rest to the worker's Edge TTS (the emergency fallback). Lines that already have a
 * take are never voiced again. `trims`: each new take's tail cut ("line 3: 4120 → 3870 ms"), for the worker log.
 */
export async function voiceSlot(id: string, max = 4): Promise<{ voiced: number; remaining: number; total: number; rvc: boolean; engine: "gemini" | "edge"; note: string | null; trims: string[] }> {
  const s = await slot(id);
  if (s.status !== "voicing" || !s.episode_id) throw new SlotStateError(`The slot is ${s.status}, not voicing.`);
  const { getBooth } = await import("./recordings");
  const { linesToVoice } = await import("./voice/acting");
  const { getEpisodeVoice } = await import("./voice/settings");
  const { isQuotaError, schedulerVoiceEngine } = await import("./voice/edge");
  const booth = await getBooth(s.user_id, s.episode_id);
  if (!booth?.script) throw new Error("The slot's episode has no script.");
  const todo = linesToVoice(booth.lines, (i) => Boolean(booth.recorded[i]), "missing");
  const v = await getEpisodeVoice(s.episode_id);
  // for the progress bar: every line of the episode, and whether RVC (Own Voice) follows
  const total = booth.lines.length;
  const rvc = v.provider === "gemini_tts_rvc";
  await db()`UPDATE episode_queue SET updated_at = now() WHERE id = ${id}`;
  if (!todo.length) {
    await db()`UPDATE content_projects SET status = 'recorded', updated_at = now() WHERE id = ${s.episode_id}`;
    return { voiced: 0, remaining: 0, total, rvc, engine: schedulerVoiceEngine(v.provider), note: null, trims: [] };
  }
  // a provider the scheduler doesn't offer: the worker's Edge TTS
  if (schedulerVoiceEngine(v.provider) === "edge") {
    return { voiced: 0, remaining: todo.length, total, rvc, engine: "edge", note: `Edge TTS makes the ${todo.length} take(s) in the worker.`, trims: [] };
  }
  const { voiceTake } = await import("./voice/providers");
  let voiced = 0;
  const trims: string[] = [];
  // one line at a time: the requests are paced (≤ 9 a minute), so parallel calls would only queue
  for (const l of todo.slice(0, max)) {
    const r = await voiceTake({ userId: s.user_id, projectId: s.episode_id!, scriptId: booth.script!.id, lineIndex: l.index, line: l, provider: v.provider, preset: v.preset }).catch(
      (e: Error) => ({ ok: false as const, message: e.message }),
    );
    if (!r.ok) {
      const message = (r as { message: string }).message;
      if (isQuotaError(message)) {
        const note = `Gemini TTS quota hit after paced retries (${message.slice(0, 200)}). Edge TTS fallback used for the remaining ${todo.length - voiced} line(s).`;
        console.warn(`[scheduler] slot ${id}: ${note}`);
        return { voiced, remaining: todo.length - voiced, total, rvc, engine: "edge", note, trims };
      }
      throw new Error(`Voicing line ${l.index + 1} failed: ${message}`);
    }
    voiced++;
    const t = (r as { trim?: { originalMs: number; keptMs: number; summary: string; payload: string } }).trim;
    if (t) {
      trims.push(`line ${l.index + 1}: ${t.originalMs} → ${t.keptMs} ms (tail cut ${t.originalMs - t.keptMs} ms)`);
      // the first 3 lines: what Gemini sent and what the classifier saw in the last 500 ms
      if (l.index < 3) trims.push(`line ${l.index + 1} detail: payload ${t.payload}; tail ${t.summary}`);
    }
  }
  const remaining = todo.length - voiced;
  if (!remaining) await db()`UPDATE content_projects SET status = 'recorded', updated_at = now() WHERE id = ${s.episode_id}`;
  return { voiced, remaining, total, rvc, engine: "gemini", note: null, trims };
}

// ------------------------------------------------------------------ step 2b: Edge TTS in the worker
async function edgeContext(id: string) {
  const s = await slot(id);
  if (s.status !== "voicing" || !s.episode_id) throw new SlotStateError(`The slot is ${s.status}, not voicing.`);
  const { getBooth } = await import("./recordings");
  const { getEpisodeVoice } = await import("./voice/settings");
  const booth = await getBooth(s.user_id, s.episode_id);
  if (!booth?.script) throw new Error("The slot's episode has no script.");
  return { s, booth, script: booth.script, voice: await getEpisodeVoice(s.episode_id) };
}

/** The Edge TTS jobs for the slot's lines that still have no take (text with the phonetic fixes, rate, pitch). */
export async function edgePlan(id: string) {
  const { booth } = await edgeContext(id);
  const { EDGE_VOICE, edgeJobs } = await import("./voice/edge");
  const { getOverrides } = await import("./insights/server");
  const overrides = await getOverrides().catch(() => []);
  return { voice: EDGE_VOICE, lines: edgeJobs(booth.lines as never, (i) => Boolean(booth.recorded[i]), overrides) };
}

const linePrefix = (episodeId: string, scriptId: string, lineIndex: number, speaker: string) =>
  `${episodeId}/${scriptId}/line-${String(lineIndex + 1).padStart(2, "0")}-${speaker}-edge-`;

/**
 * A one-time upload URL for one line's Edge TTS take (an MP3 when the worker asks for ext "mp3", else a WAV from an
 * older worker), or skip when the line got a take meanwhile.
 */
export async function edgeUpload(id: string, lineIndex: number, ext?: unknown): Promise<{ skip: true } | { skip: false; url: string; path: string }> {
  const { s, booth, script } = await edgeContext(id);
  const line = booth.lines[lineIndex];
  if (!line || !Number.isInteger(lineIndex)) throw new Error("Unknown line.");
  if (booth.recorded[lineIndex]) return { skip: true };
  const { signedUploadUrl } = await import("./storage");
  const { asTakeExt } = await import("./takeFormat");
  const path = `${linePrefix(s.episode_id!, script.id, lineIndex, line.speaker)}${Date.now()}.${asTakeExt(ext)}`;
  return { skip: false, url: await signedUploadUrl(path), path };
}

/**
 * Registers an uploaded Edge TTS take as the line's selected take. The mark (and the prosody in it) is worked out
 * here from the line and the episode's provider, never taken from the worker. A line that got a take meanwhile keeps it.
 */
export async function edgeFinish(id: string, b: { lineIndex: number; path: string; durationMs: number | null }): Promise<{ stored: boolean; remaining: number }> {
  const { s, booth, script, voice } = await edgeContext(id);
  const line = booth.lines[b.lineIndex];
  if (!line || !Number.isInteger(b.lineIndex)) throw new Error("Unknown line.");
  const prefix = linePrefix(s.episode_id!, script.id, b.lineIndex, line.speaker);
  const { WORKER_TAKE_TAIL, takeMimeOf } = await import("./takeFormat");
  if (typeof b.path !== "string" || !b.path.startsWith(prefix) || !WORKER_TAKE_TAIL.test(b.path.slice(prefix.length))) throw new Error("Unknown upload.");
  const { objectSize } = await import("./storage");
  const size = await objectSize(b.path);
  if (!size) throw new Error(`The Edge TTS take for line ${b.lineIndex + 1} didn't arrive.`);
  const { edgeMark, edgeProsody } = await import("./voice/edge");
  const mark = edgeMark(voice.provider, edgeProsody(line));
  const durationMs = Number.isFinite(b.durationMs) ? Math.round(b.durationMs!) : null;
  let stored = false;
  await db().begin(async (tx) => {
    const [has] = await tx<{ n: number }[]>`SELECT count(*)::int AS n FROM recordings WHERE script_id = ${script.id} AND line_index = ${b.lineIndex} AND is_selected`;
    if (has.n) return; // cached audio wins
    const [{ take }] = await tx<{ take: number }[]>`SELECT COALESCE(max(take), 0) + 1 AS take FROM recordings WHERE script_id = ${script.id} AND line_index = ${b.lineIndex}`;
    await tx`
      INSERT INTO recordings (project_id, script_id, line_index, speaker, take, storage_path, mime_type, size_bytes, duration_ms, source, ai_prompt, is_selected)
      VALUES (${s.episode_id!}, ${script.id}, ${b.lineIndex}, ${line.speaker}, ${take}, ${b.path}, ${takeMimeOf(b.path)}, ${size}, ${durationMs}, 'ai', ${mark}, true)`;
    stored = true;
  });
  // lines still without a take after this one
  const remaining = booth.lines.filter((l) => !booth.recorded[l.index] && l.index !== b.lineIndex).length;
  await db()`UPDATE episode_queue SET updated_at = now() WHERE id = ${id}`;
  return { stored, remaining };
}

// ------------------------------------------------------------------ step 1b: the episode's fresh props
/** A PNG file (its 8-byte signature), not an HTML page or an error body. */
export const isPng = (b: Buffer | Uint8Array) => b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a;

async function propContext(id: string) {
  const s = await slot(id);
  if (s.status !== "voicing" || !s.episode_id) throw new SlotStateError(`The slot is ${s.status}, not voicing.`);
  return { s, episodeId: s.episode_id, props: (s.handoff?.props ?? []) as FreshProp[] };
}

async function setProp(id: string, name: string, patch: Partial<FreshProp>) {
  const s = await slot(id);
  const props = ((s.handoff?.props ?? []) as FreshProp[]).map((p) => (p.name === name ? { ...p, ...patch } : p));
  // never silent: a failed prop leaves a short warning on the slot (shown on its card), the render still finishes
  const propWarning = propWarningFor(props);
  await db()`UPDATE episode_queue SET handoff = ${db().json({ ...(s.handoff ?? {}), props, propWarning } as never)}, updated_at = now() WHERE id = ${id}`;
}

/**
 * A failed prop: its lines show no prop ("none") instead, never an unrelated stand-in, and the no-dead-air rule runs
 * again so the lines it left empty get a callout. The takes are untouched (only visual fields change).
 */
async function dropPropFromScript(episodeId: string, name: string, keep: string[]) {
  const sql = db();
  const [sc] = await sql<{ id: string; lines: ManualLine[] }[]>`SELECT id, lines FROM scripts WHERE project_id = ${episodeId} ORDER BY version DESC LIMIT 1`;
  if (!sc) return;
  await sql`UPDATE scripts SET lines = ${sql.json(fillDeadAir(dropProp(sc.lines, name), keep) as never)} WHERE id = ${sc.id}`;
}
/** The episode's props that are still usable once `name` failed. */
const stillUsable = (props: FreshProp[], name: string) => props.filter((p) => p.name !== name && p.status !== "failed").map((p) => p.name);

/** The props still to make: name (the stored prop name, also on the beats) and the full image prompt. */
export async function propPlan(id: string) {
  let { props } = await propContext(id);
  // a retried slot: a pending prop whose PNG already arrived is done, never sent to the image model again
  if (props.some((p) => p.status === "pending")) {
    const { listAttachedAssets } = await import("./attached-assets");
    const have = alreadyGenerated(props, (await listAttachedAssets().catch(() => ({ props: [] as string[] }))).props);
    for (const name of have) {
      await setProp(id, name, { status: "done" });
      console.log(`[scheduler] slot ${id} prop ${name}: already generated on an earlier run, reused (no image call)`);
    }
    if (have.length) props = props.map((p) => (have.includes(p.name) ? { ...p, status: "done" } : p));
  }
  return { props: props.filter((p) => p.status === "pending").map((p) => ({ name: p.name, slug: p.slug, prompt: p.prompt })) };
}

/**
 * Generates one prop with the image model (the app holds GEMINI_API_KEY; the worker never does), passing two of the
 * repo's own props as style references, and returns a short-lived URL to the raw image for the worker's cut-out.
 * A failure doesn't fail the slot: the prop is dropped (its beats show none) and the reason is returned.
 */
export async function propGenerate(id: string, name: string, origin: string): Promise<{ ok: true; data: string; mime: string; model: string } | { ok: false; error: string }> {
  const { episodeId, props } = await propContext(id);
  const prop = props.find((p) => p.name === name && p.status === "pending");
  if (!prop) return { ok: false, error: "Unknown or finished prop." };
  try {
    // two of the repo's own props as style references (public files, fetched from this app). Only real PNGs are
    // sent: a login page or an error page sent as an image is what made every prop fail with "Unable to process input
    // image" on the first live run
    const refs: { mime: string; data: Buffer }[] = [];
    for (const file of (manifest.props as string[]).filter((f) => f.endsWith(".png")).slice(0, 2)) {
      const r = await fetch(new URL(`/props/${file}`, origin), { signal: AbortSignal.timeout(15_000), redirect: "manual" }).catch(() => null);
      const data = r?.ok ? Buffer.from(await r.arrayBuffer()) : null;
      if (data && isPng(data)) refs.push({ mime: "image/png", data });
      else console.warn(`[scheduler] prop ${name}: style reference ${file} skipped (${r ? `${r.status} ${r.headers.get("content-type") ?? ""}` : "unreachable"})`);
    }
    // the object alone, never words on it: any "showing Rp 35.000" / "labelled ..." the writer added is stripped, and
    // PROP_STYLE forbids text, numbers and logos outright (numbers belong on the stat card and callouts)
    const propPrompt = `${textFreePropPrompt(prop.prompt) || "a simple everyday object"}. ${PROP_STYLE}`;
    let img;
    try {
      img = await geminiImage(propPrompt, refs);
    } catch (e) {
      // the model refused a reference image: once more without references (style from the prompt alone)
      if (!refs.length || !/input image|INVALID_ARGUMENT/i.test(String(e))) throw e;
      console.warn(`[scheduler] prop ${name}: ${e instanceof Error ? e.message : e}; retrying without style references`);
      img = await geminiImage(propPrompt, []);
    }
    // straight back to the worker (base64), no storage step: the first live run lost every prop when the private
    // bucket refused Gemini's JPEG ("mime type image/jpeg is not supported"); the worker's cut-out makes the PNG
    if (img.data.byteLength > 3_000_000) throw new Error(`the generated image is ${(img.data.byteLength / 1e6).toFixed(1)} MB, too big to hand over`);
    console.log(`[scheduler] slot ${id} prop ${name}: ${img.model} returned ${img.mime}, ${(img.data.byteLength / 1024).toFixed(0)} KB, ${refs.length} style reference(s); ${img.usage.input} input / ${img.usage.output} output / ${img.usage.thoughts} thoughts tokens`);
    return { ok: true, data: img.data.toString("base64"), mime: img.mime, model: img.model };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    console.error(`[scheduler] slot ${id} prop ${name} failed: ${error}`);
    await setProp(id, name, { status: "failed", error: error.slice(0, 300) });
    await dropPropFromScript(episodeId, name, stillUsable(props, name));
    return { ok: false, error };
  }
}

/** A one-time upload URL for the cut-out PNG, in the public custom-assets bucket the renderer loads props from. */
export async function propUpload(id: string, name: string): Promise<{ url: string; path: string }> {
  const { props } = await propContext(id);
  if (!props.some((p) => p.name === name)) throw new Error("Unknown prop.");
  const { ASSET_BUCKET, ensureAssetBucket } = await import("./attached-assets");
  const { signedUploadUrl } = await import("./storage");
  await ensureAssetBucket();
  const path = `props/${name}.png`;
  return { url: await signedUploadUrl(path, ASSET_BUCKET, true), path };
}

/** The worker is done with one prop: kept when the PNG arrived, otherwise dropped to none (with the reason). */
export async function propFinish(id: string, name: string, ok: boolean, error?: string): Promise<{ status: "done" | "failed" }> {
  const { episodeId, props } = await propContext(id);
  if (!props.some((p) => p.name === name)) throw new Error("Unknown prop.");
  if (ok) {
    const { listAttachedAssets } = await import("./attached-assets");
    if ((await listAttachedAssets()).props.includes(`${name}.png`)) {
      await setProp(id, name, { status: "done" });
      return { status: "done" };
    }
    error = "the cut-out PNG didn't arrive";
  }
  await setProp(id, name, { status: "failed", error: (error ?? "failed").slice(0, 300) });
  await dropPropFromScript(episodeId, name, stillUsable(props, name));
  return { status: "failed" };
}

// ------------------------------------------------------------------ step 3: render (in the same workflow run)
/** Opens a render job for the worker's render.mts (and rvc-stage.mts when the voice is Own Voice). */
export async function startSlotRender(
  id: string,
): Promise<{ episodeId: string; jobId: string; voice: "rvc" | "none"; voiceProvider: VoiceProvider }> {
  const s = await slot(id);
  if (s.status !== "voicing" || !s.episode_id)
    throw new SlotStateError(`The slot is ${s.status}, not voicing.`);
  const { ownVoicePlan } = await import("./render-jobs");
  const { missingModelMessage } = await import("./renderWorker");
  const plan = await ownVoicePlan(s.episode_id);
  if (plan.missing.length) throw new Error(missingModelMessage(plan.missing));
  // the schedule's visual style goes through to the render (also for older drafts made as 2D Vertical Comic)
  const [rule] = await db()<ScheduleRow[]>`SELECT * FROM content_schedules WHERE id = ${s.schedule_id}`;
  const style = normalizeRule(rule ?? DEFAULT_RULE).visual_style;
  await db()`UPDATE content_projects SET video_style = ${style}, updated_at = now() WHERE id = ${s.episode_id}`;
  // drafts scripted with an earlier scheduler direction get the current one (BGM, natural pacing); only the
  // scheduler's own direction (it starts with the outro line), never one a person wrote
  // (the episode's "Scene: <slug>" line is kept)
  const [cur] = await db()<{ direction: string | null }[]>`SELECT direction FROM scripts WHERE project_id = ${s.episode_id} ORDER BY version DESC LIMIT 1`;
  await db()`UPDATE scripts SET direction = ${showDirection(style, sceneOfDirection(cur?.direction))} WHERE project_id = ${s.episode_id} AND custom AND (direction IS NULL OR direction LIKE ${LEGACY_SHOW_DIRECTION + "%"})`;
  const [job] = await db()<
    { id: string }[]
  >`INSERT INTO render_jobs (project_id) VALUES (${s.episode_id}) RETURNING id`;
  await db()`UPDATE episode_queue SET render_job_id = ${job.id}, updated_at = now() WHERE id = ${id}`;
  await move(id, "voicing", "rendering");
  return {
    episodeId: s.episode_id,
    jobId: job.id,
    // the workflow reads both: RVC setup and checkpoint downloads run only for gemini_tts_rvc with takes to convert
    voice: plan.stage,
    voiceProvider: plan.provider,
  };
}

// ------------------------------------------------------------------ step 4: distribution
/**
 * The video is uploaded: queue YouTube / Instagram / Facebook (whichever the schedule targets and has connected) at the
 * slot time, and keep the TikTok hand-off (caption + download on the Schedule page). → ready_to_post (or published).
 */
export async function finishSlot(
  id: string,
): Promise<{ status: QueueStatus; handoff: Handoff }> {
  const s = await slot(id);
  if (s.status !== "rendering" || !s.episode_id)
    throw new SlotStateError(`The slot is ${s.status}, not rendering.`);
  const sql = db();
  const [video] = await sql<{ id: string }[]>`
    SELECT id FROM episode_videos WHERE project_id = ${s.episode_id} AND created_at >= ${s.started_at ?? new Date(0)} ORDER BY created_at DESC LIMIT 1`;
  if (!video)
    throw new Error(
      "The render finished but no video arrived. Retry the slot.",
    );
  if (s.render_job_id)
    await sql`UPDATE render_jobs SET status = 'done', progress = 100, stage = NULL, updated_at = now() WHERE id = ${s.render_job_id} AND status NOT IN ('done', 'failed')`;
  const [rule] = await sql<
    ScheduleRow[]
  >`SELECT * FROM content_schedules WHERE id = ${s.schedule_id}`;
  const targets = normalizeRule(rule ?? DEFAULT_RULE).target_platforms;
  const wanted = AUTO_TARGETS.filter((t) => targets.includes(t));
  const connected = await sql<{ platform: string }[]>`
    SELECT DISTINCT platform FROM social_accounts WHERE user_id = ${s.user_id} AND is_active AND external_account_id NOT LIKE 'demo-%'`;
  const have = new Set(connected.map((c) => c.platform));
  const postAt = new Date(Math.max(Date.now(), s.scheduled_for.getTime()));
  const { queuePublish, drain } = await import("./publish/engine");
  const queued = wanted.some((t) => have.has(t))
    ? await queuePublish({
        userId: s.user_id,
        projectId: s.episode_id,
        at: postAt.getTime() > Date.now() + 60_000 ? postAt : null,
      })
    : [];
  const [proj] = await sql<{ platform_captions: PlatformCaptions | null; pinned_comment: string | null }[]>`
    SELECT platform_captions, pinned_comment FROM content_projects WHERE id = ${s.episode_id}`;
  const { defaultText } = await import("./publish/captions");
  const tiktokText =
    targets.includes("tiktok_drafts") && proj?.platform_captions
      ? handoffCaption(
          defaultText("tiktok", proj.platform_captions as never).text,
          asFormat(s.format),
        )
      : null;
  const pinned = targets.includes("tiktok_drafts") ? (proj?.pinned_comment?.trim() || proj?.platform_captions?.tiktok?.pinned_comment?.trim() || null) : null;
  const handoff: Handoff = {
    tiktokCaption: tiktokText,
    pinnedComment: pinned,
    queued,
    postAt: postAt.toISOString(),
    notConnected: wanted.filter((t) => !have.has(t)),
    ...(s.handoff?.props ? { props: s.handoff.props, propWarning: s.handoff.propWarning ?? null } : {}),
  };
  await sql`UPDATE episode_queue SET handoff = ${sql.json(handoff as never)}, updated_at = now() WHERE id = ${id}`;
  const next = statusAfterPublishing({
    targets,
    queued,
    published: [],
    failed: [],
  });
  await move(id, "rendering", next);
  await db()`UPDATE episode_queue SET progress_stage = 'done', progress_percent = 100, progress_detail = ${next === "published" ? "Published" : "Ready to post"}, progress_updated_at = now() WHERE id = ${id}`;
  if (queued.length && postAt.getTime() <= Date.now() + 60_000) {
    const { after } = await import("next/server");
    after(() => drain().catch(() => {}));
  }
  return { status: next, handoff };
}

/** The worker failed somewhere: the slot (and an open render job) become failed with the reason. */
export async function failSlot(
  id: string,
  error: string,
  runUrl?: string | null,
) {
  const s = await slot(id);
  if (s.status === "published" || s.status === "failed") return;
  if (s.render_job_id)
    await db()`UPDATE render_jobs SET status = 'failed', error = ${error.slice(0, 500)}, updated_at = now() WHERE id = ${s.render_job_id} AND status NOT IN ('done', 'failed')`;
  await move(id, s.status, "failed", { error, runUrl });
}

/** "Run slot now": starts the scheduler workflow for one slot (GITHUB_DISPATCH_TOKEN, the same token as Render video). */
export async function dispatchSlot(userId: string, id: string) {
  const s = await slot(id);
  if (s.user_id !== userId) throw new Error("Unknown slot.");
  if (s.status !== "queued")
    throw new Error(
      s.status === "failed"
        ? "Retry the slot first."
        : "That slot is already running or done.",
    );
  const token = process.env.GITHUB_DISPATCH_TOKEN?.trim();
  if (!token) throw new Error("GITHUB_DISPATCH_TOKEN isn't set in Vercel yet.");
  // the card shows its "Starting GitHub worker..." bar (and the page starts polling) from this click, before GitHub
  // answers; if GitHub refuses, the bar is cleared again and the reason is shown
  await db()`UPDATE episode_queue SET progress_percent = NULL, progress_stage = 'starting', progress_detail = 'Starting GitHub worker...', progress_updated_at = now() WHERE id = ${id} AND status = 'queued'`;
  const repo = process.env.GITHUB_REPO?.trim() || "workwithyosua-coder/contentmaker";
  const api = process.env.GITHUB_API_BASE?.trim() || "https://api.github.com"; // override only for tests
  const res = await fetch(`${api}/repos/${repo}/actions/workflows/autonomous-scheduler.yml/dispatches`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
    body: JSON.stringify({ ref: "main", inputs: { slot_id: id } }),
  }).catch((e: Error) => ({ ok: false, status: 0, statusText: e.message }) as Response);
  if (!res.ok) {
    await db()`UPDATE episode_queue SET progress_percent = NULL, progress_stage = NULL, progress_detail = NULL, progress_updated_at = NULL WHERE id = ${id} AND status = 'queued' AND progress_stage = 'starting'`;
    throw new Error(
      res.status === 401 || res.status === 403 || res.status === 404
        ? "GitHub rejected the token. Check GITHUB_DISPATCH_TOKEN (Actions: read and write)."
        : `GitHub refused to start the run (${res.status || res.statusText}).`,
    );
  }
}

/**
 * A progress report from the worker (validated by normalizeProgress). Applied only while the slot is being made (or
 * starting): a late report never moves a finished or failed slot, so a failed card keeps the point where it stopped.
 */
export async function setProgress(id: string, u: ProgressUpdate): Promise<{ applied: boolean }> {
  const r = await db()`
    UPDATE episode_queue SET progress_stage = ${u.stage}, progress_percent = ${u.percent}, progress_detail = COALESCE(${u.detail}, progress_detail),
      progress_updated_at = now(), updated_at = now()
    WHERE id = ${id} AND (status IN ('scripting', 'voicing', 'rendering') OR (status = 'queued' AND progress_stage = 'starting'))`;
  return { applied: r.count > 0 };
}
