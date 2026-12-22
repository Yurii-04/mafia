import type { NextRequest } from "next/server";
import { voiceForUser } from "@/server/games/service";
import { currentUserId, notFound, unauthorized } from "@/server/session";
import { type VoiceOutput, VoiceSynthesisError, VoiceUnavailableError, voiceProvider } from "@/server/voice";
import { releasedWhenDone, voiceTurn } from "@/server/voice/queue";

const OUTPUTS: Record<string, VoiceOutput> = { pcm: "pcm16k", playback: "playback", stream: "stream" };

/**
 * Streams the voice for an event: an AI player's speech or the host's line
 * (`?format=pcm|playback|stream`, default pcm for Simli). When the voice is gone for the session:
 * 402 `{ error: "quota" }` (out of credits) or 503 `{ error: "offline" }` (server unreachable).
 */
export async function GET(request: NextRequest, ctx: { params: Promise<{ id: string; seq: string }> }) {
  const userId = await currentUserId();
  if (!userId) return unauthorized();
  const provider = voiceProvider();
  if (!provider) return Response.json({ error: "off" }, { status: 503 });

  const { id, seq } = await ctx.params;
  const voice = await voiceForUser(id, userId, Number(seq), provider);
  if (!voice) return notFound();

  const output = OUTPUTS[request.nextUrl.searchParams.get("format") ?? "pcm"];
  if (!output) return notFound();
  let release: (() => void) | undefined;
  try {
    // In seq order with the game's other clips, so the one played next is the next one ready.
    release = await voiceTurn(id, Number(seq), request.signal);
    const audio = await provider.speak({
      text: voice.text,
      voiceId: voice.voiceId,
      output,
      language: voice.locale,
      signal: request.signal,
    });
    return new Response(releasedWhenDone(audio.body, release), {
      headers: { "Content-Type": audio.contentType, "Cache-Control": "private, max-age=3600" },
    });
  } catch (error) {
    release?.();
    if (request.signal.aborted) return new Response(null, { status: 499 });
    if (error instanceof VoiceUnavailableError) {
      console.error("[voice]", error.message);
      return Response.json({ error: error.reason }, { status: error.reason === "quota" ? 402 : 503 });
    }
    if (error instanceof VoiceSynthesisError) {
      console.error("[voice]", error.message);
      return Response.json({ error: "failed" }, { status: 502 });
    }
    throw error;
  }
}
