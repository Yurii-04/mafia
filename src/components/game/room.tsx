"use client";

import { useEffect, useState } from "react";
import { useNotes } from "@/client/game/notes";
import { useGameLoop, usePresenter } from "@/client/game/playback";
import { useGame } from "@/client/game/store";
import { ActionPanel } from "./action-panel";
import { Captions } from "./captions";
import { ControlBar } from "./control-bar";
import { HostBanner } from "./host-banner";
import { CheckToast, GameOver, JoinScreen, NightOverlay, OutNotice, RoleCard, VoiceNotice } from "./overlays";
import { SidePanel } from "./side-panel";
import { TableView } from "./table-view";

/** The role card is shown once per game, also across reloads. */
function useRoleSeen(gameId: string): [boolean, () => void] {
  const key = `mafia:role:${gameId}`;
  const [seen, setSeen] = useState(() => typeof window !== "undefined" && localStorage.getItem(key) === "1");
  return [
    seen,
    () => {
      localStorage.setItem(key, "1");
      setSeen(true);
    },
  ];
}

export function Room({ gameId }: { gameId: string }) {
  useGameLoop(gameId);
  usePresenter(gameId);
  useEffect(() => useNotes.getState().load(gameId), [gameId]);
  const joined = useGame((s) => s.joined);
  const myRole = useGame((s) => s.table.myRole);
  const [roleSeen, setRoleSeen] = useRoleSeen(gameId);
  const [panel, setPanel] = useState(true);

  if (!joined) return <JoinScreen />;

  return (
    <div className="flex h-full flex-col">
      <div className="flex min-h-0 flex-1 gap-3 p-3 pb-0">
        <div className="relative min-w-0 flex-1">
          <TableView
            overlay={
              <>
                <Captions />
                <ActionPanel />
              </>
            }
          />
          <NightOverlay />
          <HostBanner />
          <VoiceNotice />
          <CheckToast />
          <OutNotice />
          {myRole && !roleSeen && <RoleCard onClose={setRoleSeen} />}
          <GameOver />
        </div>
        {panel && <SidePanel onClose={() => setPanel(false)} />}
      </div>
      <ControlBar panelOpen={panel} onTogglePanel={() => setPanel(!panel)} />
    </div>
  );
}
