import "server-only";
import { storeTake, type SaveResult } from "../takes";
import { geminiSpeech, routeVoice, wavDurationMs, type DeliveryPreset, type VoiceProvider } from "./acting";
import { geminiConfigured, speakGeminiTake } from "./gemini";
import { rvcModelStatus } from "../studio-assets";
import { RVC_BASE_MARK } from "../renderWorker";
import { tailSummary } from "../../../video/src/voicedTail";

// One door for every AI voice: Gemini TTS (free, the default), or Own Voice (the Gemini take converted with RVC by the
// render worker). Every take is stored the same way, as that line's selected take in Storage, so a re-render never
// asks a provider again.

type Line = { speaker: "uco" | "ocu"; text: string; expression: string; emotion?: string | null; thought_bubble?: boolean; delivery?: string | null; beat?: string; layout?: string | null };

export async function voiceTake(p: {
  userId: string;
  projectId: string;
  scriptId: string;
  lineIndex: number;
  line: Line;
  provider: VoiceProvider;
  preset: DeliveryPreset;
  extra?: string;
}): Promise<SaveResult & { trim?: { originalMs: number; keptMs: number; summary: string; payload: string } }> {
  const rvcModels = p.provider === "gemini_tts_rvc" ? await rvcModelStatus().catch(() => ({ uco: false, ocu: false })) : undefined;
  const route = routeVoice(p.provider, { geminiKey: geminiConfigured(), rvcModels }, [p.line.speaker]);
  if (!route.ok) return { ok: false, message: route.message };
  // Own Voice: this is Stage A, the acted base take; the render worker converts it to the user's voice (Stage B)
  // the dialogue only (verbatim) as text, the acting cue as speechMetadata.style
  // the owner's Pronunciation Dictionary (spoken text only) and the Live Studio Tunables' voice expressiveness
  const { getOverrides, getTunables } = await import("../insights/server");
  const [overrides, tunables] = await Promise.all([getOverrides().catch(() => []), getTunables().catch(() => null)]);
  const { text, style } = geminiSpeech(p.line, p.preset, p.extra, { overrides, expressiveness: tunables?.voice_expressiveness });
  const { wav, originalMs, keptMs, payload, tail } = await speakGeminiTake(text, style, p.line.speaker);
  const mark = route.rvc ? RVC_BASE_MARK : "[gemini_tts]";
  const prompt = `style: ${style} | text: ${text}`;
  const stored = await storeTake({ ownerId: p.userId, projectId: p.projectId, scriptId: p.scriptId, lineIndex: p.lineIndex, data: wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.byteLength) as ArrayBuffer, mime: "audio/wav", ext: "wav", durationMs: wavDurationMs(wav), source: "ai", aiPrompt: `${mark} ${prompt}` });
  return {
    ...stored,
    trim: {
      originalMs,
      keptMs,
      summary: tailSummary(tail),
      payload: `${payload.mime || "no mime type"}, ${payload.bytes} bytes, ${payload.rate} Hz, ${payload.container}${payload.strippedBytes ? `, ${payload.strippedBytes} non-PCM byte(s) stripped` : ", nothing stripped"}`,
    },
  };
}
