import "server-only";
import { decrypt } from "../crypto";
import { db } from "../db";
import { GRAPH_VERSION, graph, graphPost, isMetaRateLimit } from "../platforms/meta";
import { youtubeCategoryFor, youtubeUpload, type UploadStep } from "./youtubeUpload";
import { getObject, signedUrl } from "../storage";
import { PRESIGN } from "../r2";
import { accessTokenFor as youtubeToken } from "../sync/youtube";
import { shortsTitle, type ApiPlatform, type PublishPlatform } from "./captions";

// One adapter per platform. Each is a small step machine: advance() does the next piece of work and says what comes
// next, so slow platform processing is polled by the worker instead of blocking a request. Progress is saved in `step`
// after every call, so a crash never repeats a finished step (and never posts twice).

export type PlatformSettings = {
  enabled?: boolean;
  title?: string;
  text?: string;
  privacy?: string; // youtube: public | unlisted | private
  shareToFeed?: boolean;
  coverSecond?: number;
};

export type PublicationRow = {
  id: string;
  platform: PublishPlatform;
  social_account_id: string;
  caption: { title?: string; text: string; tags?: string[] };
  settings: PlatformSettings;
  step: Record<string, unknown>;
  attempts: number;
  video: { storage_path: string; size_bytes: number | null };
  /** the episode (content_projects.id) */
  project_id?: string;
};

export type Advance =
  | { status: "uploading" | "processing"; step: Record<string, unknown>; retryInSec: number; note?: string }
  | { status: "published"; step: Record<string, unknown>; externalId: string; externalUrl: string }
  | { status: "failed"; step: Record<string, unknown>; error: string };

async function account(id: string) {
  const [a] = await db()<{ external_account_id: string; handle: string; access_token_enc: Buffer }[]>`
    SELECT external_account_id, handle, access_token_enc FROM social_accounts WHERE id = ${id}`;
  if (!a) throw new Error("The connected account was removed. Reconnect it on the Accounts page.");
  return a;
}

async function videoBytes(path: string) {
  const bytes = await getObject(path);
  if (!bytes) throw new Error("The rendered video file is missing from storage. Render it again.");
  return bytes;
}

// ------------------------------------------------------------------ YouTube Shorts (Data API v3, resumable upload)
async function youtube(p: PublicationRow): Promise<Advance> {
  // resumable session saved first, network errors retried 3 times, a finished upload never repeated (youtubeUpload.ts)
  const token = await youtubeToken(p.social_account_id);
  const bytes = await videoBytes(p.video.storage_path);
  // the category follows the episode's format (a scheduled slot's; a hand-made episode has none: the default)
  const [slot] = p.project_id ? await db()<{ format: string }[]>`SELECT format FROM episode_queue WHERE episode_id = ${p.project_id} LIMIT 1` : [];
  return youtubeUpload({
    token,
    bytes: new Uint8Array(bytes),
    step: p.step as UploadStep,
    meta: { title: shortsTitle(p.caption.title), description: p.caption.text, tags: p.caption.tags ?? [], privacy: p.settings.privacy ?? "public", categoryId: youtubeCategoryFor(slot?.format) },
  });
}

// ------------------------------------------------------------------ Instagram Reels (Graph API: container → poll → publish)
async function instagram(p: PublicationRow): Promise<Advance> {
  const a = await account(p.social_account_id);
  const token = decrypt(a.access_token_enc);
  if (!p.step.container) {
    const url = await signedUrl(p.video.storage_path, PRESIGN.publish); // Instagram downloads the file from this URL
    const c = await graphPost<{ id: string }>(`/${a.external_account_id}/media`, token, {
      media_type: "REELS",
      video_url: url,
      caption: p.caption.text.slice(0, 2200),
      share_to_feed: String(p.settings.shareToFeed !== false),
      thumb_offset: String(Math.round((p.settings.coverSecond ?? 1) * 1000)),
    });
    return { status: "processing", step: { container: c.id }, retryInSec: 20 };
  }
  if (!p.step.mediaId) {
    const st = await graph<{ status_code?: string; status?: string }>(`/${p.step.container}`, token, { fields: "status_code,status" });
    if (st.status_code === "ERROR" || st.status_code === "EXPIRED") return { status: "failed", step: {}, error: `Instagram couldn't process the video (${st.status ?? st.status_code}).` };
    if (st.status_code !== "FINISHED") return { status: "processing", step: p.step, retryInSec: 20 };
    const pub = await graphPost<{ id: string }>(`/${a.external_account_id}/media_publish`, token, { creation_id: String(p.step.container) });
    p.step = { ...p.step, mediaId: pub.id };
    await db()`UPDATE episode_publications SET step = ${db().json(p.step as never)} WHERE id = ${p.id}`; // never publish twice
  }
  const m = await graph<{ permalink?: string }>(`/${p.step.mediaId}`, token, { fields: "permalink" }).catch(() => ({ permalink: undefined }));
  return { status: "published", step: p.step, externalId: String(p.step.mediaId), externalUrl: m.permalink ?? `https://www.instagram.com/${a.handle.replace(/^@/, "")}/` };
}

// ------------------------------------------------------------------ Facebook Page Reels (start → hosted upload → finish → poll)
async function facebook(p: PublicationRow): Promise<Advance> {
  const a = await account(p.social_account_id);
  const token = decrypt(a.access_token_enc);
  const page = a.external_account_id;
  if (!p.step.videoId) {
    const start = await graphPost<{ video_id: string; upload_url?: string }>(`/${page}/video_reels`, token, { upload_phase: "start" });
    // Facebook fetches the hosted file itself, possibly much later: a long-lived link (R2 presigned or Supabase signed)
    const url = await signedUrl(p.video.storage_path, PRESIGN.publish);
    const up = await fetch(start.upload_url ?? `https://rupload.facebook.com/video-upload/${GRAPH_VERSION}/${start.video_id}`, {
      method: "POST",
      headers: { Authorization: `OAuth ${token}`, file_url: url },
    });
    const upJson = (await up.json().catch(() => ({}))) as { success?: boolean; debug_info?: { message?: string } };
    if (!up.ok || upJson.success === false) return { status: "failed", step: {}, error: `Facebook upload failed: ${upJson.debug_info?.message ?? up.status}` };
    await graphPost(`/${page}/video_reels`, token, {
      upload_phase: "finish",
      video_id: start.video_id,
      video_state: "PUBLISHED",
      description: p.caption.text.slice(0, 5000),
      ...(p.caption.title ? { title: p.caption.title } : {}),
    });
    return { status: "processing", step: { videoId: start.video_id }, retryInSec: 20 };
  }
  const v = await graph<{ status?: { video_status?: string; publishing_phase?: { status?: string; errors?: { message?: string }[] }; processing_phase?: { status?: string } }; permalink_url?: string }>(
    `/${p.step.videoId}`,
    token,
    { fields: "status,permalink_url" },
  );
  const err = v.status?.publishing_phase?.errors?.[0]?.message;
  if (v.status?.video_status === "error" || err) return { status: "failed", step: {}, error: `Facebook couldn't publish the Reel: ${err ?? "processing error"}.` };
  if (v.status?.publishing_phase?.status === "complete" || v.status?.video_status === "ready") {
    const url = v.permalink_url ? (v.permalink_url.startsWith("http") ? v.permalink_url : `https://www.facebook.com${v.permalink_url}`) : `https://www.facebook.com/reel/${p.step.videoId}`;
    return { status: "published", step: p.step, externalId: String(p.step.videoId), externalUrl: url };
  }
  return { status: "processing", step: p.step, retryInSec: 20 };
}

/** Meta request limit: wait and continue from the same step instead of failing (the limit clears within the hour). */
function waitOnMetaLimit(run: (p: PublicationRow) => Promise<Advance>) {
  return async (p: PublicationRow): Promise<Advance> => {
    try {
      return await run(p);
    } catch (err) {
      if (!isMetaRateLimit(err)) throw err;
      return {
        status: p.step.container || p.step.videoId ? "processing" : "uploading",
        step: p.step,
        retryInSec: 600,
        note: "Meta's hourly request limit was reached. Trying again in 10 minutes; nothing to do.",
      };
    }
  };
}

/** The API platforms only: TikTok is hand-off only (the engine parks a legacy TikTok row, never posts it). */
export const ADAPTERS: Record<ApiPlatform, (p: PublicationRow) => Promise<Advance>> = {
  youtube,
  instagram: waitOnMetaLimit(instagram),
  facebook: waitOnMetaLimit(facebook),
};
