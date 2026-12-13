import { elevenLabs } from "./elevenlabs.ts";
import { fishSpeech } from "./fish.ts";
import { llama } from "./llama.ts";
import type { VoiceProvider, VoiceProviderId } from "./provider.ts";
import { s2 } from "./s2.ts";

export * from "./provider.ts";

const PROVIDERS: Record<VoiceProviderId, VoiceProvider> = {
  fish: fishSpeech,
  elevenlabs: elevenLabs,
  s2,
  llama,
};

function isProviderId(id: string): id is VoiceProviderId {
  return Object.hasOwn(PROVIDERS, id);
}

/**
 * The engine chosen by `VOICE_PROVIDER` (default `fish`; also `elevenlabs`, `s2`, `llama`; `off` disables
 * voice), if it is configured.
 */
export function voiceProvider(): VoiceProvider | null {
  const id = process.env.VOICE_PROVIDER || "fish";
  if (!isProviderId(id)) return null;
  const provider = PROVIDERS[id];
  return provider.configured() ? provider : null;
}

/** `VOICE_PLAYBACK_RATE`: speeds clips up (pitch kept) for engines that speak too slowly. */
export function voicePlaybackRate(): number {
  const rate = Number(process.env.VOICE_PLAYBACK_RATE);
  if (!Number.isFinite(rate) || rate <= 0) return 1;
  return Math.min(2, Math.max(0.5, rate));
}
