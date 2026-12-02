// The schedule:rework-today helper's plan (pure, so the safety rules are unit-tested): which of today's (WIB) and the
// upcoming slots get a new high-stakes topic from the curated bank (distinct pillars, routed by format, never a recent
// subject), which get their un-published weak draft cleared so the upgraded Show Bible writes it again, and which are
// never touched: published slots, episodes with a published post, and slots in production (scripting / voicing /
// rendering) or finished and waiting to post (ready_to_post). Owner-typed (manual) topics are kept unless asked.
import { bankSequence, clicheIn, isAutoSource, pillarOfSource, sameSubject, type PillarId } from "./topics";
import type { EpisodeFormat } from "./scheduler";

export type ReworkSlot = {
  id: string;
  scheduledFor: Date;
  format: EpisodeFormat;
  status: string;
  topicSeed: string | null;
  topicSource: string | null;
  episodeId: string | null;
  /** posts of the slot's episode that went out */
  publishedPosts: number;
};

export type ReworkAction =
  | { kind: "keep"; slot: ReworkSlot; why: string }
  | { kind: "retopic"; slot: ReworkSlot; topic: string; source: string; pillar: PillarId; clearDraft: boolean; why: string };

/** The WIB calendar date (YYYY-MM-DD) of an instant. */
export const wibDate = (d: Date) => new Date(d.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);
/** The start of a WIB calendar date as an instant. */
export const wibDayStart = (date: string) => new Date(`${date}T00:00:00+07:00`);

const NEVER = new Set(["published", "scripting", "voicing", "rendering", "ready_to_post"]);

/**
 * The plan for every slot from the start of `today` (WIB) on, in time order: open slots (queued, failed) whose topic
 * is missing, auto-generated without a pillar (the old narrow engine), a banned cliché, or the same subject as a
 * recent episode or an earlier slot get a bank topic; a draft attached to one of those (never published) is cleared.
 */
export function planRework(slots: ReworkSlot[], recentTitles: string[], opts: { today: string; replaceManual?: boolean }): ReworkAction[] {
  const from = wibDayStart(opts.today).getTime();
  const window = slots.filter((s) => s.scheduledFor.getTime() >= from).sort((a, b) => a.scheduledFor.getTime() - b.scheduledFor.getTime());
  const plan: ReworkAction[] = [];
  const taken: string[] = [...recentTitles];
  const pending: { i: number; slot: ReworkSlot; why: string }[] = [];
  for (const slot of window) {
    if (slot.publishedPosts > 0) {
      plan.push({ kind: "keep", slot, why: "its episode is already published" });
      continue;
    }
    if (NEVER.has(slot.status)) {
      plan.push({ kind: "keep", slot, why: slot.status === "published" ? "published" : slot.status === "ready_to_post" ? "rendered and waiting to post" : `in production (${slot.status})` });
      continue;
    }
    if (slot.status !== "queued" && slot.status !== "failed") {
      plan.push({ kind: "keep", slot, why: `status ${slot.status}` });
      continue;
    }
    const seed = slot.topicSeed?.trim() ?? "";
    const manual = slot.topicSource === "manual";
    const cliche = seed ? clicheIn(seed) : null;
    const repeat = seed ? taken.find((t) => sameSubject(seed, t)) : undefined;
    let why: string | null = null;
    if (!seed) why = "no topic yet";
    else if (manual && !opts.replaceManual) why = null;
    else if (cliche) why = `cliché (${cliche})`;
    else if (repeat) why = `repeats "${repeat.slice(0, 50)}"`;
    else if (isAutoSource(slot.topicSource) && !pillarOfSource(slot.topicSource)) why = "old narrow-engine topic (no pillar)";
    if (!why) {
      plan.push({ kind: "keep", slot, why: manual ? "owner's own topic" : "already a distinct pillar topic" });
      if (seed) taken.push(seed);
      continue;
    }
    pending.push({ i: plan.length, slot, why });
    plan.push({ kind: "keep", slot, why }); // replaced below
  }
  // new topics for the open slots, in time order: the bank's editorial picks first, routed by format, never the same
  // pillar twice in a row, unused pillars preferred, never a recent subject
  const firstPending = pending[0]?.i ?? plan.length;
  const before = [...plan.slice(0, firstPending)].reverse().find((p) => pillarOfSource(p.slot.topicSource));
  const picks = bankSequence(
    pending.map((p) => p.slot.format),
    taken,
    before ? pillarOfSource(before.slot.topicSource) : null,
  );
  pending.forEach((p, k) => {
    const b = picks[k];
    if (!b) {
      plan[p.i] = { kind: "keep", slot: p.slot, why: `${p.why}; nothing left in the topic bank (the scheduler's Gemini fills it)` };
      return;
    }
    plan[p.i] = { kind: "retopic", slot: p.slot, topic: b.topic, source: `bank:${b.pillar}`, pillar: b.pillar, clearDraft: Boolean(p.slot.episodeId), why: p.why };
  });
  return plan;
}
