"use server";

import { revalidatePath } from "next/cache";
import { getOwner } from "@/lib/queries";
import { bumpOverdue, clearTopicDirection, dispatchSlot, regenerateSlot, retrySlot, saveSchedule, setSeed, setSeeds, skipOverdue } from "@/lib/scheduler-server";
import { BUMP_HORIZON_DAYS } from "@/lib/scheduler";
import type { ScheduleRule } from "@/lib/scheduler";

// The Schedule page: the rule and the queue (seeds, run now, retry). Plain code, no AI.

export type Result = { ok: boolean; message: string } | null;
const fail = (e: unknown): Result => ({ ok: false, message: e instanceof Error ? (/episode_queue|content_schedules|prop_bank/.test(e.message) && /does not exist/.test(e.message) ? "The scheduler needs database migration 018. Apply it, then try again." : e.message) : String(e) });

async function owner() {
  const o = await getOwner();
  if (!o) throw new Error("No user found.");
  return o;
}

export async function saveScheduleAction(rule: Partial<Record<keyof ScheduleRule, unknown>>): Promise<Result> {
  try {
    const o = await owner();
    const s = await saveSchedule(o.id, rule);
    revalidatePath("/schedule");
    return { ok: true, message: `Saved: ${s.slots_per_day} episodes a day at ${s.slot_times.join(" and ")} WIB${s.auto_execute ? ", auto-execute on" : ", auto-execute off"}.` };
  } catch (e) {
    return fail(e);
  }
}

export async function setSeedsAction(_prev: Result, form: FormData): Promise<Result> {
  try {
    const o = await owner();
    const n = await setSeeds(o.id, String(form.get("seeds") ?? "").slice(0, 10000));
    revalidatePath("/schedule");
    return n ? { ok: true, message: `${n} topic${n > 1 ? "s" : ""} added to the next open slots.` } : { ok: false, message: "No open slots to fill (or no topics typed)." };
  } catch (e) {
    return fail(e);
  }
}

export async function setSeedAction(id: string, seed: string): Promise<Result> {
  try {
    const o = await owner();
    await setSeed(o.id, id, seed);
    revalidatePath("/schedule");
    return { ok: true, message: seed.trim() ? "Topic saved." : "Topic cleared: Gemini suggests one." };
  } catch (e) {
    return fail(e);
  }
}

export async function runSlotAction(id: string): Promise<Result> {
  try {
    const o = await owner();
    await dispatchSlot(o.id, id);
    revalidatePath("/schedule"); // the card's Starting bar and the 4 s polling show right away
    return { ok: true, message: "Started on GitHub. The status updates as each step finishes (a few minutes)." };
  } catch (e) {
    return fail(e);
  }
}

export async function retrySlotAction(id: string): Promise<Result> {
  try {
    const o = await owner();
    const r = await retrySlot(o.id, id);
    // a slot back in the queue runs right away (Starting bar from this click) when the dispatch token is set
    if (r === "queued" && process.env.GITHUB_DISPATCH_TOKEN?.trim()) {
      await dispatchSlot(o.id, id);
      revalidatePath("/schedule");
      return { ok: true, message: "Retrying on GitHub now. The bar shows each step as it finishes." };
    }
    revalidatePath("/schedule");
    return { ok: true, message: r === "posting" ? "Posting the failed platforms again." : "Back in the queue. Tap Run slot now, or the next scheduled run picks it up." };
  } catch (e) {
    return fail(e);
  }
}

/** Throws the slot's draft episode away and runs the slot again with a fresh script (or queues it without the token). */
export async function regenerateSlotAction(id: string): Promise<Result> {
  try {
    const o = await owner();
    await regenerateSlot(o.id, id);
    revalidatePath("/schedule");
    if (!process.env.GITHUB_DISPATCH_TOKEN?.trim()) return { ok: true, message: "Draft deleted, slot back in the queue. The next scheduled run writes a fresh script." };
    await dispatchSlot(o.id, id);
    revalidatePath("/schedule");
    return { ok: true, message: "Draft deleted. A fresh script is being written on GitHub now." };
  } catch (e) {
    return fail(e);
  }
}

/** Clear direction: the saved topic direction is removed at once (not only from the form). */
export async function clearTopicDirectionAction(): Promise<Result> {
  try {
    const o = await owner();
    await clearTopicDirection(o.id);
    revalidatePath("/schedule");
    return { ok: true, message: "Topic direction cleared. New topics follow the 8-pillar rotation." };
  } catch (e) {
    return fail(e);
  }
}

const slots = (n: number) => `${n} overdue slot${n === 1 ? "" : "s"}`;

/** Bump overdue to next window: overdue queued slots move to the next free windows, topics kept. */
export async function bumpOverdueAction(): Promise<Result> {
  try {
    const o = await owner();
    const { moved, leftOver } = await bumpOverdue(o.id);
    revalidatePath("/schedule");
    if (!moved && !leftOver) return { ok: true, message: "Nothing is overdue any more." };
    if (!moved) return { ok: false, message: `No free window in the next ${BUMP_HORIZON_DAYS} days: ${slots(leftOver)} stayed where they were.` };
    return { ok: true, message: `Moved ${slots(moved)} to the next free windows, topics kept.${leftOver ? ` ${leftOver} found no free window in the next ${BUMP_HORIZON_DAYS} days and stayed.` : ""}` };
  } catch (e) {
    return fail(e);
  }
}

/** Skip overdue slots: marked skipped, so turning on Auto-execute never makes them in a burst. */
export async function skipOverdueAction(): Promise<Result> {
  try {
    const o = await owner();
    const n = await skipOverdue(o.id);
    revalidatePath("/schedule");
    return { ok: true, message: n ? `Skipped ${slots(n)}. Retry on a card makes one after all.` : "Nothing is overdue any more." };
  } catch (e) {
    return fail(e);
  }
}
