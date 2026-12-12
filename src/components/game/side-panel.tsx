"use client";

import { Cancel01Icon } from "@hugeicons/core-free-icons";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { useGame } from "@/client/game/store";
import { Icon } from "@/components/ui/icon";

/** Chronicle of the game and, for team members, the night team chat. */
export function SidePanel({ onClose }: { onClose(): void }) {
  const t = useTranslations("room");
  const host = useTranslations("host");
  const chronicle = useGame((s) => s.table.chronicle);
  const chat = useGame((s) => s.table.chat);
  const players = useGame((s) => s.players);
  const you = useGame((s) => s.you);
  const [tab, setTab] = useState<"chronicle" | "chat">("chronicle");
  const end = useRef<HTMLDivElement>(null);
  const name = (seat: number) => players.find((p) => p.seat === seat)?.name ?? "";
  const hasChat = chat.length > 0;

  // A new team-chat message brings the chat to the front.
  useEffect(() => {
    if (chat.length > 0) setTab("chat");
  }, [chat.length]);

  const count = tab === "chat" ? chat.length : chronicle.length;
  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll when new lines arrive
  useEffect(() => {
    // Newer browsers return a promise from scrollIntoView; effects must not return it.
    void end.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [count]);

  return (
    <aside className="flex h-full w-80 shrink-0 flex-col rounded-2xl bg-meet-panel text-[#202124]">
      <header className="flex items-center gap-1 p-3">
        <TabButton active={tab === "chronicle"} onClick={() => setTab("chronicle")}>
          {t("chronicle")}
        </TabButton>
        {hasChat && (
          <TabButton active={tab === "chat"} onClick={() => setTab("chat")}>
            {t("mafiaChat")}
          </TabButton>
        )}
        <button
          type="button"
          onClick={onClose}
          aria-label={t("close")}
          className="ml-auto rounded-full p-2 hover:bg-black/5"
        >
          <Icon icon={Cancel01Icon} size={18} />
        </button>
      </header>
      <div className="flex-1 space-y-3 overflow-y-auto px-4 pb-4 text-sm">
        {tab === "chronicle" &&
          chronicle.map((entry) =>
            entry.kind === "host" ? (
              <p key={entry.seq} className="text-[#5f6368] italic">
                {host(entry.line.key, entry.line.params)}
              </p>
            ) : (
              <div key={entry.seq}>
                <div className="font-medium">
                  {entry.seat}. {name(entry.seat)}
                  {entry.seat === you && ` (${t("you")})`}
                  {entry.replyTo !== null && (
                    <span className="font-normal text-[#5f6368]">
                      {" "}
                      · {t("replyTo", { seat: entry.replyTo })}
                    </span>
                  )}
                </div>
                <p className={entry.text ? "" : "text-[#5f6368]"}>{entry.text || "…"}</p>
              </div>
            ),
          )}
        {tab === "chat" &&
          chat.map((line) => (
            <div key={line.seq}>
              <div className="font-medium">
                {line.seat}. {name(line.seat)}
                <span className="font-normal text-[#5f6368]">
                  {line.target !== null && ` · ${t("proposes", { seat: line.target })}`}
                  {line.ready && ` · ${t("agrees")}`}
                </span>
              </div>
              {line.text && <p>{line.text}</p>}
            </div>
          ))}
        <div ref={end} />
      </div>
    </aside>
  );
}

function TabButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick(): void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-full px-3 py-1.5 text-sm font-medium ${active ? "bg-[#e8f0fe] text-[#1967d2]" : "hover:bg-black/5"}`}
    >
      {children}
    </button>
  );
}
