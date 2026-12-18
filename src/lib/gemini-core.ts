// Shared by Gemini TTS (voice/gemini.ts) and Gemini text (gemini-text.ts): the API key lookup, the text model ids with
// their fallback, error details that say what Gemini actually answered, and tolerant JSON / topic parsing.
// Pure code (no server-only, no network), so the unit tests cover it directly.

/** Where the Gemini key is read from, in order. TTS and the scheduler use this same chain. */
export const GEMINI_KEY_VARS = ["GEMINI_API_KEY", "GOOGLE_API_KEY", "GOOGLE_AI_API_KEY"] as const;
export const GEMINI_KEY_MISSING = "GEMINI_API_KEY is not set in environment variables.";

export function geminiApiKey(env: Record<string, string | undefined> = process.env): { key: string; from: (typeof GEMINI_KEY_VARS)[number] } | null {
  for (const name of GEMINI_KEY_VARS) {
    const v = env[name]?.trim();
    if (v) return { key: v, from: name };
  }
  return null;
}

/** The model to call first (the env override, else the default), then the fallback, tried on a model error. */
function chain(override: string | undefined, def: string, fallback: string): string[] {
  const first = override?.trim() || def;
  return first === fallback ? [first] : [first, fallback];
}

/** Text models for topics and scripts (Paid Tier 1): GEMINI_TEXT_MODEL, else gemini-3.8-flash; then the lite model. */
export const GEMINI_TEXT_DEFAULT = "gemini-3.8-flash";
export const GEMINI_TEXT_FALLBACK = "gemini-3.5-flash-lite";
export const geminiTextModels = (env: Record<string, string | undefined> = process.env) => chain(env.GEMINI_TEXT_MODEL, GEMINI_TEXT_DEFAULT, GEMINI_TEXT_FALLBACK);

/** TTS models: GEMINI_TTS_MODEL, else gemini-3.8-flash-tts; then gemini-3.8-flash-lite-tts. */
export const GEMINI_TTS_DEFAULT = "gemini-3.8-flash-tts";
export const GEMINI_TTS_FALLBACK = "gemini-3.8-flash-lite-tts";
export const geminiTtsModels = (env: Record<string, string | undefined> = process.env) => chain(env.GEMINI_TTS_MODEL, GEMINI_TTS_DEFAULT, GEMINI_TTS_FALLBACK);

/** Image model for the episode's fresh props: GEMINI_IMAGE_MODEL, else gemini-nano-banana-2.1 (no fallback). */
export const GEMINI_IMAGE_DEFAULT = "gemini-nano-banana-2.1";
export const geminiImageModel = (env: Record<string, string | undefined> = process.env) => env.GEMINI_IMAGE_MODEL?.trim() || GEMINI_IMAGE_DEFAULT;

/** A failed Gemini call, with the HTTP status, the model and Gemini's own (short) message. */
export class GeminiError extends Error {
  constructor(
    readonly status: number,
    readonly model: string,
    readonly detail: string,
  ) {
    super(`Gemini ${status || "network error"} (${model}): ${detail}`);
    this.name = "GeminiError";
  }
}

/** Gemini's error message from a response body (JSON `{ error: { message, status } }` or plain text), shortened. */
export function geminiErrorDetail(status: number, body: string): string {
  let msg = body.trim();
  try {
    const j = JSON.parse(body) as { error?: { message?: string; status?: string } };
    msg = [j.error?.status, j.error?.message].filter(Boolean).join(": ") || msg;
  } catch {}
  msg = msg.replace(/\s+/g, " ").slice(0, 240) || "no error message";
  if (status === 401 || status === 403) return `${msg}. The API key was rejected: check ${GEMINI_KEY_VARS[0]}.`;
  if (status === 429) return `${msg}. The free quota is used up for now: retry the slot later.`;
  return msg;
}

/** A retired / unknown / unsupported model (worth trying the fallback model), not a key, quota or prompt problem. */
export function isModelError(status: number, detail: string): boolean {
  if (status === 404) return true;
  return status === 400 && /\bmodels?\b.*\b(not found|not supported|is not|unsupported|deprecated|retired|no longer)\b|NOT_FOUND/i.test(detail);
}

/** Removes a ```json … ``` (or plain ```) fence and surrounding whitespace. */
export function stripFences(text: string): string {
  const t = text.trim();
  const m = /^```[\w-]*\s*\n?([\s\S]*?)\n?\s*```$/.exec(t);
  return (m ? m[1] : t).trim();
}

/** JSON from Gemini's text: fences stripped; when there's prose around it, the first {…} or […] block. */
export function parseGeminiJson<T>(text: string): T {
  const t = stripFences(text);
  try {
    return JSON.parse(t) as T;
  } catch {
    const start = t.search(/[[{]/);
    const end = Math.max(t.lastIndexOf("}"), t.lastIndexOf("]"));
    if (start >= 0 && end > start) return JSON.parse(t.slice(start, end + 1)) as T;
    throw new Error("not JSON");
  }
}

const cleanTopic = (s: string) =>
  s
    .replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "")
    .replace(/^["“”']+|["“”']+$/g, "")
    .replace(/\s*[—–]\s*/g, ", ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);

/**
 * Topic seeds from whatever Gemini returned: `{ "seeds": [...] }`, a bare array, a JSON string, any of those in a
 * code fence, or plain text (one topic per line, bullets / numbers removed). At most `max`.
 */
export function parseSeeds(text: string, max: number): string[] {
  let items: unknown[] | null = null;
  try {
    const j = parseGeminiJson<unknown>(text);
    if (Array.isArray(j)) items = j;
    else if (typeof j === "string") items = [j];
    else if (j && typeof j === "object") {
      const o = j as Record<string, unknown>;
      const list = o.seeds ?? o.topics ?? o.topic ?? Object.values(o).find(Array.isArray);
      items = Array.isArray(list) ? list : typeof list === "string" ? [list] : null;
    }
  } catch {}
  if (!items) items = stripFences(text).split(/\r?\n/);
  return items
    .map((x) => cleanTopic(typeof x === "string" ? x : x && typeof x === "object" ? String((x as Record<string, unknown>).topic ?? (x as Record<string, unknown>).seed ?? "") : ""))
    .filter((s) => s.length >= 3 && !/^[[\]{}]+$/.test(s))
    .slice(0, max);
}

// ------------------------------------------------------------------ cost hardening: thinking caps and token usage
// The Dec 4-18 billing audit: gemini-3.8-flash text OUTPUT was 49.5 % of the bill (unbounded thinking tokens on calls
// that only fill a JSON schema) and the image model's text output another 6.4 %. So every call says how much it may
// think, as a list tried in order. The first entry is the cap we want; a 400 that names thinking (the model refuses
// that field or value) moves to the next entry, ending with no thinkingConfig at all, so a model change can never
// break a slot. Only one of thinkingBudget / thinkingLevel is ever sent (both together is a 400).
//   utility  topic seeds, the Pre-Render QA audit, the caption pack, the Director's Review distiller, the Pattern
//            Analyst: thinkingBudget 0 (off), then thinkingLevel "minimal", then "low"
//   script   the Show Bible script with its viral brief, and its single QA rewrite: thinkingBudget 1024, then "low"
//   image    the prop image: thinkingLevel "minimal" (IMAGE output only, see imageRequestBody)
export type ThinkingKind = "utility" | "script" | "image";
export type ThinkingConfig = { thinkingBudget: number } | { thinkingLevel: "minimal" | "low" };
/** The Show Bible script's thinking budget: enough for sharp beats inside a JSON schema, never a runaway. */
export const SCRIPT_THINKING_BUDGET = 1024;
export const THINKING: Record<ThinkingKind, readonly (ThinkingConfig | null)[]> = {
  utility: [{ thinkingBudget: 0 }, { thinkingLevel: "minimal" }, { thinkingLevel: "low" }, null],
  script: [{ thinkingBudget: SCRIPT_THINKING_BUDGET }, { thinkingLevel: "low" }, null],
  image: [{ thinkingLevel: "minimal" }, null],
};

/** Gemini refused the thinkingConfig itself (an unsupported field or value), not the prompt, key or quota. */
export function isThinkingConfigError(status: number, detail: string): boolean {
  return status === 400 && /thinking/i.test(detail);
}

// which entry of a chain a model last accepted (per server instance), so a refused setting costs one 400 per model, not
// one per call
const accepted = new Map<string, number>();
export const resetThinkingMemo = () => accepted.clear();

/** What postWithThinking needs from a fetch Response. */
type PostResponse = { ok: boolean; status: number; text(): Promise<string>; json(): Promise<unknown> };

/**
 * One generateContent POST with the call's thinking cap, stepping down the chain on a thinking 400 (and remembering
 * the step for that model). A network error is thrown as is; any other HTTP error comes back with Gemini's message.
 */
export async function postWithThinking(
  model: string,
  kind: ThinkingKind,
  body: (thinking: ThinkingConfig | null) => unknown,
  post: (body: unknown) => Promise<PostResponse>,
  log: (msg: string) => void = (m) => console.warn(m),
): Promise<{ ok: true; json: unknown; thinking: ThinkingConfig | null } | { ok: false; status: number; detail: string }> {
  const chain = THINKING[kind];
  const memo = `${model}|${kind}`;
  for (let i = accepted.get(memo) ?? 0; i < chain.length; i++) {
    const res = await post(body(chain[i]));
    if (res.ok) {
      accepted.set(memo, i);
      return { ok: true, json: await res.json(), thinking: chain[i] };
    }
    const detail = geminiErrorDetail(res.status, await res.text().catch(() => ""));
    if (isThinkingConfigError(res.status, detail) && i < chain.length - 1) {
      log(`[gemini] ${model} refused thinkingConfig ${JSON.stringify(chain[i])} (${detail}); using ${JSON.stringify(chain[i + 1] ?? "none")}`);
      continue;
    }
    return { ok: false, status: res.status, detail };
  }
  return { ok: false, status: 0, detail: "no thinking setting left to try" };
}

/** The text model's generateContent body: the prompt, the temperature, JSON mode with a schema, and the thinking cap. */
export function textRequestBody(prompt: string, opts: { schema?: Record<string, unknown>; temperature?: number; thinking?: ThinkingConfig | null } = {}) {
  return {
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    generationConfig: {
      temperature: opts.temperature ?? 0.9,
      ...(opts.schema ? { responseMimeType: "application/json", responseSchema: opts.schema } : {}),
      ...(opts.thinking ? { thinkingConfig: opts.thinking } : {}),
    },
  };
}

/** One call's token counts from usageMetadata (thoughtsTokenCount is often absent: then 0). */
export type GeminiUsage = { model: string; input: number; output: number; thoughts: number };
export type UsageMetadata = { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
export function usageOf(model: string, u: UsageMetadata | null | undefined): GeminiUsage {
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.round(v)) : 0);
  return { model, input: n(u?.promptTokenCount), output: n(u?.candidatesTokenCount), thoughts: n(u?.thoughtsTokenCount) };
}

/** A slot's running total of Gemini text calls, and its one-line cost summary for the run log. */
export function usageTally() {
  const calls: GeminiUsage[] = [];
  return {
    calls,
    add: (u: GeminiUsage) => void calls.push(u),
    line(props?: { generated: number; reused: number }): string {
      const sum = (k: "input" | "output" | "thoughts") => calls.reduce((a, c) => a + c[k], 0);
      return `Gemini usage: ${calls.length} Flash call(s), ${sum("input")} input / ${sum("output")} output / ${sum("thoughts")} thoughts tokens${props ? `; props generated: ${props.generated}, reused: ${props.reused}` : ""}`;
    },
  };
}

/**
 * The image model's generateContent body: the style reference images first (inline base64), then the prompt;
 * IMAGE output only (a TEXT part is billed and thrown away), 1K, square, and the thinking cap (minimal by default).
 */
export function imageRequestBody(prompt: string, refs: { mime: string; data: Uint8Array }[] = [], thinking: ThinkingConfig | null = THINKING.image[0]) {
  return {
    contents: [{ role: "user", parts: [...refs.map((r) => ({ inlineData: { mimeType: r.mime, data: Buffer.from(r.data).toString("base64") } })), { text: prompt }] }],
    generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: "1:1", imageSize: "1K" }, ...(thinking ? { thinkingConfig: thinking } : {}) },
  };
}

type ImageAnswer = { candidates?: { content?: { parts?: { text?: string; inlineData?: { data?: string; mimeType?: string } }[] }; finishReason?: string }[]; promptFeedback?: { blockReason?: string }; usageMetadata?: UsageMetadata };

/** The generated image from the model's answer (the first inline image part, whatever comes before it), or why not. */
export function extractImage(j: ImageAnswer): { data: Buffer; mime: string } | { error: string } {
  const parts = j.candidates?.[0]?.content?.parts ?? [];
  const img = parts.find((p) => p.inlineData?.data && (p.inlineData.mimeType ?? "image/").startsWith("image/"))?.inlineData;
  if (img?.data) return { data: Buffer.from(img.data, "base64"), mime: img.mimeType ?? "image/png" };
  const why = j.promptFeedback?.blockReason ?? j.candidates?.[0]?.finishReason ?? "no candidates";
  const said = parts.map((p) => p.text ?? "").join(" ").trim().slice(0, 120);
  return { error: `no image came back (${why})${said ? `: "${said}"` : ""}` };
}
