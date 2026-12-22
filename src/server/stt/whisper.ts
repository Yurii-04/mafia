import { SttFailedError, type SttProvider, SttUnavailableError, type TranscribeInput } from "./provider.ts";

/**
 * whisper.cpp's `whisper-server` (`POST /inference`), e.g. large-v3-turbo on a CUDA GPU, local or in
 * the Modal media service (`WHISPER_API_KEY` = its token). The browser sends 16 kHz mono WAV, so the
 * server needs no `--convert` (and no ffmpeg).
 */
export function whisperUrl(): string | null {
  return process.env.WHISPER_URL || null;
}

export const whisper: SttProvider = {
  id: "whisper",
  configured: () => whisperUrl() !== null,
  transcribe,
};

async function transcribe({ audio, language, prompt, signal }: TranscribeInput): Promise<string> {
  const base = whisperUrl();
  if (!base) throw new Error("WHISPER_URL is not set");

  const form = new FormData();
  form.set("file", audio, "speech.wav");
  form.set("language", language);
  form.set("prompt", prompt);
  form.set("response_format", "json");
  form.set("temperature", "0");
  form.set("temperature_inc", "0.2");
  form.set("no_timestamps", "true");

  let response: Response;
  try {
    const key = process.env.WHISPER_API_KEY;
    const headers: Record<string, string> = key ? { Authorization: `Bearer ${key}` } : {};
    response = await fetch(new URL("/inference", base), { method: "POST", body: form, headers, signal });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new SttUnavailableError(`whisper-server is unreachable at ${base}`, { cause: error });
  }
  if (!response.ok)
    throw new SttFailedError("whisper", response.status, await response.text().catch(() => ""));
  const body = (await response.json().catch(() => null)) as { text?: unknown } | null;
  if (typeof body?.text !== "string")
    throw new SttFailedError("whisper", response.status, "no text in the response");
  return cleanTranscript(body.text);
}

/** Segments come one per line; Whisper also marks silence or noise with bracketed tags. */
export function cleanTranscript(text: string): string {
  return text
    .replace(/\[[^\]]*\]|\([^)]*(музыка|музика|music|шум|noise)[^)]*\)/giu, " ")
    .replace(/\s+/g, " ")
    .trim();
}
