import { notFound, renderAuthorized, renderSource } from "@/lib/render";
import { serverError, videoPath } from "@/lib/render-manifest";
import { startVideoUpload } from "@/lib/storage";

// POST /api/render/:id/video/start { size } → how the worker uploads the rendered MP4:
//   { mode: "r2", path, uploadId, partBytes, urls }  PUT each part straight to R2, then /video/complete with the ETags
//   { mode: "app", path, maxBytes, reason }          the old 4 MB /video/part upload (Supabase, ≤ 49 MB)
// A video too big for the app path is refused here (413, with the reason R2 wasn't used), before anything is sent.
export async function POST(request: Request, ctx: RouteContext<"/api/render/[id]/video/start">) {
  if (!renderAuthorized(request)) return notFound();
  const { id } = await ctx.params;
  const src = await renderSource(id).catch(() => null);
  if (!src?.script) return notFound();
  const { size } = (await request.json().catch(() => ({}))) as { size?: number };
  if (!Number.isFinite(size) || !size || size <= 0) return Response.json({ error: "Send the video size in bytes." }, { status: 400 });
  try {
    const plan = await startVideoUpload(videoPath(id, src.script.version), size);
    if (plan.mode === "app" && size > plan.maxBytes) {
      return Response.json(
        { error: `The video is ${(size / 1e6).toFixed(1)} MB, over the 49 MB limit of uploading without R2 (${plan.reason}). Fix R2 storage, or shorten the episode.` },
        { status: 413 },
      );
    }
    return Response.json(plan);
  } catch (err) {
    return serverError(`video upload start ${id}`, err);
  }
}
