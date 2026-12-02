// Captions without AI: editable default titles and captions for every platform, built from the episode title and its
// opening line by fixed rules (the viral caption pack's zero-AI mode, viralCaptions.ts), plus the checks the publish
// panel and the publish action share.
// Pure code (no server-only or AI imports), so the browser and the server run the same functions.

import { clipWords, type PlatformCaptions, type PublishPlatform } from "./captions";
import { viralPack } from "./viralCaptions";

export { clipWords };

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** Character limits each platform's API accepts. */
export const CAPTION_LIMITS: Record<PublishPlatform, { title?: number; text: number }> = {
  tiktok: { text: 2200 },
  instagram: { text: 2200 },
  youtube: { title: 100, text: 5000 },
  facebook: { title: 255, text: 5000 },
};

/** Which fields a platform must have before it can be posted (YouTube needs a title, the rest need a caption). */
export const REQUIRED: Record<PublishPlatform, { title: boolean; text: boolean }> = {
  tiktok: { title: false, text: true },
  instagram: { title: false, text: true },
  youtube: { title: true, text: false },
  facebook: { title: false, text: true },
};

/**
 * Default captions for every platform from the episode title and (when there is one) its opening line as the hook:
 * the rule-based viral pack (a YouTube title of at most 60 characters, the Instagram "Kirim ke ..." first line, a
 * TikTok search caption with a pinned comment, a Facebook debate line). Same input, same output. The user edits them
 * in the publish panel before posting.
 */
export function manualCaptions(p: { title: string; hook?: string | null }): PlatformCaptions {
  return viralPack({ title: p.title, hook: p.hook });
}

/** The opening spoken line of a script, used as the caption hook. */
export function hookLine(lines: { text?: string | null }[] | null | undefined): string | null {
  const first = (lines ?? []).map((l) => oneLine(l.text ?? "")).find(Boolean);
  return first ?? null;
}

export type CaptionFields = { title?: string; text?: string };
export type CaptionProblem = { platform: PublishPlatform; field: "title" | "text"; message: string };

const LABEL: Record<PublishPlatform, string> = { tiktok: "TikTok", instagram: "Instagram Reels", youtube: "YouTube Shorts", facebook: "Facebook Reels" };

/** Blank required fields and over-limit text on the platforms that are switched on. Empty list = ready to post. */
export function captionProblems(fields: Partial<Record<PublishPlatform, CaptionFields & { enabled?: boolean }>>): CaptionProblem[] {
  const out: CaptionProblem[] = [];
  for (const [platform, f] of Object.entries(fields) as [PublishPlatform, CaptionFields & { enabled?: boolean }][]) {
    if (!f || !f.enabled) continue;
    const req = REQUIRED[platform];
    const lim = CAPTION_LIMITS[platform];
    const title = (f.title ?? "").trim();
    const text = (f.text ?? "").trim();
    const textName = platform === "youtube" || platform === "facebook" ? "description" : "caption";
    if (req.title && !title) out.push({ platform, field: "title", message: `${LABEL[platform]}: write a title.` });
    if (req.text && !text) out.push({ platform, field: "text", message: `${LABEL[platform]}: write a ${textName}.` });
    if (lim.title && title.length > lim.title) out.push({ platform, field: "title", message: `${LABEL[platform]}: the title is over ${lim.title} characters.` });
    if (text.length > lim.text) out.push({ platform, field: "text", message: `${LABEL[platform]}: the ${textName} is over ${lim.text} characters.` });
  }
  return out;
}

/** Statuses an approval moves forward from; a later step (recorded, rendering, published…) is never moved back. */
const BEFORE_APPROVAL = new Set(["draft", "scripting", "awaiting_script_approval", "captioning"]);

/**
 * The episode status after a script approval (with or without AI captions): straight to "recorded" when every line is
 * already recorded, else "awaiting_recording"; anything already past approval keeps its status.
 */
export function statusAfterApproval(current: string, progress: { lines: number; recorded: number }): string {
  if (!BEFORE_APPROVAL.has(current)) return current;
  return progress.lines > 0 && progress.recorded >= progress.lines ? "recorded" : "awaiting_recording";
}
