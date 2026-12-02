// The Schedule page guardrails against Postgres: Bump overdue to next window, Skip overdue slots and Clear direction
// change exactly the rows they should (overdue queued slots, the saved topic direction) and nothing else (published,
// running, future queued and Starting slots stay as they were). Run:
//   DATABASE_URL=… tsx --conditions=react-server --tsconfig tsconfig.json tests/integration/schedule-guardrails.test.mts
import assert from "node:assert/strict";

const { db } = await import("../../src/lib/db.ts");
const { bumpOverdue, clearTopicDirection, overdueCount, skipOverdue } = await import("../../src/lib/scheduler-server.ts");
const { LEAD_MINUTES, SKIPPED_MESSAGE } = await import("../../src/lib/scheduler.ts");

const sql = db();
const [owner] = await sql`SELECT id FROM users ORDER BY created_at LIMIT 1`;
await sql`DELETE FROM content_schedules WHERE user_id = ${owner.id}`;
const [sc] = await sql`
  INSERT INTO content_schedules (user_id, cadence, slots_per_day, slot_times, format_mix, topic_hint, auto_execute)
  VALUES (${owner.id}, 'daily', 2, '{11:00,19:00}', '{comedy_debate,koran_kinetik}', 'mandi malam, air alkali, jus detox', false) RETURNING id`;

const hours = (h: number) => new Date(Date.now() + h * 3600_000);
type Row = { id: string; status: string; scheduled_for: Date; topic_seed: string | null; topic_source: string | null; format: string; error_message: string | null };
async function slot(label: string, status: string, when: Date, extra: { progress_stage?: string } = {}) {
  const [r] = await sql<{ id: string }[]>`
    INSERT INTO episode_queue (schedule_id, user_id, scheduled_for, slot_index, format, status, topic_seed, topic_source, progress_stage, progress_updated_at)
    VALUES (${sc.id}, ${owner.id}, ${when}, 0, 'comedy_debate', ${status}, ${`Topik ${label}`}, 'manual', ${extra.progress_stage ?? null}, ${extra.progress_stage ? new Date() : null}) RETURNING id`;
  return r.id;
}
const all = async () => new Map((await sql<Row[]>`SELECT id, status, scheduled_for, topic_seed, topic_source, format, error_message FROM episode_queue WHERE schedule_id = ${sc.id}`).map((r) => [r.id, r]));

// two overdue queued slots, plus everything that must never move
const late1 = await slot("late 1", "queued", hours(-30));
const late2 = await slot("late 2", "queued", hours(-3));
const future = await slot("future", "queued", hours(30));
const published = await slot("published", "published", hours(-50));
const rendering = await slot("rendering", "rendering", hours(-1));
const starting = await slot("starting", "queued", hours(-2), { progress_stage: "starting" });
const before = await all();

assert.equal(await overdueCount(owner.id), 2, "two overdue: the Starting one is being made");

// ---- Bump: the two overdue slots move to the next free windows, oldest first, topics kept
const bumped = await bumpOverdue(owner.id);
assert.deepEqual(bumped, { moved: 2, leftOver: 0 });
const afterBump = await all();
for (const id of [future, published, rendering, starting]) assert.deepEqual(afterBump.get(id), before.get(id), "untouched");
const [a, b] = [afterBump.get(late1)!, afterBump.get(late2)!];
for (const s of [a, b]) {
  assert.equal(s.status, "queued");
  assert.ok(s.scheduled_for.getTime() > Date.now() + LEAD_MINUTES * 60_000, "in the future, past the tick's lead time");
  const wib = new Date(s.scheduled_for.getTime() + 7 * 3600_000).toISOString().slice(11, 16);
  assert.ok(wib === "11:00" || wib === "19:00", `a schedule window (${wib} WIB)`);
}
assert.equal(a.topic_seed, "Topik late 1");
assert.equal(b.topic_seed, "Topik late 2");
assert.equal(a.topic_source, "manual");
assert.ok(a.scheduled_for < b.scheduled_for, "the older slot gets the earlier window");
const taken = [...afterBump.values()].map((r) => r.scheduled_for.getTime());
assert.equal(new Set(taken).size, taken.length, "no two slots share a window");
assert.notEqual(a.scheduled_for.getTime(), afterBump.get(future)!.scheduled_for.getTime());
assert.equal(await overdueCount(owner.id), 0);
console.log(`bump: ${bumped.moved} moved to ${[a, b].map((s) => s.scheduled_for.toISOString()).join(", ")}`);

// ---- Skip: new overdue slots are marked skipped (status failed, "Skipped: …"); nothing else changes
const late3 = await slot("late 3", "queued", hours(-5));
const late4 = await slot("late 4", "queued", hours(-26));
const beforeSkip = await all();
const skipped = await skipOverdue(owner.id);
assert.equal(skipped, 2);
const afterSkip = await all();
for (const id of [late3, late4]) {
  assert.equal(afterSkip.get(id)!.status, "failed");
  assert.equal(afterSkip.get(id)!.error_message, SKIPPED_MESSAGE);
  assert.equal(afterSkip.get(id)!.topic_seed, beforeSkip.get(id)!.topic_seed, "the topic stays on the skipped card");
}
for (const id of [late1, late2, future, published, rendering, starting]) assert.deepEqual(afterSkip.get(id), beforeSkip.get(id), "untouched");
assert.equal(await skipOverdue(owner.id), 0, "nothing left to skip");
console.log(`skip: ${skipped} skipped`);

// ---- Clear direction: the saved direction is removed at once
assert.equal(await clearTopicDirection(owner.id), 1);
const [{ topic_hint }] = await sql`SELECT topic_hint FROM content_schedules WHERE id = ${sc.id}`;
assert.equal(topic_hint, null);
assert.equal(await clearTopicDirection(owner.id), 0, "nothing to clear the second time");

await sql`DELETE FROM content_schedules WHERE id = ${sc.id}`;
await sql.end();
console.log("schedule-guardrails: OK");
