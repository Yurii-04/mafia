import type { NextRequest } from "next/server";
import { voiceForUser } from "@/server/games/service";
import { currentUserId, notFound, unauthorized } from "@/server/session";
import { type AudioFormat, ElevenLabsError, elevenLabsKey, speak } from "@/server/voice/elevenlabs";

const FORMATS: Record<string, { format: AudioFormat; contentType: string }> = {
  pcm: { format: "pcm_16000", contentType: "audio/pcm;rate=16000" },
  mp3: { format: "mp3_44100_128", contentType: "audio/mpeg" },
};

/**
 * Streams the voice for an event: an AI player's speech or the host's line
 * (`?format=pcm|mp3`, default pcm for Simli). 402 `{ error: "quota" }` when ElevenLabs credits ran out.
 */
export async function GET(request: NextRequest, ctx: { params: Promise<{ id: string; seq: string }> }) {
  const userId = await currentUserId();
  if (!userId) return unauthorized();
  if (!elevenLabsKey()) return Response.json({ error: "off" }, { status: 503 });

  const { id, seq } = await ctx.params;
  const voice = await voiceForUser(id, userId, Number(seq));
  if (!voice) return notFound();

  const output = FORMATS[request.nextUrl.searchParams.get("format") ?? "pcm"] ?? FORMATS.pcm;
  if (!output) return notFound();
  try {
    const audio = await speak({
      text: voice.text,
      voiceId: voice.voiceId,
      format: output.format,
      language: voice.locale,
      signal: request.signal,
    });
    return new Response(audio.body, {
      headers: { "Content-Type": output.contentType, "Cache-Control": "private, max-age=3600" },
    });
  } catch (error) {
    if (error instanceof ElevenLabsError) {
      console.error("[voice]", error.message);
      if (error.quotaExceeded) return Response.json({ error: "quota" }, { status: 402 });
      return Response.json({ error: "failed" }, { status: 502 });
    }
    throw error;
  }
}
