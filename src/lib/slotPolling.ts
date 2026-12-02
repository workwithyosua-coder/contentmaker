// When the Schedule page asks the server about its slots. Pure code: the timers, the request and the page visibility
// are passed in, so the tests drive it with fake ones (tests/unit/slot-polling.test.mts).
//
// - No slot running: no timer, no request. A queued, ready-to-post, published or failed slot changes only through
//   the scheduler's own runs, which the page picks up on its next load or when the tab is shown again.
// - A slot running (scripting, voicing or rendering, or "Run slot now" waiting for GitHub): every POLL_MS, a
//   status-only request for the running slots (GET /api/schedule/status: id, status, updated_at, progress, a short error).
// - The tab hidden: the timer stops. Shown again: one status check of the open slots, then the timer if one is running.
// - A slot whose status changed: the page refreshes once for the full card; progress-only changes update in place.

/** Queue statuses with a GitHub worker running (posting waits as ready_to_post, possibly for hours: not polled). */
export const RUNNING_STATUSES = ["scripting", "voicing", "rendering"] as const;

/** The polling interval while a slot is running. */
export const POLL_MS = 4000;

/** "Run slot now" shows Starting while the slot is still queued; after this long without news it no longer polls. */
export const STARTING_GIVE_UP_MS = 30 * 60_000;

export type PolledSlot = { id: string; status: string; progressStage: string | null; progressUpdatedAt: string | null };

/** The status-only projection GET /api/schedule/status returns per slot. */
export type SlotStatus = {
  id: string;
  status: string;
  updatedAt: string;
  progressPercent: number | null;
  progressStage: string | null;
  progressDetail: string | null;
  progressUpdatedAt: string | null;
  /** the first 200 characters of the slot's error, if any */
  error: string | null;
};

/** A slot with a worker running, or one "Run slot now" just started (queued, Starting, recent). */
export function isRunning(s: PolledSlot, now: number): boolean {
  if ((RUNNING_STATUSES as readonly string[]).includes(s.status)) return true;
  if (s.status !== "queued" || s.progressStage !== "starting") return false;
  const at = s.progressUpdatedAt ? Date.parse(s.progressUpdatedAt) : NaN;
  return Number.isFinite(at) && now - at < STARTING_GIVE_UP_MS;
}

/** Whether the page polls: the tab is visible and at least one slot is running. */
export function shouldPoll(slots: PolledSlot[], visibility: string, now: number): boolean {
  return visibility === "visible" && slots.some((s) => isRunning(s, now));
}

/** The slots worth one check when the tab is shown again: every slot that isn't finished. */
export const openSlotIds = (slots: PolledSlot[]) => slots.filter((s) => s.status !== "published" && s.status !== "failed").map((s) => s.id);

/**
 * Applies a status response to the page's slots. A changed status is not applied here: it asks for one page refresh,
 * which brings that slot's whole card (hand-off, buttons) together with its new status. Progress fields update in place.
 */
export function applyStatuses<T extends PolledSlot & { progressPercent: number | null; progressDetail: string | null; error: string | null }>(
  slots: T[],
  rows: SlotStatus[],
): { slots: T[]; statusChanged: boolean } {
  let statusChanged = false;
  const next = slots.map((s) => {
    const r = rows.find((x) => x.id === s.id);
    if (!r) return s;
    if (r.status !== s.status) {
      statusChanged = true;
      return s;
    }
    return { ...s, progressPercent: r.progressPercent, progressStage: r.progressStage, progressDetail: r.progressDetail, progressUpdatedAt: r.progressUpdatedAt, error: r.error ?? s.error };
  });
  return { slots: next, statusChanged };
}

export type PollerDeps = {
  /** GET /api/schedule/status?ids=… */
  fetchStatus: (ids: string[]) => Promise<SlotStatus[]>;
  /** starts a repeating timer; returns a function that stops it */
  every: (fn: () => void, ms: number) => () => void;
  isHidden: () => boolean;
  now: () => number;
  onStatuses: (rows: SlotStatus[]) => void;
};

/** The page's poller: call `update` whenever the slots change and `visibilityChanged` on visibilitychange. */
export function createSlotPoller(deps: PollerDeps) {
  let slots: PolledSlot[] = [];
  let stop: (() => void) | null = null;
  let inFlight = false;
  let disposed = false;

  const ask = async (ids: string[]) => {
    if (!ids.length || inFlight || disposed) return;
    inFlight = true;
    try {
      const rows = await deps.fetchStatus(ids);
      if (!disposed) deps.onStatuses(rows);
    } catch {
      // a missed check is retried on the next tick (or the next time the tab is shown)
    } finally {
      inFlight = false;
    }
  };
  const runningIds = () => slots.filter((s) => isRunning(s, deps.now())).map((s) => s.id);
  const sync = () => {
    const want = !disposed && shouldPoll(slots, deps.isHidden() ? "hidden" : "visible", deps.now());
    if (want && !stop) stop = deps.every(() => void ask(runningIds()), POLL_MS);
    if (!want && stop) {
      stop();
      stop = null;
    }
  };

  return {
    update(next: PolledSlot[]) {
      slots = next;
      sync();
    },
    visibilityChanged() {
      // shown again: one check of everything still open (a run may have started or finished meanwhile)
      if (!deps.isHidden()) void ask(openSlotIds(slots));
      sync();
    },
    /** whether the repeating timer is on (for the page's data-polling attribute) */
    get polling() {
      return stop !== null;
    },
    dispose() {
      disposed = true;
      stop?.();
      stop = null;
    },
  };
}
