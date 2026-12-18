// Platform-specific publishing metadata (the viral caption pack, publish/viralCaptions.ts, or the Copywriter), stored
// on content_projects.platform_captions, and turned into each platform's final text here.
// No server-only imports: the publish panel formats previews with the same functions.
import type { ViralMeta } from "../viralGrowthSkill";

export type PlatformCaptions = {
  /** `hashtags`: the 3-5 description hashtags (#Shorts first); older captions have none and get #Shorts alone */
  youtube: { title: string; description: string; tags: string[]; hashtags?: string[] };
  /** `pinned_comment`: the copy-ready comment to pin under the TikTok post (max 150 characters) */
  tiktok: { caption: string; hashtags: string[]; pinned_comment?: string };
  instagram: { hook: string; context: string; comment_prompt: string; hashtags: string[] };
  facebook: { title: string; description: string };
  /** the scheduled episode's viral brief, pinned comment and readiness score (no column of its own: no migration) */
  viral?: ViralMeta;
};

export type PublishPlatform = "youtube" | "tiktok" | "instagram" | "facebook";
/** Every platform that gets a caption (TikTok's is for the hand-off: copied, never sent by the app). */
export const PUBLISH_PLATFORMS: PublishPlatform[] = ["tiktok", "instagram", "youtube", "facebook"];

/** Platforms the app posts to through their APIs. TikTok is hand-off only: Download MP4, Copy caption, post in the app. */
export type ApiPlatform = Exclude<PublishPlatform, "tiktok">;
export const API_PLATFORMS: ApiPlatform[] = ["instagram", "youtube", "facebook"];
export const isApiPlatform = (p: string): p is ApiPlatform => (API_PLATFORMS as string[]).includes(p);

/** What a legacy TikTok publication (queued before TikTok became hand-off only) is parked with. */
export const TIKTOK_HANDOFF_NOTE = "TikTok is hand-off only: download the MP4 and post it in the TikTok app with the copied caption.";

const tags = (h: string[]) => h.map((t) => `#${t.replace(/^#/, "").replace(/\s+/g, "")}`).join(" ");
/** Paragraphs separated by a blank line, skipping empty ones. */
const paras = (...parts: string[]) => parts.map((x) => x.trim()).filter(Boolean).join("\n\n");
const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** Cuts at a word boundary so the result is at most `max` characters, adding "…" when it cut. */
export function clipWords(s: string, max: number): string {
  const t = oneLine(s);
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.5 ? cut.slice(0, space) : cut).replace(/[\s,.;:!?-]+$/, "")}…`;
}

/** A searchable YouTube Shorts title is at most 60 characters: the curiosity or keyword up front, nothing else. */
export const YT_TITLE_MAX = 60;

/**
 * YouTube title: at most 60 characters, cut at a word. No " #Shorts" suffix (a vertical video under 3 minutes is a
 * Short anyway): #Shorts leads the description hashtags instead.
 */
export function youtubeTitle(c: PlatformCaptions["youtube"]) {
  return shortsTitle(c.title);
}

/**
 * Every YouTube title on its way out (the generated one, a hand edit in the publish panel, an older queued post, the
 * upload's own fallback): "#shorts" in any case and any other hashtag stripped, a dangling "|" / "-" / "·" left by
 * the cut removed, at most 60 characters cut at a word. "#Shorts" leaked into live titles through the hand-edited
 * title path and the uploader's "Uco & Ocu #Shorts" fallback; both now come through here.
 */
export function shortsTitle(raw: string | null | undefined, fallback = "Uco & Ocu"): string {
  const t = String(raw ?? "")
    .replace(/#\s*shorts\b/gi, " ")
    .replace(/#[\p{L}\p{N}_]+/gu, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s|·•:,;-]+|[\s|·•:,;-]+$/g, "")
    .trim();
  return clipWords(t || fallback, YT_TITLE_MAX);
}

/** The YouTube description hashtags, at the end: #Shorts first, then up to 5 topic tags. */
export function youtubeHashtags(c: PlatformCaptions["youtube"]): string[] {
  const rest = (c.hashtags ?? []).map((t) => t.replace(/^#/, "").replace(/\s+/g, "")).filter((t) => t && t.toLowerCase() !== "shorts");
  return ["Shorts", ...new Set(rest)].slice(0, 6);
}

/** The text each platform receives (before any manual edit in the publish panel). */
export function defaultText(platform: PublishPlatform, c: PlatformCaptions): { title?: string; text: string } {
  switch (platform) {
    case "youtube":
      return { title: youtubeTitle(c.youtube), text: clip(paras(c.youtube.description, tags(youtubeHashtags(c.youtube))), 5000) };
    case "tiktok":
      return { text: clip(paras(c.tiktok.caption, tags(c.tiktok.hashtags)), 2200) };
    case "instagram":
      return { text: clip(paras(c.instagram.hook, c.instagram.context, c.instagram.comment_prompt, tags(c.instagram.hashtags)), 2200) };
    case "facebook":
      return { title: clip(c.facebook.title, 255), text: clip(c.facebook.description, 5000) };
  }
}
