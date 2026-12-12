"use client";

import {
  CallEnd01Icon,
  ClosedCaptionIcon,
  Forward01Icon,
  Message01Icon,
  Moon02Icon,
  Sun03Icon,
  VolumeHighIcon,
  VolumeOffIcon,
} from "@hugeicons/core-free-icons";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { skipCurrent } from "@/client/game/playback";
import { useGame } from "@/client/game/store";
import { NIGHT_STAGES } from "@/client/game/table";
import { Icon } from "@/components/ui/icon";

export function ControlBar({ panelOpen, onTogglePanel }: { panelOpen: boolean; onTogglePanel(): void }) {
  const t = useTranslations("room");
  const router = useRouter();
  const captions = useGame((s) => s.captions);
  const muted = useGame((s) => s.muted);
  const toggleCaptions = useGame((s) => s.toggleCaptions);
  const toggleMuted = useGame((s) => s.toggleMuted);
  const stage = useGame((s) => s.table.stage);
  const busy = useGame((s) => s.table.speaker !== null || s.table.host !== null);
  const night = stage ? NIGHT_STAGES.has(stage.kind) : false;
  const round = stage && "round" in stage ? stage.round : 0;

  return (
    <div className="flex h-20 shrink-0 items-center justify-between px-6">
      <div className="flex min-w-0 items-center gap-2 text-meet-text-muted">
        <Icon icon={night ? Moon02Icon : Sun03Icon} />
        <span className="truncate">
          {!stage
            ? ""
            : night
              ? round === 0
                ? t("firstNight")
                : t("nightRound", { round })
              : t("dayRound", { round })}
        </span>
      </div>
      <div className="flex items-center gap-3">
        <RoundButton active={!muted} label={t("sound")} onClick={toggleMuted}>
          <Icon icon={muted ? VolumeOffIcon : VolumeHighIcon} />
        </RoundButton>
        <RoundButton active={captions} label={t("captions")} onClick={toggleCaptions}>
          <Icon icon={ClosedCaptionIcon} />
        </RoundButton>
        <RoundButton active label={t("skip")} onClick={skipCurrent} disabled={!busy}>
          <Icon icon={Forward01Icon} />
        </RoundButton>
        <button
          type="button"
          title={t("leave")}
          onClick={() => router.push("/")}
          className="grid h-12 w-16 place-items-center rounded-full bg-meet-danger text-white hover:brightness-110"
        >
          <Icon icon={CallEnd01Icon} />
        </button>
      </div>
      <div className="flex items-center justify-end">
        <RoundButton active={!panelOpen} label={t("chronicle")} onClick={onTogglePanel}>
          <Icon icon={Message01Icon} />
        </RoundButton>
      </div>
    </div>
  );
}

function RoundButton({
  active,
  label,
  children,
  ...rest
}: {
  active: boolean;
  label: string;
  children: React.ReactNode;
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      className={`grid size-12 place-items-center rounded-full transition disabled:opacity-40 ${
        active ? "bg-meet-surface hover:bg-meet-surface-hover" : "bg-meet-accent text-meet-bg"
      }`}
      {...rest}
    >
      {children}
    </button>
  );
}
