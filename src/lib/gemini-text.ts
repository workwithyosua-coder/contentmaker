import "server-only";
import {
  GEMINI_KEY_MISSING,
  GeminiError,
  extractImage,
  geminiApiKey,
  geminiErrorDetail,
  geminiImageModel,
  geminiTextModels,
  imageRequestBody,
  isModelError,
  isThinkingConfigError,
  parseGeminiJson,
  textRequestBody,
  thinkingChain,
  usageOf,
  type GeminiUsage,
  type ThinkingKind,
} from "./gemini-core";

// Gemini text generation for the autonomous scheduler: topic seeds, unattended scripts, the QA audit, captions and the
// Pattern Analyst. Key: the same lookup as Gemini TTS (gemini-core.ts). Model: GEMINI_TEXT_MODEL, else
// gemini-3.8-flash, with the lite model tried when the first is retired or unknown. Every call carries a thinking cap
// (gemini-core.ts THINKING) and reports its token usage.

const API = () => process.env.GEMINI_API_BASE?.trim() || "https://generativelanguage.googleapis.com/v1beta"; // override only for tests

export type TextOpts = {
  schema?: Record<string, unknown>;
  temperature?: number;
  /** how much the model may think: "utility" (the floor, the default) or "script" (a bounded 1024-token budget) */
  thinking?: ThinkingKind;
  /** called once with the answer's token counts (input / output / thinking), for the slot run log */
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
  const thinkings = thinkingChain(opts.thinking ?? "utility");
  let last: GeminiError | null = null;
  for (const model of models) {
    for (let t = 0; t < thinkings.length; t++) {
      let res: Response;
      try {
        res = await fetch(`${API()}/models/${model}:generateContent`, {
          method: "POST",
          headers: { "x-goog-api-key": key.key, "Content-Type": "application/json" },
          body: JSON.stringify(textRequestBody(prompt, { schema: opts.schema, temperature: opts.temperature, thinking: thinkings[t] })),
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
        // the model refused this thinking setting: the next one down (ending with none), same model
        if (isThinkingConfigError(res.status, detail) && t < thinkings.length - 1) continue;
        if (isModelError(res.status, detail) && model !== models.at(-1)) break; // retired / unknown model: try the fallback
        throw last;
      }
      const j = (await res.json()) as {
        candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[];
        promptFeedback?: { blockReason?: string };
        usageMetadata?: Parameters<typeof usageOf>[1];
      };
      const usage = usageOf(model, j.usageMetadata);
      opts.onUsage?.(usage);
      // thought summaries (if a model sends any) are never part of the answer
      const text = j.candidates?.[0]?.content?.parts?.filter((p) => !p.thought).map((p) => p.text ?? "").join("") ?? "";
      if (!text.trim()) {
        const why = j.promptFeedback?.blockReason ?? j.candidates?.[0]?.finishReason ?? "no candidates";
        last = new GeminiError(res.status, model, `empty answer (${why})`);
        console.error(`[gemini] ${last.message}`);
        throw last;
      }
      return { text, model, usage };
    }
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
 * IMAGE output only and minimal thinking, with optional style reference images sent inline. Throws GeminiError with
 * the status, model and Gemini's message.
 */
export async function geminiImage(prompt: string, refs: { mime: string; data: Buffer }[] = []): Promise<{ data: Buffer; mime: string; model: string; usage: GeminiUsage }> {
  const key = geminiApiKey();
  if (!key) throw new Error(GEMINI_KEY_MISSING);
  const model = geminiImageModel();
  const thinkings = thinkingChain("image");
  for (let t = 0; ; t++) {
    let res: Response;
    try {
      res = await fetch(`${API()}/models/${model}:generateContent`, {
        method: "POST",
        headers: { "x-goog-api-key": key.key, "Content-Type": "application/json" },
        body: JSON.stringify(imageRequestBody(prompt, refs, thinkings[t])),
        signal: AbortSignal.timeout(180_000),
      });
    } catch (e) {
      throw new GeminiError(0, model, e instanceof Error ? e.message : String(e));
    }
    if (!res.ok) {
      const detail = geminiErrorDetail(res.status, await res.text().catch(() => ""));
      const err = new GeminiError(res.status, model, detail);
      console.error(`[gemini-image] ${err.message}`);
      if (isThinkingConfigError(res.status, detail) && t < thinkings.length - 1) continue;
      throw err;
    }
    const answer = (await res.json()) as Parameters<typeof extractImage>[0];
    const usage = usageOf(model, answer.usageMetadata);
    const got = extractImage(answer);
    if ("error" in got) {
      const err = new GeminiError(res.status, model, got.error);
      console.error(`[gemini-image] ${err.message}`);
      throw err;
    }
    return { ...got, model, usage };
  }
}
