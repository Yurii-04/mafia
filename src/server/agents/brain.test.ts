import { describe, expect, it } from "vitest";
import { DEFAULT_GAME_CONFIG, type RoleId, replay, startGame } from "@/core";
import { ScriptedBrain } from "./brain";
import { PERSONAS } from "./personas";

const ROLES: RoleId[] = ["don", "mafia", "mafia", "sheriff", "doctor", ...Array<RoleId>(5).fill("civilian")];

describe("ScriptedBrain shot", () => {
  it("lets a lone mafioso pick a living non-mafia target", async () => {
    const state = replay(startGame({ config: DEFAULT_GAME_CONFIG, seed: 1, roles: ROLES }));
    // Only seat 3 (mafia) is left of the team; seat 5 is out too.
    for (const s of state.seats) if ([1, 2, 5].includes(s.seat)) s.alive = false;
    const persona = PERSONAS[0];
    if (!persona) throw new Error("no personas");

    for (let version = 0; version < 20; version++) {
      const decision = await new ScriptedBrain().decide({
        ctx: { seat: 3, role: "mafia", persona, config: state.config, players: [], voiceCues: false },
        task: { kind: "request", request: { kind: "shot", seat: 3 } },
        state: { ...state, version },
        events: [],
        notes: null,
      });
      const action = decision.action;
      expect(action?.kind).toBe("shot");
      expect([4, 6, 7, 8, 9, 10]).toContain(action?.kind === "shot" ? action.target : null);
    }
  });
});
