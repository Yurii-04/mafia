"use client";

import { Moon02Icon } from "@hugeicons/core-free-icons";
import { AnimatePresence, motion } from "motion/react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { useGame, type VoiceIssue } from "@/client/game/store";
import { NIGHT_STAGES } from "@/client/game/table";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";

/** Meet's "Ready to join?" screen; the click also unlocks audio playback. */
export function JoinScreen() {
  const t = useTranslations("join");
  const room = useTranslations("room");
  const players = useGame((s) => s.players);
  const join = useGame((s) => s.join);
  return (
    <div className="flex h-full flex-col items-center justify-center gap-6 p-6 text-center">
      <h1 className="text-3xl">{t("ready")}</h1>
      <p className="text-meet-text-muted">
        {players.length ? t("players", { count: players.length }) : room("loading")}
      </p>
      <Button className="h-12 w-48 text-base" disabled={!players.length} onClick={join}>
        {t("join")}
      </Button>
    </div>
  );
}

/** Your role, shown once at the start; mafia also sees the team. */
export function RoleCard({ onClose }: { onClose(): void }) {
  const t = useTranslations("room");
  const roles = useTranslations("roles");
  const info = useTranslations("roleInfo");
  const role = useGame((s) => s.table.myRole);
  const team = useGame((s) => s.table.team);
  const you = useGame((s) => s.you);
  if (!role) return null;
  const black = role === "mafia" || role === "don";
  return (
    <Modal>
      <div className="text-sm uppercase tracking-wide text-meet-text-muted">{t("yourRole")}</div>
      <div className={`my-3 text-4xl font-medium ${black ? "text-meet-danger" : "text-meet-accent"}`}>
        {roles(role)}
      </div>
      <p className="text-meet-text-muted">{info(role)}</p>
      {black && team.length > 1 && (
        <p className="mt-3">
          {t("yourTeam", {
            list: team
              .filter((s) => s !== you)
              .map((s) => `№${s}`)
              .join(", "),
          })}
        </p>
      )}
      <Button className="mt-6" onClick={onClose}>
        {t("gotIt")}
      </Button>
    </Modal>
  );
}

/** Darkens the table at night unless you have something to do. */
export function NightOverlay() {
  const t = useTranslations("room");
  const stage = useGame((s) => s.table.stage);
  const busy = useGame((s) => (s.queue.length === 0 ? (s.view?.myRequests.length ?? 0) > 0 : false));
  const night = stage !== null && NIGHT_STAGES.has(stage.kind);
  return (
    <AnimatePresence>
      {night && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 1.2 }}
          className="pointer-events-none absolute inset-0 z-10 grid place-items-center bg-[#05070d]/80"
        >
          {!busy && (
            <motion.div
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ delay: 0.6, duration: 0.8 }}
              className="flex flex-col items-center gap-3 text-meet-text-muted"
            >
              <Icon icon={Moon02Icon} size={56} strokeWidth={1.2} />
              <span className="text-lg">{t("nightOverlay")}</span>
            </motion.div>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** Everyone's roles: on game over, and for you as soon as you are out. */
function RoleList({ roles }: { roles: readonly (string | undefined)[] }) {
  const roleName = useTranslations("roles");
  const players = useGame((s) => s.players);
  return (
    <ul className="mt-2 grid grid-cols-2 gap-x-6 gap-y-1 text-left text-sm">
      {players.map((p) => {
        const role = roles[p.seat - 1];
        return (
          <li key={p.seat} className="flex justify-between gap-2">
            <span>
              {p.seat}. {p.name}
            </span>
            <span className={role === "mafia" || role === "don" ? "text-meet-danger" : ""}>
              {role ? roleName(role as never) : ""}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

export function GameOver() {
  const t = useTranslations("room");
  const router = useRouter();
  const winner = useGame((s) => s.table.winner);
  const roles = useGame((s) => s.table.roles);
  const caughtUp = useGame((s) => s.queue.length === 0);
  if (!winner || !roles || !caughtUp) return null;
  return (
    <Modal>
      <div className={`text-3xl font-medium ${winner === "mafia" ? "text-meet-danger" : "text-meet-accent"}`}>
        {winner === "town" ? t("winnerTown") : t("winnerMafia")}
      </div>
      <div className="mt-4 text-sm text-meet-text-muted">{t("roles")}</div>
      <RoleList roles={roles} />
      <div className="mt-6 flex justify-center gap-2">
        <Button variant="secondary" onClick={() => router.push("/")}>
          {t("home")}
        </Button>
      </div>
    </Modal>
  );
}

/** Once you are out (and the game goes on): everyone's roles, then you watch. */
export function OutNotice() {
  const t = useTranslations("room");
  const you = useGame((s) => s.you);
  const out = useGame((s) => you !== null && s.table.out.includes(you));
  const roles = useGame((s) => s.view?.roles ?? null);
  const winner = useGame((s) => s.table.winner);
  const gameId = useGame((s) => s.gameId);
  const key = `mafia:out:${gameId}`;
  const [closed, setClosed] = useState(
    () => typeof window !== "undefined" && localStorage.getItem(key) === "1",
  );
  if (!out || !roles || winner || closed) return null;
  return (
    <Modal>
      <div className="text-2xl font-medium">{t("youAreOut")}</div>
      <p className="mt-2 text-sm text-meet-text-muted">{t("youAreOutHint")}</p>
      <RoleList roles={roles} />
      <div className="mt-6 flex justify-center">
        <Button
          onClick={() => {
            localStorage.setItem(key, "1");
            setClosed(true);
          }}
        >
          {t("watch")}
        </Button>
      </div>
    </Modal>
  );
}

const VOICE_NOTICES: Record<VoiceIssue, "voiceQuota" | "voiceOffline" | "voiceFailed"> = {
  quota: "voiceQuota",
  offline: "voiceOffline",
  failed: "voiceFailed",
};

/** A quiet line when the voice is off because of voice provider trouble. */
export function VoiceNotice() {
  const t = useTranslations("room");
  const issue = useGame((s) => s.voiceIssue);
  const [hidden, setHidden] = useState(false);
  if (!issue || hidden) return null;
  return (
    <motion.button
      type="button"
      initial={{ opacity: 0, y: -8 }}
      animate={{ opacity: 1, y: 0 }}
      onClick={() => setHidden(true)}
      className="absolute left-1/2 top-3 z-30 -translate-x-1/2 rounded-full bg-meet-warning px-4 py-1.5 text-sm text-black shadow-lg"
    >
      {t(VOICE_NOTICES[issue])} ✕
    </motion.button>
  );
}

function Modal({ children }: { children: React.ReactNode }) {
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      className="absolute inset-0 z-40 grid place-items-center bg-black/60 p-6 backdrop-blur-sm"
    >
      <motion.div
        initial={{ scale: 0.95, y: 10 }}
        animate={{ scale: 1, y: 0 }}
        className="w-full max-w-md rounded-2xl bg-meet-surface p-8 text-center shadow-2xl"
      >
        {children}
      </motion.div>
    </motion.div>
  );
}

const NOTICE_MS = 5000;

/** A toast with your night check result, so it is not missed under the night overlay. */
export function CheckToast() {
  const t = useTranslations("room");
  const notice = useGame((s) => s.table.notice);
  const [hidden, setHidden] = useState<number | null>(null);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setHidden(notice.seq), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);
  const shown = notice !== null && hidden !== notice.seq;
  const black = notice?.result === "black" || notice?.result === "sheriff";
  return (
    <AnimatePresence>
      {shown && (
        <motion.button
          key={notice.seq}
          type="button"
          initial={{ opacity: 0, y: -12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -12 }}
          onClick={() => setHidden(notice.seq)}
          className="absolute left-1/2 top-14 z-40 -translate-x-1/2 rounded-xl bg-meet-surface px-5 py-3 text-center shadow-2xl ring-1 ring-white/10"
        >
          <div className="text-xs uppercase tracking-wide text-meet-text-muted">{t("checkResult")}</div>
          <div className={`mt-1 text-xl font-medium ${black ? "text-meet-danger" : "text-meet-accent"}`}>
            {t(NOTICE_KEYS[notice.result], { seat: notice.target })}
          </div>
        </motion.button>
      )}
    </AnimatePresence>
  );
}

const NOTICE_KEYS = {
  red: "noteRed",
  black: "noteBlack",
  sheriff: "noteSheriff",
  notSheriff: "noteNotSheriff",
  healed: "noteHealed",
} as const;
