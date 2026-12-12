"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth-client";

export function HomeActions() {
  const t = useTranslations("home");
  const auth = useTranslations("auth");
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function newGame() {
    setBusy(true);
    const res = await fetch("/api/games", { method: "POST" });
    if (!res.ok) {
      setBusy(false);
      return;
    }
    const { id } = (await res.json()) as { id: string };
    router.push(`/games/${id}`);
  }

  return (
    <div className="flex flex-col items-center gap-3">
      <Button onClick={newGame} disabled={busy} className="h-12 w-56 text-base">
        {busy ? t("creating") : t("newGame")}
      </Button>
      <Button
        variant="ghost"
        onClick={async () => {
          await authClient.signOut();
          router.replace("/login");
        }}
      >
        {auth("signOut")}
      </Button>
    </div>
  );
}
