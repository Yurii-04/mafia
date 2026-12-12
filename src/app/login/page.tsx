"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth-client";

export default function LoginPage() {
  const t = useTranslations("auth");
  const app = useTranslations("app");
  const router = useRouter();
  const [mode, setMode] = useState<"signIn" | "signUp">("signIn");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(form: FormData) {
    setBusy(true);
    setError(null);
    const email = String(form.get("email") ?? "");
    const password = String(form.get("password") ?? "");
    const result =
      mode === "signUp"
        ? await authClient.signUp.email({ email, password, name: String(form.get("name") ?? "") })
        : await authClient.signIn.email({ email, password });
    setBusy(false);
    if (result.error) setError(t("error", { message: result.error.message ?? "" }));
    else router.replace("/");
  }

  const field =
    "h-12 w-full rounded-lg border border-white/15 bg-transparent px-4 outline-none focus:border-meet-accent";

  return (
    <main className="flex min-h-full items-center justify-center p-6">
      <form action={submit} className="w-full max-w-sm space-y-4 rounded-2xl bg-meet-surface p-8">
        <h1 className="text-2xl font-medium">{app("title")}</h1>
        <p className="text-sm text-meet-text-muted">{app("tagline")}</p>
        {mode === "signUp" && <input name="name" required placeholder={t("name")} className={field} />}
        <input name="email" type="email" required placeholder={t("email")} className={field} />
        <input
          name="password"
          type="password"
          required
          minLength={8}
          placeholder={t("password")}
          className={field}
        />
        {error && <p className="text-sm text-meet-danger">{error}</p>}
        <Button type="submit" disabled={busy} className="w-full">
          {mode === "signUp" ? t("signUp") : t("signIn")}
        </Button>
        <Button
          variant="ghost"
          className="w-full"
          onClick={() => setMode(mode === "signIn" ? "signUp" : "signIn")}
        >
          {mode === "signIn" ? t("noAccount") : t("haveAccount")}
        </Button>
      </form>
    </main>
  );
}
