"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { RoleId } from "@/core";
import { authClient } from "@/lib/auth-client";

const CHOICES: (RoleId | null)[] = [null, "civilian", "sheriff", "doctor", "mafia", "don"];

export function HomeActions() {
  const t = useTranslations("home");
  const roles = useTranslations("roles");
  const auth = useTranslations("auth");
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [role, setRole] = useState<RoleId | null>(null);

  async function newGame() {
    setBusy(true);
    const res = await fetch("/api/games", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(role ? { role } : {}),
    });
    if (!res.ok) {
      setBusy(false);
      return;
    }
    const { id } = (await res.json()) as { id: string };
    router.push(`/games/${id}`);
  }

  return (
    <div className="flex flex-col items-center gap-4">
      <div className="space-y-2">
        <div className="text-sm text-meet-text-muted">{t("role")}</div>
        <div className="flex flex-wrap justify-center gap-2">
          {CHOICES.map((choice) => (
            <button
              key={choice ?? "random"}
              type="button"
              onClick={() => setRole(choice)}
              className={`rounded-full px-4 py-2 text-sm transition ${
                role === choice ? "bg-meet-accent text-meet-bg" : "bg-white/10 hover:bg-white/15"
              }`}
            >
              {choice ? roles(choice) : t("random")}
            </button>
          ))}
        </div>
      </div>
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
