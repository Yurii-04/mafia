"use client";

import { AnimatePresence, motion } from "motion/react";
import { useTranslations } from "next-intl";
import { useGame } from "@/client/game/store";

/** The host has no tile: their lines appear as a banner at the top. */
export function HostBanner() {
  const t = useTranslations("host");
  const host = useGame((s) => s.table.host);
  const text = host ? t(host.key, host.params) : null;

  return (
    <div className="pointer-events-none absolute inset-x-0 top-3 z-20 flex justify-center px-4">
      <AnimatePresence mode="wait">
        {text && (
          <motion.div
            key={text}
            initial={{ opacity: 0, y: -12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            transition={{ duration: 0.25 }}
            className="max-w-2xl rounded-full bg-black/70 px-5 py-2 text-center text-sm backdrop-blur"
          >
            <span className="mr-2 font-medium text-meet-accent">{t("name")}</span>
            {text}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
