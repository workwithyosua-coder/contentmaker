"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { db } from "@/lib/db";
import { getOwner } from "@/lib/queries";
import { recordingProgress } from "@/lib/recordings";
import { styleById } from "../../../video/src/styles/registry";

export type StepResult = { ok: boolean; message: string } | null;

/** The signed-in owner. */
async function account() {
  const o = await getOwner();
  if (!o) throw new Error("No user found.");
  return o;
}

async function setStatus(projectId: string, status: string, error: string | null = null) {
  await db()`UPDATE content_projects SET status = ${status}::project_status_t, last_error = ${error}, updated_at = now()
             WHERE id = ${projectId}`;
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * Long steps run in the background with `after()`: the action returns right away, the page shows progress and
 * refreshes itself. Closing the app or locking the phone doesn't interrupt the work.
 * On failure the episode goes back to `fallbackStatus` with the error saved for the page to show.
 */
function inBackground(projectId: string, fallbackStatus: string, work: () => Promise<void>) {
  after(async () => {
    try {
      await work();
    } catch (err) {
      console.error("[create] background step failed:", projectId, message(err));
      await setStatus(projectId, fallbackStatus, message(err)).catch(() => {});
    }
  });
}

/**
 * Approve the latest script → Gemini (gemini-3.8-flash) writes the 4-platform caption pack, in the background. A field
 * Gemini gets wrong, or the whole pack when Gemini is down, comes from the rule-based pack (never no captions).
 */
export async function approveScriptAction(projectId: string): Promise<StepResult> {
  try {
    await account();
    await setStatus(projectId, "captioning");
    inBackground(projectId, "awaiting_script_approval", async () => {
      const sql = db();
      const [s] = await sql<{ id: string }[]>`SELECT id FROM scripts WHERE project_id = ${projectId} ORDER BY version DESC LIMIT 1`;
      if (!s) throw new Error("No script yet.");
      const { writeEpisodeCaptions } = await import("@/lib/publish/gemini-captions");
      await writeEpisodeCaptions(projectId);
      await sql`UPDATE scripts SET approved_at = now() WHERE id = ${s.id}`;
      // Lines may already be recorded before approval; skip straight to "recorded" if all are done.
      const prog = await recordingProgress(projectId);
      await setStatus(projectId, prog.lines > 0 && prog.recorded >= prog.lines ? "recorded" : "awaiting_recording");
    });
    revalidatePath(`/create/${projectId}`);
    revalidatePath("/create");
    return { ok: true, message: "Writing captions…" };
  } catch (err) {
    return { ok: false, message: message(err) };
  }
}

export async function deleteEpisodeAction(projectId: string): Promise<StepResult> {
  const o = await getOwner();
  if (!o) return { ok: false, message: "No user found." };
  await db()`DELETE FROM content_projects WHERE id = ${projectId} AND user_id = ${o.id}`;
  revalidatePath("/create");
  redirect("/create");
}

/** Copies an episode's video into the connected Google Drive folder (also retries a failed copy). */
export async function saveVideoToDriveAction(projectId: string, videoId: string): Promise<StepResult> {
  try {
    await account();
    const { copyVideoToDrive } = await import("@/lib/drive");
    const done = await copyVideoToDrive(videoId);
    revalidatePath(`/create/${projectId}`);
    return done ? { ok: true, message: "Saved to Google Drive." } : { ok: false, message: "Connect Google Drive on the Accounts page first." };
  } catch (err) {
    revalidatePath(`/create/${projectId}`);
    return { ok: false, message: message(err) };
  }
}

/** Edits one line of a script in place, without creating a new version. */
export async function updateLineAction(projectId: string, scriptId: string, index: number, _prev: StepResult, form: FormData): Promise<StepResult> {
  try {
    const o = await account();
    const { updateScriptLine } = await import("@/lib/script-import");
    await updateScriptLine({
      ownerId: o.id,
      projectId,
      scriptId,
      index,
      patch: {
        text: String(form.get("text") ?? ""),
        subtitle: String(form.get("subtitle") ?? ""),
        expression: String(form.get("expression") ?? "calm"),
        visual: String(form.get("visual") ?? ""),
        on_screen_text: String(form.get("on_screen_text") ?? "") || null,
        thought_bubble: form.get("thought_bubble") === "on",
      },
    });
    revalidatePath(`/create/${projectId}`);
    revalidatePath(`/create/${projectId}/record`);
    return { ok: true, message: "Saved." };
  } catch (err) {
    return { ok: false, message: message(err) };
  }
}

/** "Render video": asks GitHub Actions to render the episode; the page shows progress and the video when it lands. */
export async function renderVideoAction(projectId: string): Promise<StepResult> {
  try {
    await account();
    const { startRender } = await import("@/lib/render-jobs");
    await startRender(projectId);
    revalidatePath(`/create/${projectId}`);
    return { ok: true, message: "Render started. It takes about 15–20 minutes; this page updates by itself." };
  } catch (err) {
    return { ok: false, message: message(err) };
  }
}

/** Writes (or rewrites) the platform captions for an already-approved script with Gemini (a few seconds). */
export async function writePlatformCaptionsAction(projectId: string): Promise<StepResult> {
  try {
    await account();
    const { writeEpisodeCaptions } = await import("@/lib/publish/gemini-captions");
    const log = await writeEpisodeCaptions(projectId);
    revalidatePath(`/create/${projectId}`);
    return { ok: true, message: log.startsWith("Captions: Gemini") ? "Platform captions written with Gemini." : "Gemini is unavailable right now: the rule-based captions are filled in instead." };
  } catch (err) {
    return { ok: false, message: message(err) };
  }
}

/** Upload a finished video, step 1: a one-time URL the browser uploads the MP4 to directly. */
export async function startVideoUploadAction(projectId: string, size: number, type: string): Promise<{ ok: true; url: string; path: string } | { ok: false; message: string }> {
  try {
    const o = await account();
    const [p] = await db()<{ id: string }[]>`SELECT id FROM content_projects WHERE id = ${projectId} AND user_id = ${o.id}`;
    if (!p) return { ok: false, message: "Episode not found." };
    if (type !== "video/mp4") return { ok: false, message: "Upload an MP4 file (export it as MP4 from CapCut, Gemini or your phone)." };
    if (size > 49 * 1024 * 1024) return { ok: false, message: "That file is over 49 MB. Export it at 1080p (or a lower bitrate) and try again." };
    const path = `${projectId}/video/upload-${new Date().toISOString().replace(/[:.]/g, "-")}.mp4`;
    const { signedUploadUrl } = await import("@/lib/storage");
    return { ok: true, url: await signedUploadUrl(path), path };
  } catch (err) {
    return { ok: false, message: message(err) };
  }
}

/** Upload a finished video, step 2: register the uploaded file as the episode's video (publishable like a render). */
export async function finishVideoUploadAction(projectId: string, path: string, durationMs: number | null): Promise<StepResult> {
  try {
    const o = await account();
    if (!path.startsWith(`${projectId}/video/upload-`) || !path.endsWith(".mp4")) return { ok: false, message: "Unknown upload." };
    const sql = db();
    const [s] = await sql<{ id: string }[]>`
      SELECT s.id FROM scripts s JOIN content_projects p ON p.id = s.project_id
      WHERE s.project_id = ${projectId} AND p.user_id = ${o.id} ORDER BY s.version DESC LIMIT 1`;
    if (!s) return { ok: false, message: "This episode has no script yet. Write or import one first." };
    const { objectSize } = await import("@/lib/storage");
    const size = await objectSize(path);
    if (size === null) return { ok: false, message: "The upload didn't arrive. Try again." };
    await sql`
      INSERT INTO episode_videos (project_id, script_id, storage_path, size_bytes, duration_ms, renderer)
      VALUES (${projectId}, ${s.id}, ${path}, ${size}, ${durationMs}, 'upload')`;
    await sql`UPDATE content_projects SET status = 'awaiting_approval', updated_at = now() WHERE id = ${projectId}`;
    after(async () => {
      const { autoPublishAfterRender, drain } = await import("@/lib/publish/engine");
      const queued = await autoPublishAfterRender(projectId).catch(() => []);
      if (queued.length) await drain().catch(() => {});
    });
    revalidatePath(`/create/${projectId}`);
    return { ok: true, message: "Video added. It's now the episode video; publish it below." };
  } catch (err) {
    return { ok: false, message: message(err) };
  }
}

/** Video style for an episode: Koran Kinetik, or its Diagram Taktis dark theme (styles/registry.ts; anything else is
 * read as Koran Kinetik). Used by the preview, shot prompts, Render video and the renderer. */
export async function setVideoStyleAction(projectId: string, style: string): Promise<StepResult> {
  try {
    const o = await account();
    const v = styleById(style);
    await db()`UPDATE content_projects SET video_style = ${v.id} WHERE id = ${projectId} AND user_id = ${o.id}`;
    revalidatePath(`/create/${projectId}`);
    return { ok: true, message: `${v.label} style selected.` };
  } catch (err) {
    return { ok: false, message: message(err) };
  }
}
