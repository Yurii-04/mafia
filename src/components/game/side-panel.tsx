"use client";

import { Cancel01Icon } from "@hugeicons/core-free-icons";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { MAX_NOTES_LENGTH, useNotes } from "@/client/game/notes";
import { useGame } from "@/client/game/store";
import { Icon } from "@/components/ui/icon";

/** Chronicle of the game, your own notes and, for team members, the night team chat. */
export function SidePanel({ onClose }: { onClose(): void }) {
  const t = useTranslations("room");
  const host = useTranslations("host");
  const chronicle = useGame((s) => s.table.chronicle);
  const chat = useGame((s) => s.table.chat);
  const players = useGame((s) => s.players);
  const you = useGame((s) => s.you);
  const [tab, setTab] = useState<"chronicle" | "chat" | "notes">("chronicle");
  const end = useRef<HTMLDivElement>(null);
  const name = (seat: number) => players.find((p) => p.seat === seat)?.name ?? "";
  const hasChat = chat.length > 0;

  // A new team-chat message brings the chat to the front, unless you are writing notes.
  useEffect(() => {
    if (chat.length > 0) setTab((current) => (current === "notes" ? current : "chat"));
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
        <TabButton active={tab === "notes"} onClick={() => setTab("notes")}>
          {t("notes")}
        </TabButton>
        <button
          type="button"
          onClick={onClose}
          aria-label={t("close")}
          className="ml-auto rounded-full p-2 hover:bg-black/5"
        >
          <Icon icon={Cancel01Icon} size={18} />
        </button>
      </header>
      {tab === "notes" ? (
        <Notes />
      ) : (
        <div className="flex-1 space-y-3 overflow-y-auto px-4 pb-4 text-sm">
          {tab === "chronicle" &&
            chronicle.map((entry) =>
              entry.kind === "host" ? (
                <p key={entry.seq} className="text-[#5f6368] italic">
                  {host(entry.line.key, entry.line.params)}
                </p>
              ) : entry.kind === "note" ? (
                <p key={entry.seq} className="-mt-2 font-medium text-[#5f6368]">
                  ({t(entry.line.key, entry.line.params)})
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
      )}
    </aside>
  );
}

/** Your private notepad: reads on the table and a draft of the next speech. */
function Notes() {
  const t = useTranslations("room");
  const text = useNotes((s) => s.text);
  const setText = useNotes((s) => s.setText);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 px-4 pb-4">
      <p className="text-xs text-[#5f6368]">{t("notesHint")}</p>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        maxLength={MAX_NOTES_LENGTH}
        placeholder={t("notesPlaceholder")}
        className="min-h-0 flex-1 resize-none rounded-xl border border-black/10 bg-white p-3 text-sm outline-none focus:border-[#1967d2]"
      />
      {text && (
        <button
          type="button"
          onClick={() => setText("")}
          className="self-end rounded-full px-3 py-1 text-xs text-[#5f6368] hover:bg-black/5"
        >
          {t("notesClear")}
        </button>
      )}
    </div>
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
