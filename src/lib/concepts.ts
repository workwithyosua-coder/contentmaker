// Named concepts (a bias, an effect, a scientific or money term) in a topic, a script or a caption. The scheduler uses
// them twice: the term the topic seed / viral brief names must be the one Ocu says and the captions carry (a script
// that names a different one goes back for the QA gate's single corrective retry), and the concepts of the last few
// episodes are listed in the Show Bible prompt so the next script picks a fresh one. Pure: no database, no network.

type Known = { term: string; rx: RegExp };

/**
 * Concepts the show names often, each with the spellings Gemini and the topic bank use. `term` is how the script and
 * captions should write it. Order matters only for display.
 */
export const KNOWN_CONCEPTS: Known[] = [
  { term: "sunk cost fallacy", rx: /\bsunk[\s-]?cost(\s+fallacy)?\b/i },
  { term: "bias konfirmasi", rx: /\b(bias\s+konfirmasi|confirmation\s+bias)\b/i },
  { term: "efek Dunning-Kruger", rx: /\bdunning[\s-]?kruger\b/i },
  { term: "FOMO", rx: /\b(fomo|fear\s+of\s+missing\s+out)\b/i },
  { term: "efek placebo", rx: /\b(plasebo|placebo)\b/i },
  { term: "anchoring", rx: /\b(anchoring(\s+bias|\s+effect)?|efek\s+jangkar|bias\s+jangkar)\b/i },
  { term: "loss aversion", rx: /\b(loss\s+aversion|aversi\s+kerugian)\b/i },
  { term: "efek bandwagon", rx: /\bbandwagon\b/i },
  { term: "efek halo", rx: /\b(halo\s+effect|efek\s+halo)\b/i },
  { term: "bias optimisme", rx: /\b(optimism\s+bias|bias\s+optimis(me)?)\b/i },
  { term: "present bias", rx: /\b(present\s+bias|bias\s+masa\s+kini)\b/i },
  { term: "survivorship bias", rx: /\b(survivorship(\s+bias)?|bias\s+penyintas)\b/i },
  { term: "gambler's fallacy", rx: /\b(gambler'?s\s+fallacy|kekeliruan\s+penjudi)\b/i },
  { term: "decoy effect", rx: /\b(decoy(\s+effect)?|efek\s+umpan)\b/i },
  { term: "efek IKEA", rx: /\b(ikea\s+effect|efek\s+ikea)\b/i },
  { term: "paradoks pilihan", rx: /\b(paradox\s+of\s+choice|paradoks\s+pilihan)\b/i },
  { term: "efek Baader-Meinhof", rx: /\b(baader[\s-]?meinhof|frequency\s+illusion)\b/i },
  { term: "efek Zeigarnik", rx: /\bzeigarnik\b/i },
  { term: "efek Diderot", rx: /\bdiderot\b/i },
  { term: "mental accounting", rx: /\b(mental\s+accounting|akuntansi\s+mental)\b/i },
  { term: "hedonic treadmill", rx: /\b(hedonic\s+(treadmill|adaptation)|adaptasi\s+hedonis)\b/i },
  { term: "bias status quo", rx: /\b(status\s+quo\s+bias|bias\s+status\s+quo)\b/i },
  { term: "efek spotlight", rx: /\b(spotlight\s+effect|efek\s+(spotlight|sorotan))\b/i },
  { term: "bias negativitas", rx: /\b(negativity\s+bias|bias\s+negativ(itas|e)?)\b/i },
  { term: "impostor syndrome", rx: /\b(imp[oa]stor\s+syndrome|sindrom\s+imp[oa]stor)\b/i },
  { term: "scarcity effect", rx: /\b(scarcity(\s+effect|\s+mindset)?|efek\s+kelangkaan)\b/i },
  { term: "lifestyle inflation", rx: /\b(lifestyle\s+(inflation|creep)|inflasi\s+gaya\s+hidup)\b/i },
  { term: "bunga majemuk", rx: /\b(bunga\s+majemuk|compound\s+interest|bunga\s+berbunga)\b/i },
  { term: "inflasi", rx: /\b(inflasi|inflation)\b(?!\s+gaya)/i },
  { term: "skema Ponzi", rx: /\bponzi\b/i },
  { term: "phishing", rx: /\b(phishing|pishing)\b/i },
  { term: "social engineering", rx: /\b(social\s+engineering|rekayasa\s+sosial)\b/i },
  { term: "dopamin", rx: /\b(dopamin|dopamine)\b/i },
  { term: "doomscrolling", rx: /\bdoom[\s-]?scroll\w*\b/i },
  { term: "ritme sirkadian", rx: /\b(ritme\s+sirkadian|circadian\s+rhythm|sirkadian)\b/i },
  { term: "resistensi insulin", rx: /\b(resistensi\s+insulin|insulin\s+resistance)\b/i },
  { term: "resistensi antibiotik", rx: /\b(resistensi\s+antibiotik|antibiotic\s+resistance|bakteri\s+kebal)\b/i },
  { term: "efek Streisand", rx: /\bstreisand\b/i },
  { term: "efek Pygmalion", rx: /\bpygmalion\b/i },
  { term: "groupthink", rx: /\bgroupthink\b/i },
  { term: "Parkinson's law", rx: /\b(parkinson'?s\s+law|hukum\s+parkinson)\b/i },
  { term: "Pareto", rx: /\b(pareto|aturan\s+80\/20|prinsip\s+80\/20)\b/i },
];

const STOP = new Set(["yang", "ini", "itu", "gue", "lo", "lu", "kita", "kamu", "banget", "doang", "aja", "juga", "dan", "atau", "di", "ke", "dari", "the", "side", "this", "that", "a", "an", "kayak", "gitu", "lagi", "terus", "tuh", "nih"]);

/**
 * A free-form named concept not in the list: "bias X" (bias gender), "efek / sindrom / paradoks + a Name" (efek
 * Mandela, sindrom Stockholm: a capital, so "efek samping" isn't one) or "X effect / bias / fallacy / syndrome".
 */
const GENERIC = /\b([Bb]ias)\s+(\p{Ll}[\p{L}'-]{2,})|\b([Ee]fek|[Ss]indrom|[Pp]aradoks)\s+(\p{Lu}[\p{L}'-]+)|\b(\p{L}[\p{L}'-]{2,})\s+([Ee]ffect|[Bb]ias|[Ff]allacy|[Ss]yndrome|[Pp]aradox)\b/gu;

/** One concept: its display term and a key for comparing (lowercase, single spaces). */
export type Concept = { term: string; key: string };
const keyOf = (s: string) => s.toLowerCase().replace(/[\s-]+/g, " ").trim();

/** The named concepts in a text, in order of first mention, without repeats. */
export function namedConcepts(text: string | null | undefined): Concept[] {
  const t = String(text ?? "");
  const hits: { at: number; c: Concept }[] = [];
  let masked = t;
  for (const k of KNOWN_CONCEPTS) {
    const m = k.rx.exec(masked);
    if (!m) continue;
    hits.push({ at: m.index, c: { term: k.term, key: keyOf(k.term) } });
    // blank every mention so the generic pattern doesn't read "bias konfirmasi" twice
    masked = masked.replace(new RegExp(k.rx.source, k.rx.flags.includes("g") ? k.rx.flags : `${k.rx.flags}g`), (x) => " ".repeat(x.length));
  }
  for (const m of masked.matchAll(GENERIC)) {
    const word = (m[2] ?? m[4] ?? m[5] ?? "").toLowerCase();
    if (!word || STOP.has(word)) continue;
    const term = (m[2] ? `${m[1]} ${m[2]}` : m[4] ? `${m[3]} ${m[4]}` : `${m[5]} ${m[6]}`).replace(/\s+/g, " ").trim();
    hits.push({ at: m.index ?? 0, c: { term: term.toLowerCase(), key: keyOf(term) } });
  }
  const seen = new Set<string>();
  return hits
    .sort((a, b) => a.at - b.at)
    .map((h) => h.c)
    .filter((c) => (seen.has(c.key) ? false : (seen.add(c.key), true)));
}

/** Whether `text` names the concept (any of its known spellings, or the term itself). */
export function mentionsConcept(text: string | null | undefined, c: Concept): boolean {
  const t = String(text ?? "");
  const known = KNOWN_CONCEPTS.find((k) => keyOf(k.term) === c.key);
  if (known && known.rx.test(t)) return true;
  return keyOf(t).includes(c.key);
}

/** The episode's own concept: what the topic seed names, else the viral brief (open loop, angle, keywords). */
export function topicConcepts(seed: string | null | undefined, brief?: { openLoopQuestion?: string | null; socialCurrencyAngle?: string | null; searchKeywords?: string[] | null } | null): Concept[] {
  const fromSeed = namedConcepts(seed);
  if (fromSeed.length) return fromSeed;
  return namedConcepts([brief?.openLoopQuestion, brief?.socialCurrencyAngle, ...(brief?.searchKeywords ?? [])].filter(Boolean).join(". "));
}

/**
 * Where a script drifts from its topic's concept (empty = consistent): every concept the topic names must be said by
 * Ocu, word for word, and no line may name a different listed concept in its place (a "sunk cost" topic whose script
 * explains "loss aversion"). Only concepts the topic actually names are checked; a topic without one passes.
 */
export function conceptProblems(target: Concept[], lines: { speaker: string; text: string }[]): string[] {
  if (!target.length) return [];
  const out: string[] = [];
  const ocu = lines.filter((l) => l.speaker === "ocu").map((l) => l.text).join(" \n ");
  for (const c of target) if (!mentionsConcept(ocu, c)) out.push(`the topic is about "${c.term}" but Ocu never says "${c.term}": Ocu must name it with exactly that term`);
  const keys = new Set(target.map((c) => c.key));
  const others = namedConcepts(lines.map((l) => l.text).join(" \n ")).filter((c) => !keys.has(c.key) && KNOWN_CONCEPTS.some((k) => keyOf(k.term) === c.key));
  // a listed concept the topic doesn't name, said instead of the topic's own one (a passing mention next to it is fine)
  for (const c of others) if (out.length) out.push(`the script names "${c.term}" instead of the topic's "${target[0].term}": use "${target[0].term}"`);
  return out;
}

/** The concepts of recent episodes (newest first), from their titles, topics and lines; at most `max`. */
export function recentConceptTerms(episodes: { title?: string | null; topic?: string | null; text?: string | null }[], max = 8): string[] {
  const out: string[] = [];
  for (const e of episodes) {
    for (const c of namedConcepts([e.topic, e.title, e.text].filter(Boolean).join(". "))) {
      if (!out.some((o) => keyOf(o) === c.key)) out.push(c.term);
      if (out.length >= max) return out;
    }
  }
  return out;
}

/** The Show Bible prompt block that keeps the next script off the recent episodes' concepts. */
export function recentConceptsBlock(terms: string[], current: Concept[] = []): string {
  const keys = new Set(current.map((c) => c.key));
  const list = terms.filter((t) => !keys.has(keyOf(t)));
  if (!list.length) return "";
  return `\nKONSEP EPISODE TERAKHIR (jangan diulang): ${list.join(", ")}. Jangan pakai konsep-konsep ini sebagai inti, explainerCard atau punchline episode ini; pilih sudut lain yang segar.${current.length ? ` Konsep episode ini tetap "${current[0].term}".` : ""}`;
}

/** The concept-consistency block of the prompt: the exact term Ocu must say. */
export function conceptBlock(target: Concept[]): string {
  if (!target.length) return "";
  const terms = target.map((c) => `"${c.term}"`).join(", ");
  return `\nKONSEP WAJIB: topik ini tentang ${terms}. Ocu WAJIB menyebut ${terms} persis dengan istilah itu (bukan sinonim, bukan bias / efek lain). DILARANG menjelaskan konsep ber-nama lain sebagai gantinya.`;
}
