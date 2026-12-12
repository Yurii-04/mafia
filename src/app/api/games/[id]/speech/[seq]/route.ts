import type { NextRequest } from "next/server";
import { speechForUser } from "@/server/games/service";
import { currentUserId, notFound, unauthorized } from "@/server/session";
import { type AudioFormat, ElevenLabsError, elevenLabsKey, speak } from "@/server/voice/elevenlabs";

const FORMATS: Record<string, { format: AudioFormat; contentType: string }> = {
  pcm: { format: "pcm_16000", contentType: "audio/pcm;rate=16000" },
  mp3: { format: "mp3_44100_128", contentType: "audio/mpeg" },
};

/** Streams an AI player's speech in their ElevenLabs voice (`?format=pcm|mp3`, default pcm for Simli). */
export async function GET(request: NextRequest, ctx: { params: Promise<{ id: string; seq: string }> }) {
  const userId = await currentUserId();
  if (!userId) return unauthorized();
  if (!elevenLabsKey()) return Response.json({ error: "Voice is not configured" }, { status: 503 });

  const { id, seq } = await ctx.params;
  const speech = await speechForUser(id, userId, Number(seq));
  if (!speech) return notFound();

  const output = FORMATS[request.nextUrl.searchParams.get("format") ?? "pcm"] ?? FORMATS.pcm;
  if (!output) return notFound();
  try {
    const audio = await speak({
      text: speech.text,
      voiceId: speech.voiceId,
      format: output.format,
      language: speech.locale,
      signal: request.signal,
    });
    return new Response(audio.body, {
      headers: { "Content-Type": output.contentType, "Cache-Control": "private, max-age=3600" },
    });
  } catch (error) {
    if (error instanceof ElevenLabsError) {
      console.error("[voice]", error.message);
      return Response.json({ error: "Voice synthesis failed" }, { status: 502 });
    }
    throw error;
  }
}
