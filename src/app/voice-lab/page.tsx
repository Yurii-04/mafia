import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { auth } from "@/server/auth";
import { voicePlaybackRate, voiceProvider } from "@/server/voice";
import { labVoices } from "@/server/voice/lab";
import { VoiceLab } from "./voice-lab";

export default async function VoiceLabPage() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/login");
  const t = await getTranslations("voiceLab");
  const provider = voiceProvider();

  return (
    <main className="mx-auto w-full max-w-3xl space-y-6 p-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-medium">{t("title")}</h1>
        <p className="text-sm text-meet-text-muted">
          {provider ? t("provider", { provider: provider.id }) : t("noProvider")}
        </p>
      </header>
      {provider && (
        <VoiceLab
          rate={voicePlaybackRate()}
          voices={labVoices(provider).map((voice) => ({
            voiceId: voice.voiceId,
            label: voice.name ? `${voice.name} · ${voice.voiceId}` : `${t("host")} · ${voice.voiceId}`,
            gender: voice.gender,
          }))}
        />
      )}
    </main>
  );
}
