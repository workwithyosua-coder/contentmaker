import { revalidatePath } from "next/cache";
import { notFound, renderAuthorized } from "@/lib/render";
import { isDbPoolError } from "@/lib/db";
import { normalizeProgress } from "@/lib/slotProgress";
import { SlotStateError, setProgress, edgeFinish, propFinish, propGenerate, propPlan, propUpload, edgePlan, edgeUpload, failSlot, finishSlot, scriptSlot, startSlotRender, voiceSlot } from "@/lib/scheduler-server";

export const maxDuration = 300;

// POST /api/scheduler/slots/:id/:step (RENDER_TOKEN), called by the autonomous-scheduler workflow for one slot:
//   script → Gemini writes the script, the episode is created          (scripting → voicing)
//   (any step: a busy database pool, EMAXCONNSESSION and the like, answers 503 and leaves the slot untouched)
//   voice  → voices up to 6 lines; call again until remaining is 0. engine "edge": the worker's Edge TTS takes over
//            (always for Own Voice, and for Gemini TTS slots after a 429 / quota error)
//   prop-plan     → the episode's fresh props still to make (name, prompt)
//   prop-generate → { name } the app generates it (Gemini image model) and returns a URL to the raw image; a failure
//                   drops the prop to none and doesn't fail the slot
//   prop-upload   → { name } a signed upload URL for the cut-out PNG;  prop-finish → { name, ok, error }
//   edge-plan   → the lines without a take, with their TTS text and prosody
//   edge-upload → { lineIndex } a signed upload URL for one Edge TTS take (WAV)
//   edge-finish → { lineIndex, path, durationMs } registers it as the line's selected take
//   render → opens the render job for render.mts / rvc-stage.mts        (voicing → rendering)
//   finish → queues YouTube / Instagram / Facebook, TikTok hand-off     (rendering → ready_to_post | published)
//   fail   → { error, runUrl }                                          (→ failed)
//   progress → { stage, percent, detail } the progress bar on the Schedule page (400 on a bad stage; a report for a
//              slot that isn't running is ignored; never fails the slot)
export async function POST(request: Request, ctx: RouteContext<"/api/scheduler/slots/[id]/[step]">) {
  if (!renderAuthorized(request)) return notFound();
  const { id, step } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return Response.json({ error: "Bad slot id." }, { status: 400 });
  const raw = await request.json().catch(() => ({}));
  if (step === "progress") {
    const v = normalizeProgress(raw);
    if (!v.ok) return Response.json({ error: v.error }, { status: 400 });
    try {
      return Response.json({ ...(await setProgress(id, v.value)), ...v.value });
    } catch (e) {
      return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: isDbPoolError(e) ? 503 : 500 });
    }
  }
  const b = raw as { error?: string; runUrl?: string; lineIndex?: number; path?: string; durationMs?: number; name?: string; ok?: boolean; ext?: string };
  try {
    let out: unknown;
    if (step === "script") out = await scriptSlot(id, b.runUrl ?? null);
    else if (step === "voice") out = await voiceSlot(id);
    else if (step === "prop-plan") out = await propPlan(id);
    else if (step === "prop-generate") out = await propGenerate(id, String(b.name ?? ""), new URL(request.url).origin);
    else if (step === "prop-upload") out = await propUpload(id, String(b.name ?? ""));
    else if (step === "prop-finish") out = await propFinish(id, String(b.name ?? ""), b.ok === true, typeof b.error === "string" ? b.error : undefined);
    else if (step === "edge-plan") out = await edgePlan(id);
    else if (step === "edge-upload") out = await edgeUpload(id, Number(b.lineIndex), b.ext);
    else if (step === "edge-finish") out = await edgeFinish(id, { lineIndex: Number(b.lineIndex), path: String(b.path ?? ""), durationMs: typeof b.durationMs === "number" ? b.durationMs : null });
    else if (step === "render") out = await startSlotRender(id);
    else if (step === "finish") out = await finishSlot(id);
    else if (step === "fail") out = (await failSlot(id, String(b.error ?? "The worker failed. Open the run on GitHub for the log.").slice(0, 1000), b.runUrl ?? null), { ok: true });
    else return notFound();
    revalidatePath("/schedule");
    return Response.json(out);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error(`[scheduler] slot ${id} ${step} failed: ${message}`);
    // a call for a slot in another state (late / duplicate worker) changes nothing; a busy database pool
    // (EMAXCONNSESSION…) is a retryable 503 that leaves the slot as it is (the worker retries with a short backoff);
    // any other failure fails the slot right away, with the reason the Schedule page shows
    if (e instanceof SlotStateError) return Response.json({ error: message }, { status: 409 });
    if (isDbPoolError(e)) return Response.json({ error: `The database is busy, retry: ${message}` }, { status: 503, headers: { "Retry-After": "3" } });
    if (step !== "fail") await failSlot(id, message, b.runUrl ?? null).catch(() => {});
    revalidatePath("/schedule");
    return Response.json({ error: message }, { status: 422 });
  }
}
