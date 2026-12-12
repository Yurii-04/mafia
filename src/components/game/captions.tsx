"use client";

import { AnimatePresence, motion } from "motion/react";
import { useTranslations } from "next-intl";
import { selectMyRequest, useGame } from "@/client/game/store";

/** Meet-style captions for the current speech. */
export function Captions() {
  const t = useTranslations("room");
  const enabled = useGame((s) => s.captions);
  // Your turn: the previous speaker's caption makes way for your panel.
  const yourTurn = useGame((s) => selectMyRequest(s) !== null);
  const caption = useGame((s) => (yourTurn ? null : s.table.caption));
  const players = useGame((s) => s.players);
  const name = players.find((p) => p.seat === caption?.seat)?.name;

  return (
    <AnimatePresence>
      {enabled && caption?.text && (
        <motion.div
          key={caption.seq}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0 }}
          className="mx-auto w-full max-w-3xl rounded-xl bg-black/75 px-5 py-3 text-base leading-relaxed"
        >
          <div className="mb-1 text-sm text-meet-text-muted">
            <span className="font-medium text-meet-text">
              {caption.seat}. {name}
            </span>
            {caption.replyTo !== null && <span> · {t("replyTo", { seat: caption.replyTo })}</span>}
          </div>
          <p className="max-h-32 overflow-y-auto">{caption.text}</p>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
