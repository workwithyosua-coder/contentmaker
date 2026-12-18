// The cross-platform viral caption pack: one master MP4, packaging native to each platform, built from the episode
// title, its opening line, the topic and (for scheduled episodes) the viral brief.
//   YouTube Shorts   a searchable title of at most 60 characters with no hashtags; a description of a one-line
//                    curiosity hook, a keyword-rich body naming the episode's concept, and a debate question for the
//                    comments; then #Shorts leading 3-5 Indonesian topic hashtags at the end
//   Instagram Reels  a first line above the "…more" fold built on the DM share ("Kirim ke <send target>"), a
//                    one-sentence takeaway, 3-5 topical tags
//   TikTok           a natural-language search caption carrying the search keywords, a low-friction comment question,
//                    and a pinned comment (max 150 characters)
//   Facebook Reels   a binary debate line first ("Tim X atau Tim Y?"), then the takeaway and a comment ask
// viralPack is the deterministic version (zero-AI mode: manual episodes, and the fallback when Gemini fails);
// mergeCaptionPack takes Gemini's pack field by field and keeps the rule-based field wherever Gemini's breaks a rule.
// Pure: no server-only, network or AI imports (the publish panel can run it too).
import { clipWords, shortsTitle, youtubeTitle, YT_TITLE_MAX, type PlatformCaptions } from "./captions";
import { ctaNamesTarget, keywordsFrom, SEARCH_KEYWORDS_RANGE, SHARE_TRIGGER, sendTargetProblem, type ViralBrief } from "../viralGrowthSkill";

/** The Instagram first line stays within about two phone lines, above the "…more" fold. */
export const IG_HOOK_MAX = 80;
/** TikTok's comment limit. */
export const PINNED_COMMENT_MAX = 150;
export const HASHTAG_RANGE: [number, number] = [3, 5];
/** The YouTube description's first line: one punchy line, short enough to show above "...more". */
export const YT_HOOK_MAX = 100;
export { YT_TITLE_MAX };

export type PackInput = {
  title: string;
  /** the opening spoken line */
  hook?: string | null;
  /** the topic seed (often "X: A atau B? Taruhannya: ...") */
  topic?: string | null;
  brief?: Partial<Pick<ViralBrief, "sendTarget" | "searchKeywords" | "socialCurrencyAngle" | "openLoopQuestion">> | null;
  /** the named concept the topic is about (concepts.ts), written exactly so in the YouTube description and TikTok caption */
  concept?: string | null;
};

const oneLine = (s: unknown) =>
  String(s ?? "")
    .replace(/\s*[—–]\s*/g, ", ")
    .replace(/\s+/g, " ")
    .replace(/^["“”'`]+|["“”'`]+$/g, "")
    .trim();
const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const listJoin = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} dan ${xs.at(-1)}`);
/** The first sentence of a text, at most `max` characters. */
const sentence = (s: unknown, max = 160) => {
  const t = oneLine(s);
  const first = t.match(/^.+?[.!?](\s|$)/)?.[0].trim() ?? t;
  return clipWords(first, max);
};

/** "antibiotik tanpa resep" → "AntibiotikTanpaResep" (letters and digits only, at most 30 characters). */
export function toHashtag(s: string): string | null {
  const tag = oneLine(s)
    .split(" ")
    .map((w) => w.replace(/[^\p{L}\p{N}]/gu, ""))
    .filter(Boolean)
    .map(cap)
    .join("");
  return tag.length >= 3 && tag.length <= 30 ? tag : null;
}

/** 3-5 unique hashtags without "#": the given ones first, then the filler. */
function hashtagSet(given: (string | null | undefined)[], filler: string[]): string[] {
  const out: string[] = [];
  for (const t of [...given, ...filler]) {
    const v = t ? t.replace(/^#/, "").replace(/\s+/g, "") : "";
    if (v && v.length <= 30 && /^[\p{L}\p{N}]+$/u.test(v) && !out.some((o) => o.toLowerCase() === v.toLowerCase())) out.push(v);
  }
  return out.slice(0, HASHTAG_RANGE[1]);
}
const FILLER = ["UcoOcu", "KomediEdukasi", "FaktaUnik"];

// ------------------------------------------------------------------ YouTube Shorts title and description
const HASHTAG_RX = /#[\p{L}\p{N}_]+/gu;
/** A YouTube title with no hashtags at all (#Shorts included), cut at a word to 60 characters. */
export const ytTitleText = (s: unknown) => (oneLine(String(s ?? "").replace(/#\s*shorts\b/gi, " ").replace(HASHTAG_RX, " ")) ? shortsTitle(String(s ?? "")) : "");

/** The comment question: the topic's own "A atau B?" debate, asked the viewer ("Lo tim A atau tim B? ..."). */
export function debateQuestion(p: Pick<PackInput, "topic" | "title" | "brief">): string {
  const debate = debateLine(p.topic, p.title, p.brief?.openLoopQuestion);
  return `Lo ${debate.replace(/^Tim/, "tim").replace(/atau Tim/, "atau tim")} Tulis alasan lo di komentar.`;
}

const mentions = (text: string, term: string) => text.toLowerCase().includes(term.toLowerCase());

/**
 * What a YouTube Shorts description lacks (empty = complete): line 1 a single punchy hook (at most 100 characters,
 * not the question), a comment question on a later line, the concept named exactly, and no hashtags inside the text
 * (they go at the end, #Shorts first: the `hashtags` field).
 */
export function ytDescriptionProblems(desc: string, o: { concept?: string | null } = {}): string[] {
  const out: string[] = [];
  const lines = desc.split("\n").map((l) => l.trim()).filter(Boolean);
  const hook = lines[0] ?? "";
  if (!hook) out.push("YouTube description has no hook line");
  else if (hook.length > YT_HOOK_MAX) out.push(`YouTube description line 1 is ${hook.length} characters (a one-line hook, max ${YT_HOOK_MAX})`);
  if (!lines.slice(1).some((l) => l.includes("?"))) out.push("YouTube description has no debate / comment question after the hook");
  if (HASHTAG_RX.test(desc)) out.push("YouTube description has hashtags inside the text (they go at the end, #Shorts first)");
  HASHTAG_RX.lastIndex = 0;
  if (o.concept && !mentions(desc, o.concept)) out.push(`YouTube description doesn't name the concept "${o.concept}"`);
  return out;
}

/**
 * A complete YouTube Shorts description from any draft (Gemini's or the rules'): hashtags taken out of the text, line 1
 * cut to one punchy hook, the body kept (with the concept added when it isn't named), and the debate question last.
 * Same input, same output; the result passes ytDescriptionProblems.
 */
export function repairYtDescription(desc: string, p: PackInput): string {
  const clean = String(desc ?? "")
    .replace(HASHTAG_RX, " ")
    .split("\n")
    .map((l) => oneLine(l))
    .filter(Boolean);
  const fallbackHook = sentence(p.brief?.openLoopQuestion, YT_HOOK_MAX) || sentence(p.hook, YT_HOOK_MAX) || oneLine(p.title) || "Uco & Ocu";
  let hook = clean[0] ?? "";
  let rest = clean.slice(1);
  if (!hook) hook = fallbackHook;
  else if (hook.length > YT_HOOK_MAX) {
    // a long first paragraph: its first sentence is the hook and the rest of it opens the body; a first sentence that
    // is itself too long stays whole in the body under the fallback hook (never a hook cut mid-thought)
    const para = hook;
    const first = para.match(/^.+?[.!?](\s|$)/)?.[0].trim() ?? para;
    if (first.length <= YT_HOOK_MAX) {
      hook = first;
      rest = [oneLine(para.slice(para.indexOf(first) + first.length)), ...rest].filter(Boolean);
    } else {
      hook = fallbackHook.length <= YT_HOOK_MAX ? fallbackHook : clipWords(fallbackHook, YT_HOOK_MAX);
      rest = [para, ...rest];
    }
  }
  // the comment question: the last later line with a "?", else the topic's debate question
  const qi = rest.map((l) => l.includes("?")).lastIndexOf(true);
  const question = qi >= 0 ? rest[qi] : debateQuestion(p);
  let body = rest.filter((_, i) => i !== qi).join(" ");
  const concept = oneLine(p.concept);
  if (concept && !mentions(`${hook} ${body} ${question}`, concept)) body = `${body}${body ? " " : ""}Konsepnya: ${concept}.`;
  return [hook, body, question].filter(Boolean).join("\n\n");
}

/**
 * #Shorts first, then 3-5 Indonesian topic hashtags: the concept's and the keywords' (at most 4), the show's #UcoOcu,
 * and the show's filler only when that leaves fewer than 3.
 */
function ytHashtagSet(topicTags: (string | null | undefined)[]): string[] {
  const topic = hashtagSet(topicTags.filter((t) => t?.replace(/^#/, "").toLowerCase() !== "shorts"), []).slice(0, HASHTAG_RANGE[1] - 1);
  const tags = hashtagSet([...topic, FILLER[0]], []);
  return ["Shorts", ...(tags.length >= HASHTAG_RANGE[0] ? tags : hashtagSet(tags, FILLER).slice(0, HASHTAG_RANGE[0]))];
}

/** The search keywords: the brief's when it has 3-5, else phrases from the topic and title (the hook only if short of 3). */
export function packKeywords(p: PackInput): string[] {
  const given = (p.brief?.searchKeywords ?? []).map((k) => oneLine(k).toLowerCase()).filter(Boolean);
  if (given.length >= SEARCH_KEYWORDS_RANGE[0]) return given.slice(0, SEARCH_KEYWORDS_RANGE[1]);
  let out = [...new Set([...given, ...keywordsFrom(p.topic ?? ""), ...keywordsFrom(p.title)])];
  if (out.length < SEARCH_KEYWORDS_RANGE[0]) out = [...new Set([...out, ...keywordsFrom(p.hook ?? "")])];
  if (out.length < SEARCH_KEYWORDS_RANGE[0]) out = [...new Set([...out, "uco ocu", "komedi edukasi", "fakta unik"])];
  return out.slice(0, SEARCH_KEYWORDS_RANGE[1]);
}

/** "Tim Cepet Sembuh atau Tim Cetak Bakteri Kebal?" from an "A atau B?" question in the topic or title, else Uco vs Ocu. */
export function debateLine(...sources: (string | null | undefined)[]): string {
  for (const src of sources) {
    for (const seg of oneLine(src).split(/[:.!]|taruhannya/i)) {
      // "A atau B?" (anything after the question mark, like a named concept, is ignored)
      const m = /^\s*([^?]+?)\s+atau\s+([^?]+?)\?/i.exec(seg.trim());
      if (!m) continue;
      const [a, b] = [m[1], m[2]].map((x) => x.replace(/^(tim|team)\s+/i, "").trim());
      if (a.split(/\s+/).length <= 4 && b.split(/\s+/).length <= 4) return `Tim ${cap(a)} atau Tim ${cap(b)}?`;
    }
  }
  return "Tim Uco atau Tim Ocu?";
}

/**
 * The TikTok search caption: the title, the opening line, the search keywords it doesn't carry yet ("Uco dan Ocu bahas
 * ..."), then the comment question ("Lo tim X atau tim Y?").
 */
function tiktokCaption(title: string, opener: string, kws: string[], debate: string): string {
  const lead = /[?!.]$/.test(title) ? `${title} ${opener}` : `${title}: ${opener}`;
  const missing = kws.filter((k) => !hasKeyword(lead, k));
  const question = `Lo ${debate.replace(/^Tim/, "tim").replace(/atau Tim/, "atau tim")}`;
  return [lead, missing.length ? `Uco dan Ocu bahas ${listJoin(missing)}.` : "", question].filter(Boolean).join(" ");
}

/**
 * The rule-based pack (zero-AI mode). Same input, same output; every field meets the platform rules (packProblems
 * is empty). Without a brief, the Instagram line sends it to "temen yang lagi bahas <first keyword>".
 */
export function viralPack(p: PackInput): PlatformCaptions {
  const title = oneLine(p.title) || "Uco & Ocu";
  const hook = oneLine(p.hook).replace(/^["“”']+|["“”']+$/g, "");
  const kws = packKeywords(p);
  const kwTags = kws.map(toHashtag);
  const target = p.brief?.sendTarget && !sendTargetProblem(p.brief.sendTarget) ? oneLine(p.brief.sendTarget) : null;
  const takeaway = sentence(p.brief?.socialCurrencyAngle) || sentence(hook) || title;
  const opener = hook && hook.toLowerCase() !== title.toLowerCase() ? sentence(hook, 150) : sentence(p.brief?.openLoopQuestion, 150) || title;
  const debate = debateLine(p.topic, title, p.brief?.openLoopQuestion);
  const igHook = clipWords(target ? `Kirim ke ${target}.` : `Kirim ke temen yang lagi bahas ${kws[0]}.`, IG_HOOK_MAX);
  const concept = oneLine(p.concept);
  const conceptTag = concept ? toHashtag(concept) : null;
  const ttCaption = tiktokCaption(title, opener, kws, debate);
  const pinned = clipWords(p.brief?.socialCurrencyAngle ? `Buktinya: ${sentence(p.brief.socialCurrencyAngle, 110)} Lo udah tahu ini?` : `${sentence(hook || title, 110)} ${debate}`, PINNED_COMMENT_MAX);
  return {
    youtube: {
      title: ytTitleText(title) || "Uco & Ocu",
      description: repairYtDescription(`${sentence(opener, YT_HOOK_MAX)}\nUco dan Ocu bahas ${listJoin(concept && !kws.some((k) => mentions(k, concept)) ? [concept, ...kws] : kws)}. ${takeaway}`, p),
      tags: [...kws, "uco ocu", "komedi edukasi"],
      hashtags: ytHashtagSet([conceptTag, ...kwTags]),
    },
    tiktok: {
      caption: withConcept(ttCaption, concept),
      hashtags: hashtagSet(kwTags, FILLER),
      pinned_comment: pinned,
    },
    instagram: { hook: igHook, context: takeaway, comment_prompt: "", hashtags: hashtagSet(kwTags, FILLER) },
    facebook: { title: clipWords(title, 255), description: `${debate}\n\n${takeaway}\n\nTulis alasan lo di komentar.` },
  };
}

// ------------------------------------------------------------------ the rules every pack meets
/** A TikTok caption that names the concept: "Uco dan Ocu bahas <concept>." before the question when it's missing. */
function withConcept(caption: string, concept: string): string {
  if (!concept || mentions(caption, concept)) return caption;
  const q = caption.lastIndexOf(" Lo ");
  return q > 0 ? `${caption.slice(0, q)} Konsepnya: ${concept}.${caption.slice(q)}` : `${caption} Konsepnya: ${concept}.`;
}

function hasKeyword(text: string, k: string) {
  return text.toLowerCase().includes(k.toLowerCase());
}
const tagsOk = (h: string[] | undefined) => Array.isArray(h) && h.length >= HASHTAG_RANGE[0] && h.length <= HASHTAG_RANGE[1];

/** What breaks the platform rules (empty = ready). `keywords` / `sendTarget` are the brief's when there is one. */
export function packProblems(c: PlatformCaptions, o: { keywords: string[]; sendTarget?: string | null; concept?: string | null }): string[] {
  const out: string[] = [];
  const yt = youtubeTitle(c.youtube);
  if (!yt || yt.length > YT_TITLE_MAX) out.push(`YouTube title is ${yt.length} characters (max ${YT_TITLE_MAX})`);
  if (c.youtube.title.trim().length > YT_TITLE_MAX) out.push(`YouTube title is cut from ${c.youtube.title.trim().length} characters`);
  if (c.youtube.title.includes("#")) out.push("YouTube title has a hashtag (titles carry none)");
  const ytTags = c.youtube.hashtags ?? [];
  if (ytTags[0]?.toLowerCase() !== "shorts" || !tagsOk(ytTags.slice(1))) out.push(`YouTube needs #Shorts first, then ${HASHTAG_RANGE[0]}-${HASHTAG_RANGE[1]} topic hashtags`);
  out.push(...ytDescriptionProblems(c.youtube.description, { concept: o.concept }));
  const ig = c.instagram.hook.trim();
  if (!/^kirim\b/i.test(ig) || !SHARE_TRIGGER.test(ig)) out.push('Instagram first line must be the DM share ("Kirim ke ...")');
  if (ig.length > IG_HOOK_MAX) out.push(`Instagram first line is ${ig.length} characters (max ${IG_HOOK_MAX}, above the fold)`);
  if (o.sendTarget && !sendTargetProblem(o.sendTarget) && !ctaNamesTarget(ig, o.sendTarget)) out.push(`Instagram first line doesn't name the send target ("${o.sendTarget}")`);
  if (!tagsOk(c.instagram.hashtags)) out.push(`Instagram needs ${HASHTAG_RANGE[0]}-${HASHTAG_RANGE[1]} hashtags`);
  const need = Math.min(SEARCH_KEYWORDS_RANGE[0], o.keywords.length);
  const found = o.keywords.filter((k) => hasKeyword(c.tiktok.caption, k)).length;
  if (found < need) out.push(`TikTok caption carries ${found} of the search keywords (needs ${need})`);
  if (!c.tiktok.caption.includes("?")) out.push("TikTok caption has no comment question");
  if (!tagsOk(c.tiktok.hashtags)) out.push(`TikTok needs ${HASHTAG_RANGE[0]}-${HASHTAG_RANGE[1]} hashtags`);
  const pin = c.tiktok.pinned_comment?.trim() ?? "";
  if (!pin || pin.length > PINNED_COMMENT_MAX) out.push(`TikTok pinned comment must be 1-${PINNED_COMMENT_MAX} characters (is ${pin.length})`);
  const fb = c.facebook.description.split("\n")[0].trim();
  if (!/\batau\b/i.test(fb) || !fb.endsWith("?")) out.push('Facebook line 1 must be a binary debate question ("Tim X atau Tim Y?")');
  return out;
}

// ------------------------------------------------------------------ Gemini's pack
/** Gemini's JSON schema for the caption pack (OpenAPI subset). */
export const CAPTION_PACK_SCHEMA = {
  type: "OBJECT",
  properties: {
    youtubeTitle: { type: "STRING", description: `Judul YouTube Shorts maks ${YT_TITLE_MAX} karakter, kata kunci / rasa penasaran di depan, TANPA hashtag apa pun` },
    youtubeDescription: {
      type: "STRING",
      description: `3 baris dipisah baris kosong: (1) hook rasa penasaran SATU baris maks ${YT_HOOK_MAX} karakter, (2) 1-2 kalimat berisi kata kunci dan konsepnya, (3) pertanyaan debat untuk komentar. Tanpa hashtag.`,
    },
    youtubeHashtags: { type: "ARRAY", items: { type: "STRING" }, description: "Shorts paling depan, lalu 3-5 hashtag topik bahasa Indonesia, tanpa #" },
    instagramHook: { type: "STRING", description: `Baris pertama maks ${IG_HOOK_MAX} karakter: "Kirim ke <sendTarget>..."` },
    instagramTakeaway: { type: "STRING", description: "Satu kalimat inti / bukti" },
    instagramHashtags: { type: "ARRAY", items: { type: "STRING" }, description: "3-5 hashtag topik tanpa #" },
    tiktokCaption: { type: "STRING", description: "Caption TikTok natural yang memuat SEMUA kata kunci pencarian, diakhiri satu pertanyaan ringan" },
    tiktokHashtags: { type: "ARRAY", items: { type: "STRING" }, description: "3-5 hashtag tanpa #" },
    pinnedComment: { type: "STRING", description: `Komentar yang di-pin, maks ${PINNED_COMMENT_MAX} karakter: bukti singkat + pancingan balasan` },
    facebookDebate: { type: "STRING", description: 'Baris 1 Facebook: pertanyaan debat dua kubu, mis. "Tim X atau Tim Y?"' },
    facebookTakeaway: { type: "STRING", description: "Satu kalimat konteks" },
  },
  required: ["youtubeTitle", "youtubeDescription", "youtubeHashtags", "instagramHook", "instagramTakeaway", "instagramHashtags", "tiktokCaption", "tiktokHashtags", "pinnedComment", "facebookDebate", "facebookTakeaway"],
};

/** The Gemini prompt for the caption pack. */
export function captionPackPrompt(p: PackInput & { lines: { speaker: string; text: string }[] }): string {
  const kws = packKeywords(p);
  const script = p.lines.map((l, i) => `${i + 1}. ${l.speaker.toUpperCase()}: ${oneLine(l.text)}`).join("\n");
  return `Kamu social media editor "Uco & Ocu" (video vertikal komedi edukasi berbahasa Indonesia). Tulis PAKET CAPTION native untuk satu video yang sama di 4 platform. Bahasa Indonesia santai, tanpa em dash, tanpa klaim karangan, tanpa emoji berlebihan.
Judul episode: ${oneLine(p.title)}
Topik: ${oneLine(p.topic)}
Send target: ${oneLine(p.brief?.sendTarget) || "(tidak ada)"}
Bukti / social currency: ${oneLine(p.brief?.socialCurrencyAngle) || "(tidak ada)"}
Open loop: ${oneLine(p.brief?.openLoopQuestion) || "(tidak ada)"}
Kata kunci pencarian (pakai persis): ${kws.join(" | ")}
Konsep utama (tulis persis istilah ini di deskripsi YouTube dan caption TikTok): ${oneLine(p.concept) || "(tidak ada)"}
Naskah:
${script}

ATURAN
- YouTube Shorts: judul maks ${YT_TITLE_MAX} karakter, kata kunci atau rasa penasaran di depan, tanpa basa-basi dan TANPA hashtag. Deskripsi 3 baris: (1) hook rasa penasaran satu baris yang nendang (maks ${YT_HOOK_MAX} karakter), (2) 1-2 kalimat yang memuat kata kunci dan konsep utamanya, (3) pertanyaan debat yang natural untuk dijawab di komentar (mis. "Lo tim A atau tim B? Tulis alasan lo di komentar."). Tidak ada hashtag di dalam deskripsi; hashtag terpisah: Shorts paling depan lalu 3-5 hashtag topik bahasa Indonesia.
- Instagram Reels: baris pertama maks ${IG_HOOK_MAX} karakter berupa ajakan DM "Kirim ke <send target>..." supaya terbaca sebelum "...more"; lalu satu kalimat inti; 3-5 hashtag topik (bukan spam).
- TikTok: caption bahasa natural yang memuat SEMUA kata kunci pencarian di atas, lalu satu pertanyaan ringan yang gampang dijawab di komentar; 3-5 hashtag; pinnedComment maks ${PINNED_COMMENT_MAX} karakter (bukti singkat + pancingan balasan).
- Facebook Reels: baris 1 pertanyaan debat dua kubu ("Tim X atau Tim Y?") yang memancing komentar dan share; lalu satu kalimat konteks.
Jawab JSON sesuai skema.`;
}

/**
 * Gemini's pack (`raw`) merged over the rule-based one: each field is used only when it meets its rule, otherwise the
 * rule-based field stays and `fixes` says why. Hashtags are cleaned to 3-5 (#Shorts first on YouTube).
 */
export function mergeCaptionPack(raw: unknown, input: PackInput): { captions: PlatformCaptions; fixes: string[] } {
  const base = viralPack(input);
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const fixes: string[] = [];
  const kws = packKeywords(input);
  const target = input.brief?.sendTarget && !sendTargetProblem(input.brief.sendTarget) ? input.brief.sendTarget : null;
  const str = (k: string) => oneLine(r[k]);
  const tagsFrom = (k: string, lead: string[] = []) => {
    const got = hashtagSet([...lead, ...(Array.isArray(r[k]) ? (r[k] as unknown[]).map((t) => String(t ?? "")) : [])], []);
    return got.length >= HASHTAG_RANGE[0] ? got : null;
  };
  const take = <T,>(ok: boolean, value: T, fallback: T, why: string): T => {
    if (ok) return value;
    fixes.push(why);
    return fallback;
  };

  // hashtags out first; an over-long title then falls back to the rule-based one (never cut mid-thought)
  const ytTitle = oneLine(String(r.youtubeTitle ?? "").replace(HASHTAG_RX, " "));
  const ytDescRaw = String(r.youtubeDescription ?? "").replace(/\r/g, "").trim();
  const ytDesc = oneLine(ytDescRaw);
  const ytTopic = hashtagSet((Array.isArray(r.youtubeHashtags) ? (r.youtubeHashtags as unknown[]).map((t) => String(t ?? "")) : []).filter((t) => t.replace(/^#/, "").toLowerCase() !== "shorts"), []);
  const ytTags = ytTopic.length >= HASHTAG_RANGE[0] ? ["Shorts", ...ytTopic.slice(0, HASHTAG_RANGE[1])] : null;
  const concept = oneLine(input.concept);
  const igHook = str("instagramHook");
  const igTake = sentence(r.instagramTakeaway, 200);
  const igTags = tagsFrom("instagramHashtags");
  const ttCaption = str("tiktokCaption");
  const ttTags = tagsFrom("tiktokHashtags");
  const pin = str("pinnedComment");
  const fbDebate = str("facebookDebate");
  const fbTake = sentence(r.facebookTakeaway, 200);
  const ttFound = kws.filter((k) => hasKeyword(ttCaption, k)).length;

  const captions: PlatformCaptions = {
    youtube: {
      title: take(ytTitle.length >= 10 && ytTitle.length <= YT_TITLE_MAX, ytTitle, base.youtube.title, `YouTube title ${ytTitle.length ? `${ytTitle.length} characters` : "missing"} (max ${YT_TITLE_MAX}): used the rule-based title`),
      description: ((d) => {
        // Gemini's text, made complete: one-line hook, body with the concept, the comment question; no hashtags inside
        const fixed = repairYtDescription(d, input);
        if (fixed !== d.trim()) fixes.push(`YouTube description repaired (${ytDescriptionProblems(d, { concept }).join("; ") || "layout"})`);
        return fixed;
      })(take(ytDesc.length >= 20 && kws.some((k) => hasKeyword(ytDesc, k)), ytDescRaw, base.youtube.description, "YouTube description without a search keyword: used the rule-based one")),
      tags: base.youtube.tags,
      hashtags: take(Boolean(ytTags), ytTags!, base.youtube.hashtags!, `YouTube hashtags: fewer than ${HASHTAG_RANGE[0]} topic tags after #Shorts`),
    },
    instagram: {
      hook: take(
        /^kirim\b/i.test(igHook) && SHARE_TRIGGER.test(igHook) && igHook.length <= IG_HOOK_MAX && (!target || ctaNamesTarget(igHook, target)),
        igHook,
        base.instagram.hook,
        `Instagram first line not a "Kirim ke <send target>" line within ${IG_HOOK_MAX} characters: used the rule-based one`,
      ),
      context: take(igTake.length >= 10, igTake, base.instagram.context, "Instagram takeaway missing"),
      comment_prompt: "",
      hashtags: take(Boolean(igTags), igTags!, base.instagram.hashtags, "Instagram hashtags: fewer than 3 usable"),
    },
    tiktok: {
      caption: withConcept(
        take(
          ttFound >= Math.min(SEARCH_KEYWORDS_RANGE[0], kws.length) && ttCaption.includes("?") && ttCaption.length <= 2000,
          ttCaption,
          base.tiktok.caption,
          `TikTok caption carries ${ttFound} search keyword(s) and ${ttCaption.includes("?") ? "a" : "no"} question: used the rule-based one`,
        ),
        concept,
      ),
      hashtags: take(Boolean(ttTags), ttTags!, base.tiktok.hashtags, "TikTok hashtags: fewer than 3 usable"),
      pinned_comment: take(pin.length >= 10 && pin.length <= PINNED_COMMENT_MAX, pin, base.tiktok.pinned_comment!, `pinned comment ${pin.length} characters (1-${PINNED_COMMENT_MAX}): used the rule-based one`),
    },
    facebook: {
      title: base.facebook.title,
      description: `${take(/\batau\b/i.test(fbDebate) && fbDebate.endsWith("?") && fbDebate.length <= 120, fbDebate, debateLine(input.topic, input.title, input.brief?.openLoopQuestion), "Facebook line 1 not a binary debate question: used the rule-based one")}\n\n${fbTake.length >= 10 ? fbTake : base.instagram.context}\n\nTulis alasan lo di komentar.`,
    },
  };
  return { captions, fixes };
}

/** The keywords a caption carries (for the run log). */
export const keywordsIn = (text: string, keywords: string[]) => keywords.filter((k) => hasKeyword(text, k));
