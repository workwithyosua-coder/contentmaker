// The pre-render QA gate: after the scheduler writes a script and before any voice or render time is spent, the
// script is checked once more. Deterministic checks first (rhythm, interjections, silent thoughts, stat card length),
// then a Gemini audit against the active playbook rules. A failing script is regenerated ONCE with the critique; the
// better of the two goes on, and both passes are written to the slot's run log. Pure apart from the two callbacks.
import { STAT_SUBLINE_MAX, type EpisodeFormat } from "../scheduler";
import { FORMAT_SPEC, SHARE_CTA } from "../showBible";
import { cleanRule } from "./playbook";

export type QaLine = {
  speaker: string;
  text: string;
  emotion?: string | null;
  layout?: string | null;
  stat?: string | null;
  thought_bubble?: boolean;
  kinetic_text?: string | null;
  overlay?: string | null;
};

/** A takeover stat card's big number / headline: short enough to read in one glance. */
export const STAT_HEADLINE_MAX = 18;
export const QA_MIN_INTERJECTIONS = 3;

const words = (s: string | null | undefined) => String(s ?? "").split(/\s+/).filter(Boolean).length;
const isCta = (l: QaLine) => l.emotion === "cta" || /follow\s*@?uco\.?ocu|follow\s+uco\s+(dan|&)\s+ocu/i.test(l.text);

/** The deterministic checks (problems; empty = pass). */
export function qaProblems(lines: QaLine[]): string[] {
  const out: string[] = [];
  // 1. ping-pong: never 3 beats in a row by one speaker (a silent thought is its character's beat; the CTA isn't)
  const beats = lines.map((l, i) => ({ l, i })).filter(({ l }) => !isCta(l));
  for (let start = 0; start < beats.length; ) {
    let end = start;
    while (end + 1 < beats.length && beats[end + 1].l.speaker === beats[start].l.speaker) end++;
    if (end - start >= 2) out.push(`${end - start + 1} ${beats[start].l.speaker} beats in a row (lines ${beats[start].i + 1}-${beats[end].i + 1})`);
    start = end + 1;
  }
  // 2. at least 3 rapid-fire interjections of 3-7 spoken words
  const quick = beats.filter(({ l }) => !l.thought_bubble && words(l.text) >= 3 && words(l.text) <= 7).length;
  if (quick < QA_MIN_INTERJECTIONS) out.push(`${quick} interjection(s) of 3-7 words (needs ${QA_MIN_INTERJECTIONS})`);
  // 3. silent thoughts: never the hook or the CTA, never a stat card, a 2-5 word bubble caption, never two in a row by
  //    the same character (Uco's then Ocu's is the blueprint's reset)
  lines.forEach((l, i) => {
    if (!l.thought_bubble) return;
    if (i === 0) out.push(`line 1 is a silent thought (the hook must be spoken)`);
    if (isCta(l)) out.push(`line ${i + 1}: the CTA can't be a silent thought`);
    if (l.layout === "takeover") out.push(`line ${i + 1}: a silent thought can't carry a stat card`);
    const cap = words(l.kinetic_text);
    if (cap < 2 || cap > 5) out.push(`line ${i + 1}: thought bubble caption has ${cap} word(s) (needs 2-5)`);
    if (lines[i - 1]?.thought_bubble && lines[i - 1].speaker === l.speaker) out.push(`lines ${i}-${i + 1}: two silent thoughts in a row by ${l.speaker}`);
  });
  // 4. stat cards: a takeover needs "HEADLINE | SUBLINE" within the limits
  lines.forEach((l, i) => {
    if (l.layout !== "takeover") return;
    if (!l.stat?.trim()) return void out.push(`line ${i + 1}: takeover without a stat card`);
    const [head, sub = ""] = l.stat.split("|").map((s) => s.trim());
    if (head.length > STAT_HEADLINE_MAX) out.push(`line ${i + 1}: stat headline "${head}" is ${head.length} characters (max ${STAT_HEADLINE_MAX})`);
    if (sub.length > STAT_SUBLINE_MAX) out.push(`line ${i + 1}: stat subline is ${sub.length} characters (max ${STAT_SUBLINE_MAX})`);
  });
  return out;
}

// ------------------------------------------------------------------ retention checks (Comedy Debate, Koran Kinetik)
/** A vague, invented or meta opener: line 1 must open straight on the real stake. */
export const GENERIC_OPENER =
  /aturan viral|katanya (di )?(sosmed|medsos|tiktok|internet|twitter)|^\s*(halo|hai|hi|hey|hallo)\b|selamat (pagi|siang|sore|malam)\b|di video (ini|kali ini)|kali ini kita (bahas|ngomongin)|episode (ini|kali ini)|\b(guys|gaes)\b.*\b(hari ini|kali ini)\b/i;
/** A moral lecture / public-service close instead of a sharp payoff. */
export const PREACHY = /\b(mulai sekarang|yuk (mulai|kita)|ayo kita|marilah|jadilah|sebaiknya kita|kita (semua )?harus|pesan moral|ingat ya|jangan lupa (untuk|buat)|intinya (kita|jangan)|kesimpulannya|bijak(lah)? dalam)\b/i;
/** A spoken reply to a silent thought (nobody hears a thought). */
export const ANSWERED_THOUGHT =
  /\b(gue|aku) (denger|dengar|tau) (lo|kamu|pikiran)|\b(lo|kamu) (barusan|tadi) (mikir|ngebatin|ngomong dalam hati)|\bapa(an)? (lo|kamu) bilang\b|\bngomong apa (lo|kamu)\b|\bjangan (dipikirin|mikir) gitu\b|\bkebaca (dari muka|pikiran)/i;
/** On-screen callouts: at most 4 words (Koran Kinetik would otherwise cut a phrase mid-way). */
export const CALLOUT_MAX_WORDS = 4;
/** A lecture / info beat: an explaining pose, an explainer card or a stat card (never a silent thought). */
const isLecture = (l: QaLine) => !l.thought_bubble && (l.emotion === "explaining" || l.overlay === "brain-badge" || l.overlay === "wave-graph" || l.layout === "takeover");

/**
 * The retention checks for Comedy Debate and Koran Kinetik (problems; empty = pass): the format's line window, a cold
 * stake hook (no vague / invented / meta opener), at most 2 lecture beats in a row, callouts of at most 4 words (on
 * the script as Gemini wrote it, before the cleaner cuts them), no spoken reply to a silent thought, and a sharp
 * payoff with a share-trigger CTA instead of a moral lecture. Other formats only get the callout and thought checks.
 */
export function retentionProblems(lines: QaLine[], o: { format: EpisodeFormat; rawCallouts?: (string | null | undefined)[] }): string[] {
  const out: string[] = [];
  const paced = o.format === "comedy_debate" || o.format === "koran_kinetik";
  if (paced) {
    const [lo, hi] = FORMAT_SPEC[o.format].lines;
    if (lines.length < lo || lines.length > hi) out.push(`${lines.length} lines (${o.format === "comedy_debate" ? "Comedy Debate" : "Koran Kinetik"} needs ${lo}-${hi})`);
    const opener = lines[0] ? GENERIC_OPENER.exec(lines[0].text) : null;
    if (opener) out.push(`line 1 opens vague / meta ("${opener[0].trim()}"): open straight on the real stake`);
    for (let i = 0, run = 0; i < lines.length; i++) {
      run = isLecture(lines[i]) ? run + 1 : 0;
      if (run === 3) out.push(`lines ${i - 1}-${i + 1}: 3 lecture beats in a row (max 2, then a reaction)`);
    }
    out.push(...substanceProblems(lines));
    const close = lines.slice(-3);
    const preach = close.map((l) => PREACHY.exec(l.text)).find(Boolean);
    if (preach) out.push(`the ending lectures ("${preach[0]}"): end on a sharp ironic payoff`);
    const last = lines.at(-1);
    if (last && !SHARE_CTA.test(last.text)) out.push('the CTA has no share trigger ("Kirim ke <send target>!")');
  }
  (o.rawCallouts ?? lines.map((l) => (l.thought_bubble ? null : l.kinetic_text))).forEach((c, i) => {
    const n = words(c);
    if (n > CALLOUT_MAX_WORDS && !lines[i]?.thought_bubble) out.push(`line ${i + 1}: callout "${String(c).trim()}" is ${n} words (max ${CALLOUT_MAX_WORDS})`);
  });
  lines.forEach((l, i) => {
    const next = lines[i + 1];
    if (l.thought_bubble && next && !next.thought_bubble && next.speaker !== l.speaker && ANSWERED_THOUGHT.test(next.text))
      out.push(`line ${i + 2} answers line ${i + 1}'s silent thought aloud`);
  });
  return out;
}

/** Middle beats with real substance a Comedy Debate / Koran Kinetik needs (Rupiah math, a named study, real stakes). */
export const MIN_SUBSTANCE_BEATS = 3;
const SUBSTANCE = /\d|\brp\b|rupiah|\b(ribu|juta|miliar|triliun|persen|kali lipat)\b|%|\b(studi|riset|penelitian|survei|data|who|kemenkes|ojk|bps|bpjs|uu|pp)\b/i;

/**
 * The episode's substance (problems; empty = fine): between the hook and the closing twist (lines 3 to the last 3),
 * at least 3 beats carry a concrete number / Rupiah amount, a named study or official source, or an explainer / stat
 * card, so the script never shrinks back into hollow bickering.
 */
export function substanceProblems(lines: QaLine[]): string[] {
  const middle = lines.slice(2, Math.max(2, lines.length - 3));
  const n = middle.filter((l) => !l.thought_bubble && (SUBSTANCE.test(`${l.text} ${l.stat ?? ""}`) || l.layout === "takeover" || l.overlay === "brain-badge" || l.overlay === "wave-graph")).length;
  return n >= MIN_SUBSTANCE_BEATS ? [] : [`only ${n} substantive middle beat(s) (needs ${MIN_SUBSTANCE_BEATS}-4 with Rupiah math, a named mechanism / study, or real stakes)`];
}

/** The show's own rules the Gemini audit always checks (with the playbook's), for what no regex can judge. */
export const SHOW_AUDIT_RULES = [
  "Every thought: true line is a silent inner reaction that exposes a real human contradiction about THIS episode's topic (not a random gag), and no line answers or reacts aloud to it.",
  "The ending is a sharp, ironic or sarcastic payoff, never a moral lecture or public-service message.",
];

export const AUDIT_SCHEMA = {
  type: "object",
  properties: {
    pass: { type: "boolean" },
    violations: { type: "array", items: { type: "string" } },
  },
  required: ["pass", "violations"],
};

/** The Gemini audit: does the script break any active playbook rule? Answers in JSON (AUDIT_SCHEMA). */
export function auditPrompt(lines: QaLine[], rules: string[]): string {
  const script = lines.map((l, i) => `${i + 1}. ${l.speaker.toUpperCase()}${l.thought_bubble ? " (thought)" : ""}: ${cleanRule(l.text)}`).join("\n");
  return `You are the QA editor of "Uco & Ocu", an Indonesian vertical comedy series. Check this script ONLY against the rules below (the show's own rules and its playbook). Flag a rule only when the script clearly breaks it; do not invent new rules and do not judge taste.

PLAYBOOK RULES
${rules.map((r, i) => `${i + 1}. ${cleanRule(r)}`).join("\n")}

SCRIPT
${script}

Answer JSON: {"pass": true|false, "violations": ["rule N: what breaks it, citing the line number", ...]} (at most 4 violations; empty when pass).`;
}

export type QaPass<T> = { draft: T; problems: string[] };
export type QaReport<T> = { final: T; retried: boolean; log: string[] };

/**
 * Runs the gate on `draft`: deterministic problems plus the playbook audit (only when there are rules; an audit that
 * errors is logged and skipped, never blocking). On failure, exactly one `regenerate(critique)`; its result is checked
 * the same way and kept unless it's worse (more problems). `log` holds both passes for the slot run log.
 */
export async function runQaGate<T extends { lines: QaLine[] }>(opts: {
  draft: T;
  rules: string[];
  audit: (lines: QaLine[], rules: string[]) => Promise<{ pass: boolean; violations: string[] }>;
  regenerate: (critique: string[]) => Promise<T>;
  /** format-specific deterministic checks (retention rules, the Affiliate Debate's no-pitch-on-lines-1-2 rules) */
  extra?: (lines: QaLine[], draft: T) => string[];
  /** the show's own rules for the audit (SHOW_AUDIT_RULES), checked even with no playbook rule */
  showRules?: string[];
}): Promise<QaReport<T>> {
  const log: string[] = [];
  const rules = [...opts.rules, ...(opts.showRules ?? [])];
  const check = async (d: T, label: string): Promise<string[]> => {
    const problems = [...qaProblems(d.lines), ...(opts.extra?.(d.lines, d) ?? [])];
    if (rules.length) {
      try {
        const a = await opts.audit(d.lines, rules);
        // an answer without a verdict (a confused model) is no verdict: skipped, never a failure
        if (typeof a?.pass !== "boolean") throw new Error("the audit answer had no pass / fail verdict");
        if (!a.pass) problems.push(...(Array.isArray(a.violations) && a.violations.length ? a.violations : ["breaks a playbook rule"]).slice(0, 4).map((v) => `playbook: ${cleanRule(v)}`));
      } catch (e) {
        log.push(`QA gate ${label}: audit skipped (${(e instanceof Error ? e.message : String(e)).slice(0, 120)})`);
      }
    }
    return problems;
  };
  const first = await check(opts.draft, "pass 1");
  if (!first.length) {
    log.push("QA gate pass 1: passed");
    return { final: opts.draft, retried: false, log };
  }
  log.push(`QA gate pass 1: FAILED: ${first.join("; ")}`);
  let second: QaPass<T>;
  try {
    const d = await opts.regenerate(first);
    second = { draft: d, problems: await check(d, "pass 2") };
  } catch (e) {
    log.push(`QA gate pass 2 (repair): regeneration failed (${(e instanceof Error ? e.message : String(e)).slice(0, 160)}); keeping pass 1`);
    return { final: opts.draft, retried: true, log };
  }
  if (!second.problems.length) log.push("QA gate pass 2 (repair): passed");
  else log.push(`QA gate pass 2 (repair): still ${second.problems.join("; ")}`);
  const keep = second.problems.length <= first.length ? second.draft : opts.draft;
  if (keep === opts.draft) log.push("QA gate: the repair was worse; keeping pass 1");
  return { final: keep, retried: true, log };
}
