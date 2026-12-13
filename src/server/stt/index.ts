import type { SttProvider, SttProviderId } from "./provider.ts";
import { whisper } from "./whisper.ts";

export * from "./provider.ts";

const PROVIDERS: Record<SttProviderId, SttProvider> = { whisper };

/**
 * The engine chosen by `STT_PROVIDER` (default `whisper`; `off` leaves dictation to the browser's own
 * speech recognition), if it is configured.
 */
export function sttProvider(): SttProvider | null {
  const id = process.env.STT_PROVIDER || "whisper";
  if (!Object.hasOwn(PROVIDERS, id)) return null;
  const provider = PROVIDERS[id as SttProviderId];
  return provider.configured() ? provider : null;
}
