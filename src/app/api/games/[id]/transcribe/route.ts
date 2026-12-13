import { transcriptionHint } from "@/server/games/service";
import { currentUserId, notFound, unauthorized } from "@/server/session";
import { SttFailedError, SttUnavailableError, sttProvider } from "@/server/stt";

/** About two minutes of 16 kHz mono 16-bit WAV, with room to spare. */
const MAX_BYTES = 8 * 1024 * 1024;

/**
 * Turns the player's recorded speech (`audio`: 16 kHz mono WAV) into text in the game's language.
 * 503 `{ error: "off" | "offline" }` when there is no engine or it cannot be reached.
 */
export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await currentUserId();
  if (!userId) return unauthorized();
  const provider = sttProvider();
  if (!provider) return Response.json({ error: "off" }, { status: 503 });

  const { id } = await ctx.params;
  const hint = await transcriptionHint(id, userId);
  if (!hint) return notFound();

  const form = await request.formData().catch(() => null);
  const audio = form?.get("audio");
  if (!(audio instanceof Blob) || audio.size === 0)
    return Response.json({ error: "No audio" }, { status: 400 });
  if (audio.size > MAX_BYTES) return Response.json({ error: "Recording too long" }, { status: 413 });

  try {
    const text = await provider.transcribe({ audio, ...hint, signal: request.signal });
    return Response.json({ text });
  } catch (error) {
    if (error instanceof SttUnavailableError) {
      console.error("[stt]", error.message);
      return Response.json({ error: "offline" }, { status: 503 });
    }
    if (error instanceof SttFailedError) {
      console.error("[stt]", error.message);
      return Response.json({ error: "failed" }, { status: 502 });
    }
    throw error;
  }
}
