import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { auth } from "@/server/auth";
import { HomeActions } from "./home-actions";

export default async function HomePage() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/login");
  const t = await getTranslations("home");
  const app = await getTranslations("app");

  return (
    <main className="flex min-h-full items-center justify-center p-6">
      <div className="w-full max-w-md space-y-6 rounded-2xl bg-meet-surface p-8 text-center">
        <h1 className="text-3xl font-medium">{app("title")}</h1>
        <p className="text-lg">{t("greeting", { name: session.user.name })}</p>
        <p className="text-sm text-meet-text-muted">{t("rules")}</p>
        <HomeActions />
      </div>
    </main>
  );
}
