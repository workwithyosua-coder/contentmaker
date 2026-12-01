import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { copyVideoToDrive } from "@/lib/drive";
import { autoPublishAfterRender, drain } from "@/lib/publish/engine";
import { db } from "@/lib/db";
import { notFound, renderAuthorized, renderSource } from "@/lib/render";
import { isVideoPath } from "@/lib/render-manifest";
import { APP_VIDEO_MAX_BYTES, deleteObjects, finishVideoUpload, getObject, objectSize, putObject } from "@/lib/storage";

export const maxDuration = 300;

// POST /api/render/:id/video/complete
//   R2 (after /video/start): { mode: "r2", path, uploadId, etags, size, durationMs } → joins the multipart upload.
//   App path (no R2):        { upload, parts, durationMs } → joins the 4 MB parts sent to /video/part (≤ 49 MB).
// Either way the episode's video row is saved, then auto-post and the Google Drive copy run in the background.
export async function POST(request: Request, ctx: RouteContext<"/api/render/[id]/video/complete">) {
  if (!renderAuthorized(request)) return notFound();
  const { id } = await ctx.params;
  const src = await renderSource(id);
  if (!src?.script) return notFound();
  const body = (await request.json()) as { mode?: string; path?: string; uploadId?: string; etags?: unknown; size?: number; upload: string; parts: number; durationMs?: number };
  const { durationMs } = body;

  if (body.mode === "r2") {
    const etags = Array.isArray(body.etags) ? body.etags.map(String) : [];
    if (!isVideoPath(id, body.path) || typeof body.uploadId !== "string" || !body.uploadId || !etags.length || etags.length > 10_000 || etags.some((e) => !e))
      return Response.json({ error: "Bad multipart upload." }, { status: 400 });
    try {
      await finishVideoUpload(body.path, body.uploadId, etags);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[render ${id}] multipart complete failed:`, message);
      return Response.json({ error: `Couldn't join the uploaded video parts: ${message}` }, { status: 502 });
    }
    const size = Number(body.size) > 0 ? Number(body.size) : ((await objectSize(body.path)) ?? 0);
    return registerVideo(id, src.script, body.path, size, durationMs);
  }

  const { upload, parts } = body;
  if (!/^[0-9a-f-]{36}$/.test(upload) || !Number.isInteger(parts) || parts < 1 || parts > 200) return Response.json({ error: "Bad upload." }, { status: 400 });

  const paths = Array.from({ length: parts }, (_, n) => `${id}/video/parts-${upload}/${String(n).padStart(4, "0")}`);
  const chunks = await Promise.all(paths.map((p) => getObject(p)));
  const missing = chunks.findIndex((c) => !c);
  if (missing >= 0) return Response.json({ error: `Part ${missing} is missing.` }, { status: 400 });
  const size = chunks.reduce((s, c) => s + c!.byteLength, 0);
  if (size > APP_VIDEO_MAX_BYTES) {
    // the parts are kept (a retry must not find them gone and report "Part 0 is missing"); a newer worker never gets
    // here: /video/start refuses an oversized video before anything is uploaded
    return Response.json({ error: `The video is ${(size / 1e6).toFixed(1)} MB; without R2 storage the limit is 49 MB.` }, { status: 413 });
  }
  const whole = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    whole.set(new Uint8Array(c!), at);
    at += c!.byteLength;
  }

  const path = `${id}/video/v${src.script.version}-${new Date().toISOString().replace(/[:.]/g, "-")}.mp4`;
  await putObject(path, whole.buffer, "video/mp4");
  await deleteObjects(paths);
  return registerVideo(id, src.script, path, size, durationMs);
}

/** Saves the episode's new video, then auto-posts and copies it to Google Drive in the background. */
async function registerVideo(id: string, script: { id: string }, path: string, size: number, durationMs: number | undefined) {
  const sql = db();
  const [row] = await sql<{ id: string }[]>`
    INSERT INTO episode_videos (project_id, script_id, storage_path, size_bytes, duration_ms)
    VALUES (${id}, ${script.id}, ${path}, ${size || null}, ${Number(durationMs) || null}) RETURNING id`;
  await sql`UPDATE content_projects SET status = 'awaiting_approval', updated_at = now() WHERE id = ${id}`;
  revalidatePath(`/create/${id}`);
  revalidatePath("/create");
  // Copy to Google Drive in the background when it's connected (errors are saved on the video).
  // Auto-post on render complete (when the episode has it switched on and captions are approved).
  after(async () => {
    try {
      const queued = await autoPublishAfterRender(id);
      if (queued.length) await drain();
    } catch (err) {
      console.error("[publish] auto-publish failed:", err instanceof Error ? err.message : err);
    }
  });
  after(() =>
    copyVideoToDrive(row.id)
      .then(() => revalidatePath(`/create/${id}`))
      .catch((err) => console.error("[drive] copy failed:", err instanceof Error ? err.message : err)),
  );
  return Response.json({ ok: true, id: row.id, path, bytes: size });
}
