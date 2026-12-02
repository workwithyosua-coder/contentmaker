// Schedule guardrails: overdue queued slots (bump to the next free windows, or skip) and the active topic direction
// notice with Clear direction. Pure code plus the page sources; the database side runs against Postgres in
// tests/integration/schedule-guardrails.test.mts. Run: npm run test:unit
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { BUMP_HORIZON_DAYS, LEAD_MINUTES, SKIPPED_MESSAGE, bumpPlan, freeWindows, isSkipped, normalizeRule, overdueSlots, plannedSlots, wibToUtc } from "../../src/lib/scheduler.ts";
import { ROOT } from "./importGraph.mts";

const read = (f: string) => fs.readFileSync(path.join(ROOT, f), "utf8");
// Wednesday 2 Dec 2026, 12:00 WIB (05:00 UTC); daily 11:00 and 19:00 WIB
const NOW = wibToUtc("2026-12-02", "12:00");
const RULE = normalizeRule({ cadence: "daily", slots_per_day: 2, slot_times: ["11:00", "19:00"] });
const at = (date: string, time: string) => wibToUtc(date, time);

test("overdue: only queued slots whose time has passed; never published, running, failed, future or Starting ones", () => {
  const slots = [
    { id: "late-1", status: "queued", scheduledFor: at("2026-12-01", "19:00") },
    { id: "late-2", status: "queued", scheduledFor: at("2026-12-02", "11:00") },
    { id: "future", status: "queued", scheduledFor: at("2026-12-02", "19:00") },
    { id: "published", status: "published", scheduledFor: at("2026-12-01", "11:00") },
    { id: "rendering", status: "rendering", scheduledFor: at("2026-12-01", "11:00") },
    { id: "failed", status: "failed", scheduledFor: at("2026-11-30", "11:00") },
    { id: "starting", status: "queued", scheduledFor: at("2026-12-02", "11:00"), progressStage: "starting" },
  ];
  assert.deepEqual(overdueSlots(slots, NOW).map((s) => s.id), ["late-1", "late-2"]);
});

test("free windows: the schedule's future windows not held by any slot, more than the tick's lead time away", () => {
  const taken = plannedSlots(RULE, NOW, 4).map((p) => p.scheduledFor); // the 3-day queue (plus today) is full
  const free = freeWindows(RULE, taken, NOW);
  assert.ok(free.length > 100, `${free.length} windows in ${BUMP_HORIZON_DAYS} days`);
  assert.ok(free.every((w) => !taken.some((t) => t.getTime() === w.scheduledFor.getTime())), "never a held window");
  assert.ok(free.every((w) => w.scheduledFor.getTime() > NOW.getTime() + LEAD_MINUTES * 60_000));
  // tonight's 19:00 is free when nothing holds it, and more than 90 minutes away
  assert.equal(freeWindows(RULE, [], NOW)[0].scheduledFor.toISOString(), at("2026-12-02", "19:00").toISOString());
  // 18:00 WIB: tonight's 19:00 is inside the lead time, so the first free window is tomorrow 11:00
  assert.equal(freeWindows(RULE, [], wibToUtc("2026-12-02", "18:00"))[0].scheduledFor.toISOString(), at("2026-12-03", "11:00").toISOString());
});

test("bump: oldest overdue first into the earliest free windows, topics untouched (only the time moves); nothing else changes", () => {
  const overdue = [
    { id: "b", scheduledFor: at("2026-12-02", "11:00"), topic: "Topik B" },
    { id: "a", scheduledFor: at("2026-12-01", "19:00"), topic: "Topik A" },
  ];
  const windows = freeWindows(RULE, plannedSlots(RULE, NOW, 4).map((p) => p.scheduledFor), NOW);
  const plan = bumpPlan(overdue, windows);
  assert.deepEqual(plan.moves.map((m) => m.id), ["a", "b"], "the older slot gets the earlier window");
  assert.deepEqual(plan.moves.map((m) => m.scheduledFor.toISOString()), [windows[0].scheduledFor.toISOString(), windows[1].scheduledFor.toISOString()]);
  assert.deepEqual(plan.leftOver, []);
  assert.ok(plan.moves.every((m) => !("topic" in m)), "a move carries no topic: the slot keeps its own");
  // fewer windows than overdue slots: the rest stays where it is
  assert.deepEqual(bumpPlan(overdue, windows.slice(0, 1)).leftOver, ["b"]);
});

test("skip: kept within the table's status check (failed + 'Skipped:'), shown as Skipped, never as a red error", () => {
  assert.match(SKIPPED_MESSAGE, /^Skipped: /);
  assert.equal(isSkipped({ status: "failed", error: SKIPPED_MESSAGE }), true);
  assert.equal(isSkipped({ status: "failed", error: "Missed: the worker didn't run in time." }), false);
  assert.equal(isSkipped({ status: "queued", error: SKIPPED_MESSAGE }), false);
  const card = read("src/components/scheduler.tsx");
  assert.match(card, /\{isSkipped\(s\) \? "Skipped" : QUEUE_LABEL\[s\.status\]\}/);
  assert.match(card, /s\.status === "failed" && s\.error && !isSkipped\(s\) &&/);
});

test("server: bump and skip only ever update queued rows past their time, for the owner, inside one transaction", () => {
  const srv = read("src/lib/scheduler-server.ts");
  const fn = (name: string) => srv.slice(srv.indexOf(`export async function ${name}`), srv.indexOf("\n}\n", srv.indexOf(`export async function ${name}`)));
  assert.match(srv, /WHERE user_id = \$\{userId\} AND status = 'queued' AND scheduled_for < \$\{now\} ORDER BY scheduled_for FOR UPDATE/);
  assert.match(fn("bumpOverdue"), /await db\(\)\.begin\(/);
  assert.match(fn("bumpOverdue"), /UPDATE episode_queue SET scheduled_for = \$\{m\.scheduledFor\}, slot_index = \$\{m\.slotIndex\}, error_message = NULL, updated_at = now\(\)\s+WHERE id = \$\{m\.id\} AND user_id = \$\{userId\} AND status = 'queued'/);
  assert.doesNotMatch(fn("bumpOverdue"), /topic_seed|topic_source|format =/, "the topic, its source and the format stay");
  assert.match(fn("skipOverdue"), /WHERE id = ANY\(\$\{overdue\.map\(\(o\) => o\.id\)\}::uuid\[\]\) AND user_id = \$\{userId\} AND status = 'queued'/);
  assert.match(fn("overdueCount"), /status = 'queued' AND scheduled_for < now\(\) AND progress_stage IS DISTINCT FROM 'starting'/);
});

test("the overdue banner: count, two native buttons with Loading and Error states, Skip confirms inline (Escape backs out)", () => {
  const card = read("src/components/scheduler.tsx");
  const banner = card.slice(card.indexOf("export function OverdueSlots"), card.indexOf("export function SeedsForm"));
  assert.match(banner, /<button type="button" className="btn btn-secondary"[\s\S]{0,200}?data-bump-overdue>\s*\{busy === "bump" \? "Bumping\.\.\." : "Bump overdue to next window"\}/);
  assert.match(banner, /<button ref=\{skipRef\} type="button" className="btn btn-outline"[\s\S]{0,200}?data-skip-overdue>\s*Skip overdue slots/);
  assert.match(banner, /e\.key === "Escape" && !pending/);
  assert.match(banner, /requestAnimationFrame\(\(\) => skipRef\.current\?\.focus\(\)\)/, "focus returns to Skip");
  assert.match(banner, /\{busy === "skip" \? "Skipping\.\.\." :/);
  assert.match(banner, /<Note state=\{state\} \/>/, "the result: a status, or an alert on error");
  assert.doesNotMatch(banner, /btn-primary/, "the page keeps one amber primary (Save schedule)");
  assert.doesNotMatch(banner, /—/);
  const page = read("src/app/schedule/page.tsx");
  assert.match(page, /<OverdueSlots count=\{overdue\} \/>\s*<QueueList/, "directly above the Upcoming Queue list");
});

test("topic direction: the saved direction shows the override notice under the input, with a native Clear direction button", () => {
  const card = read("src/components/scheduler.tsx");
  assert.match(card, /\{initial\.topic_hint\?\.trim\(\) && <TopicDirectionNotice onCleared=\{\(\) => set\("topic_hint", null\)\} \/>\}/);
  const notice = card.slice(card.indexOf("function TopicDirectionNotice"), card.indexOf("export function OverdueSlots"));
  assert.match(notice, /<p>Custom topic direction is active and overrides the 8-pillar rotation\.<\/p>/);
  assert.match(notice, /type="button"[\s\S]{0,700}\{pending \? "Clearing\.\.\." : "Clear direction"\}/);
  assert.match(notice, /role="alert"/);
  // Clear direction saves at once (not only the form field) and the page reloads its saved state
  const actions = read("src/app/schedule/actions.ts");
  assert.match(actions, /export async function clearTopicDirectionAction\(\): Promise<Result> \{[\s\S]{0,200}await clearTopicDirection\(o\.id\);\s*revalidatePath\("\/schedule"\);/);
  assert.match(read("src/lib/scheduler-server.ts"), /UPDATE content_schedules SET topic_hint = NULL, updated_at = now\(\) WHERE user_id = \$\{userId\} AND topic_hint IS NOT NULL/);
});
