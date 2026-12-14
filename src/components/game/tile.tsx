"use client";

import { CrownIcon, SkullIcon, Target02Icon } from "@hugeicons/core-free-icons";
import { motion } from "motion/react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import type { PlayerInfo } from "@/client/game/store";
import { Icon } from "@/components/ui/icon";
import type { RoleId, Seat } from "@/core";

/** One colour per seat: avatar, tile glow. Muted so a table of ten still looks calm. */
export const SEAT_COLORS = [
  "#7c8aa5",
  "#3f9d6b",
  "#d0605e",
  "#4f7fd9",
  "#d98b3a",
  "#9867d6",
  "#c9505e",
  "#3aa6b9",
  "#b08a3e",
  "#5aa35a",
  "#b26bd0",
  "#d4793f",
];

export interface TileProps {
  player: PlayerInfo;
  width: number;
  height: number;
  isYou: boolean;
  /** The speech video playing now for this seat (shown over the idle loop). */
  talking: HTMLVideoElement | null;
  out: boolean;
  speaking: boolean;
  thinking: boolean;
  handRaised: boolean;
  nominated: boolean;
  teammate: boolean;
  /** Check result badge for the viewer (sheriff/don). */
  mark: { text: string; tone: "red" | "black" | "info" } | null;
  /** The seat's role, once roles are revealed to you. */
  revealed: RoleId | null;
  votes: number | null;
  pickable: boolean;
  picked: boolean;
  onPick(seat: Seat): void;
}

export function Tile(p: TileProps) {
  const t = useTranslations("room");
  const roleName = useTranslations("roles");
  const color = SEAT_COLORS[(p.player.seat - 1) % SEAT_COLORS.length] ?? "#7c8aa5";
  const avatar = Math.round(Math.min(p.height * 0.42, p.width * 0.32));
  const compact = p.height < 140;
  const black = p.revealed === "mafia" || p.revealed === "don";

  return (
    <button
      type="button"
      disabled={!p.pickable}
      onClick={() => p.onPick(p.player.seat)}
      className={[
        "group relative h-full w-full overflow-hidden rounded-2xl text-left outline-none transition-shadow duration-300",
        p.pickable ? "cursor-pointer hover:ring-2 hover:ring-meet-accent" : "cursor-default",
        p.picked ? "ring-[3px] ring-meet-accent" : "ring-1 ring-white/[0.06]",
      ].join(" ")}
      style={{
        background: `radial-gradient(120% 100% at 50% 30%, ${color}40 0%, #232529 62%)`,
        boxShadow: p.speaking ? `0 0 0 3px ${color}, 0 0 40px ${color}55` : undefined,
      }}
    >
      {p.player.face ? (
        <Face idle={p.player.face} talking={p.talking} out={p.out} />
      ) : (
        /* Avatar with voice halo */
        <div className={`absolute inset-0 grid place-items-center ${p.out ? "opacity-40 grayscale" : ""}`}>
          <div className="relative grid place-items-center" style={{ width: avatar, height: avatar }}>
            {p.speaking &&
              [0, 1].map((i) => (
                <motion.span
                  key={i}
                  className="absolute inset-0 rounded-full"
                  style={{ border: `2px solid ${color}` }}
                  initial={{ scale: 1, opacity: 0.6 }}
                  animate={{ scale: 1.6, opacity: 0 }}
                  transition={{
                    duration: 1.6,
                    repeat: Number.POSITIVE_INFINITY,
                    delay: i * 0.8,
                    ease: "easeOut",
                  }}
                />
              ))}
            <motion.div
              className="grid size-full place-items-center rounded-full font-medium text-white shadow-lg"
              style={{
                background: `linear-gradient(145deg, ${color}, ${color}bb)`,
                fontSize: Math.max(14, avatar * 0.42),
              }}
              animate={p.speaking ? { scale: [1, 1.04, 1] } : { scale: 1 }}
              transition={p.speaking ? { duration: 0.8, repeat: Number.POSITIVE_INFINITY } : undefined}
            >
              {p.player.name.slice(0, 1).toUpperCase()}
            </motion.div>
          </div>
        </div>
      )}

      {/* Badges */}
      <div className="absolute right-2 top-2 flex max-w-[85%] flex-wrap justify-end gap-1">
        {p.handRaised && <Badge tone="info">✋{!compact && ` ${t("handRaised")}`}</Badge>}
        {p.revealed && <Badge tone={black ? "red" : "dim"}>{roleName(p.revealed)}</Badge>}
        {p.teammate && !p.revealed && (
          <Badge tone="black">
            <Icon icon={CrownIcon} size={13} />
            {!compact && t("teammate")}
          </Badge>
        )}
        {p.mark && <Badge tone={p.mark.tone}>{p.mark.text}</Badge>}
        {p.nominated && !p.out && (
          <Badge tone="warn">
            <Icon icon={Target02Icon} size={13} />
            {!compact && t("nominated")}
          </Badge>
        )}
        {p.votes !== null && <Badge tone="info">{t("votes", { count: p.votes })}</Badge>}
        {p.out && (
          <Badge tone="black">
            <Icon icon={SkullIcon} size={13} />
            {!compact && t("out")}
          </Badge>
        )}
      </div>

      {/* Seat · name */}
      <div className="absolute bottom-2 left-2 right-2 flex items-center gap-2">
        <span className="flex min-w-0 items-center gap-1.5 rounded-full bg-black/45 py-0.5 pl-0.5 pr-2.5 text-sm backdrop-blur">
          <span
            className="grid size-5 shrink-0 place-items-center rounded-full text-[11px] font-medium text-white"
            style={{ backgroundColor: color }}
          >
            {p.player.seat}
          </span>
          <span className="truncate">
            {p.player.name}
            {p.isYou && ` (${t("you")})`}
          </span>
        </span>
        {p.speaking && <SoundBars color={color} />}
        {p.thinking && !p.speaking && <ThinkingDots />}
      </div>
    </button>
  );
}

/**
 * An AI player's face: their idle loop, with the speech video faded in on top while they talk. Both
 * come from the same portrait, so the cut between them is a short cross-fade.
 */
function Face({ idle, talking, out }: { idle: string; talking: HTMLVideoElement | null; out: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    const box = host.current;
    if (!box || !talking) return;
    talking.className = "size-full object-contain";
    box.replaceChildren(talking);
    const show = () => setShown(true);
    if (talking.readyState >= 2) show();
    else talking.addEventListener("playing", show, { once: true });
    return () => {
      talking.removeEventListener("playing", show);
      setShown(false);
      // Leave the last frame up while it fades out.
      setTimeout(() => {
        if (box.firstChild === talking) box.replaceChildren();
      }, FADE_MS);
    };
  }, [talking]);

  return (
    <div className={`absolute inset-0 bg-[#1b1c1f] ${out ? "opacity-40 grayscale" : ""}`}>
      <video src={idle} autoPlay loop muted playsInline className="size-full object-contain" aria-hidden />
      <div
        ref={host}
        className="absolute inset-0 transition-opacity ease-out"
        style={{ opacity: shown ? 1 : 0, transitionDuration: `${FADE_MS}ms` }}
      />
    </div>
  );
}

const FADE_MS = 180;

function Badge({
  tone,
  children,
}: {
  tone: "red" | "black" | "info" | "warn" | "dim";
  children: React.ReactNode;
}) {
  const tones = {
    red: "bg-meet-danger/90 text-white",
    black: "bg-black/65 text-white",
    info: "bg-meet-accent text-meet-bg",
    warn: "bg-meet-warning text-black",
    dim: "bg-white/15 text-white",
  };
  return (
    <span
      className={`flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium backdrop-blur ${tones[tone]}`}
    >
      {children}
    </span>
  );
}

function SoundBars({ color }: { color: string }) {
  return (
    <span className="flex h-4 items-end gap-0.5" aria-hidden>
      {[0, 1, 2].map((i) => (
        <motion.span
          key={i}
          className="w-1 rounded-full"
          style={{ backgroundColor: color }}
          animate={{ height: ["30%", "100%", "45%", "80%", "30%"] }}
          transition={{ duration: 0.9, repeat: Number.POSITIVE_INFINITY, delay: i * 0.15 }}
        />
      ))}
    </span>
  );
}

function ThinkingDots() {
  return (
    <span className="flex gap-1" aria-hidden>
      {[0, 1, 2].map((i) => (
        <motion.span
          key={i}
          className="size-1.5 rounded-full bg-meet-text-muted"
          animate={{ opacity: [0.2, 1, 0.2] }}
          transition={{ duration: 1.2, repeat: Number.POSITIVE_INFINITY, delay: i * 0.2 }}
        />
      ))}
    </span>
  );
}
