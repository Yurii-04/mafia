import { AvatarUnavailableError, avatarConfigured, speechVideo } from "@/server/avatar";
import { voiceForUser } from "@/server/games/service";
import { currentUserId, notFound, unauthorized } from "@/server/session";
import { VoiceSynthesisError, VoiceUnavailableError, voiceProvider } from "@/server/voice";

/**
 * An AI player's speech as a talking video: mp4 with the speech's audio, so lips and voice cannot
 * drift apart. Rendered once per utterance (shared by every player of the game). Errors:
 * 503 `{ error: "offline" }` when the face service is unavailable (the client goes voice-only),
 * 402/503 `{ error: "quota" | "offline" }` from the voice as in the voice route, 502 `failed`.
 */
export async function GET(_request: Request, ctx: { params: Promise<{ id: string; seq: string }> }) {
  const userId = await currentUserId();
  if (!userId) return unauthorized();
  const provider = voiceProvider();
  if (!provider || !avatarConfigured()) return Response.json({ error: "off" }, { status: 503 });

  const { id, seq } = await ctx.params;
  const voice = await voiceForUser(id, userId, Number(seq), provider);
  if (!voice?.personaId) return notFound();
  const { personaId } = voice;

  try {
    // Not tied to this request's signal: other players (or this one's next poll) wait for the same render.
    const video = await speechVideo(`${id}-${seq}-${provider.id}`, personaId, async () => {
      const audio = await provider.speak({
        text: voice.text,
        voiceId: voice.voiceId,
        output: "playback",
        language: voice.locale,
      });
      return new Uint8Array(await new Response(audio.body).arrayBuffer());
    });
    return new Response(video, {
      headers: { "Content-Type": "video/mp4", "Cache-Control": "private, max-age=3600" },
    });
  } catch (error) {
    if (error instanceof VoiceUnavailableError) {
      console.error("[video] voice:", error.message);
      return Response.json({ error: error.reason }, { status: error.reason === "quota" ? 402 : 503 });
    }
    if (error instanceof AvatarUnavailableError) {
      console.error("[video] avatar:", error.message);
      return Response.json({ error: "offline" }, { status: 503 });
    }
    if (error instanceof VoiceSynthesisError) {
      console.error("[video] voice:", error.message);
      return Response.json({ error: "failed" }, { status: 502 });
    }
    throw error;
  }
}
