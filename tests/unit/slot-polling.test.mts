// The Schedule page's poller (src/lib/slotPolling.ts) driven with fake timers, a fake request and a fake tab:
// no request while nothing runs, a status-only request every 4 s while a slot runs, paused while hidden, one check when
// the tab comes back, and a page refresh only when a status changes. Pure code. Run: npm run test:unit
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { POLL_MS, RUNNING_STATUSES, STARTING_GIVE_UP_MS, applyStatuses, createSlotPoller, isRunning, openSlotIds, shouldPoll, type PolledSlot, type SlotStatus } from "../../src/lib/slotPolling.ts";
import { ROOT } from "./importGraph.mts";

const NOW = Date.parse("2026-12-02T10:00:00Z");
const slot = (id: string, status: string, extra: Partial<PolledSlot> = {}): PolledSlot => ({ id, status, progressStage: null, progressUpdatedAt: null, ...extra });

/** A fake clock with repeating timers, a fake tab and a request log. */
function rig(rows: (ids: string[]) => SlotStatus[] = (ids) => ids.map((id) => ({ id, status: "rendering", updatedAt: "", progressPercent: 80, progressStage: "rendering", progressDetail: "Rendering video (40%)", progressUpdatedAt: null, error: null }))) {
  let now = NOW;
  let hidden = false;
  const timers = new Set<{ fn: () => void; ms: number; next: number }>();
  const requests: string[][] = [];
  const received: SlotStatus[][] = [];
  const poller = createSlotPoller({
    fetchStatus: async (ids) => {
      requests.push(ids);
      return rows(ids);
    },
    every: (fn, ms) => {
      const t = { fn, ms, next: now + ms };
      timers.add(t);
      return () => timers.delete(t);
    },
    isHidden: () => hidden,
    now: () => now,
    onStatuses: (r) => received.push(r),
  });
  return {
    poller,
    requests,
    received,
    timers,
    setHidden(h: boolean) {
      hidden = h;
      poller.visibilityChanged();
    },
    /** advances the clock, firing every due timer; then lets the async requests settle */
    async advance(ms: number) {
      const end = now + ms;
      for (;;) {
        const due = [...timers].filter((t) => t.next <= end).sort((a, b) => a.next - b.next)[0];
        if (!due) break;
        now = due.next;
        due.next += due.ms;
        due.fn();
        await new Promise((r) => setImmediate(r));
      }
      now = end;
      await new Promise((r) => setImmediate(r));
    },
  };
}

test("idle: zero requests while every slot is queued, ready to post, published or failed (however long the page is open)", async () => {
  const r = rig();
  r.poller.update([slot("a", "queued"), slot("b", "ready_to_post", { progressStage: "done" }), slot("c", "published"), slot("d", "failed", { progressStage: "rendering" })]);
  await r.advance(60 * 60_000);
  assert.deepEqual(r.requests, [], "no request in an hour");
  assert.equal(r.timers.size, 0, "no timer at all");
  assert.equal(r.poller.polling, false);
});

test("a slot entering scripting or rendering starts the 4 s status poll (running slots only); back to idle stops it", async () => {
  const r = rig();
  r.poller.update([slot("a", "queued"), slot("b", "queued")]);
  await r.advance(20_000);
  assert.equal(r.requests.length, 0);
  r.poller.update([slot("a", "scripting"), slot("b", "queued")]);
  assert.equal(r.poller.polling, true);
  await r.advance(POLL_MS * 3);
  assert.deepEqual(r.requests, [["a"], ["a"], ["a"]], "every 4 s, only the running slot");
  r.poller.update([slot("a", "rendering"), slot("b", "voicing")]);
  await r.advance(POLL_MS);
  assert.deepEqual(r.requests.at(-1), ["a", "b"]);
  r.poller.update([slot("a", "ready_to_post"), slot("b", "failed")]);
  const before = r.requests.length;
  await r.advance(60_000);
  assert.equal(r.requests.length, before, "stopped");
  assert.equal(r.timers.size, 0);
});

test("hidden tab: the poll pauses; shown again: one status check of the open slots, then the poll resumes", async () => {
  const r = rig();
  r.poller.update([slot("a", "rendering"), slot("b", "queued"), slot("c", "published")]);
  await r.advance(POLL_MS);
  assert.equal(r.requests.length, 1);
  r.setHidden(true);
  assert.equal(r.poller.polling, false);
  await r.advance(10 * 60_000);
  assert.equal(r.requests.length, 1, "nothing while hidden");
  r.setHidden(false);
  await r.advance(0);
  assert.deepEqual(r.requests.at(-1), ["a", "b"], "one check of every open slot (not the published one)");
  await r.advance(POLL_MS);
  assert.deepEqual(r.requests.at(-1), ["a"], "then the running slot every 4 s");
  // idle page, tab shown again: still exactly one request, then quiet
  const idle = rig();
  idle.poller.update([slot("x", "queued")]);
  idle.setHidden(true);
  idle.setHidden(false);
  await idle.advance(60_000);
  assert.deepEqual(idle.requests, [["x"]]);
});

test("Run slot now: a queued slot showing Starting polls; a Starting that never got news stops after 30 minutes", () => {
  assert.deepEqual([...RUNNING_STATUSES], ["scripting", "voicing", "rendering"]);
  const fresh = slot("s", "queued", { progressStage: "starting", progressUpdatedAt: new Date(NOW - 60_000).toISOString() });
  const stale = slot("s", "queued", { progressStage: "starting", progressUpdatedAt: new Date(NOW - STARTING_GIVE_UP_MS - 1).toISOString() });
  assert.equal(isRunning(fresh, NOW), true);
  assert.equal(isRunning(stale, NOW), false);
  assert.equal(shouldPoll([fresh], "visible", NOW), true);
  assert.equal(shouldPoll([fresh], "hidden", NOW), false);
  assert.deepEqual(openSlotIds([slot("a", "queued"), slot("b", "published"), slot("c", "failed"), slot("d", "rendering")]), ["a", "d"]);
});

test("a status change asks for one page refresh (the full card); a progress change updates in place", () => {
  const cur = [{ ...slot("a", "rendering"), progressPercent: 75, progressDetail: "Rendering video (0%)", error: null }];
  const row = (status: string, pct: number): SlotStatus => ({ id: "a", status, updatedAt: "", progressPercent: pct, progressStage: "rendering", progressDetail: `Rendering video (${pct}%)`, progressUpdatedAt: "2026-12-02T10:00:04Z", error: null });
  const same = applyStatuses(cur, [row("rendering", 88)]);
  assert.equal(same.statusChanged, false);
  assert.equal(same.slots[0].progressPercent, 88);
  const done = applyStatuses(cur, [row("ready_to_post", 100)]);
  assert.equal(done.statusChanged, true);
  assert.equal(done.slots[0].status, "rendering", "the new status arrives with the refreshed card, never alone");
});

test("the status endpoint is status only: episode_queue alone, no script, no hand-off, no join, a short error, owner-scoped", () => {
  const route = fs.readFileSync(path.join(ROOT, "src/app/api/schedule/status/route.ts"), "utf8");
  assert.match(route, /SELECT id, status, updated_at, progress_percent, progress_stage, progress_detail, progress_updated_at, left\(error_message, 200\) AS error\s+FROM episode_queue WHERE id = ANY\(\$\{ids\}::uuid\[\]\) AND user_id = \$\{owner\.id\}/);
  assert.doesNotMatch(route, /JOIN|handoff|scripts|content_projects|listQueue/);
  assert.match(route, /if \(!owner\) return Response\.json\(\{ error: "Not signed in\." \}, \{ status: 401 \}\);/);
  assert.match(route, /\.slice\(0, MAX_IDS\)/, "a bounded list of ids");
  // the old full-queue poll is gone
  assert.equal(fs.existsSync(path.join(ROOT, "src/app/api/schedule/queue/route.ts")), false);
});
