import "server-only";
import {
  GEMINI_KEY_MISSING,
  GeminiError,
  THINKING,
  extractImage,
  geminiApiKey,
  geminiErrorDetail,
  geminiImageModel,
  geminiTextModels,
  imageRequestBody,
  isModelError,
  parseGeminiJson,
  textRequestBody,
  usageOf,
  type GeminiUsage,
  type ThinkingKind,
  type UsageMetadata,
} from "./gemini-core";

// Gemini text generation for the autonomous scheduler and the studio: topic seeds, Show Bible scripts, the Pre-Render
// QA audit, caption packs, the Director's Review distiller and the Pattern Analyst. Key: the same lookup as Gemini TTS
// (gemini-core.ts). Model: GEMINI_TEXT_MODEL, else gemini-3.8-flash, with the lite model tried when the first is
// retired or unknown. Every call carries a thinking cap (gemini-core.ts THINKING) and reports its token usage.

const API = () => process.env.GEMINI_API_BASE?.trim() || "https://generativelanguage.googleapis.com/v1beta"; // override only for tests

export type TextOpts = {
  schema?: Record<string, unknown>;
  temperature?: number;
  /** how much the model may think: "utility" (the default) or "script"; both thinkingLevel LOW (gemini-core.ts THINKING) */
  thinking?: Exclude<ThinkingKind, "image">;
  /** called with the answer's token counts (input / output / thoughts), for the slot's run-log summary */
  onUsage?: (u: GeminiUsage) => void;
};

/**
 * Gemini's raw text answer (JSON mode when `schema` is given). Throws GeminiError with the HTTP status, model and
 * Gemini's own message; every failure is also logged, so it shows in the Vercel log.
 */
export async function geminiText(prompt: string, opts: TextOpts = {}): Promise<{ text: string; model: string; usage: GeminiUsage }> {
  const key = geminiApiKey();
  if (!key) throw new Error(GEMINI_KEY_MISSING);
  const models = geminiTextModels();
  let last: GeminiError | null = null;
  for (const model of models) {
    let res: Response;
    try {
      res = await fetch(`${API()}/models/${model}:generateContent`, {
        method: "POST",
        headers: { "x-goog-api-key": key.key, "Content-Type": "application/json" },
        body: JSON.stringify(textRequestBody(prompt, { schema: opts.schema, temperature: opts.temperature, thinking: THINKING[opts.thinking ?? "utility"] })),
        signal: AbortSignal.timeout(120_000),
      });
    } catch (e) {
      last = new GeminiError(0, model, e instanceof Error ? e.message : String(e));
      console.error(`[gemini] ${last.message}`);
      throw last;
    }
    if (!res.ok) {
      const detail = geminiErrorDetail(res.status, await res.text().catch(() => ""));
      last = new GeminiError(res.status, model, detail);
      console.error(`[gemini] ${last.message}`);
      if (isModelError(res.status, detail) && model !== models.at(-1)) continue; // retired / unknown model: try the fallback
      throw last;
    }
    const j = (await res.json()) as {
      candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[];
      promptFeedback?: { blockReason?: string };
      usageMetadata?: UsageMetadata;
    };
    const usage = usageOf(model, j.usageMetadata);
    opts.onUsage?.(usage);
    // a thought summary part (if a model ever sends one) is never part of the answer
    const text = j.candidates?.[0]?.content?.parts?.filter((p) => !p.thought).map((p) => p.text ?? "").join("") ?? "";
    if (!text.trim()) {
      const why = j.promptFeedback?.blockReason ?? j.candidates?.[0]?.finishReason ?? "no candidates";
      last = new GeminiError(200, model, `empty answer (${why})`);
      console.error(`[gemini] ${last.message}`);
      throw last;
    }
    return { text, model, usage };
  }
  throw last ?? new GeminiError(0, models[0], "no model to call");
}

/** JSON matching `schema`, parsed tolerantly (code fences and stray prose removed). */
export async function geminiJson<T>(prompt: string, schema: Record<string, unknown>, opts: Omit<TextOpts, "schema"> = {}): Promise<T> {
  const { text, model } = await geminiText(prompt, { ...opts, schema });
  try {
    return parseGeminiJson<T>(text);
  } catch {
    const err = new GeminiError(200, model, `answer isn't JSON: ${text.replace(/\s+/g, " ").slice(0, 160)}`);
    console.error(`[gemini] ${err.message}`);
    throw err;
  }
}

/**
 * One image from the image model (gemini-nano-banana-2.1 by default, GEMINI_IMAGE_MODEL overrides) at 1K, square,
 * IMAGE output only with minimal thinking, and optional style reference images sent inline. Throws GeminiError with
 * the status, model and Gemini's message.
 */
export async function geminiImage(prompt: string, refs: { mime: string; data: Buffer }[] = []): Promise<{ data: Buffer; mime: string; model: string; usage: GeminiUsage }> {
  const key = geminiApiKey();
  if (!key) throw new Error(GEMINI_KEY_MISSING);
  const model = geminiImageModel();
  let res: Response;
  try {
    res = await fetch(`${API()}/models/${model}:generateContent`, {
      method: "POST",
      headers: { "x-goog-api-key": key.key, "Content-Type": "application/json" },
      body: JSON.stringify(imageRequestBody(prompt, refs, THINKING.image)),
      signal: AbortSignal.timeout(180_000),
    });
  } catch (e) {
    throw new GeminiError(0, model, e instanceof Error ? e.message : String(e));
  }
  if (!res.ok) {
    const err = new GeminiError(res.status, model, geminiErrorDetail(res.status, await res.text().catch(() => "")));
    console.error(`[gemini-image] ${err.message}`);
    throw err;
  }
  const j = (await res.json()) as Parameters<typeof extractImage>[0];
  const img = extractImage(j);
  if ("error" in img) {
    const err = new GeminiError(200, model, img.error);
    console.error(`[gemini-image] ${err.message}`);
    throw err;
  }
  return { ...img, model, usage: usageOf(model, j.usageMetadata) };
}
