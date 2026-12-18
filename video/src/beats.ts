import { propFile, sfxFile } from "./assets";
import { sfxCuesFor } from "./shared/sfxCues";
import { PNG_PROPS, isPropName, pngPropByName } from "./props/library";
import { PROP_LEAD, propEntryFrame, speechBounds } from "./shared/motion";
import type { RenderDirection } from "./direction";
import { CATEGORY_LABEL, asCardCategory, inferCardCategory, type CardCategory } from "./conceptCards";
import { CTA_HOLD, END_FRAMES, END_HOLD, outroMode, timeline, type EpisodeLine, type ManifestLine } from "./types";

// The shared beat timeline. Every style can read an episode as a list of beats; the cue-based styles (Koran Kinetik,
// Diagram Taktis) render only from it. One beat per spoken line (same start frames as the audio, from timeline()),
// plus a closing 3-second channel CTA stinger with both characters.

export const SAFE_ZONE = { width: 1080, height: 1920, left: 60, right: 940, top: 250, bottom: 1260, followX: 920, followY: 780 } as const;

export type BeatSpeaker = "uco" | "ocu" | "both";
export type ImportantMessage = {
  /** ≤ 2 words, e.g. "BIAYA LAYANAN" */
  kicker: string;
  /** ≤ 5 words, the one thing to remember from the beat */
  headline: string;
  /** optional short stamp, ≤ 3 words */
  stamp?: string | null;
};
export type Beat = {
  id: string;
  /** index into the episode lines, or null for the CTA stinger */
  line: number | null;
  speaker: BeatSpeaker;
  /** script beat (hook, counter, …) or "cta-stinger" */
  beatType: string;
  startFrame: number;
  durationInFrames: number;
  importantMessage: ImportantMessage;
  /** The line's English translation (the script's [EN] subtitle), or null. Never the Indonesian line. */
  subtitleEn: string | null;
  /** subtitleEn split into movie-style chunks, timed to the voice (frames relative to the beat start) */
  subtitleChunks: SubtitleChunk[];
  cameraShot: CameraShot;
  emotion: Emotion;
  propTag: PropTag;
  /** illustrated prop from public/props ({name}.png), shown instead of the coded propTag; null when none fits or
   *  the file isn't there yet */
  propImage: string | null;
  /** callout labels pointing at parts of propImage (ids from props/library.ts), in the order they appear */
  callouts: string[];
  /**
   * explainer card on the visual stage. `graphic`: the beat names a concept the card can draw (a graph for EMULSI, a
   * brain for DOPAMIN…); otherwise the card is a clean text badge showing `title` (the beat's own headline), never a
   * generic graph or made-up brain chemicals. `category` picks the concept card's icon (brain only for psychology).
   */
  overlay: BeatOverlay | null;
  /** inner thoughts: 2–4 italic words shown inside the bubble when the line has no prop (never a bare "…") */
  thoughtCaption: string | null;
  /** inner thought: dimmed backdrop, comic thought bubble with the prop inside, italic subtitle */
  thought: boolean;
  /** two-shot only: the pose of the character listening (never a smug triumphant while being roasted); else null */
  listenerPose: Emotion | null;
  /** 2–4 word floating kinetic text on emphasis beats (hook, insight, button, close-ups) and the CTA; else null */
  kinetic: string | null;
  /** beat 1's ≤ 4-word callout: on screen from frame 0, no slam-in, so a muted viewer reads the conflict at once */
  hookAnchor?: boolean;
  /** sound effects the script asks for at the start of this beat (public/sfx names) */
  sfx: string[];
  sceneImageUrl: string | null;
  /** frame inside the beat where the prop pops in (on the voice for the hook, its keyword, else 0.25 s after) */
  propEntry: number;
  /** first and last spoken frames inside the beat (from the voice loudness; the whole beat without a recording) */
  speechStart: number;
  speechEnd: number;
  /** "standard", or "takeover": the prop / stat card centre stage with the speaker in a corner cameo */
  layout: BeatLayout;
  /** bold data callout on the Evidence Takeover card ("20 KM" over "MATI DALAM 2 HARI") */
  stat: BeatStat | null;
  /** angry delivery or a stamp SFX: a short camera shake on the impact frame */
  urgent: boolean;
  /** frame (inside the beat) of the shake, or null */
  impactFrame: number | null;
  /** angry delivery: a dark-red edge vignette */
  angry: boolean;
};

export const BEAT_LAYOUTS = ["standard", "takeover"] as const;
export type BeatLayout = (typeof BEAT_LAYOUTS)[number];
export type BeatStat = { headline: string; subline: string | null };

/** Words a clamped phrase never ends on ("… NEET DI", "… KARENA"): dropped with the cut. */
const DANGLING = /^(di|ke|dari|dan|yang|untuk|karena|atau|dengan|pada|oleh|the|of|in|to|and|for)$/i;

/**
 * `text` at most `max` characters, cut only between words (never "INDONES"); a dangling connective at the cut goes
 * too. A single word longer than `max` stays whole.
 */
export function clampWords(text: string, max: number): string {
  const t = text.replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const words = t.split(" ");
  const out: string[] = [];
  for (const w of words) {
    if ([...out, w].join(" ").length > max) break;
    out.push(w);
  }
  while (out.length > 1 && DANGLING.test(out.at(-1)!)) out.pop();
  return out.length ? out.join(" ") : words[0];
}

/** Longest stat card texts (the Show Bible asks for a subline of ≤ 42 characters; the card wraps up to 3 lines). */
export const STAT_MAX = { headline: 32, subline: 64 } as const;

/** "20 KM | MATI DALAM 2 HARI" → headline and subline (quotes stripped, cut between words only); empty → null. */
export function parseStat(raw: string | null | undefined): BeatStat | null {
  const clean = (x: string | undefined, max: number) => clampWords((x ?? "").replace(/["“”„«»]/g, ""), max);
  const [h, ...rest] = (raw ?? "").split("|");
  const headline = clean(h, STAT_MAX.headline);
  const subline = clean(rest.join(" "), STAT_MAX.subline);
  if (!headline && !subline) return null;
  return headline ? { headline, subline: subline || null } : { headline: subline, subline: null };
}

/** A line's layout: "takeover" when the script asks for it ("layout: takeover" / "takeover: true"), else standard. */
export function layoutOf(l: { layout?: string | null }): BeatLayout {
  return String(l.layout ?? "").trim().toLowerCase() === "takeover" ? "takeover" : "standard";
}

export const OVERLAYS = ["wave-graph", "brain-badge"] as const;
export type Overlay = (typeof OVERLAYS)[number];

/** one word of a subtitle chunk and the frame (inside the beat) it's spoken from: the active word is highlighted */
export type SubtitleWord = { text: string; startFrame: number };
export type SubtitleChunk = { text: string; startFrame: number; endFrame: number; words: SubtitleWord[] };

export const CAMERA_SHOTS = ["solo-uco", "solo-ocu", "closeup-punch", "two-shot", "cta-stinger"] as const;
export type CameraShot = (typeof CAMERA_SHOTS)[number];
export const EMOTIONS = ["triumphant", "defensive", "shocked", "phone", "deadpan", "explaining", "inspecting", "cta", "angry"] as const;
export type Emotion = (typeof EMOTIONS)[number];
export const PROP_TAGS = ["iced-coffee", "checkout-phone", "payday-slips", "receipt-magnifier", "cash-vs-paylater", "none"] as const;
export type PropTag = (typeof PROP_TAGS)[number];

const oneOf = <T extends string>(list: readonly T[], v: string | null | undefined): T | null => (v && (list as readonly string[]).includes(v) ? (v as T) : null);

// ------------------------------------------------------------------ director defaults (when the script didn't set them)
// Older and imported scripts have no emotion/shot tags. These defaults read the line itself (punctuation, keywords in
// the Indonesian text, the English subtitle and the visual note) and only pick poses each character has sprites for:
// Uco triumphant / defensive / shocked / phone, Ocu deadpan / explaining / inspecting (cta is the end card's).
// When nothing in the line decides, the pose alternates from that speaker's previous line so it never sits still.

const UCO_POSES = ["triumphant", "defensive", "shocked", "phone"] as const satisfies readonly Emotion[];
const OCU_POSES = ["deadpan", "explaining", "inspecting", "cta"] as const satisfies readonly Emotion[];

const RX = {
  phone: /\b(phone|hp|handphone|smartphone|checkout|check out|keranjang|cart|scroll(ing)?|app|apps|aplikasi|paylater|pay later|spaylater|gopaylater|klik|click|tap|order|pesan online|flash ?sale|e-?wallet|ovo|gopay|shopee|tokopedia|tiktok shop|notif\w*)\b/i,
  shockWord: /\b(hah|hah\?|loh|lho|serius|astaga|astagfirullah|waduh|wah|anjir|anjay|gila|kok bisa|what the|wait|seriously|no way)\b/i,
  defendWord: /\b(tapi|cuma|cuman|doang|emang|emangnya|gapapa|nggak papa|gak papa|biarin|but|only|just|it's fine|whatever)\b/i,
  bragWord: /\b(pasti|dong|gampang|santai|worth it|hemat|untung|cuan|menang|easy|smart|genius|deal)\b/i,
  // fine print, hidden costs, checking: Ocu leans in with the magnifier
  inspect: /\b(magnif\w*|struk|receipt|fine print|zoom|detail|syarat|ketentuan|terms|hidden|tersembunyi|biaya admin|admin fee|denda|late fee|cek|check|baca|read|teliti|lihat lagi|look closer)\b/i,
  // prices, fees and arithmetic: Ocu walks through the numbers with an open hand
  math: /(\d|\brp\.?\b|%|\b(ribu|rb|juta|jt|k|harga|price|biaya|fee|fees|bunga|interest|\w*cicil\w*|nyicil\w*|installments?|tenor|total|hitung\w*|calculat\w*|times|per bulan|a month|per month|setahun|a year|artinya)\b)/i,
};

function cueText(l: EpisodeLine) {
  return `${l.visual ?? ""} ${l.text} ${l.subtitle ?? ""} ${l.on_screen_text ?? ""}`;
}

function defaultEmotion(l: EpisodeLine, prev: Emotion | null): Emotion {
  const v = cueText(l);
  const said = `${l.text} ${l.subtitle ?? ""}`;
  const e = String(l.expression ?? "").toLowerCase();
  const exclaim = /!/.test(said);
  const question = /\?/.test(said);
  const loud = /\?!|!\?|!!/.test(said);

  if (l.speaker === "uco") {
    if (RX.phone.test(v)) return "phone";
    if (loud || e === "shocked" || e === "worried" || RX.shockWord.test(said)) return "shocked";
    if (question || e === "thinking" || RX.defendWord.test(said)) return "defensive";
    // an angry delivery gets the angry pose (it stands in as shocked / defensive until its sprites are uploaded)
    if (e === "angry" || e === "furious") return "angry";
    if (["excited", "smug"].includes(e) || RX.bragWord.test(said)) return "triumphant";
    if (exclaim) return "shocked";
    return prev === "triumphant" ? "defensive" : "triumphant";
  }
  if (e === "angry" || e === "furious") return "angry";
  if (/magnif|struk|receipt|fine print|zoom/i.test(l.visual ?? "")) return "inspecting";
  if (RX.inspect.test(v)) return "inspecting";
  if (RX.math.test(said) || l.beat === "insight") return "explaining";
  if (question) return "inspecting"; // Ocu's questions are skeptical: he looks closer
  if (exclaim || e === "smug" || e === "calm") return "explaining";
  return prev === "deadpan" ? "explaining" : "deadpan";
}

/**
 * The listener's pose in a two-shot. A line's own `listener_pose` wins; otherwise Uco, listening while Ocu explains,
 * inspects, deadpans or warns, is shocked (a loud line, a number, an angry delivery) or defensive, never triumphant;
 * Ocu listening to Uco stays deadpan. Null outside two-shots and thoughts.
 */
export function listenerPoseFor(l: Pick<EpisodeLine, "speaker" | "text" | "subtitle" | "thought_bubble"> & { listener_pose?: string | null }, d: { emotion: Emotion; cameraShot: CameraShot }): Emotion | null {
  if (d.cameraShot !== "two-shot" || l.thought_bubble || (l.speaker !== "uco" && l.speaker !== "ocu")) return null;
  const listener = l.speaker === "ocu" ? "uco" : "ocu";
  const own = oneOf(EMOTIONS, l.listener_pose);
  if (own && own !== "cta" && !(listener === "uco" && own === "triumphant" && l.speaker === "ocu" && /explaining|inspecting|deadpan|angry/.test(d.emotion))) return own;
  if (listener === "ocu") return "deadpan";
  return /[!?]|\d/.test(`${l.text} ${l.subtitle ?? ""}`) || d.emotion === "angry" ? "shocked" : "defensive";
}

/** Punchlines and big reactions get an extreme close-up; everything else (inner thoughts too) the speaker's solo. */
function defaultShot(l: EpisodeLine, emotion: Emotion, prevShot: CameraShot | null): CameraShot {
  if (l.thought_bubble) return l.speaker === "uco" ? "solo-uco" : "solo-ocu";
  if (l.beat === "button") return "closeup-punch";
  if (emotion === "shocked" && prevShot !== "closeup-punch" && /\?!|!\?|!!/.test(`${l.text} ${l.subtitle ?? ""}`)) return "closeup-punch";
  return l.speaker === "uco" ? "solo-uco" : "solo-ocu";
}

/** Emotion and shot for every line: explicit tags win, the defaults above fill the gaps in script order. */
function directLines(lines: EpisodeLine[], exact = false): { emotion: Emotion; cameraShot: CameraShot }[] {
  const prev: Record<string, Emotion | null> = { uco: null, ocu: null };
  let prevShot: CameraShot | null = null;
  return lines.map((l) => {
    const poses: readonly Emotion[] = l.speaker === "uco" ? UCO_POSES : OCU_POSES;
    // "cta" (Ocu pointing) is a pose Ocu may use on any line; for Uco it isn't drawn
    const emotion = oneOf(EMOTIONS.filter((x) => x !== "cta" || l.speaker === "ocu"), l.emotion) ?? defaultEmotion(l, prev[l.speaker] ?? null);
    let cameraShot = oneOf(CAMERA_SHOTS.filter((c) => c !== "cta-stinger"), l.camera_shot) ?? defaultShot(l, emotion, prevShot);
    // a line about an illustrated prop (the blender, a bubur bowl…) gets the speaker's solo shot, so the prop has the
    // whole visual stage; a face-filling close-up would leave it only a small corner
    const png = propImageFor(l, exact);
    if (cameraShot === "closeup-punch" && !l.thought_bubble && png) cameraShot = l.speaker === "uco" ? "solo-uco" : "solo-ocu";
    // an explicit emotion the character has no sprite for still renders (castSprites falls back); the alternation
    // memory only tracks poses that show
    prev[l.speaker] = poses.includes(emotion) ? emotion : prev[l.speaker];
    prevShot = cameraShot;
    return { emotion, cameraShot };
  });
}

function defaultProp(l: EpisodeLine): PropTag {
  const v = `${l.visual ?? ""} ${l.text} ${l.subtitle} ${l.on_screen_text ?? ""}`;
  if (/kopi|coffee|matcha|latte|es batu|ice|kafe|cafe/i.test(v)) return "iced-coffee";
  if (/checkout|keranjang|cart|\bapp\b|aplikasi|promo|diskon|flash ?sale|12\.12|11\.11/i.test(v)) return "checkout-phone";
  if (/gaji|gajian|payday|salary|slip/i.test(v)) return "payday-slips";
  if (/struk|receipt|biaya|fee|admin|bunga|interest|denda/i.test(v)) return "receipt-magnifier";
  if (/cash|tunai|paylater|cicil|kredit|bnpl/i.test(v)) return "cash-vs-paylater";
  return "none";
}

// ------------------------------------------------------------------ visual stage: props, explainer cards, kinetic text
type PropLine = Pick<ManifestLine, "text" | "subtitle" | "visual" | "on_screen_text" | "prop_tag">;
const propText = (l: PropLine) => `${l.visual ?? ""} ${l.text} ${l.subtitle ?? ""} ${l.on_screen_text ?? ""}`;

/**
 * The illustrated prop a line asks for: an explicit prop_tag naming a PNG prop, else the first library prop whose
 * words appear in the line. `file` is null when that PNG hasn't been added to public/props yet.
 */
export function wantedPropImage(l: PropLine): { name: string; explicit: boolean } | null {
  const tag = l.prop_tag?.trim() ?? "";
  const hit = PNG_PROPS.find((p) => p.rx.test(propText(l)) && propFile(p.name));
  // a coded prop tag (the older, generic set) only wins when no illustrated prop matches the line's own words
  if ((PROP_TAGS as readonly string[]).includes(tag) && tag !== "none") return hit ? { name: hit.name, explicit: false } : null;
  if (isPropName(tag) && tag !== "none") {
    // a named prop: use it when its file exists; when it doesn't, an existing prop the line itself is about wins
    // (e.g. a line about blending nasi padang tagged "sate-padang" uses nasi-padang-blender); only otherwise is the
    // name reported as a prop to draw
    if (propFile(tag) || !hit) return { name: tag, explicit: true };
  }
  return hit ? { name: hit.name, explicit: false } : null;
}

const OVERLAY_RX: Record<Overlay, RegExp> = {
  "wave-graph": /\b(emulsi\w*|emulsion|emulsify|tekstur|texture|kental|creamy|krimi|homogen\w*|viscos\w*|gelombang|waves?|grafik|graph|lumer|menyatu|blends? together)\b/i,
  "brain-badge": /\b(otak|brain|psikolog\w*|psycholog\w*|dopamin\w*|dopamine|mental|bias|sugesti|placebo|persepsi|perception|nostalgi\w*|kebiasaan|habit|emosi\w*|emotion\w*|ilusi|illusion|kognitif|cognitive)\b/i,
};

const OVERLAY_TITLES: Record<Overlay, [RegExp, string][]> = {
  "wave-graph": [[/emulsi|emulsion|emulsify/i, "EMULSI"], [/tekstur|texture/i, "TEKSTUR"], [/kental|creamy|krimi|viscos/i, "KEKENTALAN"], [/homogen|menyatu|lumer|blend/i, "MENYATU"]],
  "brain-badge": [[/dopamin/i, "DOPAMIN"], [/nostalgi/i, "NOSTALGIA"], [/kebiasaan|habit/i, "KEBIASAAN"], [/placebo|sugesti/i, "SUGESTI"], [/persepsi|perception|ilusi|illusion/i, "PERSEPSI"], [/\bbias\b/i, "BIAS"], [/emosi|emotion/i, "EMOSI"]],
};

/** The card's kind label (its header), shown once: never repeated as the title. */
export const OVERLAY_LABEL: Record<Overlay, string> = { "wave-graph": "GRAFIK", "brain-badge": "PSIKOLOGI" };

/** A beat's explainer card (see Beat.overlay). */
export type BeatOverlay = { kind: Overlay; title: string; graphic: boolean; category: CardCategory };

/**
 * The explainer card for a line: a drawn graphic only when the line names a concept the card can show; otherwise a
 * text badge with the line's own headline (`fallbackTitle`). The title is never the kind label again.
 *
 * A concept card's icon follows its category: the script's `card_category`, else psychology when the line names a
 * psychology concept (DOPAMIN, BIAS...), else (with `infer`) the topic the line's words point to (money, data, health,
 * law / work, tech scams), which draws that category's own icon. Exact (manual) scripts don't infer: their
 * "card: brain" stays a brain unless the line sets a category.
 */
export function overlayFor(
  l: Pick<EpisodeLine, "text" | "subtitle"> & { visual?: string | null; overlay?: string | null; card_category?: string | null },
  fallbackTitle = "",
  infer = true,
): BeatOverlay | null {
  const tag = l.overlay;
  if (tag === "none") return null;
  const v = `${l.visual ?? ""} ${l.text} ${l.subtitle ?? ""}`;
  const kind = oneOf(OVERLAYS, tag) ?? OVERLAYS.find((o) => OVERLAY_RX[o].test(v)) ?? null;
  if (!kind) return null;
  const concept = OVERLAY_TITLES[kind].find(([rx]) => rx.test(v))?.[1] ?? null;
  const set = asCardCategory(l.card_category);
  const category: CardCategory = kind === "wave-graph" ? "data" : (set ?? (concept ? "psychology" : (infer && inferCardCategory(v)) || "psychology"));
  // a concept card about another topic draws that topic's icon, so it is a graphic even without a psychology concept
  const graphic = Boolean(concept) || (kind === "brain-badge" && category !== "psychology");
  const title = (concept ?? cleanCallout(fallbackTitle, 4) ?? "").trim();
  const label = graphic ? cardLabel(kind, category) : OVERLAY_LABEL[kind];
  if (!title || title === label || title === OVERLAY_LABEL[kind]) return graphic ? { kind, title: concept ?? "", graphic: true, category } : null;
  return { kind, title, graphic, category };
}

const cardLabel = (kind: Overlay, category: CardCategory) => (kind === "wave-graph" ? "GRAFIK" : CATEGORY_LABEL[category]);

/**
 * The card's header: the kind label, then the title only when it says something else (never "GRAFIK GRAFIK"). GRAFIK
 * only over a drawn graph; a concept card says its category (PSIKOLOGI only for psychology, KEUANGAN, DATA,
 * KESEHATAN, HUKUM & KERJA, AWAS PENIPUAN); a card that's just the line's point says DATA (numbers) or FAKTA.
 */
export function cardHeader(kind: Overlay, title: string, graphic = true, category: CardCategory = "psychology"): string[] {
  const label = graphic ? cardLabel(kind, category) : kind === "wave-graph" ? "DATA" : "FAKTA";
  const t = title.trim().toUpperCase();
  return !t || t === label ? [label] : [label, t];
}

/** Brain-card chips: only the chemical the line names (DOPAMIN, ENDORFIN, SEROTONIN), never made-up ones. */
export function brainChips(title: string): string[] {
  const named = title.toUpperCase().replace(/[^A-Z]/g, "");
  return named === "ENDORFIN" || named === "DOPAMIN" || named === "SEROTONIN" ? [named] : [];
}

/** The words inside a thought bubble without a prop: the line's callout, else its cue headline, else its first words. */
export function thoughtCaption(l: Pick<EpisodeLine, "text"> & { kinetic_text?: string | null }, cueHeadline: string | null | undefined): string {
  const pick = cleanCallout(l.kinetic_text, 4) ?? cleanCallout(cueHeadline, 4) ?? cleanCallout(l.text, 4);
  return pick && /[\p{L}\p{N}]/u.test(pick) ? pick : "HMM";
}

/** Parts of the prop the line names (in the order spoken), or up to 3 parts when the speaker is explaining it. */
function calloutsFor(l: EpisodeLine, name: string | null, emotion: Emotion): string[] {
  const prop = name ? pngPropByName(name) : null;
  if (!prop) return [];
  if (Array.isArray(l.callouts)) return l.callouts.filter((id) => prop.parts.some((p) => p.id === id)).slice(0, 3); // set by hand
  const v = `${l.text} ${l.subtitle ?? ""} ${l.visual ?? ""}`;
  const named = prop.parts
    .map((p) => ({ id: p.id, at: v.search(p.rx) }))
    .filter((p) => p.at >= 0)
    .sort((a, b) => a.at - b.at)
    .map((p) => p.id);
  if (named.length) return named.slice(0, 3);
  return emotion === "explaining" || emotion === "inspecting" ? prop.parts.slice(0, 3).map((p) => p.id) : [];
}

const EMPHASIS_BEATS = new Set(["hook", "insight", "button"]);
/** Floating kinetic text: only on emphasis beats and close-ups, 2–4 words (the stamp, else a short headline). */
function kineticFor(beatType: string, shot: CameraShot, cue: ImportantMessage): string | null {
  if (!EMPHASIS_BEATS.has(beatType) && shot !== "closeup-punch") return null;
  const pick = [cue.stamp, cue.headline].map((t) => (t ?? "").trim()).find((t) => t && t.split(/\s+/).length <= 4);
  if (pick) return pick;
  const w = cue.headline.trim().split(/\s+/);
  return w.length >= 2 ? w.slice(0, 3).join(" ") : null;
}

export type AssetCheck = { name: string; file: string; ready: boolean; lines: number[] };

/**
 * What an episode needs from public/props and public/sfx (for the pre-render checklist): the PNG props its lines
 * call for and the sound effects the cue styles cue. `lines` are 1-based line numbers that need the prop.
 */
export function requiredAssets(lines: (PropLine & Omit<ManifestLine, "hasAudio" | "index"> & Partial<Pick<ManifestLine, "index">>)[], opts: { /** unused since only takeover stamps play (kept for callers) */ stamp?: boolean; direction?: RenderDirection | null } = {}) {
  const props = new Map<string, AssetCheck>();
  const exact = Boolean(opts.direction?.exact);
  lines.forEach((l, i) => {
    // exact (manual) scripts need only the props they name; others also get keyword matches
    const tag = l.prop_tag?.trim() ?? "";
    const w = exact ? (isPropName(tag) && tag !== "none" && !(PROP_TAGS as readonly string[]).includes(tag) ? { name: tag, explicit: true } : null) : wantedPropImage(l);
    if (!w) return;
    const file = propFile(w.name);
    const c = props.get(w.name) ?? { name: w.name, file: file ?? `props/${w.name}.png`, ready: Boolean(file), lines: [] };
    c.lines.push(i + 1);
    props.set(w.name, c);
  });
  const beats = buildBeats(lines.map((l, i) => ({ ...l, index: l.index ?? i, hasAudio: false, audio: null, frames: 90, envelope: [] }) as EpisodeLine), opts.direction);
  const sfx = new Map<string, AssetCheck>();
  const cues = sfxCuesFor(beats);
  for (const cue of cues) {
    const file = sfxFile(cue.name);
    const c = sfx.get(cue.name) ?? { name: cue.name, file: file ?? `sfx/${cue.name}.mp3`, ready: Boolean(file), lines: [] };
    // which lines ask for it (by name in the script); automatic cues list none
    const b = beats.find((x) => x.startFrame <= cue.frame && cue.frame < x.startFrame + x.durationInFrames);
    if (b && b.line !== null && b.sfx.includes(cue.name) && !c.lines.includes(b.line + 1)) c.lines.push(b.line + 1);
    sfx.set(cue.name, c);
  }
  if (opts.direction?.bgm) {
    const file = sfxFile("bgm");
    sfx.set("bgm", { name: "bgm", file: file ?? "sfx/bgm.mp3", ready: Boolean(file), lines: [] });
  }
  return { props: [...props.values()], sfx: [...sfx.values()] };
}

// ------------------------------------------------------------------ movie-style subtitle chunks
/** Chunks of 3–5 words, broken at punctuation where possible, so each fits one subtitle line (two at most). */
export function chunkSubtitle(text: string): string[] {
  const words = text.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  const chunks: string[] = [];
  let cur: string[] = [];
  const flush = () => {
    if (cur.length) chunks.push(cur.join(" "));
    cur = [];
  };
  words.forEach((w, i) => {
    cur.push(w);
    const left = words.length - i - 1;
    const len = cur.join(" ").length;
    const punct = /[.!?;:,…]$/.test(w);
    // break: at punctuation once ≥ 3 words, or at 5 words / 34 characters; a 1–2 word tail joins this chunk when the
    // result stays ≤ 6 words, so no chunk is a lonely word
    if (left === 0) return;
    if ((punct && cur.length >= 3) || cur.length >= 5 || len >= 34) {
      if (left >= 3 || cur.length + left > 6) flush();
    }
  });
  flush();
  return chunks;
}

/** Word timings inside one chunk: spread over its voiced frames (else evenly), weighted by word length. */
function timeWords(text: string, from: number, to: number, voiced: number[] | null): SubtitleWord[] {
  const ws = text.split(" ").filter(Boolean);
  const inside = voiced ? voiced.filter((f) => f >= from && f < to) : [];
  const frames = inside.length >= ws.length * 2 ? inside : Array.from({ length: Math.max(1, to - from) }, (_, i) => from + i);
  const weights = ws.map((w) => w.replace(/[^\p{L}\p{N}]/gu, "").length + 2);
  const total = weights.reduce((a, b) => a + b, 0);
  let acc = 0;
  return ws.map((w, i) => {
    const at = frames[Math.min(frames.length - 1, Math.round((acc / total) * frames.length))];
    acc += weights[i];
    return { text: w, startFrame: i === 0 ? from : Math.max(from, at) };
  });
}

/**
 * Spreads chunks over the frames where the voice is actually speaking (loudness envelope), weighted by length,
 * so pauses fall between chunks. Without a recording, chunks share the beat evenly. Each chunk shows until the
 * next one starts (no flicker in short pauses); the last one holds to the end of the beat.
 */
export function timeSubtitle(text: string | null, envelope: number[], durationInFrames: number, speech = speechBounds(envelope, durationInFrames)): SubtitleChunk[] {
  if (!text) return [];
  const chunks = chunkSubtitle(text);
  // the first chunk appears as the voice starts; words are spread over the spoken frames [speech start, speech end)
  const voiced = envelope.map((v, i) => (v > 0.08 ? i : -1)).filter((i) => i >= speech.start && i < speech.end);
  const frames = voiced.length >= chunks.length * 6 ? voiced : Array.from({ length: Math.max(1, speech.end - speech.start) }, (_, i) => speech.start + i);
  const weights = chunks.map((c) => c.length + 8);
  const total = weights.reduce((a, b) => a + b, 0);
  const out: SubtitleChunk[] = [];
  let acc = 0;
  chunks.forEach((c, i) => {
    const startIdx = Math.min(frames.length - 1, Math.round((acc / total) * frames.length));
    acc += weights[i];
    out.push({ text: c, startFrame: i === 0 ? speech.start : frames[startIdx], endFrame: durationInFrames, words: [] });
  });
  // snap each chunk start to where the voice resumes after a pause (≥ 6 quiet frames), when one is within 24 frames
  const resumes = frames === voiced ? voiced.filter((f, i) => i > 0 && f - voiced[i - 1] >= 6) : [];
  for (let i = 1; i < out.length; i++) {
    const near = resumes.filter((r) => Math.abs(r - out[i].startFrame) <= 24 && r > out[i - 1].startFrame + 10);
    if (near.length) out[i].startFrame = near.reduce((a, r) => (Math.abs(r - out[i].startFrame) < Math.abs(a - out[i].startFrame) ? r : a));
  }
  for (let i = 0; i < out.length - 1; i++) out[i].endFrame = Math.max(out[i].startFrame + 1, out[i + 1].startFrame);
  for (const c of out) c.words = timeWords(c.text, c.startFrame, c.endFrame, frames === voiced ? voiced : null);
  return out;
}

export const KICKER_MAX_WORDS = 2;
/** The frame-1 hook callout: at most 4 words. */
export const HOOK_ANCHOR_WORDS = 4;
export const HEADLINE_MAX_WORDS = 5;
const STAMP_MAX_WORDS = 3;

const words = (s: string | null | undefined) =>
  (s ?? "")
    .replace(/[“”"«»]/g, "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
/** First n words, uppercased. Symbol-only tokens ("&", "=", "x") ride along without counting as words. */
function cap(s: string | null | undefined, n: number) {
  const out: string[] = [];
  let count = 0;
  for (const w of words(s)) {
    const isWord = /[\p{L}\p{N}]/u.test(w);
    if (isWord && count === n) break;
    if (isWord) count++;
    out.push(w);
  }
  while (out.length && !/[\p{L}\p{N}]/u.test(out[out.length - 1])) out.pop(); // no dangling "&"
  return out.join(" ").replace(/[,;:]+$/, "").toUpperCase();
}

/** Word count used for the limits (symbols don't count). */
export const cueWords = (s: string | null | undefined) => words(s).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;

/** Enforces the word limits (the writer is asked for them; this is the backstop). */
export function clampCue(m: Partial<ImportantMessage> | null | undefined, fallback: { kicker: string; headline: string }): ImportantMessage {
  // never empty: the cue, else the line's own words (≤ 5), else the channel name
  const headline = cap(m?.headline, HEADLINE_MAX_WORDS) || cap(fallback.headline, HEADLINE_MAX_WORDS) || "UCO & OCU";
  const kicker = cap(m?.kicker, KICKER_MAX_WORDS) || cap(fallback.kicker, KICKER_MAX_WORDS) || "UCO & OCU";
  const stamp = cap(m?.stamp, STAMP_MAX_WORDS) || null;
  return { kicker, headline, stamp };
}

const KICKER_FOR_BEAT: Record<string, string> = {
  hook: "DENGER NIH",
  counter: "TUNGGU DULU",
  escalation: "MAKIN PARAH",
  insight: "FAKTANYA",
  concession: "DALAM HATI",
  button: "INTINYA",
};

/** A cue for a line without one (scripts written before cues existed): on-screen text first, then the line itself. */
function fallbackCue(l: Pick<EpisodeLine, "beat" | "text" | "on_screen_text" | "subtitle">) {
  return { kicker: KICKER_FOR_BEAT[l.beat] ?? l.beat, headline: l.on_screen_text?.trim() || l.text?.trim() || l.subtitle };
}

/** English subtitle for a line: the [EN] translation, never the Indonesian text (blank or identical → null). */
/** The handle as written on screen: "uco dot ocu" / "uco titik ocu" in a subtitle reads "@uco.ocu". */
export const subtitleHandle = (s: string) => s.replace(/(?:\b(?:akun|account)\s+)?@?\buco\s*(?:\.|\s(?:titik|dot)\s)\s*ocu\b/gi, "@uco.ocu");

/**
 * The on-screen subtitle: the Indonesian line itself by default (bold kinetic captions for muted Indonesian viewers,
 * the handle written "@uco.ocu"), or its English translation when the direction asks ("Subtitles: English").
 */
export function subtitleOf(l: Pick<EpisodeLine, "subtitle" | "text">, lang: "id" | "en" = "id"): string | null {
  if (lang === "en") return englishOf(l);
  const id = subtitleHandle(String(l.text ?? "").replace(/\s+/g, " ").trim());
  return id || null;
}

function englishOf(l: Pick<EpisodeLine, "subtitle" | "text">) {
  const en = l.subtitle == null ? undefined : subtitleHandle(l.subtitle.replace(/\s+/g, " ").trim());
  if (!en) return null;
  if (en.toLowerCase() === l.text?.replace(/\s+/g, " ").trim().toLowerCase()) return null;
  return en;
}

export const CTA_CUE: ImportantMessage = { kicker: "UCO & OCU", headline: "FOLLOW KONTEN PINTER ANTI ZONK", stamp: "FOLLOW +" };

/** The illustrated prop a line shows. Exact (manual) scripts: only the one the line names, never a keyword guess. */
function propImageFor(l: EpisodeLine, exact: boolean): string | null {
  if (exact) {
    const tag = l.prop_tag?.trim() ?? "";
    return isPropName(tag) && tag !== "none" && propFile(tag) ? tag : null;
  }
  const want = wantedPropImage(l);
  return want && propFile(want.name) ? want.name : null;
}

/**
 * A short on-screen callout: quote marks stripped first (so a cut-off quote never shows as an unclosed `"KIRIM KE…`),
 * then the first 4 words.
 */
export function cleanCallout(text: string | null | undefined, maxWords = 4): string | null {
  const words = (text ?? "")
    .replace(/["“”„«»]/g, "")
    .replace(/(^|\s)['‘’]+|['‘’]+(?=\s|$)/g, "$1")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  return words.length ? words.slice(0, maxWords).join(" ") : null;
}

function stageFor(l: EpisodeLine, d: { emotion: Emotion; cameraShot: CameraShot }, exact: boolean) {
  const propImage = propImageFor(l, exact);
  const cue = clampCue(l.important_message, fallbackCue(l));
  const explicitOverlay = oneOf(OVERLAYS, (l as { overlay?: string | null }).overlay);
  return {
    propImage,
    callouts: exact && !Array.isArray(l.callouts) ? [] : calloutsFor(l, propImage, d.emotion),
    // exact scripts get a card only when the line asks for one; a card without a concept to draw gives way to the
    // line's prop (a text badge is only for lines without one)
    overlay: ((o) => (o && !o.graphic && propImage ? null : o))(exact ? (explicitOverlay ? overlayFor(l, cue.headline, false) : null) : overlayFor(l, cue.headline)),
    thought: Boolean(l.thought_bubble),
    thoughtCaption: l.thought_bubble ? thoughtCaption(l, cue.headline) : null,
    // a manual line's own on-screen callout always shows (first 4 words); otherwise kinetic text only on emphasis beats
    kinetic: l.thought_bubble ? null : cleanCallout(l.kinetic_text) ?? (exact ? null : cleanCallout(kineticFor(l.beat, d.cameraShot, cue))),
    sfx: (Array.isArray(l.sfx) ? l.sfx : []).map((n) => String(n).trim().toLowerCase()).filter((n) => /^[a-z0-9]+(-[a-z0-9]+)*$/.test(n)).slice(0, 4),
  };
}

export function buildBeats(lines: EpisodeLine[], direction?: RenderDirection | null): Beat[] {
  const { starts, end } = timeline(lines, direction);
  const exact = Boolean(direction?.exact);
  const directed = directLines(lines, exact);
  const subLang = direction?.subtitles === "en" ? "en" : "id";
  const beats: Beat[] = lines.map((l, i) => ({
    id: `b${i + 1}`,
    line: i,
    speaker: l.speaker,
    beatType: l.beat,
    startFrame: starts[i],
    durationInFrames: Math.max(1, (starts[i + 1] ?? end) - starts[i]),
    importantMessage: clampCue(l.important_message, fallbackCue(l)),
    subtitleEn: englishOf(l),
    subtitleChunks: [],
    cameraShot: directed[i].cameraShot,
    emotion: directed[i].emotion,
    // exact (manual) scripts: a coded prop only when the line names one; no keyword-guessed props
    propTag: oneOf(PROP_TAGS, l.prop_tag) ?? (exact ? "none" : defaultProp(l)),
    ...stageFor(l, directed[i], exact),
    listenerPose: listenerPoseFor(l as never, directed[i]),
    sceneImageUrl: /^https:\/\//.test(l.scene_image_url ?? "") ? l.scene_image_url! : null,
    propEntry: 0,
    speechStart: 0,
    speechEnd: 0,
    layout: l.thought_bubble ? "standard" : layoutOf(l),
    stat: parseStat(l.stat),
    urgent: false,
    impactFrame: null,
    angry: false,
  }));
  beats.forEach((b, i) => {
    const l = lines[i];
    // an inner thought shows only a prop of its own: the same prop as the line before is a carry-over (Ocu's coffee in
    // Uco's thought), so the bubble shows its 2-4 word caption instead
    if (b.thought && i > 0 && (b.propImage || b.propTag !== "none") && (lines[i - 1].prop_tag ?? "").trim() === (l.prop_tag ?? "").trim()) {
      Object.assign(b, { propImage: null, propTag: "none", callouts: [] });
    }
    const env = l.envelope ?? [];
    const speech = speechBounds(env, b.durationInFrames);
    b.speechStart = speech.start;
    b.speechEnd = speech.end;
    b.subtitleChunks = timeSubtitle(subtitleOf(l, subLang), env, b.durationInFrames, speech);
    b.propEntry = propEntryFrame(l.text, b.propImage ? (pngPropByName(b.propImage)?.rx ?? null) : null, env, b.durationInFrames, { ...speech, hook: i === 0 });
    // urgent: an angry / furious delivery shakes as the voice starts
    b.angry = (/^(angry|furious)$/.test(String(l.expression ?? "")) || b.emotion === "angry") && !b.thought;
    // and a keyword slam on an emphasis beat (the hook, the button, a shocked line) shakes as its callout stamps in:
    // 5 px, decaying over 6 frames. (Script-named effects don't play, so a script "stamp" never shakes on its own.)
    const slam = Boolean(b.kinetic) && !b.thought && (b.beatType === "hook" || b.beatType === "button" || b.emotion === "shocked");
    b.impactFrame = b.angry || slam ? speech.start : null;
    b.urgent = b.impactFrame !== null;
  });
  // Frame-1 visual anchor: the hook beat always carries a crisp ≤ 4-word callout from frame 0 (its own, else the
  // cue's headline, else the line's first words), unless it's an exact script that asked for nothing
  const hook = beats[0];
  if (hook && hook.line === 0 && !hook.thought) {
    if (!hook.kinetic && !exact) hook.kinetic = cleanCallout(hook.importantMessage.headline, HOOK_ANCHOR_WORDS) ?? cleanCallout(lines[0].text, HOOK_ANCHOR_WORDS);
    if (hook.kinetic) {
      hook.kinetic = cleanCallout(hook.kinetic, HOOK_ANCHOR_WORDS);
      hook.hookAnchor = true;
    }
  }
  const outro = outroMode(lines, direction);
  const last = beats[beats.length - 1];
  if (outro === "none") {
    // a serious closing: the last beat stays as it is (its pose, prop, callout) and holds 0.5 s to the final frame
    if (last) last.durationInFrames += END_HOLD;
    return beats;
  }
  if (outro === "merge") {
    // the last line is the call to action: the outro two-shot plays while it's spoken, then holds 0.5 s
    Object.assign(last, { cameraShot: "cta-stinger", durationInFrames: last.durationInFrames + CTA_HOLD, propImage: null, propTag: "none", callouts: [], overlay: null, kinetic: null, thought: false, layout: "standard", stat: null });
    return beats;
  }
  beats.push({
    id: "cta",
    line: null,
    speaker: "both",
    beatType: "cta-stinger",
    startFrame: end,
    durationInFrames: END_FRAMES,
    importantMessage: CTA_CUE,
    subtitleEn: null,
    subtitleChunks: [],
    cameraShot: "cta-stinger",
    emotion: "cta",
    propTag: "none",
    propImage: null,
    callouts: [],
    overlay: null,
    thoughtCaption: null,
    thought: false,
    listenerPose: null,
    kinetic: direction?.ctaText || CTA_CUE.stamp || null,
    sfx: [],
    sceneImageUrl: null,
    propEntry: PROP_LEAD,
    speechStart: 0,
    speechEnd: END_FRAMES,
    layout: "standard",
    stat: null,
    urgent: false,
    impactFrame: null,
    angry: false,
  });
  return beats;
}
