import { appLocale } from "../../i18n/locale.ts";
import { PERSONAS, personaVoiceId } from "../agents/personas.ts";
import type { VoiceProvider } from "./provider.ts";

export interface LabVoice {
  voiceId: string;
  /** Persona name; null for the host. */
  name: string | null;
  gender: "male" | "female" | null;
}

/** Every voice the game uses with this provider: the personas and the host. */
export function labVoices(provider: VoiceProvider): LabVoice[] {
  const locale = appLocale();
  return [
    { voiceId: provider.hostVoiceId(), name: null, gender: null },
    ...PERSONAS.map((p) => ({
      voiceId: personaVoiceId(p, provider.id),
      name: p.names[locale],
      gender: p.gender,
    })),
  ];
}
