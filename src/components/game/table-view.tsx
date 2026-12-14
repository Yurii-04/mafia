"use client";

import { motion } from "motion/react";
import { useTranslations } from "next-intl";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { bestGrid } from "@/client/game/layout";
import { selectMyRequest, useGame } from "@/client/game/store";
import type { Seat } from "@/core";
import { Tile } from "./tile";

interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

const GAP = 10;
const SPRING = { type: "spring", stiffness: 220, damping: 30 } as const;

/**
 * The players. With nobody speaking: a balanced grid. While someone speaks: they fill the stage on
 * the left, everyone else sits in a strip on the right. `overlay` (captions, your action panel) is
 * laid over the stage, so it never covers the strip.
 */
export function TableView({ overlay }: { overlay?: ReactNode }) {
  const t = useTranslations("room");
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const players = useGame((s) => s.players);
  const you = useGame((s) => s.you);
  const table = useGame((s) => s.table);
  const view = useGame((s) => s.view);
  const pick = useGame((s) => s.pick);
  const choose = useGame((s) => s.choose);
  const talking = useGame((s) => s.talking);
  const caughtUp = useGame((s) => s.queue.length === 0);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // When it is your turn to speak, the spotlight moves to you.
  const yourSpeech = useGame((s) => selectMyRequest(s)?.kind === "speech");
  const speaker = yourSpeech ? you : table.speaker;
  const { tiles, stage } = useMemo(
    () =>
      layout(
        players.map((p) => p.seat),
        speaker,
        size.width,
        size.height,
      ),
    [players, speaker, size],
  );

  const marks = useMemo(() => {
    const m = new Map<Seat, { text: string; tone: "red" | "black" | "info" }>();
    for (const c of table.checks) {
      const text = t(
        { red: "red", black: "black", sheriff: "isSheriff", notSheriff: "notSheriff", healed: "healed" }[
          c.result
        ],
      );
      m.set(c.target, { text, tone: c.result === "red" ? "red" : c.result === "black" ? "black" : "info" });
    }
    return m;
  }, [table.checks, t]);

  // Roles are revealed at the end, and to you as soon as you are out.
  const youOut = you !== null && table.out.includes(you);
  const roles = table.roles ?? (youOut ? (view?.roles ?? null) : null);
  const waiting = new Set(caughtUp ? (view?.waitingFor ?? []) : []);

  return (
    <div ref={ref} className="relative h-full w-full">
      {players.map((player) => {
        const rect = tiles.get(player.seat);
        if (!rect) return null;
        const seat = player.seat;
        return (
          <motion.div
            key={seat}
            className="absolute"
            initial={false}
            animate={{ ...rect }}
            transition={SPRING}
          >
            <Tile
              player={player}
              width={rect.width}
              height={rect.height}
              isYou={seat === you}
              talking={talking?.seat === seat ? talking.video : null}
              out={table.out.includes(seat)}
              speaking={speaker === seat}
              thinking={waiting.has(seat) && seat !== you}
              handRaised={table.hands.includes(seat)}
              nominated={table.nominees.includes(seat)}
              teammate={table.team.includes(seat) && seat !== you}
              mark={marks.get(seat) ?? null}
              revealed={roles?.[seat - 1] ?? null}
              votes={table.tally?.[seat] ?? null}
              pickable={pick?.allowed.includes(seat) ?? false}
              picked={pick?.selected === seat}
              onPick={choose}
            />
          </motion.div>
        );
      })}
      {overlay && (
        <motion.div
          className="pointer-events-none absolute z-20 flex flex-col justify-end gap-3 px-4 pt-4 pb-12 [&>*]:pointer-events-auto"
          initial={false}
          animate={{ ...stage }}
          transition={SPRING}
        >
          {overlay}
        </motion.div>
      )}
    </div>
  );
}

function layout(
  seats: Seat[],
  speaker: Seat | null,
  width: number,
  height: number,
): { tiles: Map<Seat, Rect>; stage: Rect } {
  const tiles = new Map<Seat, Rect>();
  const whole = { left: 0, top: 0, width, height };
  if (!width || !height || seats.length === 0) return { tiles, stage: whole };

  const placeGrid = (list: Seat[], x: number, y: number, w: number, h: number, aspect: number) => {
    const g = bestGrid(list.length, w, h, aspect, GAP);
    const usedH = g.rows * g.tileH + (g.rows - 1) * GAP;
    list.forEach((seat, i) => {
      const row = Math.floor(i / g.cols);
      const inRow = Math.min(g.cols, list.length - row * g.cols);
      const rowW = inRow * g.tileW + (inRow - 1) * GAP;
      const col = i % g.cols;
      tiles.set(seat, {
        left: x + (w - rowW) / 2 + col * (g.tileW + GAP),
        top: y + (h - usedH) / 2 + row * (g.tileH + GAP),
        width: g.tileW,
        height: g.tileH,
      });
    });
  };

  if (speaker === null || !seats.includes(speaker) || width < 768) {
    placeGrid(seats, 0, 0, width, height, 4 / 3);
    return { tiles, stage: whole };
  }

  // Spotlight: the speaker takes the whole stage; the rest sit in a two-column strip.
  const stripW = Math.min(420, Math.max(240, Math.round(width * 0.3)));
  const stageW = width - stripW - GAP;
  const stage = { left: 0, top: 0, width: stageW, height };
  tiles.set(speaker, stage);
  placeGrid(
    seats.filter((s) => s !== speaker),
    stageW + GAP,
    0,
    stripW,
    height,
    4 / 3,
  );
  return { tiles, stage };
}
