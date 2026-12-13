import * as z from "zod";
import { appLocale } from "@/i18n/locale";
import { currentUserId, unauthorized } from "@/server/session";
import { VoiceSynthesisError, VoiceUnavailableError, voiceProvider } from "@/server/voice";
import { labVoices } from "@/server/voice/lab";

const Body = z.object({ text: z.string().trim().min(1).max(1000), voiceId: z.string().min(1) });

/** Voice playground: speaks any text in one of the game's voices (streamed when the engine can). */
export async function POST(request: Request) {
  const userId = await currentUserId();
  if (!userId) return unauthorized();
  const provider = voiceProvider();
  if (!provider) return Response.json({ error: "off" }, { status: 503 });

  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "invalid" }, { status: 400 });
  const { text, voiceId } = parsed.data;
  if (!labVoices(provider).some((voice) => voice.voiceId === voiceId)) {
    return Response.json({ error: "unknown voice" }, { status: 400 });
  }

  try {
    const audio = await provider.speak({
      text,
      voiceId,
      output: "stream",
      language: appLocale(),
      signal: request.signal,
    });
    return new Response(audio.body, {
      headers: { "Content-Type": audio.contentType, "X-Voice-Provider": provider.id },
    });
  } catch (error) {
    if (error instanceof VoiceUnavailableError) {
      return Response.json({ error: error.reason, message: error.message }, { status: 503 });
    }
    if (error instanceof VoiceSynthesisError) {
      return Response.json({ error: "failed", message: error.message }, { status: 502 });
    }
    throw error;
  }
}
