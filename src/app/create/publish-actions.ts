"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { approveWithoutAi } from "@/lib/publish/approval";
import { API_PLATFORMS, type PublishPlatform } from "@/lib/publish/captions";
import { CAPTION_LIMITS, captionProblems } from "@/lib/publish/manualCaptions";
import { getOwner } from "@/lib/queries";
import type { StepResult } from "./actions";

// Approval without AI, caption edits and social publishing. Plain code and SQL only: nothing in this file's import
// graph reaches an AI model (tests/unit/zero-ai-publishing.test.mts checks it), so all of it works with no AI at all.

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

async function account() {
  const o = await getOwner();
  if (!o) throw new Error("No user found.");
  return o;
}

/** "Approve without AI (write captions myself)": approves the latest script and fills editable default captions. */
export async function approveWithoutAiAction(projectId: string): Promise<StepResult> {
  try {
    const o = await account();
    const r = await approveWithoutAi({ userId: o.id, projectId });
    revalidatePath(`/create/${projectId}`);
    revalidatePath("/create");
    return {
      ok: true,
      message: r.wroteCaptions
        ? `Script v${r.version} approved. Default captions are filled in below: edit them before posting.`
        : `Script v${r.version} approved. Your captions are unchanged.`,
    };
  } catch (err) {
    return { ok: false, message: message(err) };
  }
}

/**
 * Publish panel: post now / schedule / retry failed / cancel the schedule, with the panel's per-platform settings.
 * Instagram, YouTube and Facebook only: TikTok is a hand-off (saveTikTokCaptionAction keeps its caption).
 */
export async function publishAction(projectId: string, _prev: StepResult, form: FormData): Promise<StepResult> {
  try {
    const o = await account();
    const { handlePublish } = await import("@/lib/publish/requests");
    const mode = String(form.get("mode") ?? "now") as "now" | "schedule" | "retry" | "cancel";
    const settings: Record<string, Record<string, unknown>> = {};
    for (const p of API_PLATFORMS) {
      if (!form.has(`${p}.present`)) continue; // only platforms shown in the panel
      const flag = (k: string) => form.get(`${p}.${k}`) === "on";
      const str = (k: string) => (form.get(`${p}.${k}`) as string | null)?.trim() || undefined;
      settings[p] = {
        enabled: flag("enabled"),
        title: str("title"),
        text: str("text"),
        privacy: str("privacy"),
        shareToFeed: flag("shareToFeed"),
        coverSecond: Number(form.get(`${p}.coverSecond`)) || 1,
      };
    }
    if (mode === "now" || mode === "schedule") {
      // a switched-on platform with a blank required title / caption is never posted with an empty field
      const problems = captionProblems(
        Object.fromEntries(
          (Object.entries(settings) as [PublishPlatform, Record<string, unknown>][]).map(([p, s]) => [
            p,
            { enabled: Boolean(s.enabled), title: (s.title as string) ?? "", text: (s.text as string) ?? "" },
          ]),
        ),
      );
      if (problems.length) return { ok: false, message: problems.map((x) => x.message).join(" ") };
    }
    // the schedule picker is WIB (Asia/Jakarta, UTC+7, no daylight saving)
    const local = String(form.get("at") ?? "");
    const at = local ? `${local}:00+07:00` : null;
    const r = await handlePublish(o.id, projectId, { mode, at, settings: mode === "cancel" ? undefined : settings });
    revalidatePath(`/create/${projectId}`);
    return { ok: true, message: r.message };
  } catch (err) {
    return { ok: false, message: message(err) };
  }
}

/** "Auto-post on render complete" switch. */
export async function setAutoPublishAction(projectId: string, on: boolean): Promise<StepResult> {
  try {
    const o = await account();
    await db()`UPDATE content_projects SET auto_publish = ${on} WHERE id = ${projectId} AND user_id = ${o.id}`;
    revalidatePath(`/create/${projectId}`);
    return { ok: true, message: on ? "New renders will be posted automatically." : "Auto-post is off." };
  } catch (err) {
    return { ok: false, message: message(err) };
  }
}

/** The TikTok hand-off's caption, saved as publish_settings.tiktok.text (never enabled: the app doesn't post TikTok). */
export async function saveTikTokCaptionAction(projectId: string, text: string): Promise<StepResult> {
  try {
    const o = await account();
    const t = String(text ?? "").trim();
    if (!t) return { ok: false, message: "The TikTok caption is empty." };
    if (t.length > CAPTION_LIMITS.tiktok.text) return { ok: false, message: `The TikTok caption is over ${CAPTION_LIMITS.tiktok.text} characters.` };
    const r = await db()`
      UPDATE content_projects SET publish_settings = jsonb_set(COALESCE(publish_settings, '{}'::jsonb), '{tiktok}', ${db().json({ enabled: false, text: t } as never)}), updated_at = now()
      WHERE id = ${projectId} AND user_id = ${o.id}`;
    if (!r.count) return { ok: false, message: "Episode not found." };
    revalidatePath(`/create/${projectId}`);
    return { ok: true, message: "TikTok caption saved." };
  } catch (err) {
    return { ok: false, message: message(err) };
  }
}
