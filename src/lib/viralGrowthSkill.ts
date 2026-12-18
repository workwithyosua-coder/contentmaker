// The Viral Growth Skill: the one source of truth for how a scheduled Uco & Ocu episode is built to be watched to the
// end, sent in DMs, rewatched and found in search on YouTube Shorts, Instagram Reels, TikTok and Facebook Reels.
// Pure (no database, no network, no AI SDK): the hook archetype rotation, the structured viral brief Gemini fills in
// with the script, the Viral Readiness scorer the pre-render QA gate runs, and the prompt block for the Show Bible.
// .claude/skills/dapur-konten-viral-growth/SKILL.md documents the same rules for people and coding sessions; a unit
// test keeps the two in sync.
import type { EpisodeFormat } from "./scheduler";

// ------------------------------------------------------------------ platform signals (studio weighting)
/**
 * What each platform rewards, weighted by the studio (each platform sums to 100). These are working assumptions from
 * the platforms' public statements (e.g. Instagram naming watch time, likes per reach and sends per reach as its main
 * Reels signals), not published formulas; /insights data re-tunes them.
 */
export const PLATFORM_SIGNALS: Record<"youtube" | "instagram" | "tiktok" | "facebook", { label: string; signals: [string, number][] }> = {
  youtube: { label: "YouTube Shorts", signals: [["Viewed vs. swiped away in the first seconds", 35], ["Average percentage viewed and rewatch loops", 30], ["Shares", 15], ["Search title and keyword match", 10], ["Likes and comments", 10]] },
  instagram: { label: "Instagram Reels", signals: [["Sends per reach (DM shares)", 35], ["Watch time and completion", 30], ["Likes per reach", 15], ["Saves", 10], ["Comments", 10]] },
  tiktok: { label: "TikTok", signals: [["Completion and rewatches", 35], ["Shares", 20], ["Comments", 15], ["Search keyword match (caption, on-screen text, speech)", 15], ["Follows after watching", 15]] },
  facebook: { label: "Facebook Reels", signals: [["Watch time and completion", 35], ["Shares", 30], ["Comment threads", 25], ["Reactions", 10]] },
};

// ------------------------------------------------------------------ the brief's vocabulary
export const HOOK_ARCHETYPES = ["contrarian_open", "specific_number_stake", "mid_conflict_accusation", "myth_reversal"] as const;
export type HookArchetype = (typeof HOOK_ARCHETYPES)[number];
export const AROUSAL_EMOTIONS = ["outrage", "awe_surprise", "practical_urgency", "sharp_irony"] as const;
export type ArousalEmotion = (typeof AROUSAL_EMOTIONS)[number];

const NUMBER = /\d|\b(satu|dua|tiga|empat|lima|enam|tujuh|delapan|sembilan|sepuluh|sebelas|belas|puluh|ratus|ribu|juta|miliar|triliun|persen|setengah|separuh)\b/i;
const CONTRARIAN = /\b(bukan|justru|malah|salah|stop|berhenti|jangan|nggak usah|gak usah|nggak perlu|gak perlu|tidak perlu|kebalik|ngaco|keliru)\b/i;
const MYTH = /\b(mitos|katanya|dibilang|percaya|ternyata|padahal|hoaks|hoax)\b/i;
const ACCUSATION = /\b(lo|lu|elo|kamu)\b[^.!?]*[!?]/i;
const CONFLICT = /\b(kenapa|kok|bahaya|rugi|boncos|ketipu|nipu|tipu|bohong|dilarang|gila|parah|bangkrut|diskriminasi|ditolak|dipecat|telat|kena)\b/i;

/** How each hook archetype opens (prompt text) and the words that show it on line 1. */
export const HOOK_GUIDE: Record<HookArchetype, { how: string; example: string; marker: RegExp }> = {
  contrarian_open: {
    how: "klaim tegas yang melawan anggapan umum, langsung di kata pertama",
    example: "Antibiotik bikin flu lo makin lama, bukan makin cepet!",
    marker: CONTRARIAN,
  },
  specific_number_stake: {
    how: "satu angka spesifik yang langsung menunjukkan taruhannya (Rupiah, tahun, persen, jumlah orang)",
    example: "Lowongan ini minta maksimal 25 tahun, pengalaman lima tahun!",
    marker: NUMBER,
  },
  mid_conflict_accusation: {
    how: "masuk di tengah konflik: satu tokoh menuduh tokoh lain atas hal konkret",
    example: "Lo barusan transfer ke nomor yang ngaku anak lo?!",
    marker: ACCUSATION,
  },
  myth_reversal: {
    how: "sebut mitos populer, lalu balik di kalimat yang sama",
    example: "Katanya tambah jalur tol bikin lancar? Kebalik, malah makin macet!",
    marker: new RegExp(`${MYTH.source}|${CONTRARIAN.source}`, "i"),
  },
};

export const AROUSAL_GUIDE: Record<ArousalEmotion, string> = {
  outrage: "marah karena ketidakadilan nyata",
  awe_surprise: "kaget karena fakta yang tak terduga",
  practical_urgency: "mendesak: penonton bisa rugi besok kalau tidak tahu",
  sharp_irony: "ironi tajam: kemunafikan yang bikin ketawa getir",
};

/** The arousal emotion when the brief names none: Koran Kinetik digs into systems (urgent), the debate bites (ironic). */
export const defaultArousal = (format: EpisodeFormat): ArousalEmotion => (format === "koran_kinetik" ? "practical_urgency" : "sharp_irony");

/**
 * The hook archetype for the next episode: never the one the last episode used, the archetypes not used in the recent
 * window first, then the least recently used, then list order. `recent` is newest first (unknown values ignored).
 */
export function pickHookArchetype(recent: (string | null | undefined)[]): HookArchetype {
  const known = recent.filter((r): r is HookArchetype => (HOOK_ARCHETYPES as readonly string[]).includes(String(r)));
  const lastUsed = (a: HookArchetype) => {
    const i = known.indexOf(a);
    return i === -1 ? Infinity : i;
  };
  const ranked = HOOK_ARCHETYPES.filter((a) => a !== known[0]).sort((a, b) => lastUsed(b) - lastUsed(a) || HOOK_ARCHETYPES.indexOf(a) - HOOK_ARCHETYPES.indexOf(b));
  return ranked[0];
}

// ------------------------------------------------------------------ timing and limits
/** Measured on 307 voiced production lines (December 2026): 2.4 words / s overall, 2.2 on the outro CTA. */
export const SPOKEN_WORDS_PER_SECOND = 2.2;
export const CTA_MAX_SECONDS = 3.5;
/** At the measured pace, 3.5 s holds 7 spoken words: "Kirim ke temen yang hobi antibiotik!" */
export const CTA_MAX_WORDS = Math.floor(CTA_MAX_SECONDS * SPOKEN_WORDS_PER_SECOND);
/** Line 1 is a mid-argument hook said in the first 3 s: at most 8 words. */
export const HOOK_MAX_WORDS = 8;
export const HOOK_CALLOUT_MAX_WORDS = 4;
export const SEARCH_KEYWORDS_RANGE: [number, number] = [3, 5];
/** A line is readable with the sound off when it carries on-screen text; this share of lines is the target. */
export const MUTE_READABLE_TARGET = 0.75;

const words = (s: string | null | undefined) => String(s ?? "").split(/\s+/).filter(Boolean);
export const spokenSeconds = (text: string) => Math.round((words(text).length / SPOKEN_WORDS_PER_SECOND) * 10) / 10;
const oneLine = (s: unknown, max = 200) =>
  String(s ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s*[—–]\s*/g, ", ")
    .replace(/^["“”'`]+|["“”'`]+$/g, "")
    .replace(/\s{2,}/g, " ")
    .trim()
    .slice(0, max)
    .trim();

const STOP = new Set(
  "yang dan atau untuk dengan karena tapi juga lagi sama kalau kalo biar bikin jadi udah sudah belum banget setiap tiap terus padahal nggak gak tidak bukan itu ini ada akan bisa harus boleh dari pada para kita kami mereka gue gua lo lu elo uco ocu ke di si nya aja dong sih deh kok mau lebih paling kirim share tag teruskan follow".split(" "),
);
export const contentWords = (s: string) =>
  String(s ?? "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((w) => (w.length >= 3 || /\d/.test(w)) && !STOP.has(w));

// ------------------------------------------------------------------ send targets
/** Who a viewer forwards a video to. */
export const RECIPIENTS = [
  "temen", "teman", "sahabat", "bestie", "grup", "keluarga", "pacar", "pasangan", "suami", "istri", "ortu", "nyokap", "bokap", "ibu", "bapak",
  "mama", "papa", "adik", "adek", "kakak", "abang", "om", "tante", "anak", "bos", "atasan", "rekan", "hrd", "tetangga", "dosen", "orang",
] as const;
const RECIPIENT = new RegExp(`\\b(${RECIPIENTS.join("|")})\\b`, "i");
/** A share trigger: send / share / tag it to a recipient. */
export const SHARE_TRIGGER = new RegExp(`\\b(kirim(in)?|share|bagi(in|kan)?|tag|teruskan|forward)\\b[^.!?]{0,30}${RECIPIENT.source}`, "i");
const GENERIC_TARGETS = /^(ke )?(temen|teman|sahabat|keluarga|orang|semua orang|temen lo|teman kamu|orang tersayang|bestie lo|grup lo)( lo| kamu| kalian)?$/i;

/** Why a send target is too vague to make a viewer think of one person (null = specific enough). */
export function sendTargetProblem(target: string | null | undefined): string | null {
  const t = oneLine(target, 120);
  if (!t) return "no send target";
  if (GENERIC_TARGETS.test(t)) return `"${t}" is generic: name who exactly (e.g. temen yang tiap flu langsung beli antibiotik)`;
  if (!RECIPIENT.test(t)) return `"${t}" names no recipient (temen, grup keluarga, bos, ...)`;
  if (words(t).length < 4 || !/\b(yang|yg|pas|tiap|kalau|kalo|di)\b/i.test(t)) return `"${t}" needs the situation that makes them the one to send it to (temen yang ...)`;
  return null;
}

/** The words of a send target beyond its recipient noun ("temen yang tiap flu beli antibiotik" → flu, beli, antibiotik). */
const targetWords = (target: string) => contentWords(target).filter((w) => !(RECIPIENTS as readonly string[]).includes(w));

/** The CTA names the send target: a share trigger plus at least one of the target's own words. */
export function ctaNamesTarget(cta: string, target: string): boolean {
  if (!SHARE_TRIGGER.test(cta)) return false;
  const own = new Set(targetWords(target));
  return contentWords(cta).some((w) => own.has(w));
}

/** A short spoken CTA for a send target ("Kirim ke temen yang hobi antibiotik!"), or null when it can't fit 3.5 s. */
export function ctaFor(target: string): string | null {
  const t = oneLine(target, 120).replace(/[.!?]+$/, "");
  const line = `Kirim ke ${t}!`;
  return t && words(line).length <= CTA_MAX_WORDS ? line : null;
}

// ------------------------------------------------------------------ the viral brief
export type ViralBrief = {
  hookArchetype: HookArchetype;
  arousalEmotion: ArousalEmotion;
  openLoopQuestion: string;
  sendTarget: string;
  socialCurrencyAngle: string;
  searchKeywords: string[];
};

/** What gets stored with the episode (content_projects.platform_captions.viral): the brief, the pinned comment, the score. */
export type ViralMeta = ViralBrief & { pinnedComment: string | null; readiness: { score: number; weak: string[] } | null };

/** The viral brief inside Gemini's script JSON (SHOW_SCHEMA.properties.viral). */
export const VIRAL_SCHEMA = {
  type: "OBJECT",
  properties: {
    hookArchetype: { type: "STRING", enum: [...HOOK_ARCHETYPES] },
    arousalEmotion: { type: "STRING", enum: [...AROUSAL_EMOTIONS] },
    openLoopQuestion: { type: "STRING", description: "Pertanyaan yang dibuka baris 1 dan baru terjawab di 2-3 baris terakhir, diakhiri tanda tanya" },
    sendTarget: { type: "STRING", description: "Persona penerima spesifik: temen / grup / anggota keluarga + situasinya, mis. temen yang tiap flu langsung beli antibiotik" },
    socialCurrencyAngle: { type: "STRING", description: "Satu bukti nyata yang bisa dicek (angka, aturan, konsep ber-nama) yang bikin yang share kelihatan pintar" },
    searchKeywords: { type: "ARRAY", items: { type: "STRING" }, description: "3-5 frasa pencarian alami (2-5 kata, huruf kecil) yang diketik orang di TikTok / YouTube" },
  },
  required: ["hookArchetype", "arousalEmotion", "openLoopQuestion", "sendTarget", "socialCurrencyAngle", "searchKeywords"],
};

/**
 * Natural search phrases from a topic or title, when Gemini gives too few: each clause's content words as one phrase
 * when it has 2-4 of them, else its opening and closing pairs ("mie pedas", "level 10"). At most `max`.
 */
export function keywordsFrom(text: string, max = SEARCH_KEYWORDS_RANGE[1]): string[] {
  const head = String(text ?? "").split(/taruhannya/i)[0];
  const out: string[] = [];
  const push = (raw: string[]) => {
    const w = [...new Set(raw)]; // "bubur diaduk vs nggak diaduk" → "bubur diaduk"
    const k = w.join(" ");
    if (w.length >= 2 && !out.includes(k)) out.push(k);
  };
  for (const seg of head.split(/[:?!.,;]/)) {
    const w = contentWords(seg);
    if (w.length >= 2 && w.length <= 4) push(w);
    else if (w.length > 4) {
      push(w.slice(0, 3));
      push(w.slice(-3));
    }
  }
  const all = contentWords(head);
  if (all.length >= 3) {
    push(all.slice(0, 2));
    push(all.slice(-2));
  }
  return out.slice(0, max);
}

/** The open-loop question when Gemini gives none: the topic's own question, else the topic as one. */
function questionFrom(topic: string): string {
  const head = oneLine(String(topic ?? "").split(/taruhannya/i)[0], 160);
  const q = head.match(/[^:?]*\?/g)?.at(-1)?.trim();
  return q && words(q).length >= 3 ? q : `${head.replace(/[.!?:]+$/, "")}?`;
}

/**
 * Gemini's brief, cleaned: the archetype is the one assigned to the slot (the rotation decides, not the model), an
 * unknown emotion falls back to the format's default, keywords are cleaned to 3-5 natural phrases. `problems` lists
 * what the brief got wrong (each a "viral brief:" critique for the one rewrite); the cleaned brief is always usable.
 */
export function normalizeBrief(raw: unknown, ctx: { archetype: HookArchetype; format: EpisodeFormat; topic: string }): { brief: ViralBrief; problems: string[] } {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const problems: string[] = [];
  const emotion = (AROUSAL_EMOTIONS as readonly string[]).includes(String(r.arousalEmotion)) ? (r.arousalEmotion as ArousalEmotion) : null;
  if (!emotion) problems.push(`viral brief: arousalEmotion must be one of ${AROUSAL_EMOTIONS.join(", ")}`);
  let question = oneLine(r.openLoopQuestion, 160);
  if (!question.endsWith("?") || words(question).length < 4) {
    problems.push("viral brief: openLoopQuestion must be the unresolved question line 1 opens (ending in ?)");
    question = questionFrom(ctx.topic);
  }
  const target = oneLine(r.sendTarget, 120).replace(/^(kirim )?ke\s+/i, "");
  const targetProblem = sendTargetProblem(target);
  if (targetProblem) problems.push(`viral brief: send target ${targetProblem}`);
  const angle = oneLine(r.socialCurrencyAngle, 200);
  if (words(angle).length < 4) problems.push("viral brief: socialCurrencyAngle needs one checkable receipt (a number, rule or named concept)");
  const kws = [...new Set((Array.isArray(r.searchKeywords) ? r.searchKeywords : []).map((k) => oneLine(k, 60).toLowerCase().replace(/^#/, "")).filter((k) => words(k).length >= 2 && words(k).length <= 5))].slice(0, SEARCH_KEYWORDS_RANGE[1]);
  if (kws.length < SEARCH_KEYWORDS_RANGE[0]) problems.push(`viral brief: ${kws.length} search keyword(s) (needs ${SEARCH_KEYWORDS_RANGE[0]}-${SEARCH_KEYWORDS_RANGE[1]} natural phrases)`);
  const searchKeywords = kws.length >= SEARCH_KEYWORDS_RANGE[0] ? kws : [...new Set([...kws, ...keywordsFrom(ctx.topic)])].slice(0, SEARCH_KEYWORDS_RANGE[1]);
  return {
    brief: {
      hookArchetype: ctx.archetype,
      arousalEmotion: emotion ?? defaultArousal(ctx.format),
      openLoopQuestion: question,
      sendTarget: target,
      socialCurrencyAngle: angle,
      searchKeywords,
    },
    problems,
  };
}

/** The Show Bible prompt's viral section for the slot's assigned hook archetype (Comedy Debate and Koran Kinetik). */
export function viralPromptBlock(archetype: HookArchetype): string {
  const h = HOOK_GUIDE[archetype];
  return `
VIRAL BLUEPRINT (wajib; isi juga objek "viral" di JSON)
- Hook archetype episode ini: ${archetype} (${h.how}). Contoh nada: "${h.example}". Baris 1 maksimal ${HOOK_MAX_WORDS} kata, langsung konflik / angka / klaim kontra, dengan callout maksimal ${HOOK_CALLOUT_MAX_WORDS} kata atau prop di layar sejak frame pertama.
- arousalEmotion: pilih SATU yang paling cocok dengan topik: ${AROUSAL_EMOTIONS.map((e) => `${e} (${AROUSAL_GUIDE[e]})`).join("; ")}. DILARANG nada datar ala buku pelajaran.
- openLoopQuestion: SATU pertanyaan yang dibuka baris 1 dan SENGAJA ditahan. Baris 2-4 menambah tensi, bukan jawaban; jawaban / twist baru tuntas di 2-3 baris terakhir. Jangan pakai beat "insight" di baris 1-4.
- sendTarget: satu persona penerima yang spesifik, langsung kepikiran pas nonton (mis. "temen yang tiap flu langsung beli antibiotik", "grup WA keluarga yang gampang ketipu file APK").
- socialCurrencyAngle: satu bukti nyata yang bisa dicek (angka, aturan, konsep ber-nama) yang bikin orang yang share kelihatan pintar dan berguna.
- searchKeywords: ${SEARCH_KEYWORDS_RANGE[0]}-${SEARCH_KEYWORDS_RANGE[1]} frasa pencarian alami (2-5 kata, huruf kecil) yang benar-benar diketik orang di TikTok / YouTube Search.
- CTA penutup (pose cta): kirim ke sendTarget versi singkat, MAKSIMAL ${CTA_MAX_WORDS} kata (sekitar ${String(CTA_MAX_SECONDS).replace(".", ",")} detik), mis. "Kirim ke temen yang hobi antibiotik!". Ajakan follow sudah ada di kartu penutup animasi. DILARANG CTA generik ("jangan lupa like, comment, subscribe").
- Boleh: punchline sebelum CTA memantul ke kata kunci baris 1 supaya video terasa nyambung saat diputar ulang.`;
}

/** The QA audit's semantic open-loop check (Gemini), next to the deterministic beat check below. */
export const OPEN_LOOP_AUDIT_RULE =
  "Line 1 opens one unresolved question or tension, and the script does not fully answer it before its last 3 lines (no early payoff followed by dead air).";

// ------------------------------------------------------------------ Viral Readiness (deterministic)
export const VIRAL_CRITERIA = ["hook_stop_power", "open_loop_hold", "send_target_specificity", "zero_slow_outro", "visual_mute_readability"] as const;
export type ViralCriterion = (typeof VIRAL_CRITERIA)[number];
/** Failing one of these triggers the QA gate's one corrective rewrite; visual_mute_readability only lowers the score. */
export const HARD_CRITERIA: readonly ViralCriterion[] = ["hook_stop_power", "open_loop_hold", "send_target_specificity", "zero_slow_outro"];

export type ViralLine = {
  speaker: string;
  text: string;
  beat?: string | null;
  emotion?: string | null;
  kinetic_text?: string | null;
  layout?: string | null;
  stat?: string | null;
  prop_tag?: string | null;
  thought_bubble?: boolean;
  overlay?: string | null;
};
export type CriterionResult = { criterion: ViralCriterion; points: number; problems: string[]; notes: string[] };
export type ViralReadiness = { score: number; criteria: CriterionResult[]; hardProblems: string[] };

/** A slow, meta or invented opener. */
export const SLOW_OPENER =
  /^\s*(halo|hai|hi|hey|hallo|guys|gaes)\b|^\s*(jadi gini|nah jadi|oke jadi|oke guys)\b|selamat (pagi|siang|sore|malam)\b|di video (ini|kali ini)|kali ini kita|episode (ini|kali ini)|hari ini kita|pernah (nggak|gak|ga) sih|tau (nggak|gak|ga) sih|aturan viral|katanya (di )?(sosmed|medsos|tiktok|internet|twitter)/i;
/** "Jangan lupa like, comment, subscribe" and friends. */
export const GENERIC_CTA = /\b(jangan lupa (like|likes|subscribe|follow|komen|comment|share)|like,? (comment|komen)|like (dan|&) (subscribe|comment|komen)|klik (tombol )?(like|subscribe|lonceng)|nyalain lonceng|subscribe)\b/i;
/** Words that announce the answer early ("intinya", "jawabannya"). */
const ANSWER_LEAK = /\b(jawabannya|intinya|kesimpulannya|singkatnya)\b/i;
const isCta = (l: ViralLine) => l.emotion === "cta";
const onScreen = (l: ViralLine) => Boolean((l.kinetic_text ?? "").trim() || (l.layout === "takeover" && (l.stat ?? "").trim()) || (l.overlay && l.overlay !== "none"));

/**
 * The 5 viral criteria, 20 points each (100 = ready). Comedy Debate and Koran Kinetik get every check; the Affiliate
 * Debate keeps its basket CTA, so the send-target and outro-length checks don't apply to it.
 *   hook_stop_power          line 1: at most 12 words, not a slow / meta opener, a conflict, number or contrarian
 *                            claim, and a callout of max 4 words or a prop on screen (5 points off when it doesn't
 *                            read as the assigned archetype)
 *   open_loop_hold           an open-loop question, and nothing resolves it by line 4 (no insight beat, no "intinya")
 *   send_target_specificity  a specific send target, named in the CTA
 *   zero_slow_outro          no generic like / subscribe CTA, and the CTA fits 3.5 s at the measured pace
 *   visual_mute_readability  75 % of lines carry on-screen text (10 points from 60 %); never blocks the render
 */
export function viralReadiness(lines: ViralLine[], brief: Pick<ViralBrief, "hookArchetype" | "openLoopQuestion" | "sendTarget"> | null, o: { format: EpisodeFormat }): ViralReadiness {
  const paced = o.format === "comedy_debate" || o.format === "koran_kinetik";
  const out: CriterionResult[] = [];
  const first = lines[0];
  const cta = [...lines].reverse().find(isCta) ?? lines.at(-1);

  // 1. hook stop power
  {
    const problems: string[] = [];
    const notes: string[] = [];
    const text = first?.text ?? "";
    const n = words(text).length;
    if (!first) problems.push("no line 1");
    else {
      if (n > HOOK_MAX_WORDS) problems.push(`line 1 is ${n} words (max ${HOOK_MAX_WORDS}): hit the conflict, number or contrarian claim faster`);
      const slow = SLOW_OPENER.exec(text);
      if (slow) problems.push(`line 1 opens slow ("${slow[0].trim()}"): start on the stake`);
      if (![NUMBER, CONTRARIAN, MYTH, ACCUSATION, CONFLICT].some((rx) => rx.test(text))) problems.push("line 1 states no conflict, number or contrarian claim");
      const callout = words(first.kinetic_text).length;
      const prop = first.prop_tag && first.prop_tag !== "none";
      if (!prop && (callout === 0 || callout > HOOK_CALLOUT_MAX_WORDS) && first.layout !== "takeover") problems.push(`line 1 has no on-screen hook (a callout of max ${HOOK_CALLOUT_MAX_WORDS} words or a prop)`);
      if (brief && !HOOK_GUIDE[brief.hookArchetype].marker.test(text)) notes.push(`doesn't read as ${brief.hookArchetype}`);
    }
    out.push({ criterion: "hook_stop_power", points: problems.length ? 0 : notes.length ? 15 : 20, problems, notes });
  }

  // 2. open loop hold
  {
    const problems: string[] = [];
    const notes: string[] = [];
    if (paced && !brief?.openLoopQuestion?.trim()) problems.push("no open-loop question for line 1 to open");
    const leak = lines.slice(0, 4).findIndex((l, i) => !isCta(l) && (l.beat === "insight" || (i > 0 && ANSWER_LEAK.test(l.text))));
    if (leak !== -1) problems.push(`line ${leak + 1} resolves the open loop early (${lines[leak].beat === "insight" ? "the insight beat" : `"${ANSWER_LEAK.exec(lines[leak].text)![0]}"`}): hold the answer until the last 2-3 lines`);
    if (brief?.openLoopQuestion) {
      const q = new Set(contentWords(brief.openLoopQuestion));
      const closing = lines.filter((l) => !isCta(l)).slice(-3);
      if (q.size && !closing.some((l) => contentWords(l.text).some((w) => q.has(w)))) notes.push("the last lines don't visibly close the open loop");
    }
    out.push({ criterion: "open_loop_hold", points: problems.length ? 0 : notes.length ? 15 : 20, problems, notes });
  }

  // 3. send target specificity
  {
    const problems: string[] = [];
    const notes: string[] = [];
    if (!paced) notes.push("n/a (Affiliate Debate basket CTA)");
    else {
      const bad = sendTargetProblem(brief?.sendTarget);
      if (bad) problems.push(`send target ${bad}`);
      else if (!cta || !ctaNamesTarget(cta.text, brief!.sendTarget)) problems.push(`the CTA doesn't send it to the target ("${cta?.text ?? ""}" vs "${brief!.sendTarget}")`);
    }
    out.push({ criterion: "send_target_specificity", points: problems.length ? 0 : 20, problems, notes });
  }

  // 4. zero slow outro
  {
    const problems: string[] = [];
    const notes: string[] = [];
    const generic = lines.slice(-3).map((l) => GENERIC_CTA.exec(l.text)).find(Boolean);
    if (generic) problems.push(`generic CTA ("${generic[0]}"): send it to the target instead`);
    if (paced && cta) {
      const n = words(cta.text).length;
      if (n > CTA_MAX_WORDS) problems.push(`the CTA is ${n} words, about ${spokenSeconds(cta.text)} s at ${SPOKEN_WORDS_PER_SECOND} words / s (max ${CTA_MAX_WORDS} words, ${CTA_MAX_SECONDS} s)`);
    }
    const hook = new Set(contentWords(first?.text ?? ""));
    if (hook.size && lines.slice(-3, -1).some((l) => !isCta(l) && contentWords(l.text).some((w) => hook.has(w)))) notes.push("loops back to line 1");
    out.push({ criterion: "zero_slow_outro", points: problems.length ? 0 : 20, problems, notes });
  }

  // 5. visual mute readability (soft)
  {
    const share = lines.length ? lines.filter(onScreen).length / lines.length : 0;
    const pct = Math.round(share * 100);
    out.push({
      criterion: "visual_mute_readability",
      points: share >= MUTE_READABLE_TARGET ? 20 : share >= 0.6 ? 10 : 0,
      problems: [],
      notes: [`${pct}% of lines readable on mute${share < MUTE_READABLE_TARGET ? ` (target ${MUTE_READABLE_TARGET * 100}%)` : ""}`],
    });
  }

  const hardProblems = out.filter((c) => HARD_CRITERIA.includes(c.criterion)).flatMap((c) => c.problems.map((p) => `viral ${c.criterion}: ${p}`));
  return { score: out.reduce((s, c) => s + c.points, 0), criteria: out, hardProblems };
}

/**
 * One run-log line: "Viral readiness 85/100: hook_stop_power pass; open_loop_hold FAIL (...); ...". A criterion below
 * full marks without a hard failure (a soft deduction) reads "weak".
 */
export function viralLog(r: ViralReadiness, label = "Viral readiness"): string {
  const verdict = (c: CriterionResult) => (c.problems.length ? `FAIL (${c.problems.join("; ")})` : c.points < 20 ? "weak" : "pass");
  const part = (c: CriterionResult) => `${c.criterion} ${verdict(c)}${c.notes.length ? ` (${c.notes.join("; ")})` : ""}`;
  return `${label} ${r.score}/100: ${r.criteria.map(part).join("; ")}`;
}

/** The criteria below full marks (failed, or a soft deduction), for the stored meta and the analyst. */
export const weakCriteria = (r: ViralReadiness) => r.criteria.filter((c) => c.points < 20).map((c) => c.criterion);
