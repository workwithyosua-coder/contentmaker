// The Pattern Analyst's prompt (pure, so it's unit-tested): the top and bottom quartiles with their engagement score,
// Share % (shares per view), watch time, saves, length, the viral brief (hook archetype, emotion, send target) and
// the opening line, plus the Show Bible guardrail its rules must respect. The database side is in insights/server.ts.
import { cleanRule, MIN_PATTERN_EPISODES, SHOW_BIBLE_GUARDRAIL } from "./playbook";
import { formatSharePct, SHARE_STRONG_PCT, SHARE_VIRAL_PCT, shareTier } from "./score";

export type Scored = {
  episode_id: string;
  title: string;
  engagement_score: number;
  hook: string | null;
  lines: number | null;
  avg_view_pct: number | null;
  /** the best honest shares-per-view % across the episode's platforms (score.ts sharePct), null when none */
  share_pct?: number | null;
  saves?: number | null;
  /** the viral brief stored with the captions (content_projects.platform_captions.viral); null on older episodes */
  hook_archetype?: string | null;
  arousal_emotion?: string | null;
  send_target?: string | null;
};

export function analystPrompt(top: Scored[], bottom: Scored[], existing: string[], o: { owner?: string[]; settled?: number } = {}): string {
  const share = (s: Scored) => {
    const pct = s.share_pct == null ? null : Number(s.share_pct);
    const tier = shareTier(pct);
    return pct == null ? "share n/a" : `share ${formatSharePct(pct)}${tier ? ` (${tier})` : ""}`;
  };
  const viral = (s: Scored) =>
    s.hook_archetype ? `, hook archetype ${cleanRule(s.hook_archetype)}${s.arousal_emotion ? ` / ${cleanRule(s.arousal_emotion)}` : ""}${s.send_target ? `, send target "${cleanRule(s.send_target)}"` : ""}` : "";
  const row = (s: Scored) =>
    `- "${cleanRule(s.title)}" score ${s.engagement_score}, ${share(s)}${s.avg_view_pct != null ? `, watched ${s.avg_view_pct}%` : ""}${s.saves ? `, ${s.saves} saves` : ""}, ${s.lines ?? "?"} lines${viral(s)}, hook: "${cleanRule(s.hook ?? "")}"`;
  return `You are the data analyst of "Uco & Ocu", an Indonesian vertical comedy series. Compare the best and worst performing episodes (engagement score favors shares, saves, comments and watch time over raw views).
TOP QUARTILE
${top.map(row).join("\n")}
BOTTOM QUARTILE
${bottom.map(row).join("\n")}

Share % is shares (DM sends) per 100 views: ${SHARE_STRONG_PCT}% is strong, ${SHARE_VIRAL_PCT}% is viral, "n/a" when the platform gave no share count. Where the data shows it, say which hook archetypes, emotions and send targets go with a high Share % and watch time across platforms, and which don't.
Write up to 4 atomic, actionable rules (max 25 words each, imperative, English, no em dashes) that explain the difference and would make future episodes perform like the top ones. Only patterns the data supports. Category: topic, script, pacing, voice or visual.

${SHOW_BIBLE_GUARDRAIL}
MINIMUM SAMPLE: ${o.settled ?? top.length + bottom.length} settled episodes are listed. A rule needs a pattern shared by at least ${MIN_PATTERN_EPISODES} of them; never write a rule from one outlier video. For each rule give "support": how many of the listed episodes show it.
Never narrow or drop a whole editorial pillar because of one topic, and never ask for a pose or animation a 2D puppet can't do (lying in bed, sleeping, walking, eating).
${o.owner?.length ? `OWNER RULES (the owner wrote these; never contradict, replace or weaken one): ${o.owner.map((r) => `"${cleanRule(r)}"`).join("; ")}.\n` : ""}Existing rules (do not repeat): ${existing.map((r) => `"${r}"`).join("; ") || "none"}.
Answer JSON {"rules": [{"category": "...", "rule": "...", "support": 5}]}.`;
}
